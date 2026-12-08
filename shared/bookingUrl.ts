/**
 * Construction pure des URL de réservation (partagée client + serveur) et normalisation des partenaires.
 * Aucun paramètre d'affiliation ni de suivi partenaire n'est ajouté tant qu'aucun accord n'existe.
 */
import type { BookingOffer } from './types.ts';

export interface BookingPrefill {
  date: string; // AAAA-MM-JJ
  timeFrom: string; // HH:MM
  timeTo: string; // HH:MM
  players: number;
}

export interface PrefilledLink {
  url: string;
  /** Ce que la page de réservation reprend réellement */
  filled: { date: boolean; players: boolean; halfDay: boolean };
}

export const PLATFORM_NAMES: Record<string, string> = {
  gora: 'Rakuten GORA',
  greenfee365: 'greenfee365',
  leadingcourses: 'Leading Courses',
  golfscape: 'Golfscape',
  golfnow: 'GolfNow',
};

const PLATFORM_ORIGINS: Record<string, string> = {
  leadingcourses: 'https://www.leadingcourses.com',
  golfscape: 'https://golfscape.com',
  golfnow: 'https://www.golfnow.com',
};

/** Construit l'URL publique d'un parcours sur une plateforme tierce (sans paramètre d'affiliation). */
export function platformUrl(o: { platform: BookingOffer['platform']; ref?: string | null }, date?: string | null): string | null {
  if (o.platform === 'greenfee365' && o.ref) {
    const cleanDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `?date=${date}` : '';
    return `https://greenfee365.com/golf-course/${encodeURIComponent(o.ref)}${cleanDate}`;
  }
  const origin = PLATFORM_ORIGINS[o.platform];
  if (origin && o.ref) return `${origin}/${o.ref.replace(/^\/+/, '')}`;
  return null;
}

/**
 * Lien de réservation pré-rempli : ouvre la page de disponibilités du golf directement sur la date,
 * le nombre de joueurs et la demi-journée choisis, selon ce que chaque moteur de réservation accepte.
 */
export function prefilledBookingUrl(raw: string, p: BookingPrefill): PrefilledLink {
  const none = { url: raw, filled: { date: false, players: false, halfDay: false } };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return none;
  }

  if (u.hostname === 'open.teeone.golf' && /\/disponibilidad\/?$/.test(u.pathname)) {
    u.searchParams.set('fecha', p.date.replaceAll('-', ''));
    u.searchParams.set('numJug', String(Math.min(4, Math.max(1, p.players))));
    const halfDay = p.timeFrom < '12:00' && p.timeTo <= '13:30' ? 'm' : p.timeFrom >= '12:00' ? 't' : null;
    if (halfDay) u.searchParams.set('hora', halfDay);
    else u.searchParams.delete('hora');
    return { url: u.href, filled: { date: true, players: true, halfDay: !!halfDay } };
  }

  if (u.hostname.endsWith('.golfmanager.com') && u.pathname.startsWith('/consumer/ebookings')) {
    u.searchParams.set('date', p.date);
    return { url: u.href, filled: { date: true, players: false, halfDay: false } };
  }

  if (/\.(?:book(?:-v2)?|play)\.teeitup\.(?:golf|com)$/i.test(u.hostname)) {
    u.searchParams.set('date', p.date);
    return { url: u.href, filled: { date: true, players: false, halfDay: false } };
  }

  if (/^[a-z0-9][a-z0-9-]*\.intelligentgolf\.co\.uk$/i.test(u.hostname) && /^\/visitorbooking(?:\/|$)/i.test(u.pathname)) {
    const [yyyy, mm, dd] = p.date.split('-');
    if (yyyy && mm && dd) {
      u.searchParams.set('date', `${dd}-${mm}-${yyyy}`);
      return { url: u.href, filled: { date: true, players: false, halfDay: false } };
    }
  }

  if (/^[a-z0-9][a-z0-9-]*\.hub\.clubv1\.com$/i.test(u.hostname) && /^\/visitors(?:\/|$)/i.test(u.pathname)) {
    u.pathname = '/visitors/TeeSheet';
    u.searchParams.set('date', p.date);
    return { url: u.href, filled: { date: true, players: false, halfDay: false } };
  }

  if (u.hostname === 'reservas-golf.rioreal.com' && u.pathname.startsWith('/reserva')) {
    u.pathname = `/reserva/fecha:${p.date}`;
    return { url: u.href, filled: { date: true, players: false, halfDay: false } };
  }

  if (/(^|\.)chronogolf\.(?:com|ca|eu|fr)$/i.test(u.hostname) && /^\/club\//i.test(u.pathname)) {
    u.searchParams.set('date', p.date);
    return { url: u.href, filled: { date: true, players: false, halfDay: false } };
  }

  if (/(^|\.)cps\.golf$/i.test(u.hostname) && !/login/i.test(u.pathname)) {
    u.searchParams.set('date', p.date);
    return { url: u.href, filled: { date: true, players: false, halfDay: false } };
  }

  return none;
}

export const OUTBOUND_CHANNELS = [
  'club_online',
  'website',
  'pricing',
  'access_source',
  'gora',
  'greenfee365',
  'leadingcourses',
  'golfscape',
  'golfnow',
  'search',
] as const;

export type OutboundChannel = (typeof OUTBOUND_CHANNELS)[number];

