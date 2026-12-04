import { isLiveBookingUrl } from '../../shared/engines.ts';
import type {
  CommunityPrice,
  GolfDetail,
  GolfEditable,
  GolfSummary,
  GolfsResponse,
  PriceRow,
  Rating,
  Review,
} from '../../shared/types.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { hasWorldGolfs, worldGolfById, worldGolfsInBox } from '../db/worldGolfs.ts';
import { cacheSet } from '../lib/cache.ts';
import { haversineKm, round } from '../lib/geo.ts';
import { toLatinName } from '../lib/latin.ts';
import { isDoubtfulGreenFeeLabel, isSpamText } from '../lib/greenFeeLabel.ts';
import { isPlausiblePrice } from '../lib/priceBounds.ts';
import { googleGolfsAround, hasLatin, matchGooglePlace, type GoogleGolfPlace } from './googlePlaces.ts';
import { golfById, golfsAround, isNonGolfVenue, parseOsmId, type OsmGolf } from './osm.ts';
import { latestCommunityPrices } from './paidPrices.ts';
import { extractFromSite, type PriceFinding } from './siteExtract.ts';

interface AutoSiteCache {
  prices: PriceRow[];
  holes: number | null;
  openingHours: string | null;
  phone: string | null;
  email: string | null;
  pricingUrl: string | null;
  bookingUrl: string | null;
  scannedAt: string;
}

/** Doublons OSM (anciens noms), parcours fermés ou clubs strictement membres uniquement. */
const EXCLUDED_OSM_IDS = new Set([
  'osm-w291682603', // Alcadeisa Links (doublon OSM de La Hacienda Links Golf Resort)
  'osm-r3873410', // Alcaidesa Links Golf Resort (doublon OSM de La Hacienda Links Golf Resort)
  'osm-w244158078', // La Zagaleta Country Club — Old Course (membres uniquement)
  'osm-w1562550930', // La Zagaleta — New Course (membres uniquement)
  'osm-w1205046325', // Westin Abu Dhabi Golf Course (doublon OSM de Abu Dhabi Golf Club)
  'osm-w10711280', // نادي ميدان للجولف ذا تراك (doublon arabe de The Track, Meydan Golf)
  'osm-w359502813', // Majlis Course (doublon OSM de Emirates Golf Club)
  'osm-w201577705', // Al Badia Golf Club (fermé définitivement en 2017)
  'osm-r7411023', // Legends Golf Course (projet abandonné / non exploité)
  'osm-n2144984984', // Sharjah Wanderers Golf Club (parcours fermé)
  'osm-w98642883', // Hyatt Golf Park (fermé pour rénovation 2026–2027)
  'osm-n10673293408', // Golf Indoor Broye (simulateur indoor)
  'osm-w392182101', // Hippodrome Golf Club (doublon / zone adjacente de Divonne)
  'osm-w482619986', // Polygone OSM générique nommé "Golf" (78 km de Genève)
  'osm-w275854809', // Parcours Brunehaut (sous-parcours de Golf Club Enghien)
  'osm-w32237231', // Parcours Arenberg (sous-parcours de Golf Club Enghien)
]);

const AUTO_EXTRACT_TTL_MS = 14 * 24 * 3600_000;
const AUTO_EXTRACT_ERROR_TTL_MS = 3 * 24 * 3600_000;
// v2 : tarifs junior / étudiants / seniors exclus ; v3 : location de matériel, disc golf, 2e tour, pages piratées exclus
// (les anciens relevés en cache sont ignorés et refaits)
export const AUTO_KEY_PREFIX = 'site_auto:v3:';
const autoKey = (id: string) => `${AUTO_KEY_PREFIX}${id}`;

