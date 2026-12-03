/**
 * Disponibilité réelle des départs (jour, créneau, nombre de joueurs) quand le moteur de réservation du golf
 * la publie sans connexion et dans le respect de robots.txt :
 *
 * - Golfmanager (*.golfmanager.com, hors eu./uk.) : /ebookings/searchAvailability.api
 * - TeeItUp (*.book.teeitup.golf / .com, *.book-v2.teeitup.golf / .com) : phx-api-be-east-1b.kenna.io
 *   (robots.txt : Allow: /, Content-Signal: search=yes)
 * - BRS Golf (visitors.brsgolf.com/<club>) : /api/casualBooking/teesheet
 *   (robots.txt : Allow: /, Content-Signal: search=yes)
 * - IntelligentGolf (<club>.intelligentgolf.co.uk/visitorbooking/) : grille HTML visiteurs publique
 * - ClubV1 (<club>.hub.clubv1.com/visitors/TeeSheet) : grille HTML visiteurs publique
 * - Les autres moteurs (TeeOne, iMaster, Chronogolf…) n'ouvrent pas cet accès : statut « unknown », le golf reste proposé.
 *
 * Règle : seul un golf dont l'indisponibilité est connue est écarté / marqué complet.
 */
import { brsTarget, clubV1Target, intelligentGolfTarget, isLiveBookingUrl, isLiveGolfmanagerHost, teeitupAlias, teeitupFacilityId } from '../../shared/engines.ts';
import { CURRENCIES, type Availability, type Currency } from '../../shared/types.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { cached } from '../lib/cache.ts';
import { AUTO_KEY_PREFIX } from './golfs.ts';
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

interface BrsSlot {
  time: string;
  open: number;
  fees: BrsFee[];
}

interface BrsDay {
  currencyCode?: string | null;
  teeTimes: BrsSlot[];
}

const TTL = 10 * 60_000;
const FACILITY_TTL = 24 * 3600_000;
const KNOWN_CURRENCIES = new Set<Currency>(CURRENCIES);
const brsSessions = new Map<string, { cookie: string; exp: number }>();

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