const GOLF_ID_RE = /^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/;
const OUTBOUND_CHANNEL_SET = new Set<string>(OUTBOUND_CHANNELS);

/** Encode l'identifiant d'offre pour `GET /go/:offer` : `<golfId>~<channel>[~<offerIndex>]`. */
export function encodeOutboundOffer(golfId: string, channel: OutboundChannel, offerIndex?: number | null): string {
  const base = `${golfId}~${channel}`;
  return typeof offerIndex === 'number' && Number.isInteger(offerIndex) && offerIndex >= 0 ? `${base}~${offerIndex}` : base;
}

/** Décode et valide `:offer` issu de `GET /go/:offer` (null si invalide). */
export function parseOutboundOffer(raw: string): { golfId: string; channel: OutboundChannel; offerIndex: number | null } | null {
  const parts = raw.trim().split('~');
  if (parts.length < 2 || parts.length > 3) return null;
  const [golfId, channel, idxStr] = parts;
  if (!GOLF_ID_RE.test(golfId) || !OUTBOUND_CHANNEL_SET.has(channel)) return null;
  let offerIndex: number | null = null;
  if (idxStr !== undefined) {
    if (!/^\d{1,3}$/.test(idxStr)) return null;
    offerIndex = Number(idxStr);
  }
  return { golfId, channel: channel as OutboundChannel, offerIndex };
}

export interface OutboundClickContext {
  pl?: string;
  sid?: string;
  iid?: string;
  a?: string;
  d?: string;
  tf?: string;
  tt?: string;
  p?: string;
  pr?: string;
  cur?: string;
  q?: string;
  g?: string;
}

/**
 * Encode le contexte d'un lien `/go/:offer/:ctx` en base64url dans le chemin (sans query string).
 * Évite que le routeur Edge Netlify ne recopie les paramètres de suivi (`pl`, `sid`, `iid`, `a`)
 * sur l'en-tête `Location` des redirections 302 vers des URL sans `?`.
 */
export function encodeOutboundContext(ctx: OutboundClickContext): string {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx)) {
    if (typeof v === 'string' && v.length > 0) clean[k] = v;
  }
  if (!Object.keys(clean).length) return '';
  const bytes = new TextEncoder().encode(JSON.stringify(clean));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Décode le segment `:ctx` d'un lien `GET /go/:offer/:ctx`. */
export function decodeOutboundContext(raw: string | null | undefined): OutboundClickContext {
  if (!raw || raw.length > 2400 || !/^[A-Za-z0-9_-]+$/.test(raw)) return {};
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bin = atob(b64 + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
      else if (typeof v === 'number' && Number.isFinite(v)) out[k] = String(v);
    }
    return out as OutboundClickContext;
  } catch {
    return {};
  }
}

/**
 * Normalise le partenaire / moteur de réservation à partir du canal et de l'URL cible finale,
 * pour le suivi côté serveur (`outbound_clicks.partner`).
 */
export function detectBookingPartner(targetUrl: string, channel: OutboundChannel): string {
  if (channel === 'gora' || channel === 'greenfee365' || channel === 'leadingcourses' || channel === 'golfscape' || channel === 'golfnow') {
    return channel;
  }
  if (channel === 'search') return 'google_search';
  if (channel === 'website' || channel === 'pricing' || channel === 'access_source') return 'club_website';

  let host = '';
  try {
    host = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return 'club_direct';
  }
  if (host.endsWith('.golfmanager.com') || host === 'golfmanager.com') return 'golfmanager';
  if (host === 'open.teeone.golf' || host.endsWith('.teeone.golf')) return 'teeone';
  if (/(^|\.)teeitup\.(?:golf|com)$/.test(host)) return 'teeitup';
  if (host.endsWith('.hub.clubv1.com') || host.endsWith('.clubv1.com')) return 'clubv1';
  if (host.endsWith('.brsgolf.com') || host === 'brsgolf.com') return 'brsgolf';
  if (host.endsWith('.intelligentgolf.co.uk')) return 'intelligentgolf';
  if (/(^|\.)chronogolf\.(?:com|ca|eu|fr)$/.test(host) || host.endsWith('.lightspeedgolf.com')) return 'chronogolf';
  if (host.endsWith('.cps.golf') || host === 'cps.golf') return 'cpsgolf';
  if (host.endsWith('.imaster.golf') || host.endsWith('.imastergolf.com')) return 'imaster';
  if (/(^|\.)golfbox\.(?:dk|no|net|se)$/.test(host)) return 'golfbox';
  if (/(^|\.)albatros(?:-datenservice)?\.de$/.test(host)) return 'albatros';
  if (host.endsWith('.foreupsoftware.com')) return 'foreup';
  if (/(^|\.)golfnow\.(?:com|co\.uk)$/.test(host)) return 'golfnow';
  if (host.endsWith('.nexxchange.com')) return 'nexxchange';
  if (/(^|\.)pccaddie\.(?:net|de)$/.test(host)) return 'pccaddie';
  if (host.endsWith('.greenfee365.com') || host === 'greenfee365.com') return 'greenfee365';
  if (host.endsWith('.leadingcourses.com') || host === 'leadingcourses.com') return 'leadingcourses';
  if (host.endsWith('.golfscape.com') || host === 'golfscape.com') return 'golfscape';
  if (host.endsWith('.rakuten.co.jp')) return 'gora';
  return 'club_direct';
}
