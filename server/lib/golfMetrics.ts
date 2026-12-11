/**
 * Source unique de vérité pour la classification et le calcul des indicateurs golfs
 * (partagée entre l'API marketing, le serveur MCP et les rapports administrateur).
 *
 * Principes :
 * 1. Catalogue unifié et dédoublonné (`world_golfs` ∪ `golfs` hors démo) :
 *    - Les fiches vérifiées ayant le même `id` enrichissent directement la fiche mondiale.
 *    - Les fiches vérifiées dont l'`id` est absent de `world_golfs` (ex. `curated-*` ou doublon OSM way/relation)
 *      sont rattachées 1-à-1 à leur parcours physique correspondant s'il existe déjà dans le catalogue (sans jamais
 *      fusionner deux parcours distincts d'un même complexe, ex. Gold vs Blue, Old vs New, Albatros vs Aigle),
 *      et ajoutées comme parcours distincts si le club est réellement absent de `world_golfs`.
 * 2. Définitions strictes et identiques partout :
 *    - `contactable` : téléphone, e-mail, site web ou lien de réservation non vide.
 *    - `withDirectBooking` : moteur temps réel ou page/moteur de réservation dédié (hors simple page d'accueil vitrine).
 *    - `withLiveAvailability` : moteur temps réel conforme robots.txt (Golfmanager live, TeeItUp, ClubV1).
 *    - `curatedWithPrice` : fiche vérifiée (`golfs`, hors démo) ayant au moins un green fee strictement positif
 *      (`green_fee_18`, `green_fee_9`, `twilight` > 0) ou une offre tarifée (`offers[].amount > 0`).
 *    - `withPrice` : `curatedWithPrice` OU green fee > 0 dans `world_golfs.prices` OU `withLiveAvailability`.
 *    - `verifiedByClub` : fiche vérifiée confirmée par le club (`price_reliability = 'verified'`).
 */
import { isLiveBookingUrl, isLiveGolfmanagerHost, realBookingUrl } from '../../shared/engines.ts';
import { db } from '../db/index.ts';
import { haversineKm } from './geo.ts';

export type PriceReliabilityTier = 'members' | 'live' | 'official' | 'indicative' | 'none';

export interface GreenFeeDateWindow {
  fromDate?: string | null;
  toDate?: string | null;
  season?: string | null;
}

function isLiveGolfmanagerUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    return isLiveGolfmanagerHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

function inDateRangeMd(fromDate: string | null | undefined, toDate: string | null | undefined, mmdd: string): boolean {
  if (!fromDate && !toDate) return true;
  const a = fromDate ?? '01-01';
  const b = toDate ?? '12-31';
  return a <= b ? mmdd >= a && mmdd <= b : mmdd >= a || mmdd <= b;
}

/** True si au moins une ligne de green fee officielle couvre la date donnée (période datée, saison connue ou tarif annuel). */
export function hasOfficialGridCoveringDate(
  rows: GreenFeeDateWindow[],
  highSeasonMonths: number[],
  date: Date,
): boolean {
  if (!rows.length) return false;
  const pad = (n: number) => String(n).padStart(2, '0');
  const mmdd = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const month = date.getMonth() + 1;
  const currentSeason = highSeasonMonths.length ? (highSeasonMonths.includes(month) ? 'high' : 'low') : null;
  return rows.some((r) => {
    if (r.fromDate || r.toDate) return inDateRangeMd(r.fromDate, r.toDate, mmdd);
    const s = (r.season ?? 'all').toLowerCase();
    return s === 'all' || (currentSeason !== null && s === currentSeason);
  });
}

function parseWorldGreenFeeWindows(raw: string | null | undefined): GreenFeeDateWindow[] {
  if (!raw || raw === '[]') return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const out: GreenFeeDateWindow[] = [];
    for (const p of arr) {
      if (!p || typeof p !== 'object') continue;
      const obj = p as { category?: unknown; amount?: unknown; fromDate?: unknown; toDate?: unknown; season?: unknown };
      if (!GREEN_FEE_CATEGORIES.has(String(obj.category ?? '')) || !(Number(obj.amount) > 0)) continue;
      out.push({
        fromDate: typeof obj.fromDate === 'string' ? obj.fromDate : null,
        toDate: typeof obj.toDate === 'string' ? obj.toDate : null,
        season: typeof obj.season === 'string' ? obj.season : 'all',
      });
    }
    return out;
  } catch {
    return [];
  }
}

