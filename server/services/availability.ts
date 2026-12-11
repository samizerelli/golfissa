/**
 * Disponibilité réelle des départs (jour, créneau, nombre de joueurs) quand le moteur de réservation du golf
 * la publie sans connexion et dans le respect de robots.txt :
 *
 * - Golfmanager (*.golfmanager.com, hors eu./eu2./uk./us.) : /ebookings/searchAvailability.api (pas de robots.txt restrictif)
 * - TeeItUp (*.book.teeitup.golf / .com, *.book-v2.teeitup.golf / .com) : phx-api-be-east-1b.kenna.io
 *   (robots.txt : Allow: /, Content-Signal: search=yes)
 * - ClubV1 (<club>.hub.clubv1.com/visitors/TeeSheet) : grille HTML visiteurs publique (pas de robots.txt restrictif)
 * - BRS Golf (Disallow: /api/*), IntelligentGolf (Disallow: /visitorbooking/), Golfmanager eu./eu2./uk.,
 *   TeeOne, iMaster, Chronogolf… ne sont jamais interrogés sans accord partenaire : statut « unknown », le golf reste proposé.
 *
 * Garde-fou : robotsAllows() est vérifié avant chaque appel sortant vers un moteur de réservation.
 * Règle : seul un golf dont l'indisponibilité est connue est écarté / marqué complet.
 */
import { brsTarget, clubV1Target, intelligentGolfTarget, isLiveBookingUrl, isLiveGolfmanagerHost, teeitupAlias, teeitupFacilityId } from '../../shared/engines.ts';
import { CURRENCIES, type Availability, type Currency } from '../../shared/types.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { cached } from '../lib/cache.ts';
import { robotsAllows } from '../lib/robots.ts';
import { AUTO_KEY_PREFIX } from './golfs.ts';
import { goraAvailability, goraEnabled } from './gora.ts';
import { SPECIAL_RATE } from './siteExtract.ts';

export { brsTarget, clubV1Target, intelligentGolfTarget, isLiveBookingUrl, isLiveGolfmanagerHost, teeitupAlias, teeitupFacilityId };

type GmType = NonNullable<GmSlot['types']>[number];

interface GmSlot {
  date: string;
  slots: number;
  types?: { name?: string; tags?: string[]; price?: number; onlyMembers?: boolean; onlyPackage?: boolean; min?: number; max?: number }[];
}

interface TiuFacility {
  id: number;
  name?: string;
  timeZone?: string;
  currency?: string;
  isSimulator?: boolean;
}

interface TiuRate {
  name?: string;
  holes?: number;
  allowedPlayers?: number[];
  isSimulator?: boolean;
  greenFeeWalking?: number;
  greenFeeCart?: number;
  promotion?: { greenFeeWalking?: number; greenFeeCart?: number } | null;
}

interface TiuSlot {
  teetime: string;
  minPlayers?: number;
  maxPlayers?: number;
  rates?: TiuRate[];
}

interface BrsFee {
  green_fee1_ball?: string | number | null;
  green_fee2_ball?: string | number | null;
  green_fee3_ball?: string | number | null;
  green_fee4_ball?: string | number | null;
  num_holes?: string | number | null;
  package_name?: string | null;
}

export const AVAILABILITY_CACHE_TTL_MS = 15 * 60_000;
export const GOLFMANAGER_TIMEOUT_MS = 3000;
const FACILITY_TTL = 24 * 3600_000;
const DEFAULT_HOST_GAP_MS = 350;
const KNOWN_CURRENCIES = new Set<Currency>(CURRENCIES);

/** Délai minimal entre deux appels sortants vers un même hôte (jamais d'aspiration en masse, aucun délai en cache). */
const hostChains = new Map<string, Promise<void>>();
const hostLastCallAt = new Map<string, number>();

export function paceHost(host: string, minGapMs = DEFAULT_HOST_GAP_MS): Promise<void> {
  if (minGapMs <= 0) return Promise.resolve();
  const key = host.toLowerCase();
  const prev = hostChains.get(key) ?? Promise.resolve();
  const next = prev.then(async () => {
    const last = hostLastCallAt.get(key) ?? 0;
    const wait = last + minGapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    hostLastCallAt.set(key, Date.now());
  });
  hostChains.set(key, next.catch(() => undefined));
  return next;
}