async function golfmanagerDay(host: string, date: string, resourceType = 1): Promise<GmSlot[]> {
  const { value } = await cached(
    `avail:gm4:${host}:${resourceType}:${date}`,
    async () => {
      const res = await fetch(`https://${host}/ebookings/searchAvailability.api?idResourceType=${resourceType}&start=${date}`, {
        headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { availability?: GmSlot[] | { nextDate?: string }; error?: string };
      // « Parcours non disponible » ou réservations pas encore ouvertes ce jour-là : on ne sait pas, le golf reste proposé
      if (data.error || !Array.isArray(data.availability)) throw new Error(data.error ?? 'pas de créneaux publiés');
      return data.availability.map((s) => ({
        date: s.date,
        slots: s.slots,
        types: (s.types ?? []).map((t) => ({ name: t.name, tags: t.tags, price: t.price, onlyMembers: t.onlyMembers, onlyPackage: t.onlyPackage, min: t.min, max: t.max })),
      }));
    },
    TTL,
  );
  return value;
}

/**
 * Parcours d'un club à plusieurs parcours sur le même moteur Golfmanager (ex. Arabella : Son Vida, Son Muntaner,
 * Son Quint) : indiqué dans le lien de réservation par « #rt=N » (fragment ignoré par le site, jamais envoyé au moteur).
 */
export function golfmanagerResourceType(url: string | null | undefined): number {
  const m = /[#&]rt=(\d{1,3})\b/.exec(url ?? '');
  return m ? Number(m[1]) : 1;
}

// ───────────── TeeItUp (Kenna) ─────────────

const KENNA_BASE = 'https://phx-api-be-east-1b.kenna.io';

async function teeitupFacilities(alias: string): Promise<TiuFacility[]> {
  const { value } = await cached(
    `avail:tiu-fac:${alias}`,
    async () => {
      const res = await fetch(`${KENNA_BASE}/facilities`, {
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

async function teeitupDay(alias: string, facilityId: number, date: string): Promise<TiuSlot[]> {
  const { value } = await cached(
    `avail:tiu1:${alias}:${facilityId}:${date}`,
    async () => {
      const res = await fetch(`${KENNA_BASE}/v2/tee-times?date=${encodeURIComponent(date)}&facilityIds=${facilityId}`, {
        headers: { 'User-Agent': config.userAgent, Accept: 'application/json', 'x-be-alias': alias },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { teetimes?: TiuSlot[] }[];
      if (!Array.isArray(data)) throw new Error('réponse TeeItUp invalide');
      const list = data.flatMap((d) => (Array.isArray(d.teetimes) ? d.teetimes : []));
      return list.map((t) => ({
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
      }));
    },
    TTL,
  );
  return value;
}

export function teeitupRatePrice(r: TiuRate): number | null {
  const promo = [r.promotion?.greenFeeWalking, r.promotion?.greenFeeCart].filter((v): v is number => typeof v === 'number' && v > 0);
  const std = [r.greenFeeWalking, r.greenFeeCart].filter((v): v is number => typeof v === 'number' && v > 0);
  const cents = promo.length ? Math.min(...promo) : std.length ? Math.min(...std) : null;
  return cents != null ? Math.round(cents) / 100 : null;
}

// ───────────── BRS Golf (visitors.brsgolf.com) ─────────────

async function brsCookie(slug: string, force = false): Promise<string> {
  const hit = brsSessions.get(slug);
  if (!force && hit && hit.exp > Date.now()) return hit.cookie;
  const res = await fetch(`https://visitors.brsgolf.com/${encodeURIComponent(slug)}`, {
    method: 'HEAD',
    headers: { 'User-Agent': config.userAgent },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rawList = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : res.headers.get('set-cookie') ? [res.headers.get('set-cookie')!] : [];
  const cookie = rawList
    .map((c) => c.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
  if (!cookie) throw new Error('session BRS absente');
  brsSessions.set(slug, { cookie, exp: Date.now() + TTL });
  return cookie;
}

async function fetchBrsRaw(slug: string, courseId: number, date: string, forceCookie = false): Promise<BrsDay> {
  const cookie = await brsCookie(slug, forceCookie);
  const res = await fetch(`https://visitors.brsgolf.com/api/casualBooking/teesheet?date=${encodeURIComponent(date)}&course_id=${courseId}`, {
    headers: {
      'User-Agent': config.userAgent,
      Accept: 'application/json',
      Cookie: cookie,
      Referer: `https://visitors.brsgolf.com/${encodeURIComponent(slug)}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: {
      currency_code?: string | null;
      tee_times?: {
        time?: string;
        slots?: Record<string, { status?: string } | null>;
        green_fees?: BrsFee[];
      }[];
    };
    code?: number;
    message?: string;
  };
  if (!json.data || !Array.isArray(json.data.tee_times)) {
    if (!forceCookie) return fetchBrsRaw(slug, courseId, date, true);
    throw new Error(json.message ?? 'teesheet BRS indisponible');
  }
  return {
    currencyCode: json.data.currency_code ?? null,
    teeTimes: json.data.tee_times
      .filter((t): t is NonNullable<typeof t> & { time: string } => typeof t.time === 'string' && /^\d\d:\d\d/.test(t.time))
      .map((t) => ({
        time: t.time.slice(0, 5),
        open: Object.values(t.slots ?? {}).filter((s) => s?.status === 'Available').length,
        fees: (t.green_fees ?? []).map((f) => ({
          green_fee1_ball: f.green_fee1_ball,
          green_fee2_ball: f.green_fee2_ball,
          green_fee3_ball: f.green_fee3_ball,
          green_fee4_ball: f.green_fee4_ball,
          num_holes: f.num_holes,
          package_name: f.package_name,
        })),
      })),
  };
}

async function brsDay(slug: string, courseId: number, date: string): Promise<BrsDay> {
  const { value } = await cached(`avail:brs1:${slug}:${courseId}:${date}`, () => fetchBrsRaw(slug, courseId, date), TTL);
  return value;
}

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

async function fetchIntelligentGolfRaw(slug: string, courseId: number | null, date: string): Promise<IgDay> {
  const [yyyy, mm, dd] = date.split('-');
  const qs = new URLSearchParams({ date: `${dd}-${mm}-${yyyy}` });
  if (courseId != null) qs.set('course', String(courseId));
  const r = await fetch(`https://${slug}.intelligentgolf.co.uk/visitorbooking/?${qs}`, {
    headers: { 'User-Agent': config.userAgent, Accept: 'text/html' },
    signal: AbortSignal.timeout(7000),
  });
  if (!r.ok) throw new Error(`IntelligentGolf ${r.status}`);
  return parseIntelligentGolfHtml(await r.text());
}

async function intelligentGolfDay(slug: string, courseId: number | null, date: string): Promise<IgDay> {
  const { value } = await cached(`avail:ig1:${slug}:${courseId ?? 'default'}:${date}`, () => fetchIntelligentGolfRaw(slug, courseId, date), TTL);
  return value;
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
  const r = await fetch(`https://${slug}.hub.clubv1.com/visitors/TeeSheet?${qs}`, {
    headers: { 'User-Agent': config.userAgent, Accept: 'text/html' },
    signal: AbortSignal.timeout(7000),
  });
  if (!r.ok) throw new Error(`ClubV1 ${r.status}`);
  return parseClubV1Html(await r.text());
}

async function clubV1Day(slug: string, courseId: number | null, date: string): Promise<ClubV1Day> {
  const { value } = await cached(`avail:cv1:${slug}:${courseId ?? 'default'}:${date}`, () => fetchClubV1Raw(slug, courseId, date), TTL);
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
  /** 9 ou 18 trous (facultatif) : seul le tarif correspondant sert de prix affiché */
  holes?: 9 | 18 | null;
}

export async function availability(q: AvailabilityQuery): Promise<Record<string, Availability>> {
  const out: Record<string, Availability> = {};
  if (!q.ids.length) return out;
  const placeholders = q.ids.map(() => '?').join(',');
  const [rows, autoRows] = await Promise.all([
    db.all<{ id: string; booking_url: string | null; lat: number | null; lon: number | null }>(`SELECT id, booking_url, lat, lon FROM golfs WHERE id IN (${placeholders})`, ...q.ids),
    db.all<{ key: string; value: string }>(
      `SELECT key, value FROM api_cache WHERE key IN (${placeholders}) AND expires_at > ?`,
      ...q.ids.map((id) => `${AUTO_KEY_PREFIX}${id}`),
      Date.now(),
    ),
  ]);
  const urls = new Map<string, string | null>();
  for (const r of autoRows) {
    try {
      const parsed = JSON.parse(r.value) as { bookingUrl?: string | null };
      if (parsed.bookingUrl) urls.set(r.key.slice(AUTO_KEY_PREFIX.length), parsed.bookingUrl);
    } catch {
      /* ignore corrupt cache */
    }
  }
  const zones = new Map<string, string | null>();
  for (const r of rows) {
    if (r.booking_url) urls.set(r.id, r.booking_url);
    zones.set(r.id, r.lat != null && r.lon != null ? timeZoneAt(r.lat, r.lon) : null);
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
  const gmHolesOf = (x: GmType): 9 | 18 | null => {
    const n = (x.name ?? '').toLowerCase();
    if (/(^|[^\d])18(?![\d:])/.test(n)) return 18;
    if (/(^|[^\d])0?9(?![\d:])/.test(n) || /twilight|crepuscul/.test(n)) return 9;
    if (x.tags?.includes('9holes')) return 9;
    if (x.tags?.includes('18holes')) return 18;
    return null;
  };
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
          const day = await golfmanagerDay(host, q.date, golfmanagerResourceType(raw));
          const nowMs = Date.now();
          const fits = day.filter((s) => {
            const ts = Date.parse(s.date);
            if (Number.isFinite(ts) && ts < nowMs) return false;
            const local = localTime(s.date, zones.get(id) ?? null);
            const m = /^\d\d:\d\d$/.test(local) ? minutes(local) : -1;
            return m >= a && m < b && s.slots >= perTee && (s.types ?? []).some(fitsGmGroup);
          });
          const prices = gmPriceFor(fits.flatMap((s) => (s.types ?? []).filter((x) => fitsGmGroup(x) && typeof x.price === 'number')));
          out[id] =
            fits.length >= teesNeeded
              ? { status: 'available', source: 'golfmanager', count: fits.length, first: localTime(fits[0].date, zones.get(id) ?? null), minPrice: prices.length ? Math.min(...prices) : null }
              : { status: 'full', source: 'golfmanager', count: fits.length };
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
          const day = await teeitupDay(alias, fac.id, q.date);
          if (!day.length) {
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
          const fits = day.filter((tt) => {
            const ts = Date.parse(tt.teetime);
            if (Number.isFinite(ts) && ts < nowMs) return false;
            const local = localTime(tt.teetime, tz);
            const m = /^\d\d:\d\d$/.test(local) ? minutes(local) : -1;
            return m >= a && m < b && (tt.rates ?? []).some((r) => fitsRate(tt, r));
          });
          const rates = fits.flatMap((tt) => (tt.rates ?? []).filter((r) => fitsRate(tt, r)));
          const matchedHoles = rates.filter((r) => r.holes === wantedHoles || r.holes == null);
          const prices = (matchedHoles.length ? matchedHoles : rates).map(teeitupRatePrice).filter((p): p is number => p != null);
          out[id] =
            fits.length >= teesNeeded
              ? {
                  status: 'available',
                  source: 'teeitup',
                  count: fits.length,
                  first: localTime(fits[0].teetime, tz),
                  minPrice: prices.length ? Math.min(...prices) : null,
                  ...(currency ? { currency } : {}),
                }
              : { status: 'full', source: 'teeitup', count: fits.length };
        } catch {
          out[id] = { status: 'unknown', source: null };
        }
        return;
      }

      // 3. BRS Golf (visitors.brsgolf.com/<slug>)
      const brs = brsTarget(raw);
      if (brs) {
        try {
          const day = await brsDay(brs.slug, brs.courseId, q.date);
          if (!day.teeTimes.length) {
            out[id] = { status: 'unknown', source: null };
            return;
          }
          const tz = zones.get(id) ?? (day.currencyCode?.toUpperCase() === 'EUR' ? 'Europe/Dublin' : 'Europe/London');
          const now = localNow(tz);
          const currency = toCurrency(day.currencyCode);
          const validFees = (slot: BrsSlot) =>
            slot.fees.filter((f) => !SPECIAL_RATE.test((f.package_name ?? '').toLowerCase()) && brsFeePerPlayer(f, perTee) != null);
          const fits = day.teeTimes.filter((s) => {
            const m = minutes(s.time);
            if (now && q.date === now.date && m < now.minutes) return false;
            return m >= a && m < b && s.open >= perTee && validFees(s).length > 0;
          });
          const fees = fits.flatMap(validFees);
          const feeHoles = (f: BrsFee): 9 | 18 | null => (String(f.num_holes ?? '') === '9' ? 9 : String(f.num_holes ?? '') === '18' ? 18 : null);
          const matched = fees.filter((f) => feeHoles(f) === wantedHoles || feeHoles(f) === null);
          const prices = (matched.length ? matched : fees).map((f) => brsFeePerPlayer(f, perTee)).filter((p): p is number => p != null);
          out[id] =
            fits.length >= teesNeeded
              ? {
                  status: 'available',
                  source: 'brsgolf',
                  count: fits.length,
                  first: fits[0].time,
                  minPrice: prices.length ? Math.min(...prices) : null,
                  ...(currency ? { currency } : {}),
                }
              : { status: 'full', source: 'brsgolf', count: fits.length };
        } catch {
          out[id] = { status: 'unknown', source: null };
        }
        return;
      }

      // 4. IntelligentGolf (<club>.intelligentgolf.co.uk/visitorbooking/)
      const ig = intelligentGolfTarget(raw);
      if (ig) {
        try {
          const day = await intelligentGolfDay(ig.slug, ig.courseId, q.date);
          if (!day.teeTimes.length) {
            out[id] = { status: 'unknown', source: null };
            return;
          }
          const tz = zones.get(id) ?? (day.currency === 'EUR' ? 'Europe/Dublin' : 'Europe/London');
          const now = localNow(tz);
          const fits = day.teeTimes.filter((s) => {
            const m = minutes(s.time);
            if (now && q.date === now.date && m < now.minutes) return false;
            return m >= a && m < b && s.open >= perTee && igPricePerPlayer(s, perTee) != null;
          });
          const prices = fits.map((s) => igPricePerPlayer(s, perTee)).filter((p): p is number => p != null);
          out[id] =
            fits.length >= teesNeeded
              ? {
                  status: 'available',
                  source: 'intelligentgolf',
                  count: fits.length,
                  first: fits[0].time,
                  minPrice: prices.length ? Math.min(...prices) : null,
                  currency: day.currency,
                }
              : { status: 'full', source: 'intelligentgolf', count: fits.length };
        } catch {
          out[id] = { status: 'unknown', source: null };
        }
        return;
      }

      // 5. ClubV1 (<club>.hub.clubv1.com/visitors/...)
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
          const fits = day.teeTimes.filter((s) => {
            const m = minutes(s.time);
            if (now && q.date === now.date && m < now.minutes) return false;
            return m >= a && m < b && s.open >= perTee && clubV1PricePerPlayer(s, perTee) != null;
          });
          const matched = fits.filter((s) => s.holes === wantedHoles || s.holes === null);
          const pool = matched.length ? matched : fits;
          const prices = pool.map((s) => clubV1PricePerPlayer(s, perTee)).filter((p): p is number => p != null);
          out[id] =
            fits.length >= teesNeeded
              ? {
                  status: 'available',
                  source: 'clubv1',
                  count: fits.length,
                  first: fits[0].time,
                  minPrice: prices.length ? Math.min(...prices) : null,
                  currency,
                }
              : { status: 'full', source: 'clubv1', count: fits.length };
        } catch {
          out[id] = { status: 'unknown', source: null };
        }
        return;
      }

      out[id] = { status: 'unknown', source: null };
    }),
  );
  return out;
}