export function selectAutoPrices(findings: PriceFinding[]): PriceRow[] {
  // Page piratée (casino…) : aucun prix de ce site
  if (findings.some((f) => isSpamText(`${f.label} ${f.context}`))) return [];
  const buckets = new Map<string, PriceRow>();
  for (const f of findings) {
    if (!f.suggested) continue;
    if (isDoubtfulGreenFeeLabel(f.label)) continue;
    if (f.category !== 'green_fee_18' && f.category !== 'green_fee_9' && f.category !== 'twilight') continue;
    if (!isPlausiblePrice(f.amount, f.currency, f.category)) continue;
    const key = `${f.category}|${f.dayType}|${f.season}`;
    const existing = buckets.get(key);
    if (!existing || f.amount < existing.amount) {
      buckets.set(key, {
        category: f.category,
        season: f.season,
        dayType: f.dayType,
        amount: Math.round(f.amount),
        currency: f.currency,
        note: 'Extrait automatiquement du site officiel',
        fromTime: null,
        toTime: null,
        fromDate: null,
        toDate: null,
      });
    }
  }
  return [...buckets.values()].slice(0, 4);
}

async function cachedAutoByIds(ids: string[]): Promise<Map<string, AutoSiteCache>> {
  const map = new Map<string, AutoSiteCache>();
  if (!ids.length) return map;
  const keys = ids.map(autoKey);
  const rows = await db.all<{ key: string; value: string }>(
    `SELECT key, value FROM api_cache WHERE key IN (${inList(keys)}) AND expires_at > ?`,
    ...keys,
    Date.now(),
  );
  for (const r of rows) {
    try {
      map.set(r.key.slice(AUTO_KEY_PREFIX.length), JSON.parse(r.value) as AutoSiteCache);
    } catch {
      /* ignore corrupt cache */
    }
  }
  return map;
}

const autoInflight = new Map<string, Promise<AutoSiteCache>>();

/** Vrai si le club a déjà un moteur temps réel (Golfmanager, TeeItUp, BRS Golf). */
const isLiveGolfmanagerUrl = isLiveBookingUrl;

async function autoExtractOne(id: string, website: string, budgetMs: number): Promise<AutoSiteCache> {
  const existing = autoInflight.get(id);
  if (existing) return existing;
  const p = (async (): Promise<AutoSiteCache> => {
    const empty = (): AutoSiteCache => ({
      prices: [],
      holes: null,
      openingHours: null,
      phone: null,
      email: null,
      pricingUrl: null,
      bookingUrl: null,
      scannedAt: new Date().toISOString(),
    });
    try {
      const ex = await Promise.race([
        extractFromSite(website, Math.max(1200, budgetMs - 300)),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), budgetMs)),
      ]);
      const entry: AutoSiteCache = {
        prices: selectAutoPrices(ex.prices),
        holes: ex.holes,
        openingHours: ex.openingHours,
        phone: ex.phones[0] ?? null,
        email: ex.emails[0] ?? null,
        pricingUrl: ex.pricingUrl,
        bookingUrl: ex.bookingUrl,
        scannedAt: ex.scannedAt,
      };
      await cacheSet(autoKey(id), entry, AUTO_EXTRACT_TTL_MS);
      return entry;
    } catch {
      const e = empty();
      await cacheSet(autoKey(id), e, AUTO_EXTRACT_ERROR_TTL_MS).catch(() => {});
      return e;
    }
  })().finally(() => autoInflight.delete(id));
  autoInflight.set(id, p);
  return p;
}

function applyGooglePlace<T extends GolfSummary>(g: T, place: GoogleGolfPlace | null): T {
  if (!place) return g;
  return {
    ...g,
    name: !hasLatin(g.name) && hasLatin(place.name) ? place.name : g.name,
    rating: g.rating ?? (place.rating != null ? { average: place.rating, count: place.ratingCount, source: 'Google' } : null),
    website: g.website ?? place.website,
    phone: g.phone ?? place.phone,
    address: g.address ?? place.address,
    openingHours: g.openingHours ?? place.openingHours,
  };
}