const COUNTRY_CURRENCIES: Record<string, Currency> = {
  GB: 'GBP',
  CH: 'CHF',
  US: 'USD',
  CA: 'CAD',
  AU: 'AUD',
  AE: 'AED',
  MA: 'MAD',
  TH: 'THB',
  SE: 'SEK',
  DK: 'DKK',
  NO: 'NOK',
  ZA: 'ZAR',
  JP: 'JPY',
  MX: 'MXN',
  CZ: 'CZK',
  PL: 'PLN',
  NZ: 'NZD',
  MY: 'MYR',
  ID: 'IDR',
  MU: 'MUR',
};

/** Devise native du club d'après son pays ou ses coordonnées (jamais de conversion silencieuse). */
export function currencyForClub(country: string | null | undefined, lat: number | null, lon: number | null): Currency | undefined {
  const cc = country?.trim().toUpperCase();
  if (cc && COUNTRY_CURRENCIES[cc]) return COUNTRY_CURRENCIES[cc];
  if (cc && /^(ES|PT|FR|IT|DE|NL|BE|AT|IE|FI|GR|CY|HR|SI|SK|LT|LV|EE|LU|MT)$/.test(cc)) return 'EUR';
  if (lat != null && lon != null) {
    const tz = timeZoneAt(lat, lon);
    if (tz === 'Europe/London') return 'GBP';
    if (tz === 'Australia/Melbourne') return 'AUD';
    if (tz === 'Europe/Madrid' || tz === 'Europe/Lisbon' || tz === 'Atlantic/Canary' || tz === 'Atlantic/Madeira' || tz === 'Europe/Paris' || tz === 'Europe/Rome' || tz === 'Europe/Dublin') {
      return 'EUR';
    }
  }
  return undefined;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

function toCurrency(raw: string | null | undefined): Currency | undefined {
  const c = raw?.trim().toUpperCase() as Currency | undefined;
  return c && KNOWN_CURRENCIES.has(c) ? c : undefined;
}

function localNow(zone: string | null): { date: string; minutes: number } | null {
  if (!zone) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
  } catch {
    return null;
  }
}

// ───────────── Golfmanager ─────────────

interface GmCachedDay {
  slots: GmSlot[];
  currency?: Currency;
  checkedAt: string;
}

