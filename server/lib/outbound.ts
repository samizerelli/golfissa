/**
 * Résolution sécurisée et journalisation côté serveur des clics sortants (`GET /go/:offer` → 302).
 *
 * Sécurité & conformité :
 * - Aucune redirection ouverte : l'URL de destination est toujours résolue depuis la base de données
 *   (tables `golfs` / `world_golfs` / cache d'extraction officiel) ou sur une liste blanche stricte (GORA).
 * - Aucun paramètre d'affiliation n'est ajouté tant qu'aucun accord partenaire n'existe.
 * - Zéro donnée personnelle : aucune adresse IP, aucun `user_id` (uniquement booléen `is_authenticated`).
 * - Qualification anti-fraude serveur : `owner`, `bot`, `duplicate_30m` (même session + golf + partenaire < 30 min),
 *   `rate_burst` (≥ 10 clics sur 5 min pour la même session/appareil).
 */
import crypto from 'node:crypto';
import type { Request } from 'express';
import {
  detectBookingPartner,
  platformUrl,
  prefilledBookingUrl,
  type BookingPrefill,
  type OutboundChannel,
} from '../../shared/bookingUrl.ts';
import { realBookingUrl } from '../../shared/engines.ts';
import type { BookingOffer } from '../../shared/types.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { extractRequestGeo, isBotAnalyticsRequest, type RequestGeo } from './analytics.ts';
import { AUTO_KEY_PREFIX } from '../services/golfs.ts';

export type DisqualifyReason = 'bot' | 'owner' | 'duplicate_30m' | 'rate_burst';

export interface ResolvedOutboundTarget {
  golfId: string;
  golfName: string;
  channel: OutboundChannel;
  partner: string;
  targetUrl: string;
  targetHost: string;
}

const PRIVATE_HOST_RE =
  /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i;

/** Vérifie qu'une URL de redirection externe est bien http(s), publique, non interne et sans identifiants. */
export function isSafeExternalHttpUrl(raw: string | null | undefined): URL | null {
  if (!raw || raw.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!host || !host.includes('.') || PRIVATE_HOST_RE.test(host)) return null;
  if (host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (host === 'golfissa.com' || host.endsWith('.golfissa.com')) return null;
  return u;
}

function isAllowedGoraUrl(raw: string | null | undefined): URL | null {
  const u = isSafeExternalHttpUrl(raw);
  if (!u || u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (/^([a-z0-9-]+\.)?gora\.golf\.rakuten\.co\.jp$/.test(host)) return u;
  // Lien d'affiliation officiel Rakuten Web Service uniquement si RAKUTEN_AFFILIATE_ID est configuré
  if (config.rakutenAffiliateId && host === 'hb.afl.rakuten.co.jp') return u;
  return null;
}

interface CourseLookupRow {
  name: string | null;
  website: string | null;
  booking_url: string | null;
  pricing_url: string | null;
  access_source: string | null;
  offers: string | null;
}

function parseOffersJson(raw: string | null | undefined): BookingOffer[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BookingOffer[]) : [];
  } catch {
    return [];
  }
}

export interface ResolveOutboundInput {
  golfId: string;
  channel: OutboundChannel;
  offerIndex?: number | null;
  prefill?: BookingPrefill | null;
  searchSuffix?: string | null;
  goraUrl?: string | null;
}

/** Résout la destination d'un clic sortant exclusivement depuis la base de données GolFissa. */
export async function resolveOutboundTarget(input: ResolveOutboundInput): Promise<ResolvedOutboundTarget | null> {
  const [curated, world, autoRow] = await Promise.all([
    db.get<CourseLookupRow>(
      'SELECT name, website, booking_url, pricing_url, access_source, offers FROM golfs WHERE id = ?',
      input.golfId,
    ),
    db.get<{ name: string | null; website: string | null; booking_url: string | null }>(
      'SELECT name, website, booking_url FROM world_golfs WHERE id = ?',
      input.golfId,
    ),
    db.get<{ value: string }>('SELECT value FROM api_cache WHERE key = ? AND expires_at > ?', `${AUTO_KEY_PREFIX}${input.golfId}`, Date.now()),
  ]);

  if (!curated && !world) return null;

  let auto: { bookingUrl?: string | null; pricingUrl?: string | null } | null = null;
  if (autoRow?.value) {
    try {
      auto = JSON.parse(autoRow.value) as { bookingUrl?: string | null; pricingUrl?: string | null };
    } catch {
      auto = null;
    }
  }

  const golfName = (curated?.name || world?.name || input.golfId).trim();
  const website = curated?.website || world?.website || null;
  const bookingRaw =
    realBookingUrl(curated?.booking_url, website) ??
    realBookingUrl(world?.booking_url, website) ??
    realBookingUrl(auto?.bookingUrl, website) ??
    curated?.booking_url ??
    world?.booking_url ??
    auto?.bookingUrl ??
    null;
  const pricingUrl = curated?.pricing_url || auto?.pricingUrl || null;
  const accessSource = curated?.access_source || null;
  const offers = parseOffersJson(curated?.offers);

  let rawTarget: string | null = null;

  switch (input.channel) {
    case 'club_online': {
      const candidate = bookingRaw || website;
      if (candidate) {
        rawTarget = input.prefill ? prefilledBookingUrl(candidate, input.prefill).url : candidate;
      }
      break;
    }
    case 'website': {
      rawTarget = website || pricingUrl || bookingRaw;
      break;
    }
    case 'pricing': {
      rawTarget = pricingUrl || website;
      break;
    }
    case 'access_source': {
      rawTarget = accessSource || website;
      break;
    }
    case 'greenfee365':
    case 'leadingcourses':
    case 'golfscape':
    case 'golfnow': {
      const byIndex =
        input.offerIndex != null && offers[input.offerIndex]?.platform === input.channel
          ? offers[input.offerIndex]
          : offers.find((o) => o.platform === input.channel && o.ref);
      if (byIndex) {
        rawTarget = platformUrl(byIndex, input.prefill?.date ?? null);
      }
      break;
    }
    case 'gora': {
      const gora = isAllowedGoraUrl(input.goraUrl);
      rawTarget = gora ? gora.href : null;
      break;
    }
    case 'search': {
      const suffix = (input.searchSuffix ?? 'golf tee times').trim().slice(0, 80) || 'golf tee times';
      rawTarget = `https://www.google.com/search?q=${encodeURIComponent(`${golfName} ${suffix}`)}`;
      break;
    }
  }

  const safe = isSafeExternalHttpUrl(rawTarget);
  if (!safe) return null;

  const partner = detectBookingPartner(safe.href, input.channel);
  return {
    golfId: input.golfId,
    golfName,
    channel: input.channel,
    partner,
    targetUrl: safe.href,
    targetHost: safe.hostname.toLowerCase(),
  };
}