function applyAutoExtract<T extends GolfSummary>(g: T, auto: AutoSiteCache | undefined): T {
  if (!auto) return g;
  const hasPrices = g.prices.length > 0;
  const prices = hasPrices ? g.prices : auto.prices;
  return {
    ...g,
    holes: g.holes ?? auto.holes ?? null,
    prices,
    priceReliability: hasPrices ? g.priceReliability : auto.prices.length ? 'indicative' : g.priceReliability,
    priceUpdatedAt: g.priceUpdatedAt ?? (auto.prices.length ? auto.scannedAt.slice(0, 10) : null),
    bookingUrl: g.bookingUrl ?? auto.bookingUrl,
    pricingUrl: g.pricingUrl ?? auto.pricingUrl,
    openingHours: g.openingHours ?? auto.openingHours,
    phone: g.phone ?? auto.phone,
  };
}

interface GolfRow {
  id: string;
  name: string | null;
  lat: number | null;
  lon: number | null;
  is_demo: number;
  holes: number | null;
  par: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  booking_url: string | null;
  pricing_url: string | null;
  address: string | null;
  opening_hours: string | null;
  description: string;
  photos: string;
  courses: string;
  services: string;
  price_reliability: string;
  price_updated_at: string | null;
  high_season_months: string;
  offers?: string;
  web_rating?: number | null;
  web_rating_source?: string | null;
  access?: string | null;
  access_source?: string | null;
}

interface PriceDbRow {
  golf_id: string;
  category: string;
  season: string;
  day_type: string;
  amount: number;
  currency: string;
  note: string | null;
  from_time: string | null;
  to_time: string | null;
  from_date: string | null;
  to_date: string | null;
}

const json = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

const inList = (ids: string[]) => ids.map(() => '?').join(',');

async function rowsByIds(ids: string[]): Promise<Map<string, GolfRow>> {
  if (!ids.length) return new Map();
  const rows = await db.all<GolfRow>(`SELECT * FROM golfs WHERE id IN (${inList(ids)})`, ...ids);
  return new Map(rows.map((r) => [r.id, r]));
}

async function pricesByIds(ids: string[]): Promise<Map<string, PriceRow[]>> {
  const map = new Map<string, PriceRow[]>();
  if (!ids.length) return map;
  const rows = await db.all<PriceDbRow>(`SELECT * FROM prices WHERE golf_id IN (${inList(ids)}) ORDER BY id`, ...ids);
  for (const r of rows) {
    const list = map.get(r.golf_id) ?? [];
    list.push({
      category: r.category as PriceRow['category'],
      season: r.season as PriceRow['season'],
      dayType: r.day_type as PriceRow['dayType'],
      amount: Number(r.amount),
      currency: r.currency as PriceRow['currency'],
      note: r.note,
      fromTime: r.from_time,
      toTime: r.to_time,
      fromDate: r.from_date,
      toDate: r.to_date,
    });
    map.set(r.golf_id, list);
  }
  return map;
}

async function ratingsByIds(ids: string[]): Promise<Map<string, Rating>> {
  const map = new Map<string, Rating>();
  if (!ids.length) return map;
  const rows = await db.all<{ golf_id: string; avg: number; n: number }>(
    `SELECT golf_id, AVG(rating)::float AS avg, COUNT(*)::int AS n FROM reviews WHERE golf_id IN (${inList(ids)}) AND hidden_at IS NULL ${
      config.showDemo ? '' : 'AND is_demo = 0'
    } GROUP BY golf_id`,
    ...ids,
  );
  for (const r of rows) map.set(r.golf_id, { average: round(r.avg, 1), count: r.n });
  return map;
}