function parseNumberArrayJson(raw: string | null | undefined): number[] {
  if (!raw || raw === '[]') return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 12) : [];
  } catch {
    return [];
  }
}

export type MarketingZoneId = 'marbella' | 'costa-del-sol' | 'espagne' | 'monde';

export const MARBELLA_CENTER = { lat: 36.51, lon: -4.885 };
export const MARBELLA_RADIUS_KM = 35;
export const COSTA_DEL_SOL_BOX = { minLat: 36.15, maxLat: 36.9, minLon: -5.45, maxLon: -3.8 };

export const GREEN_FEE_CATEGORIES = new Set(['green_fee_18', 'green_fee_9', 'twilight']);

export function cleanNonEmpty(value: string | null | undefined): string | null {
  const s = value?.trim();
  return s ? s : null;
}

export function isContactableCourse(c: {
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  bookingUrl?: string | null;
}): boolean {
  return Boolean(
    cleanNonEmpty(c.phone) ||
      cleanNonEmpty(c.email) ||
      cleanNonEmpty(c.website) ||
      cleanNonEmpty(c.bookingUrl),
  );
}

/** True si un JSON `world_golfs.prices` contient au moins un green fee strictement positif. */
export function hasGreenFeeInJson(raw: string | null | undefined): boolean {
  if (!raw || raw === '[]') return false;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return false;
    return arr.some(
      (p) =>
        p &&
        typeof p === 'object' &&
        GREEN_FEE_CATEGORIES.has(String((p as { category?: unknown }).category ?? '')) &&
        Number((p as { amount?: unknown }).amount) > 0,
    );
  } catch {
    return false;
  }
}

/** True si un JSON `golfs.offers` contient au moins une offre avec un montant strictement positif. */
export function hasPricedOfferInJson(raw: string | null | undefined): boolean {
  if (!raw || raw === '[]') return false;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return false;
    return arr.some((o) => o && typeof o === 'object' && Number((o as { amount?: unknown }).amount) > 0);
  } catch {
    return false;
  }
}

export function zonesForCourse(
  country: string | null | undefined,
  lat: number | null | undefined,
  lon: number | null | undefined,
): MarketingZoneId[] {
  const c = String(country ?? '').trim().toUpperCase();
  if (c === 'ES') {
    const hasCoords = typeof lat === 'number' && Number.isFinite(lat) && typeof lon === 'number' && Number.isFinite(lon);
    if (hasCoords && haversineKm(MARBELLA_CENTER.lat, MARBELLA_CENTER.lon, lat, lon) <= MARBELLA_RADIUS_KM) {
      return ['marbella', 'costa-del-sol', 'espagne', 'monde'];
    }
    if (
      hasCoords &&
      lat >= COSTA_DEL_SOL_BOX.minLat &&
      lat <= COSTA_DEL_SOL_BOX.maxLat &&
      lon >= COSTA_DEL_SOL_BOX.minLon &&
      lon <= COSTA_DEL_SOL_BOX.maxLon
    ) {
      return ['costa-del-sol', 'espagne', 'monde'];
    }
    return ['espagne', 'monde'];
  }
  return ['monde'];
}