export interface RecordOutboundClickInput {
  resolved: ResolvedOutboundTarget;
  platform: 'web' | 'ios' | 'android';
  sessionId: string | null;
  installId: string | null;
  isAuthenticated: boolean | null;
  displayedPrice: number | null;
  currency: string | null;
  geo?: RequestGeo;
}

const RATE_BURST_LIMIT = 10;
const RATE_BURST_WINDOW_MINUTES = 5;
const DUPLICATE_WINDOW_MINUTES = 30;

/**
 * Applique les règles anti-fraude côté serveur et enregistre le clic dans `outbound_clicks`.
 * Renvoie l'identifiant du clic, son statut `qualified` et la raison éventuelle de disqualification.
 */
export async function recordOutboundClick(
  req: Pick<Request, 'headers'>,
  input: RecordOutboundClickInput,
): Promise<{ id: string; qualified: boolean; disqualifyReason: DisqualifyReason | null }> {
  const geo = input.geo ?? extractRequestGeo(req as Request);
  let disqualifyReason: DisqualifyReason | null = null;

  // 1. Appareil du propriétaire exclu des statistiques
  if (input.installId || input.sessionId) {
    const conds: string[] = [];
    const args: string[] = [];
    if (input.installId) {
      conds.push('install_id = ?');
      args.push(input.installId);
    }
    if (input.sessionId) {
      conds.push('booking_session_id = ?');
      args.push(input.sessionId);
    }
    const ownerRow = await db.get<{ found: number }>(
      `SELECT 1 AS found FROM analytics_excluded_devices WHERE ${conds.join(' OR ')} LIMIT 1`,
      ...args,
    );
    if (ownerRow) disqualifyReason = 'owner';
  }

  // 2. Robot / navigateur automatisé / préchargement
  if (!disqualifyReason && isBotAnalyticsRequest(req)) {
    disqualifyReason = 'bot';
  }

  // 3. Doublon < 30 min (même session ou appareil, même golf, même partenaire)
  const actorKey = input.sessionId ? 'session_id' : input.installId ? 'install_id' : null;
  const actorVal = input.sessionId ?? input.installId;
  if (!disqualifyReason && actorKey && actorVal) {
    const dup = await db.get<{ found: number }>(
      `SELECT 1 AS found FROM outbound_clicks
       WHERE ${actorKey} = ?
         AND golf_id = ?
         AND partner = ?
         AND created_at >= now() - interval '${DUPLICATE_WINDOW_MINUTES} minutes'
       LIMIT 1`,
      actorVal,
      input.resolved.golfId,
      input.resolved.partner,
    );
    if (dup) disqualifyReason = 'duplicate_30m';
  }

  // 4. Cadence anormale (≥ 10 clics sortants en 5 minutes pour la même session / le même appareil)
  if (!disqualifyReason && actorKey && actorVal) {
    const burst = await db.get<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM outbound_clicks
       WHERE ${actorKey} = ?
         AND created_at >= now() - interval '${RATE_BURST_WINDOW_MINUTES} minutes'`,
      actorVal,
    );
    if ((burst?.cnt ?? 0) >= RATE_BURST_LIMIT) disqualifyReason = 'rate_burst';
  }

  const qualified = disqualifyReason === null;
  const id = `oc_${crypto.randomBytes(9).toString('base64url')}`;

  await db.run(
    `INSERT INTO outbound_clicks (
       id, golf_id, golf_name, partner, channel, platform,
       session_id, install_id, is_authenticated,
       country, region, city,
       displayed_price, currency, target_host, target_url,
       qualified, disqualify_reason
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.resolved.golfId,
    input.resolved.golfName.slice(0, 200),
    input.resolved.partner,
    input.resolved.channel,
    input.platform,
    input.sessionId,
    input.installId,
    input.isAuthenticated,
    geo.country,
    geo.region,
    geo.city,
    input.displayedPrice,
    input.currency,
    input.resolved.targetHost,
    input.resolved.targetUrl,
    qualified,
    disqualifyReason,
  );

  return { id, qualified, disqualifyReason };
}