/** Les champs saisis dans la base locale l'emportent sur ceux d'OpenStreetMap. */
function merge(
  osm: OsmGolf | null,
  row: GolfRow | undefined,
  prices: PriceRow[],
  rating: Rating | null,
  communityPrice: CommunityPrice | null = null,
): GolfSummary {
  const pick = <T>(a: T | null | undefined, b: T | null | undefined) => (a ?? b ?? null) as T | null;
  const photos = json<string[]>(row?.photos, []);
  const mergedPrices = prices.length ? prices : (osm?.prices ?? []);
  return {
    id: row?.id ?? osm!.id,
    name: pick(row?.name, osm?.name) ?? '',
    lat: pick(row?.lat, osm?.lat)!,
    lon: pick(row?.lon, osm?.lon)!,
    holes: pick(row?.holes, osm?.holes),
    par: pick(row?.par, osm?.par),
    photo: photos[0] ?? osm?.photo ?? null,
    phone: pick(row?.phone, osm?.phone),
    email: pick(row?.email, osm?.email),
    website: pick(row?.website, osm?.website),
    bookingUrl: row?.booking_url ?? osm?.bookingUrl ?? null,
    pricingUrl: row?.pricing_url ?? osm?.pricingUrl ?? null,
    address: pick(row?.address, osm?.address),
    openingHours: pick(row?.opening_hours, osm?.openingHours),
    rating: rating ?? (row?.web_rating != null ? { average: round(row.web_rating, 1), count: 0, source: row.web_rating_source ?? 'Web' } : null),
    prices: mergedPrices,
    priceReliability: mergedPrices.length ? ((row?.price_reliability as GolfSummary['priceReliability']) ?? 'indicative') : 'unknown',
    priceUpdatedAt: row?.price_updated_at ?? osm?.priceUpdatedAt ?? null,
    highSeasonMonths: json<number[]>(row?.high_season_months, []),
    offers: json(row?.offers, []),
    services: json(row?.services, {}),
    isDemo: !!row?.is_demo,
    curated: !!row,
    access: row?.access === 'members' ? 'members' : null,
    accessSource: row?.access === 'members' ? (row.access_source ?? null) : null,
    communityPrice,
  };
}