function normalizeCourseName(raw: string | null | undefined): string {
  return String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const NAME_STOP_WORDS = new Set([
  'golf', 'club', 'course', 'resort', 'country', 'real', 'de', 'del', 'da', 'do', 'du', 'des',
  'la', 'le', 'les', 'the', 'and', 'et', 'el', 'campo', 'campos', 'parcours', 'links', 'park',
  'parc', 'hotel', 'hotels', 'beach', 'marriott', 'championship', 'clubhouse', 'international',
]);

/** Qualificatifs distinctifs de sous-parcours d'un même complexe (ne doivent jamais être fusionnés entre eux). */
const COURSE_QUALIFIERS = [
  'old', 'new', 'north', 'south', 'east', 'west', 'blue', 'gold', 'emerald', 'red', 'white', 'green',
  'waterside', 'plantation', 'rolling hills', 'albatros', 'aigle', 'faldo', 'oconnor', 'pasha', 'sultan',
  'palms', 'pines', 'hybrid', 'par 3', 'executive', 'academy', 'i', 'ii', 'iii', 'iv',
];

function extractQualifiers(normalized: string): Set<string> {
  const padded = ` ${normalized} `;
  const out = new Set<string>();
  for (const q of COURSE_QUALIFIERS) {
    if (padded.includes(` ${q} `)) out.add(q);
  }
  return out;
}

function qualifiersConflict(a: string, b: string): boolean {
  const qa = extractQualifiers(a);
  const qb = extractQualifiers(b);
  if (qa.size === 0 || qb.size === 0) return false;
  for (const q of qa) if (qb.has(q)) return false;
  return true;
}

function coreTokens(normalized: string): string[] {
  return normalized.split(' ').filter((t) => t.length >= 3 && !NAME_STOP_WORDS.has(t));
}

function samePhysicalCourseName(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (qualifiersConflict(a, b)) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 8 && (a.startsWith(b) || b.startsWith(a))) return true;
  const ta = coreTokens(a);
  const tb = coreTokens(b);
  if (!ta.length || !tb.length) return false;
  const setA = new Set(ta);
  const setB = new Set(tb);
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter++;
  const minLen = Math.min(setA.size, setB.size);
  return inter >= minLen || (inter >= 2 && inter / minLen >= 0.6);
}