async function golfmanagerDay(
  host: string,
  date: string,
  resourceType = 1,
  timeoutMs = GOLFMANAGER_TIMEOUT_MS,
  hostGapMs = DEFAULT_HOST_GAP_MS,
): Promise<GmCachedDay> {
  const endpoint = new URL(`https://${host}/ebookings/searchAvailability.api?idResourceType=${resourceType}&start=${date}`);
  if (!(await robotsAllows(endpoint))) throw new Error('robots.txt disallow');
  const { value } = await cached<GmCachedDay>(
    `avail:gm5:${host}:${resourceType}:${date}`,
    async () => {
      await paceHost(host, hostGapMs);
      const res = await fetch(endpoint, {
        headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
        // PRIX-FIABLES.md : délai maximal 3 s pour ne jamais bloquer la page (repli silencieux sur ⚪ ou 🔘)
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        availability?: GmSlot[] | { nextDate?: string };
        currency?: string;
        config?: { currency?: string };
        club?: { currency?: string };
        error?: string;
      };
      // « Parcours non disponible » ou réservations pas encore ouvertes ce jour-là : on ne sait pas, le golf reste proposé
      if (data.error || !Array.isArray(data.availability)) throw new Error(data.error ?? 'pas de créneaux publiés');
      const currency = toCurrency(data.currency ?? data.config?.currency ?? data.club?.currency);
      return {
        checkedAt: new Date().toISOString(),
        ...(currency ? { currency } : {}),
        slots: data.availability.map((s) => ({
          date: s.date,
          slots: s.slots,
          types: (s.types ?? []).map((t) => ({ name: t.name, tags: t.tags, price: t.price, onlyMembers: t.onlyMembers, onlyPackage: t.onlyPackage, min: t.min, max: t.max })),
        })),
      };
    },
    AVAILABILITY_CACHE_TTL_MS,
  );
  return value;
}

/**
 * Parcours d'un club à plusieurs parcours sur le même moteur Golfmanager (ex. Arabella : #rt=2, ou
 * clubs UK/Get Golfing : ?resourcetype=100038). Défaut : 1.
 */
export function golfmanagerResourceType(url: string | null | undefined): number {
  const m = /(?:[#&?]rt=|[?&]resourcetype=)(\d{1,8})\b/i.exec(url ?? '');
  return m ? Number(m[1]) : 1;
}

// ───────────── TeeItUp (Kenna) ─────────────

const KENNA_BASE = 'https://phx-api-be-east-1b.kenna.io';

async function teeitupFacilities(alias: string): Promise<TiuFacility[]> {
  const endpoint = new URL(`${KENNA_BASE}/facilities`);
  if (!(await robotsAllows(endpoint))) throw new Error('robots.txt disallow');
  const { value } = await cached(
    `avail:tiu-fac:${alias}`,
    async () => {
      const res = await fetch(endpoint, {
        headers: { 'User-Agent': config.userAgent, Accept: 'application/json', 'x-be-alias': alias },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as TiuFacility[] | { error?: string };
      if (!Array.isArray(data) || !data.length) throw new Error('facility introuvable');
      return data.map((f) => ({ id: f.id, name: f.name, timeZone: f.timeZone, currency: f.currency, isSimulator: f.isSimulator }));
    },
    FACILITY_TTL,
  );
  return value;
}

async function teeitupDay(alias: string, facilityId: number, date: string): Promise<{ slots: TiuSlot[]; checkedAt: string }> {
  const endpoint = new URL(`${KENNA_BASE}/v2/tee-times?date=${encodeURIComponent(date)}&facilityIds=${facilityId}`);
  if (!(await robotsAllows(endpoint))) throw new Error('robots.txt disallow');
  const { value } = await cached(
    `avail:tiu2:${alias}:${facilityId}:${date}`,
    async () => {
      const res = await fetch(endpoint, {
        headers: { 'User-Agent': config.userAgent, Accept: 'application/json', 'x-be-alias': alias },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { teetimes?: TiuSlot[] }[];
      if (!Array.isArray(data)) throw new Error('réponse TeeItUp invalide');
      const list = data.flatMap((d) => (Array.isArray(d.teetimes) ? d.teetimes : []));
      return {
        checkedAt: new Date().toISOString(),
        slots: list.map((t) => ({
          teetime: t.teetime,
          minPlayers: t.minPlayers,
          maxPlayers: t.maxPlayers,
          rates: (t.rates ?? []).map((r) => ({
            name: r.name,
            holes: r.holes,
            allowedPlayers: r.allowedPlayers,
            isSimulator: r.isSimulator,
            greenFeeWalking: r.greenFeeWalking,
            greenFeeCart: r.greenFeeCart,
            promotion: r.promotion ? { greenFeeWalking: r.promotion.greenFeeWalking, greenFeeCart: r.promotion.greenFeeCart } : null,
          })),
        })),
      };
    },
    AVAILABILITY_CACHE_TTL_MS,
  );
  return value;
}

export function teeitupRatePrice(r: TiuRate): number | null {
  const promo = [r.promotion?.greenFeeWalking, r.promotion?.greenFeeCart].filter((v): v is number => typeof v === 'number' && v > 0);
  const std = [r.greenFeeWalking, r.greenFeeCart].filter((v): v is number => typeof v === 'number' && v > 0);
  const cents = promo.length ? Math.min(...promo) : std.length ? Math.min(...std) : null;
  return cents != null ? Math.round(cents) / 100 : null;
}

// ───────────── BRS Golf (lecture live coupée : robots.txt Disallow: /api/* ; parseur conservé pour accord partenaire) ─────────────

export function brsFeePerPlayer(f: BrsFee, players: number): number | null {
  const key = `green_fee${Math.min(4, Math.max(1, players))}_ball` as keyof BrsFee;
  const raw = f[key];
  if (raw == null || raw === '') return null;
  const total = Number(raw);
  if (!Number.isFinite(total) || total <= 0) return null;
  return Math.round((total / players) * 100) / 100;
}

// ───────────── IntelligentGolf (<club>.intelligentgolf.co.uk/visitorbooking/) ─────────────

export interface IgSlot {
  time: string;
  open: number;
  /** Prix total pour N joueurs (1..4) s'il figure dans le formulaire du créneau, sinon prix 1 joueur */
  totals: Partial<Record<number, number>>;
  singlePrice: number | null;
}

export interface IgDay {
  currency: Currency;
  teeTimes: IgSlot[];
}

/** Parse la grille HTML publique IntelligentGolf (/visitorbooking/?date=JJ-MM-AAAA). */
export function parseIntelligentGolfHtml(html: string): IgDay {
  const teeTimes: IgSlot[] = [];
  let currency: Currency = 'GBP';
  const starts: { idx: number; open: number }[] = [];
  const slotRe = /<div\s+class=["'][^"']*teetimes-slot\s+bookable:(\d+)[^"']*["']/gi;
  for (const m of html.matchAll(slotRe)) {
    starts.push({ idx: m.index ?? 0, open: Number(m[1]) });
  }
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i].idx;
    const end = i + 1 < starts.length ? starts[i + 1].idx : Math.min(html.length, start + 3500);
    const block = html.slice(start, end);
    const tm = /<span\s+class=['"]slot-time['"]>\s*(\d\d:\d\d)\s*<\/span>/i.exec(block);
    if (!tm) continue;
    const spm = /<span\s+class=['"]slot-price['"]>\s*([£€])\s*(\d+(?:\.\d{1,2})?)\s*<\/span>/i.exec(block);
    if (spm?.[1] === '€') currency = 'EUR';
    const singlePrice = spm && Number(spm[2]) > 0 ? Number(spm[2]) : null;
    const totals: Partial<Record<number, number>> = {};
    const lineRe = /name=["']numslots["'][^>]*value=["']([1-4])["'][\s\S]{0,220}?<span\s+class=["']price["']>\s*([£€])\s*(\d+(?:\.\d{1,2})?)\s*<\/span>/gi;
    for (const lm of block.matchAll(lineRe)) {
      const k = Number(lm[1]);
      const amt = Number(lm[3]);
      if (lm[2] === '€') currency = 'EUR';
      if (Number.isFinite(amt) && amt > 0) totals[k] = amt;
    }
    teeTimes.push({ time: tm[1], open: starts[i].open, totals, singlePrice });
  }
  return { currency, teeTimes };
}

export function igPricePerPlayer(slot: IgSlot, players: number): number | null {
  const n = Math.min(4, Math.max(1, players));
  const total = slot.totals[n];
  if (total != null && total > 0) return Math.round((total / n) * 100) / 100;
  return slot.singlePrice;
}

// ───────────── ClubV1 (<club>.hub.clubv1.com/visitors/TeeSheet) ─────────────

export interface ClubV1Slot {
  time: string;
  open: number;
  holes: 9 | 18 | null;
  /** Prix total pour N joueurs (1..4) publié dans les blocs .price.ball-N */
  totals: Partial<Record<number, number>>;
}

export interface ClubV1Day {
  currency: Currency | null;
  teeTimes: ClubV1Slot[];
}

/** Parse la grille HTML publique ClubV1 (/visitors/TeeSheet?date=AAAA-MM-JJ). */
export function parseClubV1Html(html: string): ClubV1Day {
  const teeTimes: ClubV1Slot[] = [];
  let currency: Currency | null = null;
  const starts: { idx: number; time: string | null }[] = [];
  const teeRe = /<div\s+class=["'][^"']*\btee\s+available\b[^"']*["']([^>]*)>/gi;
  for (const m of html.matchAll(teeRe)) {
    const dt = /data-teetime=["']\d{4}-\d{2}-\d{2}\s+(\d\d:\d\d)["']/i.exec(m[1] ?? '');
    starts.push({ idx: m.index ?? 0, time: dt?.[1] ?? null });
  }
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i].idx;
    const end = i + 1 < starts.length ? starts[i + 1].idx : Math.min(html.length, start + 4500);
    const block = html.slice(start, end);
    // Exclure les départs bloqués (ex. « Crossover time booked ») sans bouton Book
    if (!/data-book=["']1["']|\/Visitors\/BookingAdd/i.test(block)) continue;
    let time = starts[i].time;
    if (!time) {
      const tm = /<div\s+class=["']time[^"']*["']>\s*(\d\d:\d\d)\s*<\/div>/i.exec(block);
      if (!tm) continue;
      time = tm[1];
    }
    const holes: 9 | 18 | null = /selectedHole=NineHoles/i.test(block) ? 9 : /selectedHole=EighteenHoles/i.test(block) ? 18 : null;
    const totals: Partial<Record<number, number>> = {};
    const priceRe = /class=["']price\s+ball-([1-4])["'][\s\S]{0,450}?<div\s+class=["']value["']>\s*([£€$]?)\s*(\d+(?:\.\d{1,2})?)\s*<\/div>/gi;
    for (const pm of block.matchAll(priceRe)) {
      const k = Number(pm[1]);
      const amt = Number(pm[3]);
      if (pm[2] === '€') currency = 'EUR';
      else if (pm[2] === '£') currency = 'GBP';
      else if (pm[2] === '$') currency = 'USD';
      if (Number.isFinite(amt) && amt > 0) totals[k] = amt;
    }
    const maxBall = Object.keys(totals).reduce((mx, k) => Math.max(mx, Number(k)), 0);
    if (maxBall === 0) continue;
    teeTimes.push({ time, open: maxBall, holes, totals });
  }
  return { currency, teeTimes };
}

export function clubV1PricePerPlayer(slot: ClubV1Slot, players: number): number | null {
  const n = Math.min(4, Math.max(1, players));
  const total = slot.totals[n];
  if (total != null && total > 0) return Math.round((total / n) * 100) / 100;
  return null;
}

async function fetchClubV1Raw(slug: string, courseId: number | null, date: string): Promise<ClubV1Day> {
  const qs = new URLSearchParams({ date });
  if (courseId != null) qs.set('courseId', String(courseId));
  const endpoint = new URL(`https://${slug}.hub.clubv1.com/visitors/TeeSheet?${qs}`);
  if (!(await robotsAllows(endpoint))) throw new Error('robots.txt disallow');
  const r = await fetch(endpoint, {
    headers: { 'User-Agent': config.userAgent, Accept: 'text/html' },
    signal: AbortSignal.timeout(7000),
  });
  if (!r.ok) throw new Error(`ClubV1 ${r.status}`);
  return parseClubV1Html(await r.text());
}

async function clubV1Day(slug: string, courseId: number | null, date: string): Promise<ClubV1Day & { checkedAt: string }> {
  const { value } = await cached(
    `avail:cv2:${slug}:${courseId ?? 'default'}:${date}`,
    async () => ({ ...(await fetchClubV1Raw(slug, courseId, date)), checkedAt: new Date().toISOString() }),
    AVAILABILITY_CACHE_TTL_MS,
  );
  return value;
}

// ───────────── Fuseaux horaires ─────────────

/** Fuseau du golf pour les moteurs qui donnent l'heure en UTC (« …T08:00:00Z », ex. clubs portugais) ou heure locale BRS */
export function timeZoneAt(lat: number, lon: number): string | null {
  if (lat > 27 && lat < 29.6 && lon > -18.5 && lon < -13) return 'Atlantic/Canary';
  if (lat > 32.3 && lat < 33.2 && lon > -17.5 && lon < -16.2) return 'Atlantic/Madeira';
  if (lat > 36.8 && lat < 42.2 && lon > -9.6 && lon < -6.19) return 'Europe/Lisbon';
  if (lat > 35.9 && lat < 43.9 && lon >= -9.4 && lon < 4.4) return 'Europe/Madrid';
  if (lat >= 36.5 && lat <= 47.2 && lon >= 6.6 && lon <= 18.6) return 'Europe/Rome';
  if (lat >= 42.3 && lat <= 51.2 && lon >= -5.2 && lon <= 8.3) return 'Europe/Paris';
  if (lat >= 51.3 && lat <= 55.5 && lon >= -10.7 && lon <= -5.3) return 'Europe/Dublin';
  if (lat >= 49.8 && lat <= 61.0 && lon >= -8.0 && lon <= 2.0) return 'Europe/London';
  if (lat >= -44.0 && lat <= -10.5 && lon >= 140.0 && lon <= 154.0) return 'Australia/Melbourne';
  return null;
}

/** Heure locale « HH:MM » d'un départ : l'heure écrite si elle porte son décalage, sinon convertie depuis l'UTC */
export function localTime(iso: string, zone: string | null): string {
  if (!/Z$/.test(iso) || !zone) return iso.slice(11, 16);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16);
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

// ───────────── Point d'entrée principal ─────────────

export interface AvailabilityQuery {
  ids: string[];
  date: string;
  from: string;
  to: string;
  players: number;
  /** 9 ou 18 trous (facultatif) : un départ ne compte que si un tarif correspond, et seul ce tarif sert de prix affiché */
  holes?: 9 | 18 | null;
  /** Délai maximal (ms) pour les appels Golfmanager (défaut : 3 000 ms) */
  timeoutMs?: number;
  /** Délai minimal (ms) entre deux appels sortants vers le même hôte (défaut : 350 ms) */
  hostGapMs?: number;
}

export async function availability(q: AvailabilityQuery): Promise<Record<string, Availability>> {
  const out: Record<string, Availability> = {};
  if (!q.ids.length) return out;
  const placeholders = q.ids.map(() => '?').join(',');
  const [rows, worldRows, autoRows] = await Promise.all([
    db.all<{ id: string; booking_url: string | null; lat: number | null; lon: number | null }>(`SELECT id, booking_url, lat, lon FROM golfs WHERE id IN (${placeholders})`, ...q.ids),
    db.all<{ id: string; booking_url: string | null; lat: number | null; lon: number | null; country: string | null }>(
      `SELECT id, booking_url, lat, lon, country FROM world_golfs WHERE id IN (${placeholders})`,
      ...q.ids,
    ),
    db.all<{ key: string; value: string }>(
      `SELECT key, value FROM api_cache WHERE key IN (${placeholders}) AND expires_at > ?`,
      ...q.ids.map((id) => `${AUTO_KEY_PREFIX}${id}`),
      Date.now(),
    ),
  ]);
  const urls = new Map<string, string | null>();
  const zones = new Map<string, string | null>();
  const countries = new Map<string, string | null>();
  const coords = new Map<string, { lat: number | null; lon: number | null }>();
  for (const r of autoRows) {
    try {
      const parsed = JSON.parse(r.value) as { bookingUrl?: string | null };
      if (parsed.bookingUrl) urls.set(r.key.slice(AUTO_KEY_PREFIX.length), parsed.bookingUrl);
    } catch {
      /* ignore corrupt cache */
    }
  }
  for (const r of worldRows) {
    if (r.booking_url) urls.set(r.id, r.booking_url);
    if (r.country) countries.set(r.id, r.country);
    if (r.lat != null && r.lon != null) {
      zones.set(r.id, timeZoneAt(r.lat, r.lon));
      coords.set(r.id, { lat: Number(r.lat), lon: Number(r.lon) });
    }
  }
  for (const r of rows) {
    if (r.booking_url) urls.set(r.id, r.booking_url);
    zones.set(r.id, r.lat != null && r.lon != null ? timeZoneAt(r.lat, r.lon) : zones.get(r.id) ?? null);
    if (r.lat != null && r.lon != null) coords.set(r.id, { lat: Number(r.lat), lon: Number(r.lon) });
  }
  // Un départ accueille 4 joueurs : au-delà, il faut plusieurs départs libres dans le créneau
  const perTee = Math.min(4, q.players);
  const teesNeeded = Math.ceil(q.players / 4);
  const wantedHoles = q.holes ?? 18;
  const a = minutes(q.from);
  const b = minutes(q.to);

  // Golfmanager helpers
  const fitsGmGroup = (x: GmType) =>
    !x.onlyMembers && !x.onlyPackage && !SPECIAL_RATE.test((x.name ?? '').toLowerCase()) && (x.min ?? 1) <= perTee && (x.max ?? 4) >= perTee;
  /** Premier créneau libre ce jour-là hors de [a, b) : d'abord après la plage demandée, sinon plus tôt dans la journée. */
  const pickNextSlot = (valid: { time: string; min: number }[]): string | undefined => {
    if (valid.length < teesNeeded) return undefined;
    const sorted = [...valid].sort((x, y) => x.min - y.min);
    const after = sorted.filter((x) => x.min >= b);
    if (after.length >= teesNeeded) return after[0].time;
    const before = sorted.filter((x) => x.min < a);
    if (before.length >= teesNeeded) return before[0].time;
    return sorted.find((x) => x.min >= b)?.time ?? sorted.find((x) => x.min < a)?.time;
  };
  // Nombre de trous écrit dans le nom du tarif ou ses étiquettes : « GF 18 Holes », « 18H », « GF 09 Internet », « 9 hoyos »…
  const gmHolesNamed = (x: GmType): 9 | 18 | null => {
    const n = (x.name ?? '').toLowerCase();
    if (/(^|[^\d])18(?![\d:])/.test(n)) return 18;
    if (/(^|[^\d])0?9(?![\d:])/.test(n)) return 9;
    if (x.tags?.includes('9holes')) return 9;
    if (x.tags?.includes('18holes')) return 18;
    return null;
  };
  // Pour le prix, un tarif « twilight » sans nombre de trous compte comme un 9 trous (jamais le prix « dès » d'un 18 trous)
  const gmHolesOf = (x: GmType): 9 | 18 | null => gmHolesNamed(x) ?? (/twilight|crepuscul/.test((x.name ?? '').toLowerCase()) ? 9 : null);
  // Un départ ne compte que si un tarif correspond au parcours demandé : un golf qui ne vend que du 9 trous à cette heure
  // (ex. El Higueral) n'est pas disponible pour une partie de 18 trous, et inversement. Tarif sans nombre de trous = accepté.
  const gmHolesOk = (x: GmType) => !q.holes || (gmHolesNamed(x) ?? q.holes) === q.holes;
  const fitsGmRate = (x: GmType) => fitsGmGroup(x) && gmHolesOk(x);
  const gmPriceFor = (types: GmType[]) => {
    const same = types.filter((x) => gmHolesOf(x) === wantedHoles || gmHolesOf(x) === null);
    return (same.length ? same : types).map((x) => x.price!);
  };

  await Promise.all(
    q.ids.map(async (id) => {
      const raw = urls.get(id);
      if (!raw) {
        out[id] = { status: 'unknown', source: null };
        return;
      }

      // 1. Golfmanager (*.golfmanager.com, hors eu./uk.)
      let host: string | null = null;
      try {
        host = new URL(raw).hostname;
      } catch {
        host = null;
      }
      if (isLiveGolfmanagerHost(host)) {
        try {
          const gm = await golfmanagerDay(
            host,
            q.date,
            golfmanagerResourceType(raw),
            q.timeoutMs ?? GOLFMANAGER_TIMEOUT_MS,
            q.hostGapMs ?? DEFAULT_HOST_GAP_MS,
          );
          const nowMs = Date.now();
          const tz = zones.get(id) ?? null;
          const pos = coords.get(id);
          const currency = gm.currency ?? currencyForClub(countries.get(id), pos?.lat ?? null, pos?.lon ?? null);
          const dayValid = gm.slots
            .map((s) => {
              const ts = Date.parse(s.date);
              if (Number.isFinite(ts) && ts < nowMs) return null;
              const time = localTime(s.date, tz);
              const min = /^\d\d:\d\d$/.test(time) ? minutes(time) : -1;
              if (min < 0 || s.slots < perTee || !(s.types ?? []).some(fitsGmRate)) return null;
              return { s, time, min };
            })
            .filter((x): x is { s: GmSlot; time: string; min: number } => x != null);
          const fits = dayValid.filter((x) => x.min >= a && x.min < b);
          const prices = gmPriceFor(
            fits.flatMap((x) =>
              (x.s.types ?? []).filter((t) => fitsGmRate(t) && typeof t.price === 'number' && Number.isFinite(t.price) && t.price > 0),
            ),
          );
          const nextSlot = fits.length < teesNeeded ? pickNextSlot(dayValid) : undefined;
          out[id] =
            fits.length >= teesNeeded
              ? {
                  status: 'available',
                  source: 'golfmanager',
                  count: fits.length,
                  first: fits[0].time,
                  minPrice: prices.length ? Math.min(...prices) : null,
                  ...(currency ? { currency } : {}),
                  checkedAt: gm.checkedAt,
                }
              : { status: 'full', source: 'golfmanager', count: fits.length, ...(nextSlot ? { nextSlot } : {}) };
        } catch {
          out[id] = { status: 'unknown', source: null };
        }
        return;
      }

      // 2. TeeItUp (*.book.teeitup.golf / .com, *.book-v2.teeitup.golf / .com)
      const alias = teeitupAlias(raw);
      if (alias) {
        try {
          const facilities = await teeitupFacilities(alias);
          const prefId = teeitupFacilityId(raw);
          const fac = (prefId != null ? facilities.find((f) => f.id === prefId) : null) ?? facilities.find((f) => !f.isSimulator) ?? facilities[0];
          const tiu = await teeitupDay(alias, fac.id, q.date);
          if (!tiu.slots.length) {
            out[id] = { status: 'unknown', source: null };
            return;
          }
          const tz = fac.timeZone ?? zones.get(id) ?? null;
          const currency = toCurrency(fac.currency);
          const nowMs = Date.now();
          const fitsRate = (tt: TiuSlot, r: TiuRate) => {
            if (r.isSimulator || SPECIAL_RATE.test((r.name ?? '').toLowerCase())) return false;
            if (Array.isArray(r.allowedPlayers) && r.allowedPlayers.length > 0) return r.allowedPlayers.includes(perTee);
            return (tt.minPlayers ?? 1) <= perTee && (tt.maxPlayers ?? 4) >= perTee;
          };
          const dayValid = tiu.slots
            .map((tt) => {
              const ts = Date.parse(tt.teetime);
              if (Number.isFinite(ts) && ts < nowMs) return null;
              const time = localTime(tt.teetime, tz);
              const min = /^\d\d:\d\d$/.test(time) ? minutes(time) : -1;
              if (min < 0 || !(tt.rates ?? []).some((r) => fitsRate(tt, r))) return null;
              return { tt, time, min };
            })
            .filter((x): x is { tt: TiuSlot; time: string; min: number } => x != null);
          const fits = dayValid.filter((x) => x.min >= a && x.min < b);
          const rates = fits.flatMap((x) => (x.tt.rates ?? []).filter((r) => fitsRate(x.tt, r)));
          const matchedHoles = rates.filter((r) => r.holes === wantedHoles || r.holes == null);
          const prices = (matchedHoles.length ? matchedHoles : rates).map(teeitupRatePrice).filter((p): p is number => p != null);
          const nextSlot = fits.length < teesNeeded ? pickNextSlot(dayValid) : undefined;
          out[id] =
            fits.length >= teesNeeded
              ? {
                  status: 'available',
                  source: 'teeitup',
                  count: fits.length,
                  first: fits[0].time,
                  minPrice: prices.length ? Math.min(...prices) : null,
                  ...(currency ? { currency } : {}),
                  checkedAt: tiu.checkedAt,
                }
              : { status: 'full', source: 'teeitup', count: fits.length, ...(nextSlot ? { nextSlot } : {}) };
        } catch {
          out[id] = { status: 'unknown', source: null };
        }
        return;
      }

      // BRS Golf (Disallow: /api/*) et IntelligentGolf (Disallow: /visitorbooking/) :
      // lecture temps réel désactivée par respect strict de robots.txt tant qu'aucun accord partenaire n'est conclu.

      // 3. ClubV1 (<club>.hub.clubv1.com/visitors/...)
      const cv1 = clubV1Target(raw);
      if (cv1) {
        try {
          const day = await clubV1Day(cv1.slug, cv1.courseId, q.date);
          if (!day.teeTimes.length) {
            out[id] = { status: 'unknown', source: null };
            return;
          }
          const tz = zones.get(id) ?? (day.currency === 'EUR' ? 'Europe/Dublin' : 'Europe/London');
          const currency: Currency = day.currency ?? (tz === 'Europe/Dublin' ? 'EUR' : 'GBP');
          const now = localNow(tz);
          const dayValid = day.teeTimes
            .map((s) => {
              const min = minutes(s.time);
              if (now && q.date === now.date && min < now.minutes) return null;
              if (s.open < perTee || clubV1PricePerPlayer(s, perTee) == null) return null;
              return { s, time: s.time, min };
            })
            .filter((x): x is { s: ClubV1Slot; time: string; min: number } => x != null);
          const fits = dayValid.filter((x) => x.min >= a && x.min < b);
          const matched = fits.filter((x) => x.s.holes === wantedHoles || x.s.holes === null);
          const pool = matched.length ? matched : fits;
          const prices = pool.map((x) => clubV1PricePerPlayer(x.s, perTee)).filter((p): p is number => p != null);
          const nextSlot = fits.length < teesNeeded ? pickNextSlot(dayValid) : undefined;
          out[id] =
            fits.length >= teesNeeded
              ? {
                  status: 'available',
                  source: 'clubv1',
                  count: fits.length,
                  first: fits[0].time,
                  minPrice: prices.length ? Math.min(...prices) : null,
                  currency,
                  checkedAt: day.checkedAt,
                }
              : { status: 'full', source: 'clubv1', count: fits.length, ...(nextSlot ? { nextSlot } : {}) };
        } catch {
          out[id] = { status: 'unknown', source: null };
        }
        return;
      }

      out[id] = { status: 'unknown', source: null };
    }),
  );

  // Japon : golfs sans moteur temps réel du club → plans du jour Rakuten GORA (si l'identifiant Rakuten est configuré)
  if (goraEnabled()) {
    const unknown = q.ids.filter((id) => out[id]?.status === 'unknown');
    if (unknown.length) {
      const jp = await db
        .all<{ id: string; lat: number; lon: number }>(
          `SELECT id, lat, lon FROM world_golfs WHERE id IN (${unknown.map(() => '?').join(',')}) AND country = 'JP'`,
          ...unknown,
        )
        .catch(() => []);
      if (jp.length) {
        const gora = await Promise.race([
          goraAvailability(jp.map((r) => ({ id: r.id, lat: Number(r.lat), lon: Number(r.lon) })), { date: q.date, from: q.from, to: q.to, players: q.players, holes: q.holes ?? undefined }).catch(() => ({})),
          new Promise<Record<string, Availability>>((r) => setTimeout(() => r({}), 8000)),
        ]);
        Object.assign(out, gora);
      }
    }
  }
  return out;
}