export async function searchGolfs(lat: number, lon: number, radiusKm: number): Promise<GolfsResponse> {
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));

  let osm: OsmGolf[] = [];
  let stale = false;
  let osmUnavailable = false;
  if (await hasWorldGolfs()) {
    // Répertoire mondial déjà en base Postgres (~38 000 parcours · 198 pays) : lecture instantanée sans appel Overpass
    osm = await worldGolfsInBox(lat - dLat, lat + dLat, lon - dLon, lon + dLon);
  } else {
    try {
      const res = await golfsAround(lat, lon, radiusKm);
      osm = res.value;
      stale = res.stale;
    } catch {
      osmUnavailable = true;
    }
  }

  osm = osm.filter((g) => haversineKm(lat, lon, g.lat, g.lon) <= radiusKm);
  // Les polygones OSM sans nom situés à moins de 2 km d'un golf nommé sont généralement des
  // morceaux de ce même golf (trous, practice) : on les écarte pour éviter les doublons.
  // Un golf sans nom, sans site ni téléphone n'est pas exploitable (on ne peut ni l'identifier ni réserver)
  const named = osm.filter((g) => g.name);
  osm = osm.filter((g) => g.name || ((g.website || g.phone) && !named.some((n) => haversineKm(n.lat, n.lon, g.lat, g.lon) < 2)));
  // Un même golf peut être décrit par plusieurs objets OSM (contour + point) : même nom à moins de 1,5 km
  // → on garde l'objet le plus renseigné
  const richness = (g: OsmGolf) => [g.website, g.phone, g.openingHours, g.holes, g.par, g.address, g.photo].filter((v) => v != null).length;
  const norm = (n: string | null) => (n ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  // Footgolfs, minigolfs, pitch & putt, doublons et clubs 100 % membres uniquement
  osm = osm.filter((g) => !EXCLUDED_OSM_IDS.has(g.id) && !isNonGolfVenue({}, g.name));
  // Même nom, ou un nom qui prolonge l'autre (« … Golf Club » / « … Golf Clubhouse »), à moins de 1,5 km
  // → on garde l'objet le plus renseigné
  const sameGolf = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 8 && (a.startsWith(b) || b.startsWith(a)));
  const kept: OsmGolf[] = [];
  for (const g of [...osm].sort((a, b) => richness(b) - richness(a))) {
    if (g.name && kept.some((k) => k.name && sameGolf(norm(k.name), norm(g.name)) && haversineKm(k.lat, k.lon, g.lat, g.lon) < 1.5)) continue;
    kept.push(g);
  }
  // Parcours internes d'un complexe (« Course A », « Campo Europa », « Par 3 Course »…) sans site ni téléphone :
  // ils sont présentés par le golf principal voisin
  const generic = (n: string) => /^(course|campo|par 3|parcours|recorrido|pitch)\b/i.test(n) || !/golf|club|country|resort|links/i.test(n);
  osm = kept.filter(
    (g) => !(g.name && !g.website && !g.phone && generic(g.name) && kept.some((k) => k !== g && k.website && haversineKm(k.lat, k.lon, g.lat, g.lon) < 3)),
  );

  // Golfs saisis manuellement (démo ou fiches vérifiées) dans la zone : recherche par boîte englobante
  const manual = (
    await db.all<GolfRow>(
      `SELECT * FROM golfs WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ${config.showDemo ? '' : 'AND is_demo = 0'}`,
      lat - dLat,
      lat + dLat,
      lon - dLon,
      lon + dLon,
    )
  )
    // Golfs OSM relevés (fiches vérifiées) : déjà présents si OpenStreetMap a répondu, sinon ajoutés depuis la base
    .filter((r) => !osm.some((g) => g.id === r.id))
    .filter((r) => haversineKm(lat, lon, r.lat!, r.lon!) <= radiusKm);

  const ids = [...osm.map((g) => g.id), ...manual.map((r) => r.id)];
  const [rows, prices, ratings, autoMap, communityMap, gPlaces] = await Promise.all([
    rowsByIds(osm.map((g) => g.id)),
    pricesByIds(ids),
    ratingsByIds(ids),
    cachedAutoByIds(ids),
    latestCommunityPrices(ids),
    googleGolfsAround(lat, lon, radiusKm),
  ]);
  for (const m of manual) rows.set(m.id, m);

  let golfs = [
    ...osm.map((g) => merge(g, rows.get(g.id), prices.get(g.id) ?? [], ratings.get(g.id) ?? null, communityMap.get(g.id) ?? null)),
    ...manual.map((r) => merge(null, r, prices.get(r.id) ?? [], ratings.get(r.id) ?? null, communityMap.get(r.id) ?? null)),
  ]
    .map((g) => applyGooglePlace(g, matchGooglePlace(g, gPlaces)))
    // Dernier recours : nom toujours en caractères latins (après le nom anglais d'OSM et celui de Google)
    .map((g) => (g.name ? { ...g, name: toLatinName(g.name) } : g))
    .map((g) => ({ ...g, distanceKm: round(haversineKm(lat, lon, g.lat, g.lon), 1) }))
    .sort((a, b) => a.distanceKm - b.distanceKm);

  // Dédoublonnage (même parcours présent deux fois dans OSM, ou noms devenus identiques après traduction Google) :
  // on garde la fiche la plus complète et on réunit les offres de réservation des deux pour ne perdre aucun prix
  {
    const richness = (g: GolfSummary) => g.offers.filter((o) => o.amount != null).length * 3 + g.prices.length + g.offers.length + (g.bookingUrl ? 2 : 0);
    const offerKey = (o: GolfSummary['offers'][number]) => `${o.platform}|${o.ref ?? ''}`;
    const deduped: typeof golfs = [];
    for (const g of golfs) {
      // Même nom à moins de 1,5 km, ou jusqu'à 5 km quand le site officiel ou le téléphone est identique
      // (ex. fiche vérifiée placée au club-house et contour OSM centré sur le parcours)
      const host = (u: string | null | undefined) => {
        try {
          return u ? new URL(u).hostname.replace(/^www\./, '') : null;
        } catch {
          return null;
        }
      };
      const digits = (p: string | null | undefined) => (p ? p.replace(/\D/g, '').slice(-9) : null);
      const sameContact = (a: GolfSummary, b: GolfSummary) =>
        (host(a.website) != null && host(a.website) === host(b.website)) || (digits(a.phone) != null && digits(a.phone)!.length >= 8 && digits(a.phone) === digits(b.phone));
      const i = g.name
        ? deduped.findIndex((k) => {
            if (!k.name || !sameGolf(norm(k.name), norm(g.name))) return false;
            const d = haversineKm(k.lat, k.lon, g.lat, g.lon);
            const exactName = norm(k.name) === norm(g.name) && norm(g.name).length >= 8;
            return d < 1.5 || (d < 5 && (exactName || sameContact(k, g)));
          })
        : -1;
      if (i < 0) {
        deduped.push(g);
        continue;
      }
      const k = deduped[i];
      const [keep, other] = richness(g) > richness(k) ? [g, k] : [k, g];
      const seen = new Set(keep.offers.map(offerKey));
      deduped[i] = {
        ...keep,
        // Liens et contacts de l'autre fiche conservés s'ils manquent (ex. moteur de réservation connu sur un seul des deux)
        bookingUrl: keep.bookingUrl ?? other.bookingUrl,
        pricingUrl: keep.pricingUrl ?? other.pricingUrl,
        website: keep.website ?? other.website,
        phone: keep.phone ?? other.phone,
        email: keep.email ?? other.email,
        address: keep.address ?? other.address,
        holes: keep.holes ?? other.holes,
        communityPrice: keep.communityPrice ?? other.communityPrice ?? null,
        distanceKm: Math.min(keep.distanceKm, other.distanceKm),
        offers: [...keep.offers, ...other.offers.filter((o) => !seen.has(offerKey(o)))],
      };
    }
    golfs = deduped;
  }

  // Enrichissement automatique en cache (14 j) sur les sites officiels des parcours sans tarif ni moteur temps réel.
  // Les clubs privés, ceux déjà tarifés (grille ou offre) et ceux reliés en temps réel (Golfmanager) ne sont jamais rescrapés.
  // Chaque site expire en 2,4 s avec mise en cache négative garantie avant la fin de la fonction serverless.
  if (config.databasePath !== ':memory:') {
    const candidates = golfs
      .filter((g) => {
        if (!g.website || autoMap.has(g.id) || g.access === 'members') return false;
        if (isLiveGolfmanagerUrl(g.bookingUrl)) return false;
        const hasPrice = g.prices.length > 0 || g.offers.some((o) => o.amount != null);
        return !hasPrice || !g.bookingUrl;
      })
      .slice(0, 5);
    if (candidates.length) {
      await Promise.race([
        Promise.all(
          candidates.map(async (g) => {
            const entry = await autoExtractOne(g.id, g.website!, 2400);
            autoMap.set(g.id, entry);
          }),
        ),
        new Promise((r) => setTimeout(r, 2800)),
      ]);
    }
  }
  golfs = golfs.map((g) => applyAutoExtract(g, autoMap.get(g.id)));

  return { golfs, stale, osmUnavailable };
}