function urlHost(raw: string | null | undefined): string | null {
  const s = cleanNonEmpty(raw);
  if (!s) return null;
  try {
    return new URL(s).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

export interface WorldGolfMetricRow {
  id: string;
  name: string | null;
  lat: number;
  lon: number;
  country: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  bookingUrl: string | null;
  pricesJson: string | null;
}

export interface CuratedGolfMetricRow {
  id: string;
  name: string | null;
  lat: number | null;
  lon: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  bookingUrl: string | null;
  offersJson: string | null;
  priceReliability: string | null;
  hasGreenFeePrice: boolean;
  access?: string | null;
  highSeasonMonthsJson?: string | null;
  greenFeeRows?: GreenFeeDateWindow[];
}

export interface UnifiedGolfCourse {
  id: string;
  aliasIds: string[];
  name: string;
  lat: number | null;
  lon: number | null;
  country: string;
  zones: MarketingZoneId[];
  contactable: boolean;
  withWebsite: boolean;
  withBookingUrl: boolean;
  withDirectBooking: boolean;
  withLiveAvailability: boolean;
  withLiveGolfmanager: boolean;
  withPrice: boolean;
  isCurated: boolean;
  curatedWithPrice: boolean;
  verifiedByClub: boolean;
  isMembersOnly: boolean;
  /** Niveau d'affichage « prix fiables » (🟢 live, ⚪ official, 🔘 indicative, NA none, ou members) */
  priceTier: PriceReliabilityTier;
}

export interface GolfMetricsBucket {
  totalGolfs: number;
  contactable: number;
  withWebsite: number;
  withBookingUrl: number;
  withDirectBooking: number;
  withLiveAvailability: number;
  withPrice: number;
  curatedGolfs: number;
  curatedWithPrice: number;
  verifiedByClub: number;
}

export function emptyGolfMetricsBucket(): GolfMetricsBucket {
  return {
    totalGolfs: 0,
    contactable: 0,
    withWebsite: 0,
    withBookingUrl: 0,
    withDirectBooking: 0,
    withLiveAvailability: 0,
    withPrice: 0,
    curatedGolfs: 0,
    curatedWithPrice: 0,
    verifiedByClub: 0,
  };
}

export function addCourseToMetricsBucket(b: GolfMetricsBucket, c: UnifiedGolfCourse): void {
  b.totalGolfs += 1;
  if (c.contactable) b.contactable += 1;
  if (c.withWebsite) b.withWebsite += 1;
  if (c.withBookingUrl) b.withBookingUrl += 1;
  if (c.withDirectBooking) b.withDirectBooking += 1;
  if (c.withLiveAvailability) b.withLiveAvailability += 1;
  if (c.withPrice) b.withPrice += 1;
  if (c.isCurated) b.curatedGolfs += 1;
  if (c.curatedWithPrice) b.curatedWithPrice += 1;
  if (c.verifiedByClub) b.verifiedByClub += 1;
}

export interface UnifiedGolfCatalog {
  courses: UnifiedGolfCourse[];
  byId: Map<string, UnifiedGolfCourse>;
  sources: {
    worldDirectoryRows: number;
    curatedTableRows: number;
    curatedExactIdMatches: number;
    curatedSpatialMatches: number;
    curatedInternalDuplicatesMerged: number;
    curatedDistinctAdded: number;
  };
}

interface MutableEntry {
  id: string;
  aliasIds: string[];
  name: string;
  normName: string;
  lat: number | null;
  lon: number | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  worldBookingUrl: string | null;
  curatedBookingUrl: string | null;
  hasWorldGreenFee: boolean;
  worldGreenFeeRows: GreenFeeDateWindow[];
  curatedGreenFeeRows: GreenFeeDateWindow[];
  curatedHasGreenFee: boolean;
  curatedHasPricedOffer: boolean;
  curatedHighSeasonMonths: number[];
  isMembersOnly: boolean;
  isCurated: boolean;
  curatedWithPrice: boolean;
  verifiedByClub: boolean;
}

/** Repli géographique minimal pour les pays/territoires sans voisin `world_golfs` dans les 50 km. */
type CountryFallbackResolver = (lat: number, lon: number) => string | null;

const GRID_DEG = 0.5;
const gridKey = (lat: number, lon: number) => `${Math.floor(lat / GRID_DEG)},${Math.floor(lon / GRID_DEG)}`;

function nearbyFromGrid<T>(grid: Map<string, T[]>, lat: number, lon: number, cellRadius = 1): T[] {
  const cy = Math.floor(lat / GRID_DEG);
  const cx = Math.floor(lon / GRID_DEG);
  const out: T[] = [];
  for (let dy = -cellRadius; dy <= cellRadius; dy++) {
    for (let dx = -cellRadius; dx <= cellRadius; dx++) {
      const list = grid.get(`${cy + dy},${cx + dx}`);
      if (list) for (const item of list) out.push(item);
    }
  }
  return out;
}

/**
 * Construit le catalogue unifié et dédoublonné à partir des lignes brutes `world_golfs` et `golfs` (hors démo).
 * Fonction pure testable directement sans base de données.
 */
export function buildUnifiedGolfCatalogFromRows(
  worldRows: WorldGolfMetricRow[],
  curatedRows: CuratedGolfMetricRow[],
  fallbackCountry?: CountryFallbackResolver,
  asOfDate: Date = new Date(),
): UnifiedGolfCatalog {
  const entries: MutableEntry[] = [];
  const byId = new Map<string, MutableEntry>();
  const worldGrid = new Map<string, MutableEntry[]>();
  const curatedGrid = new Map<string, MutableEntry[]>();

  const pushToGrid = (grid: Map<string, MutableEntry[]>, e: MutableEntry) => {
    if (e.lat == null || e.lon == null || !Number.isFinite(e.lat) || !Number.isFinite(e.lon)) return;
    const k = gridKey(e.lat, e.lon);
    let arr = grid.get(k);
    if (!arr) {
      arr = [];
      grid.set(k, arr);
    }
    arr.push(e);
  };

  // Passe 1 : base répertoire mondial
  for (const w of worldRows) {
    const lat = Number(w.lat);
    const lon = Number(w.lon);
    const e: MutableEntry = {
      id: w.id,
      aliasIds: [],
      name: cleanNonEmpty(w.name) ?? w.id,
      normName: normalizeCourseName(w.name),
      lat: Number.isFinite(lat) ? lat : null,
      lon: Number.isFinite(lon) ? lon : null,
      country: cleanNonEmpty(w.country)?.toUpperCase() ?? null,
      phone: cleanNonEmpty(w.phone),
      email: cleanNonEmpty(w.email),
      website: cleanNonEmpty(w.website),
      worldBookingUrl: cleanNonEmpty(w.bookingUrl),
      curatedBookingUrl: null,
      hasWorldGreenFee: hasGreenFeeInJson(w.pricesJson),
      worldGreenFeeRows: parseWorldGreenFeeWindows(w.pricesJson),
      curatedGreenFeeRows: [],
      curatedHasGreenFee: false,
      curatedHasPricedOffer: false,
      curatedHighSeasonMonths: [],
      isMembersOnly: false,
      isCurated: false,
      curatedWithPrice: false,
      verifiedByClub: false,
    };
    entries.push(e);
    byId.set(e.id, e);
    pushToGrid(worldGrid, e);
  }

  const mergeCuratedInto = (target: MutableEntry, c: CuratedGolfMetricRow, isAlias: boolean) => {
    const cPhone = cleanNonEmpty(c.phone);
    const cEmail = cleanNonEmpty(c.email);
    const cWebsite = cleanNonEmpty(c.website);
    const cBooking = cleanNonEmpty(c.bookingUrl);
    const cHasOffer = hasPricedOfferInJson(c.offersJson);
    const cHasGreenFee = Boolean(c.hasGreenFeePrice) || Boolean(c.greenFeeRows?.length);
    const cHasPrice = cHasGreenFee || cHasOffer;
    const cVerified = c.priceReliability === 'verified';
    const cMembers = c.access === 'members';
    const cHighSeason = parseNumberArrayJson(c.highSeasonMonthsJson);
    const cRows = c.greenFeeRows ?? (c.hasGreenFeePrice ? [{ fromDate: null, toDate: null, season: 'all' }] : []);

    if (isAlias && c.id !== target.id) {
      target.aliasIds.push(c.id);
      byId.set(c.id, target);
    }
    // Sur une fusion de 2 fiches curatées (doublon interne), on préserve les champs les plus riches (ex. moteur temps réel)
    if (target.isCurated) {
      target.phone = target.phone ?? cPhone;
      target.email = target.email ?? cEmail;
      target.website = target.website ?? cWebsite;
      if (!target.curatedBookingUrl) target.curatedBookingUrl = cBooking;
      else if (cBooking && !isLiveBookingUrl(target.curatedBookingUrl) && isLiveBookingUrl(cBooking)) {
        target.curatedBookingUrl = cBooking;
      }
    } else {
      // Une fiche vérifiée enrichit/prime sur le répertoire mondial (sans écraser worldBookingUrl, utilisé en repli si la fiche n'a qu'une vitrine)
      target.phone = cPhone ?? target.phone;
      target.email = cEmail ?? target.email;
      target.website = cWebsite ?? target.website;
      target.curatedBookingUrl = cBooking;
    }
    if (cleanNonEmpty(c.name) && (!target.name || target.name === target.id)) {
      target.name = cleanNonEmpty(c.name)!;
      target.normName = normalizeCourseName(target.name);
    }
    target.isCurated = true;
    target.curatedWithPrice = target.curatedWithPrice || cHasPrice;
    target.curatedHasGreenFee = target.curatedHasGreenFee || cHasGreenFee;
    target.curatedHasPricedOffer = target.curatedHasPricedOffer || cHasOffer;
    if (cRows.length) target.curatedGreenFeeRows.push(...cRows);
    if (cHighSeason.length && !target.curatedHighSeasonMonths.length) target.curatedHighSeasonMonths = cHighSeason;
    target.isMembersOnly = target.isMembersOnly || cMembers;
    target.verifiedByClub = target.verifiedByClub || cVerified;
  };

  let curatedExactIdMatches = 0;
  let curatedSpatialMatches = 0;
  let curatedInternalDuplicatesMerged = 0;
  let curatedDistinctAdded = 0;

  const remainingCurated: CuratedGolfMetricRow[] = [];

  // Passe 2a : correspondance exacte par ID (`g.id = w.id`)
  for (const c of curatedRows) {
    const target = byId.get(c.id);
    if (target) {
      mergeCuratedInto(target, c, false);
      pushToGrid(curatedGrid, target);
      curatedExactIdMatches += 1;
    } else {
      remainingCurated.push(c);
    }
  }

  // Passe 2b : fiches curatées absentes par ID de `world_golfs` (ex. `curated-*`, doublons way/relation OSM, clubs manquants)
  for (const c of remainingCurated) {
    const lat = c.lat != null && Number.isFinite(Number(c.lat)) ? Number(c.lat) : null;
    const lon = c.lon != null && Number.isFinite(Number(c.lon)) ? Number(c.lon) : null;
    const cn = normalizeCourseName(c.name);
    const ch = urlHost(c.website);

    // 1. Vérifier d'abord s'il s'agit d'un doublon interne exact d'une fiche déjà curatée (ex. El Chaparral osm-w vs osm-r)
    let dupCurated: MutableEntry | null = null;
    if (lat != null && lon != null && cn) {
      let bestDist = Infinity;
      for (const existing of nearbyFromGrid(curatedGrid, lat, lon, 1)) {
        if (existing.lat == null || existing.lon == null) continue;
        const d = haversineKm(lat, lon, existing.lat, existing.lon);
        if (d > 1.5) continue;
        if (qualifiersConflict(cn, existing.normName)) continue;
        if (cn === existing.normName && d < bestDist) {
          bestDist = d;
          dupCurated = existing;
        }
      }
    }
    if (dupCurated) {
      mergeCuratedInto(dupCurated, c, true);
      curatedInternalDuplicatesMerged += 1;
      continue;
    }

    // 2. Chercher une correspondance 1-à-1 avec un parcours `world_golfs` non encore curaté
    let bestWorld: { entry: MutableEntry; score: number } | null = null;
    if (lat != null && lon != null) {
      for (const w of nearbyFromGrid(worldGrid, lat, lon, 1)) {
        if (w.isCurated) continue;
        if (w.lat == null || w.lon == null) continue;
        const d = haversineKm(lat, lon, w.lat, w.lon);
        if (d > 5) continue;
        if (qualifiersConflict(cn, w.normName)) continue;
        const nameSim = samePhysicalCourseName(cn, w.normName);
        const sameHost = ch != null && ch === urlHost(w.website);
        let score = 0;
        if (cn && cn === w.normName && d < 5) {
          score = 100 - d;
        } else if (nameSim && d < 2.0) {
          score = 80 - d;
        } else if (nameSim && sameHost && d < 5) {
          score = 75 - d;
        } else if (d <= 0.35 && sameHost) {
          score = 60 - d;
        }
        if (score > 0 && (!bestWorld || score > bestWorld.score)) {
          bestWorld = { entry: w, score };
        }
      }
    }

    if (bestWorld) {
      mergeCuratedInto(bestWorld.entry, c, true);
      pushToGrid(curatedGrid, bestWorld.entry);
      curatedSpatialMatches += 1;
      continue;
    }

    // 3. Parcours réellement absent de `world_golfs` : résoudre le pays ISO-2 de manière déterministe et l'ajouter au catalogue unifié
    let resolvedCountry: string | null = null;
    if (lat != null && lon != null) {
      let nearestDist = Infinity;
      let nearestCountry: string | null = null;
      for (const w of nearbyFromGrid(worldGrid, lat, lon, 2)) {
        if (!w.country || w.lat == null || w.lon == null) continue;
        const d = haversineKm(lat, lon, w.lat, w.lon);
        if (d < nearestDist) {
          nearestDist = d;
          nearestCountry = w.country;
        }
      }
      if (nearestCountry && nearestDist <= 50) {
        resolvedCountry = nearestCountry;
      } else if (fallbackCountry) {
        resolvedCountry = cleanNonEmpty(fallbackCountry(lat, lon))?.toUpperCase() ?? null;
      }
    }

    const added: MutableEntry = {
      id: c.id,
      aliasIds: [],
      name: cleanNonEmpty(c.name) ?? c.id,
      normName: cn,
      lat,
      lon,
      country: resolvedCountry,
      phone: cleanNonEmpty(c.phone),
      email: cleanNonEmpty(c.email),
      website: cleanNonEmpty(c.website),
      worldBookingUrl: null,
      curatedBookingUrl: cleanNonEmpty(c.bookingUrl),
      hasWorldGreenFee: false,
      worldGreenFeeRows: [],
      curatedGreenFeeRows: c.greenFeeRows ?? (c.hasGreenFeePrice ? [{ fromDate: null, toDate: null, season: 'all' }] : []),
      curatedHasGreenFee: Boolean(c.hasGreenFeePrice) || Boolean(c.greenFeeRows?.length),
      curatedHasPricedOffer: hasPricedOfferInJson(c.offersJson),
      curatedHighSeasonMonths: parseNumberArrayJson(c.highSeasonMonthsJson),
      isMembersOnly: c.access === 'members',
      isCurated: true,
      curatedWithPrice: Boolean(c.hasGreenFeePrice) || hasPricedOfferInJson(c.offersJson),
      verifiedByClub: c.priceReliability === 'verified',
    };
    entries.push(added);
    byId.set(added.id, added);
    pushToGrid(curatedGrid, added);
    curatedDistinctAdded += 1;
  }

  // Passe 3 : finalisation unique de tous les indicateurs par parcours (garantit tous les invariants d'inclusion)
  const courses: UnifiedGolfCourse[] = [];
  const finalById = new Map<string, UnifiedGolfCourse>();

  for (const e of entries) {
    const country = e.country ?? 'UNKNOWN';
    const withWebsite = Boolean(e.website);
    // Aligné sur server/services/golfs.ts : privilégie un vrai lien/moteur de réservation (fiche puis répertoire) plutôt qu'une page vitrine
    const directBookingUrl =
      (isLiveBookingUrl(e.curatedBookingUrl) ? e.curatedBookingUrl : null) ??
      (isLiveBookingUrl(e.worldBookingUrl) ? e.worldBookingUrl : null) ??
      realBookingUrl(e.curatedBookingUrl, e.website) ??
      realBookingUrl(e.worldBookingUrl, e.website) ??
      null;
    const effectiveBookingUrl = directBookingUrl ?? e.curatedBookingUrl ?? e.worldBookingUrl ?? null;
    const withBookingUrl = Boolean(effectiveBookingUrl);
    const withLiveAvailability = isLiveBookingUrl(effectiveBookingUrl);
    const withLiveGolfmanager = isLiveGolfmanagerUrl(effectiveBookingUrl);
    const withDirectBooking = withLiveAvailability || directBookingUrl !== null;
    const contactable = isContactableCourse({
      phone: e.phone,
      email: e.email,
      website: e.website,
      bookingUrl: effectiveBookingUrl,
    });
    const curatedWithPrice = e.isCurated && e.curatedWithPrice;
    const withPrice = curatedWithPrice || e.hasWorldGreenFee || withLiveAvailability;
    const verifiedByClub = e.isCurated && e.verifiedByClub;
    const officialGridRows = e.curatedGreenFeeRows.length ? e.curatedGreenFeeRows : e.worldGreenFeeRows;
    const hasOfficialForDate = hasOfficialGridCoveringDate(officialGridRows, e.curatedHighSeasonMonths, asOfDate);
    const hasAnyOfficialGrid = officialGridRows.length > 0 || e.curatedHasGreenFee || e.hasWorldGreenFee;
    const priceTier: PriceReliabilityTier = e.isMembersOnly
      ? 'members'
      : withLiveAvailability
        ? 'live'
        : hasOfficialForDate
          ? 'official'
          : hasAnyOfficialGrid || e.curatedHasPricedOffer
            ? 'indicative'
            : 'none';

    const course: UnifiedGolfCourse = {
      id: e.id,
      aliasIds: e.aliasIds,
      name: e.name,
      lat: e.lat,
      lon: e.lon,
      country,
      zones: zonesForCourse(country, e.lat, e.lon),
      contactable,
      withWebsite,
      withBookingUrl,
      withDirectBooking,
      withLiveAvailability,
      withLiveGolfmanager,
      withPrice,
      isCurated: e.isCurated,
      curatedWithPrice,
      verifiedByClub,
      isMembersOnly: e.isMembersOnly,
      priceTier,
    };
    courses.push(course);
    finalById.set(course.id, course);
    for (const alias of course.aliasIds) {
      finalById.set(alias, course);
    }
  }

  return {
    courses,
    byId: finalById,
    sources: {
      worldDirectoryRows: worldRows.length,
      curatedTableRows: curatedRows.length,
      curatedExactIdMatches,
      curatedSpatialMatches,
      curatedInternalDuplicatesMerged,
      curatedDistinctAdded,
    },
  };
}

/** Charge et construit le catalogue unifié en lecture seule (3 SELECT légers). */
export async function loadUnifiedGolfCatalog(
  fallbackCountry?: CountryFallbackResolver,
  asOfDate: Date = new Date(),
): Promise<UnifiedGolfCatalog> {
  const [worldRows, curatedRows, greenFeeRows] = await Promise.all([
    db.all<WorldGolfMetricRow>(
      `SELECT w.id, w.name, w.lat, w.lon, w.country,
              NULLIF(TRIM(COALESCE(w.phone, '')), '') AS phone,
              NULLIF(TRIM(COALESCE(w.email, '')), '') AS email,
              NULLIF(TRIM(COALESCE(w.website, '')), '') AS website,
              NULLIF(TRIM(COALESCE(w.booking_url, '')), '') AS "bookingUrl",
              CASE WHEN w.prices IS NOT NULL AND w.prices <> '' AND w.prices <> '[]' THEN w.prices ELSE NULL END AS "pricesJson"
       FROM world_golfs w`,
    ),
    db.all<CuratedGolfMetricRow>(
      `SELECT g.id, g.name, g.lat, g.lon,
              NULLIF(TRIM(COALESCE(g.phone, '')), '') AS phone,
              NULLIF(TRIM(COALESCE(g.email, '')), '') AS email,
              NULLIF(TRIM(COALESCE(g.website, '')), '') AS website,
              NULLIF(TRIM(COALESCE(g.booking_url, '')), '') AS "bookingUrl",
              CASE WHEN g.offers IS NOT NULL AND g.offers <> '' AND g.offers <> '[]' THEN g.offers ELSE NULL END AS "offersJson",
              g.price_reliability AS "priceReliability",
              g.access AS access,
              g.high_season_months AS "highSeasonMonthsJson",
              EXISTS (
                SELECT 1 FROM prices p
                WHERE p.golf_id = g.id
                  AND p.category IN ('green_fee_18', 'green_fee_9', 'twilight')
                  AND p.amount > 0
              ) AS "hasGreenFeePrice"
       FROM golfs g
       WHERE g.is_demo = 0`,
    ),
    db.all<{ golfId: string; fromDate: string | null; toDate: string | null; season: string | null }>(
      `SELECT golf_id AS "golfId", from_date AS "fromDate", to_date AS "toDate", season
       FROM prices
       WHERE category IN ('green_fee_18', 'green_fee_9', 'twilight')
         AND amount > 0`,
    ),
  ]);
  const rowsByGolf = new Map<string, GreenFeeDateWindow[]>();
  for (const r of greenFeeRows) {
    let arr = rowsByGolf.get(r.golfId);
    if (!arr) {
      arr = [];
      rowsByGolf.set(r.golfId, arr);
    }
    arr.push({ fromDate: r.fromDate, toDate: r.toDate, season: r.season });
  }
  const enrichedCurated = curatedRows.map((c) => ({
    ...c,
    greenFeeRows: rowsByGolf.get(c.id) ?? [],
  }));
  return buildUnifiedGolfCatalogFromRows(worldRows, enrichedCurated, fallbackCountry, asOfDate);
}
