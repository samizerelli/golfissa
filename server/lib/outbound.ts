/**
 * Résolution sécurisée et journalisation côté serveur des clics sortants (`GET /go/:offer` → 302).
 *
 * Modèle « B protégé » (aligné sur Kayak / Skyscanner, zéro suivi dans le temps) :
 * - Aucune redirection ouverte : l'URL de destination est toujours résolue depuis la base de données
 *   (tables `golfs` / `world_golfs` / cache d'extraction officiel) ou sur une liste blanche stricte (GORA).
 * - Aucun paramètre d'affiliation n'est ajouté tant qu'aucun accord partenaire n'existe.
 * - Zéro donnée personnelle ni identifiant brut conservé : aucune adresse IP, aucun `user_id`
 *   (uniquement le booléen `is_authenticated`), aucun `session_id` ni `install_id` écrit dans `outbound_clicks`.
 * - Déduplication et comptage « golfeurs uniques » par empreinte HMAC-SHA256(identifiant, sel du jour) :
 *   le sel aléatoire 256 bits est généré côté serveur pour la journée UTC en cours et supprimé dès le lendemain
 *   (jamais conservé au-delà de la journée → corrélation inter-jours mathématiquement impossible).
 * - Qualification anti-fraude serveur (« clic valide ») : exclut `owner` (appareils du propriétaire vérifiés
 *   en mémoire avant rejet de l'identifiant brut), `bot`, `duplicate_30m` (même empreinte + golf + partenaire
 *   en moins de 30 min) et `rate_burst` (≥ 10 clics sur 5 min pour la même empreinte).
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
  /** Horodatage explicite (réservé aux tests automatisés pour simuler un changement de journée). */
  now?: Date;
}

export const OUTBOUND_RATE_BURST_LIMIT = 10;
export const OUTBOUND_RATE_BURST_WINDOW_MINUTES = 5;
export const OUTBOUND_DUPLICATE_WINDOW_MINUTES = 30;
/** Durée de conservation des lignes détaillées `outbound_clicks` (purge automatique) : 90 jours. */
export const OUTBOUND_CLICKS_RETENTION_DAYS = 90;

/** Journée UTC au format `YYYY-MM-DD`. */
export function utcDayString(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/** Supprime définitivement tout sel journalier antérieur au jour UTC indiqué. */
export async function purgeExpiredOutboundSalts(todayUtc: string = utcDayString()): Promise<number> {
  const rows = await db.all<{ day: string }>(
    'DELETE FROM outbound_daily_salts WHERE day < ? RETURNING day',
    todayUtc,
  );
  return rows.length;
}

/**
 * Retourne le sel aléatoire 256 bits du jour UTC (partagé entre toutes les instances Netlify Functions)
 * et détruit immédiatement tout sel des jours précédents.
 */
export async function getOrCreateDailyOutboundSalt(dayUtc: string = utcDayString()): Promise<string> {
  await db.run('DELETE FROM outbound_daily_salts WHERE day < ?', dayUtc);
  const fresh = crypto.randomBytes(32).toString('hex');
  await db.run(
    'INSERT INTO outbound_daily_salts (day, salt) VALUES (?, ?) ON CONFLICT (day) DO NOTHING',
    dayUtc,
    fresh,
  );
  const row = await db.get<{ salt: string }>('SELECT salt FROM outbound_daily_salts WHERE day = ?', dayUtc);
  return row?.salt ?? fresh;
}

/**
 * Calcule l'empreinte journalière HMAC-SHA256 à partir de l'identifiant anonyme client (`installId` prioritaire,
 * sinon `sessionId`) et du sel du jour. N'utilise jamais l'adresse IP.
 */
export function computeDailyVisitorHash(
  actor: { installId?: string | null; sessionId?: string | null },
  dailySalt: string,
): string | null {
  const raw = actor.installId ? `iid:${actor.installId}` : actor.sessionId ? `sid:${actor.sessionId}` : null;
  if (!raw) return null;
  return crypto.createHmac('sha256', dailySalt).update(raw).digest('hex');
}

/**
 * Applique les règles anti-fraude côté serveur (« B protégé ») et enregistre le clic dans `outbound_clicks`
 * sans jamais conserver `session_id`, `install_id` ni adresse IP.
 */
export async function recordOutboundClick(
  req: Pick<Request, 'headers'>,
  input: RecordOutboundClickInput,
): Promise<{ id: string; qualified: boolean; disqualifyReason: DisqualifyReason | null; visitorHash: string | null }> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const dayUtc = utcDayString(now);
  const geo = input.geo ?? extractRequestGeo(req as Request);
  let disqualifyReason: DisqualifyReason | null = null;

  // 1. Appareil du propriétaire exclu des statistiques (vérifié en mémoire puis identifiant brut aussitôt écarté)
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

  // 3. Empreinte HMAC-SHA256 du jour (jamais calculée à partir d'une IP ; sel détruit après la journée UTC)
  let visitorHash: string | null = null;
  if (disqualifyReason !== 'owner' && (input.installId || input.sessionId)) {
    const dailySalt = await getOrCreateDailyOutboundSalt(dayUtc);
    visitorHash = computeDailyVisitorHash({ installId: input.installId, sessionId: input.sessionId }, dailySalt);
  }

  // 4. Doublon < 30 min (même empreinte du jour, même golf, même partenaire)
  if (!disqualifyReason && visitorHash) {
    const dupSince = new Date(now.getTime() - OUTBOUND_DUPLICATE_WINDOW_MINUTES * 60_000).toISOString();
    const dup = await db.get<{ found: number }>(
      `SELECT 1 AS found FROM outbound_clicks
       WHERE visitor_hash = ?
         AND golf_id = ?
         AND partner = ?
         AND created_at >= ?
         AND created_at <= ?
       LIMIT 1`,
      visitorHash,
      input.resolved.golfId,
      input.resolved.partner,
      dupSince,
      nowIso,
    );
    if (dup) disqualifyReason = 'duplicate_30m';
  }

  // 5. Cadence anormale (≥ 10 clics sortants en 5 minutes pour la même empreinte du jour)
  if (!disqualifyReason && visitorHash) {
    const burstSince = new Date(now.getTime() - OUTBOUND_RATE_BURST_WINDOW_MINUTES * 60_000).toISOString();
    const burst = await db.get<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM outbound_clicks
       WHERE visitor_hash = ?
         AND created_at >= ?
         AND created_at <= ?`,
      visitorHash,
      burstSince,
      nowIso,
    );
    if ((burst?.cnt ?? 0) >= OUTBOUND_RATE_BURST_LIMIT) disqualifyReason = 'rate_burst';
  }

  const qualified = disqualifyReason === null;
  const id = `oc_${crypto.randomBytes(9).toString('base64url')}`;

  await db.run(
    `INSERT INTO outbound_clicks (
       id, golf_id, golf_name, partner, channel, platform,
       visitor_hash, is_authenticated,
       country, region, city,
       displayed_price, currency, target_host, target_url,
       qualified, disqualify_reason, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.resolved.golfId,
    input.resolved.golfName.slice(0, 200),
    input.resolved.partner,
    input.resolved.channel,
    input.platform,
    visitorHash,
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
    nowIso,
  );

  return { id, qualified, disqualifyReason, visitorHash };
}