export async function getReviews(id: string): Promise<Review[]> {
  return db.all<Review>(
    `SELECT id, author, rating, comment, created_at AS "createdAt" FROM reviews WHERE golf_id = ? AND hidden_at IS NULL ${
      config.showDemo ? '' : 'AND is_demo = 0'
    } ORDER BY created_at DESC LIMIT 100`,
    id,
  );
}

export async function getGolf(id: string): Promise<GolfDetail | null> {
  const row = (await rowsByIds([id])).get(id);
  if (row?.is_demo && !config.showDemo) return null;
  let osm: OsmGolf | null = null;
  if (parseOsmId(id)) {
    osm = await worldGolfById(id);
    if (!osm) {
      try {
        osm = await golfById(id);
      } catch (err) {
        if (!row) throw err;
      }
    }
  }
  if (!osm && (!row || row.lat == null)) return null;
  const [prices, ratings, reviews, autoMap, communityMap] = await Promise.all([
    pricesByIds([id]),
    ratingsByIds([id]),
    getReviews(id),
    cachedAutoByIds([id]),
    latestCommunityPrices([id]),
  ]);
  let base = merge(osm, row, prices.get(id) ?? [], ratings.get(id) ?? null, communityMap.get(id) ?? null);
  const gPlaces = await googleGolfsAround(base.lat, base.lon, 25);
  base = applyGooglePlace(base, matchGooglePlace(base, gPlaces));
  if (base.name) base = { ...base, name: toLatinName(base.name) };
  let auto = autoMap.get(id);
  if (!auto && config.databasePath !== ':memory:' && base.website && base.prices.length === 0) {
    auto = await Promise.race([
      autoExtractOne(id, base.website, 3200),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 3500)),
    ]);
  }
  base = applyAutoExtract(base, auto);
  const photos = json<string[]>(row?.photos, []);
  const description = json<GolfDetail['description']>(row?.description, {});
  if (!description.fr && !description.en && !description.es && osm?.description) description.fr = osm.description;
  return {
    ...base,
    description,
    photos: photos.length ? photos : osm?.photo ? [osm.photo] : [],
    courses: json(row?.courses, []),
    email: row?.email ?? osm?.email ?? auto?.email ?? null,
    reviews,
    osmUrl: osm?.osmUrl ?? null,
  };
}

// ───────── Administration ─────────

export async function listCurated() {
  return db.all(
    `SELECT g.id, g.name, g.is_demo AS "isDemo", g.price_reliability AS "priceReliability", g.updated_at AS "updatedAt",
            (SELECT COUNT(*)::int FROM prices p WHERE p.golf_id = g.id) AS "priceCount"
     FROM golfs g ORDER BY g.updated_at DESC`,
  );
}

const EMPTY_EDITABLE = (id: string): GolfEditable => ({
  id,
  name: null,
  lat: null,
  lon: null,
  isDemo: false,
  holes: null,
  par: null,
  phone: null,
  email: null,
  website: null,
  bookingUrl: null,
  pricingUrl: null,
  address: null,
  openingHours: null,
  description: {},
  photos: [],
  courses: [],
  services: {},
  priceReliability: 'indicative',
  priceUpdatedAt: null,
  highSeasonMonths: [],
  offers: [],
  prices: [],
  webRating: null,
  webRatingSource: null,
  access: null,
  accessSource: null,
});

/** Fiche enregistrée en base uniquement (sans appel à OpenStreetMap), ou null. */
export async function getStoredEditable(id: string): Promise<GolfEditable | null> {
  const row = (await rowsByIds([id])).get(id);
  if (!row) return null;
  const prices = (await pricesByIds([id])).get(id) ?? [];
  return {
    id,
    name: row.name,
    lat: row.lat,
    lon: row.lon,
    isDemo: !!row.is_demo,
    holes: row.holes,
    par: row.par,
    phone: row.phone,
    email: row.email,
    website: row.website,
    bookingUrl: row.booking_url,
    pricingUrl: row.pricing_url,
    address: row.address,
    openingHours: row.opening_hours,
    description: json(row.description, {}),
    photos: json(row.photos, []),
    courses: json(row.courses, []),
    services: json(row.services, {}),
    priceReliability: row.price_reliability as GolfEditable['priceReliability'],
    priceUpdatedAt: row.price_updated_at,
    highSeasonMonths: json(row.high_season_months, []),
    offers: json(row.offers, []),
    prices,
    webRating: row.web_rating ?? null,
    webRatingSource: row.web_rating_source ?? null,
    access: row.access === 'members' ? 'members' : null,
    accessSource: row.access_source ?? null,
  };
}

/** Données éditables : la ligne locale si elle existe, sinon un brouillon pré-rempli depuis OSM. */
export async function getEditable(id: string): Promise<{ golf: GolfEditable; osm: OsmGolf | null } | null> {
  const row = (await rowsByIds([id])).get(id);
  let osm: OsmGolf | null = null;
  if (parseOsmId(id)) osm = await golfById(id).catch(() => null);
  if (!row && !osm) return null;
  const prices = (await pricesByIds([id])).get(id) ?? [];
  const golf: GolfEditable = row
    ? {
        id,
        name: row.name,
        lat: row.lat,
        lon: row.lon,
        isDemo: !!row.is_demo,
        holes: row.holes,
        par: row.par,
        phone: row.phone,
        email: row.email,
        website: row.website,
        bookingUrl: row.booking_url,
        pricingUrl: row.pricing_url,
        address: row.address,
        openingHours: row.opening_hours,
        description: json(row.description, {}),
        photos: json(row.photos, []),
        courses: json(row.courses, []),
        services: json(row.services, {}),
        priceReliability: row.price_reliability as GolfEditable['priceReliability'],
        priceUpdatedAt: row.price_updated_at,
        highSeasonMonths: json(row.high_season_months, []),
        offers: json(row.offers, []),
        prices,
        webRating: row.web_rating ?? null,
        webRatingSource: row.web_rating_source ?? null,
        access: row.access === 'members' ? 'members' : null,
        accessSource: row.access_source ?? null,
      }
    : EMPTY_EDITABLE(id);
  return { golf, osm };
}

export async function saveGolf(g: GolfEditable) {
  const nul = <T>(v: T | '' | undefined) => (v === '' || v === undefined ? null : v);
  await db.tx(async () => {
    await db.run(
      `INSERT INTO golfs (id, name, lat, lon, is_demo, holes, par, phone, email, website, booking_url, pricing_url, address,
         opening_hours, description, photos, courses, services, price_reliability, price_updated_at, high_season_months, offers, web_rating, web_rating_source, access, access_source, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, now())
       ON CONFLICT (id) DO UPDATE SET name=excluded.name, lat=excluded.lat, lon=excluded.lon, is_demo=excluded.is_demo,
         holes=excluded.holes, par=excluded.par, phone=excluded.phone, email=excluded.email, website=excluded.website,
         booking_url=excluded.booking_url, pricing_url=excluded.pricing_url, address=excluded.address,
         opening_hours=excluded.opening_hours, description=excluded.description, photos=excluded.photos,
         courses=excluded.courses, services=excluded.services, price_reliability=excluded.price_reliability,
         price_updated_at=excluded.price_updated_at, high_season_months=excluded.high_season_months, offers=excluded.offers,
         web_rating=excluded.web_rating, web_rating_source=excluded.web_rating_source,
         access=excluded.access, access_source=excluded.access_source, updated_at=now()`,
      g.id,
      nul(g.name),
      nul(g.lat),
      nul(g.lon),
      g.isDemo ? 1 : 0,
      nul(g.holes),
      nul(g.par),
      nul(g.phone),
      nul(g.email),
      nul(g.website),
      nul(g.bookingUrl),
      nul(g.pricingUrl),
      nul(g.address),
      nul(g.openingHours),
      JSON.stringify(g.description ?? {}),
      JSON.stringify(g.photos ?? []),
      JSON.stringify(g.courses ?? []),
      JSON.stringify(g.services ?? {}),
      g.priceReliability,
      nul(g.priceUpdatedAt),
      JSON.stringify(g.highSeasonMonths ?? []),
      JSON.stringify(g.offers ?? []),
      nul(g.webRating),
      nul(g.webRatingSource),
      g.access === 'members' ? 'members' : null,
      g.access === 'members' ? nul(g.accessSource) : null,
    );
    await db.run('DELETE FROM prices WHERE golf_id = ?', g.id);
    for (const p of g.prices ?? [])
      await db.run(
        'INSERT INTO prices (golf_id, category, season, day_type, amount, currency, note, from_time, to_time, from_date, to_date) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        g.id,
        p.category,
        p.season,
        p.dayType,
        p.amount,
        p.currency,
        p.note ?? null,
        p.fromTime ?? null,
        p.toTime ?? null,
        p.fromDate ?? null,
        p.toDate ?? null,
      );
  });
}

export async function deleteGolf(id: string) {
  await db.run('DELETE FROM golfs WHERE id = ?', id);
}

export async function addReview(golfId: string, author: string, rating: number, comment: string) {
  const r = await db.get<{ id: number }>('INSERT INTO reviews (golf_id, author, rating, comment) VALUES (?,?,?,?) RETURNING id', golfId, author, rating, comment);
  return r!.id;
}

export async function deleteReview(id: number) {
  await db.run('DELETE FROM reviews WHERE id = ?', id);
}
