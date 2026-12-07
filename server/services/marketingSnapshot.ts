/**
 * Export marketing agrégé et strictement anonyme (lecture seule : uniquement des SELECT).
 * Destiné à ChatGPT (Codex) via `GET /api/admin/marketing-snapshot` (jeton dédié `MARKETING_READ_TOKEN`).
 *
 * Règle RGPD / sécurité : aucune donnée personnelle ne doit jamais apparaître dans cet export
 * (pas d'e-mail, nom, IP, identifiant d'appareil, identifiant de session, identifiant utilisateur,
 * jeton, téléphone ni contenu libre de message/avis/recherche).
 */
import { db } from '../db/index.ts';
import { haversineKm } from '../lib/geo.ts';

export type MarketingZoneId = 'marbella' | 'costa-del-sol' | 'espagne' | 'monde';

const MARBELLA_CENTER = { lat: 36.51, lon: -4.885 };
const MARBELLA_RADIUS_KM = 35;
const COSTA_DEL_SOL_BOX = { minLat: 36.15, maxLat: 36.9, minLon: -5.45, maxLon: -3.8 };

export const MARKETING_ZONES: { id: MarketingZoneId; label: string; scope: string }[] = [
  { id: 'marbella', label: 'Marbella', scope: 'ES · rayon 35 km autour de Marbella (36.51, -4.885)' },
  { id: 'costa-del-sol', label: 'Costa del Sol', scope: 'ES · rectangle 36.15..36.90 N, -5.45..-3.80 E (Sotogrande à Vélez-Málaga)' },
  { id: 'espagne', label: 'Espagne', scope: 'ES · Espagne entière' },
  { id: 'monde', label: 'Monde', scope: 'Tous les pays' },
];

export function normalizeGeoText(raw: string | null | undefined): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const MARBELLA_CITIES = new Set([
  'marbella',
  'san pedro de alcantara',
  'san pedro alcantara',
  'nueva andalucia',
  'puerto banus',
  'benahavis',
  'ojen',
  'istan',
  'calahonda',
  'cabopino',
  'elviria',
  'mijas costa',
  'la cala de mijas',
]);

const COSTA_DEL_SOL_CITIES = new Set([
  ...MARBELLA_CITIES,
  'estepona',
  'casares',
  'manilva',
  'sotogrande',
  'san roque',
  'mijas',
  'las lagunas',
  'fuengirola',
  'benalmadena',
  'torremolinos',
  'malaga',
  'alhaurin el grande',
  'alhaurin de la torre',
  'coin',
  'rincon de la victoria',
  'velez malaga',
  'torre del mar',
  'nerja',
  'torrox',
]);

const MARBELLA_SEARCH_TERMS = [
  'marbella',
  'puerto banus',
  'nueva andalucia',
  'san pedro de alcantara',
  'san pedro alcantara',
  'benahavis',
  'guadalmina',
  'cabopino',
  'calahonda',
  'elviria',
  'rio real',
  'los naranjos',
  'la quinta',
  'santa clara',
  'magna marbella',
  'el higueral',
  'el chaparral',
  'la cala',
];

const COSTA_DEL_SOL_SEARCH_TERMS = [
  ...MARBELLA_SEARCH_TERMS,
  'costa del sol',
  'estepona',
  'mijas',
  'fuengirola',
  'benalmadena',
  'torremolinos',
  'malaga',
  'sotogrande',
  'san roque',
  'casares',
  'manilva',
  'valderrama',
  'finca cortesin',
  'atalaya',
  'el paraiso',
  'flamingos',
  'calanova',
  'santana',
  'cerrado del aguila',
  'los arqueros',
  'nerja',
  'velez malaga',
  'torre del mar',
  'alhaurin',
];

const SPAIN_SEARCH_TERMS = [
  ...COSTA_DEL_SOL_SEARCH_TERMS,
  'espagne',
  'espana',
  'spain',
  'spanien',
  'spanje',
  'majorque',
  'mallorca',
  'palma',
  'costa blanca',
  'alicante',
  'murcia',
  'murcie',
  'canaries',
  'canarias',
  'tenerife',
  'gran canaria',
  'lanzarote',
  'fuerteventura',
  'madrid',
  'barcelona',
  'barcelone',
  'valencia',
  'valence',
  'cadiz',
  'cadix',
  'sevilla',
  'seville',
  'andalucia',
  'andalousie',
  'andalusien',
  'andalusia',
  'costa brava',
  'girona',
  'gerone',
  'bilbao',
  'san sebastian',
  'ibiza',
  'menorca',
  'minorque',
];

const GENERIC_GPS_LABELS = new Set([
  '',
  'ma position',
  'my location',
  'current location',
  'mi ubicacion',
  'ubicacion actual',
  'mein standort',
  'mijn locatie',
  'autour de moi',
  'near me',
  'cerca de mi',
]);

function hasSearchTerm(normalized: string, terms: string[]): boolean {
  if (!normalized) return false;
  const padded = ` ${normalized} `;
  return terms.some((term) => padded.includes(` ${term} `));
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

export function zonesForVisitorLocation(
  country: string | null | undefined,
  city: string | null | undefined,
): MarketingZoneId[] {
  const c = String(country ?? '').trim().toUpperCase();
  if (c !== 'ES') return ['monde'];
  const normCity = normalizeGeoText(city);
  if (normCity && MARBELLA_CITIES.has(normCity)) return ['marbella', 'costa-del-sol', 'espagne', 'monde'];
  if (normCity && COSTA_DEL_SOL_CITIES.has(normCity)) return ['costa-del-sol', 'espagne', 'monde'];
  return ['espagne', 'monde'];
}

export function zonesForSearchEvent(
  searchLabel: string | null | undefined,
  country: string | null | undefined,
  city: string | null | undefined,
): MarketingZoneId[] {
  const normLabel = normalizeGeoText(searchLabel);
  if (GENERIC_GPS_LABELS.has(normLabel)) {
    return zonesForVisitorLocation(country, city);
  }
  if (hasSearchTerm(normLabel, MARBELLA_SEARCH_TERMS)) return ['marbella', 'costa-del-sol', 'espagne', 'monde'];
  if (hasSearchTerm(normLabel, COSTA_DEL_SOL_SEARCH_TERMS)) return ['costa-del-sol', 'espagne', 'monde'];
  if (hasSearchTerm(normLabel, SPAIN_SEARCH_TERMS)) return ['espagne', 'monde'];
  return ['monde'];
}

export function zonesForDestinationPath(rawPath: string | null | undefined): MarketingZoneId[] {
  const clean = String(rawPath ?? '').trim().split(/[?#]/)[0].toLowerCase();
  const match = clean.match(/(?:^|\/)golfs\/([a-z0-9-]+)\/?$/);
  if (!match) return [];
  const slug = match[1];
  if (slug === 'marbella') return ['marbella', 'costa-del-sol', 'espagne', 'monde'];
  if (slug === 'majorque' || slug === 'costa-blanca' || slug === 'iles-canaries') return ['espagne', 'monde'];
  return ['monde'];
}

function courseBucketSql(countryExpr: string, latExpr: string, lonExpr: string): string {
  const inMarbella = `(${countryExpr} = 'ES' AND ${latExpr} IS NOT NULL AND ${lonExpr} IS NOT NULL AND (6371.0 * ACOS(LEAST(1.0, GREATEST(-1.0, COS(RADIANS(${MARBELLA_CENTER.lat})) * COS(RADIANS(${latExpr})) * COS(RADIANS(${lonExpr}) - RADIANS(${MARBELLA_CENTER.lon})) + SIN(RADIANS(${MARBELLA_CENTER.lat})) * SIN(RADIANS(${latExpr})))))) <= ${MARBELLA_RADIUS_KM}.0)`;
  const inCostaDelSol = `(${countryExpr} = 'ES' AND ${latExpr} BETWEEN ${COSTA_DEL_SOL_BOX.minLat} AND ${COSTA_DEL_SOL_BOX.maxLat} AND ${lonExpr} BETWEEN ${COSTA_DEL_SOL_BOX.minLon} AND ${COSTA_DEL_SOL_BOX.maxLon})`;
  const inEspagne = `(${countryExpr} = 'ES')`;
  return `CASE WHEN ${inMarbella} THEN 'marbella' WHEN ${inCostaDelSol} THEN 'costa-del-sol' WHEN ${inEspagne} THEN 'espagne' ELSE 'monde' END`;
}

function zonesFromBucket(bucket: string): MarketingZoneId[] {
  if (bucket === 'marbella') return ['marbella', 'costa-del-sol', 'espagne', 'monde'];
  if (bucket === 'costa-del-sol') return ['costa-del-sol', 'espagne', 'monde'];
  if (bucket === 'espagne') return ['espagne', 'monde'];
  return ['monde'];
}

const EXCLUDED_INSTALLS = 'SELECT install_id FROM analytics_excluded_devices';
const EXCLUDED_BOOKING_SESSIONS =
  'SELECT booking_session_id FROM analytics_excluded_devices WHERE booking_session_id IS NOT NULL';

const NOT_OWNER_BOOKING = `NOT (b.session_id IN (${EXCLUDED_BOOKING_SESSIONS}) OR (b.user_id IS NOT NULL AND b.user_id IN (SELECT x.user_id FROM booking_events x WHERE x.user_id IS NOT NULL AND x.session_id IN (${EXCLUDED_BOOKING_SESSIONS}))))`;

/** Clés interdites à n'importe quelle profondeur du JSON exporté (garde-fou anti-fuite PII). */
export const FORBIDDEN_PII_KEYS = new Set([
  'email',
  'useremail',
  'username',
  'userid',
  'user_id',
  'installid',
  'install_id',
  'sessionid',
  'session_id',
  'ip',
  'ipaddress',
  'password',
  'passwordhash',
  'token',
  'tokenhash',
  'token_hash',
  'phone',
  'message',
  'comment',
  'author',
  'searchlabel',
  'search_label',
]);

const EMAIL_VALUE_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

/** Vérifie récursivement qu'aucune clé ni valeur de type e-mail/PII ne s'est glissée dans l'export. */
export function assertNoPiiInSnapshot(value: unknown, path = '$'): void {
  if (value == null) return;
  if (typeof value === 'string') {
    if (EMAIL_VALUE_RE.test(value)) {
      throw new Error(`PII guard: email-like string detected at ${path}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertNoPiiInSnapshot(value[i], `${path}[${i}]`);
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_PII_KEYS.has(k.toLowerCase())) {
        throw new Error(`PII guard: forbidden key "${k}" at ${path}`);
      }
      assertNoPiiInSnapshot(v, `${path}.${k}`);
    }
  }
}

export function parseSnapshotWindowDays(raw: unknown): number | null {
  if (raw === 'all' || raw === 'tout') return null;
  const n = Number(raw);
  if (n === 7 || n === 30 || n === 90 || n === 180 || n === 365) return n;
  return 90;
}

export async function buildMarketingSnapshot(windowDays: number | null = 90) {
  const since = windowDays ? new Date(Date.now() - windowDays * 86_400_000).toISOString() : null;
  const evSinceSql = since ? ' AND e.created_at >= ?' : '';
  const evArgs = since ? [since] : [];
  const instSinceSql = since ? ' AND i.first_seen_at >= ?' : '';
  const instArgs = since ? [since] : [];
  const bkSinceSql = since ? ' AND b.created_at >= ?' : '';
  const bkArgs = since ? [since] : [];
  const userSinceSql = since ? ' WHERE created_at >= ?' : '';
  const userArgs = since ? [since] : [];

  const worldBucket = courseBucketSql('w.country', 'w.lat', 'w.lon');
  const joinedBucket = courseBucketSql('w.country', 'COALESCE(w.lat, g.lat)', 'COALESCE(w.lon, g.lon)');

  const [
    golfsByCountry,
    curatedSummary,
    installsAll,
    installsInWindow,
    installsByDay,
    installsByCountry,
    activityByCountry,
    activityByDay,
    bookingsByDay,
  ] = await Promise.all([
    // 1. Golfs par pays (répertoire mondial fusionné avec les tarifs/sites curatés)
    db.all<{ country: string; totalGolfs: number; withWebsite: number; withBookingUrl: number; withPrice: number }>(
      `SELECT COALESCE(NULLIF(TRIM(w.country), ''), 'UNKNOWN') AS country,
              COUNT(*)::int AS "totalGolfs",
              COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(g.website, w.website, '')), '') IS NOT NULL)::int AS "withWebsite",
              COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(g.booking_url, w.booking_url, '')), '') IS NOT NULL)::int AS "withBookingUrl",
              COUNT(*) FILTER (
                WHERE (w.prices IS NOT NULL AND w.prices <> '[]')
                   OR pr.golf_id IS NOT NULL
                   OR (g.offers IS NOT NULL AND g.offers <> '[]')
              )::int AS "withPrice"
       FROM world_golfs w
       LEFT JOIN golfs g ON g.id = w.id AND g.is_demo = 0
       LEFT JOIN (SELECT DISTINCT golf_id FROM prices WHERE amount > 0) pr ON pr.golf_id = w.id
       GROUP BY COALESCE(NULLIF(TRIM(w.country), ''), 'UNKNOWN')
       ORDER BY "totalGolfs" DESC, country ASC`,
    ),
    db.get<{ total: number; withWebsite: number; withBookingUrl: number; withPrice: number; verifiedByClub: number }>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(g.website, '')), '') IS NOT NULL)::int AS "withWebsite",
              COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(g.booking_url, '')), '') IS NOT NULL)::int AS "withBookingUrl",
              COUNT(*) FILTER (
                WHERE EXISTS (SELECT 1 FROM prices p WHERE p.golf_id = g.id AND p.amount > 0)
                   OR (g.offers IS NOT NULL AND g.offers <> '[]')
              )::int AS "withPrice",
              COUNT(*) FILTER (WHERE g.price_reliability = 'verified')::int AS "verifiedByClub"
       FROM golfs g
       WHERE g.is_demo = 0`,
    ),

    // 2. Installations (appareils propriétaire/test exclus)
    db.get<{ total: number; ios: number; android: number; web: number }>(
      `SELECT COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int AS ios,
              COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int AS android,
              COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int AS web
       FROM analytics_installs i
       WHERE i.install_id NOT IN (${EXCLUDED_INSTALLS})`,
    ),
    db.get<{ total: number; ios: number; android: number; web: number }>(
      `SELECT COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int AS ios,
              COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int AS android,
              COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int AS web
       FROM analytics_installs i
       WHERE i.install_id NOT IN (${EXCLUDED_INSTALLS})${instSinceSql}`,
      ...instArgs,
    ),
    db.all<{ day: string; total: number; ios: number; android: number; web: number }>(
      `SELECT to_char(i.first_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int AS ios,
              COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int AS android,
              COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int AS web
       FROM analytics_installs i
       WHERE i.install_id NOT IN (${EXCLUDED_INSTALLS})${instSinceSql}
       GROUP BY day
       ORDER BY day ASC`,
      ...instArgs,
    ),
    db.all<{ country: string; total: number; ios: number; android: number; web: number }>(
      `SELECT COALESCE(NULLIF(TRIM(i.country), ''), 'UNKNOWN') AS country,
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int AS ios,
              COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int AS android,
              COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int AS web
       FROM analytics_installs i
       WHERE i.install_id NOT IN (${EXCLUDED_INSTALLS})
       GROUP BY COALESCE(NULLIF(TRIM(i.country), ''), 'UNKNOWN')
       ORDER BY total DESC, country ASC
       LIMIT 80`,
    ),

    // 3. Recherches et clics par pays et par jour (appareils propriétaire exclus)
    db.all<{
      country: string;
      sessions: number;
      searches: number;
      golfViews: number;
      bookingClicks: number;
      websiteClicks: number;
      callClicks: number;
      directionsClicks: number;
      favoriteClicks: number;
    }>(
      `SELECT COALESCE(NULLIF(TRIM(e.country), ''), 'UNKNOWN') AS country,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COALESCE(SUM(CASE WHEN e.event_type = 'search' THEN 1 ELSE 0 END), 0)::int AS searches,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_view' THEN 1 ELSE 0 END), 0)::int AS "golfViews",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_book_click' THEN 1 ELSE 0 END), 0)::int AS "bookingClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_website_click' THEN 1 ELSE 0 END), 0)::int AS "websiteClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_call_click' THEN 1 ELSE 0 END), 0)::int AS "callClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_directions_click' THEN 1 ELSE 0 END), 0)::int AS "directionsClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_favorite' THEN 1 ELSE 0 END), 0)::int AS "favoriteClicks"
       FROM analytics_events e
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS})${evSinceSql}
       GROUP BY COALESCE(NULLIF(TRIM(e.country), ''), 'UNKNOWN')
       ORDER BY searches DESC, "bookingClicks" DESC, sessions DESC
       LIMIT 80`,
      ...evArgs,
    ),
    db.all<{ day: string; sessions: number; searches: number; golfViews: number; bookingClicks: number }>(
      `SELECT to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COALESCE(SUM(CASE WHEN e.event_type = 'search' THEN 1 ELSE 0 END), 0)::int AS searches,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_view' THEN 1 ELSE 0 END), 0)::int AS "golfViews",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_book_click' THEN 1 ELSE 0 END), 0)::int AS "bookingClicks"
       FROM analytics_events e
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS})${evSinceSql}
       GROUP BY day
       ORDER BY day ASC`,
      ...evArgs,
    ),
    db.all<{ day: string; attempts: number; confirmed: number }>(
      `SELECT to_char(b.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed
       FROM booking_events b
       WHERE ${NOT_OWNER_BOOKING}${bkSinceSql}
       GROUP BY day
       ORDER BY day ASC`,
      ...bkArgs,
    ),
  ]);

  const [
    topGolfsEvents,
    topGolfsBookings,
    bookingsSummary,
    bookingsByChannel,
    bookingsByPlatform,
    favoritesTotals,
    favoritesByGolf,
    accountsTotals,
    accountsByLang,
    outingsRow,
    reviewsRow,
    pushByPlatform,
    clubPortalTokens,
  ] = await Promise.all([
    // 4. Clics et réservations par golf
    db.all<{
      golfId: string;
      golfName: string;
      country: string | null;
      views: number;
      mapClicks: number;
      bookingClicks: number;
      websiteClicks: number;
      callClicks: number;
      directionsClicks: number;
      shares: number;
      favoriteClicks: number;
    }>(
      `SELECT e.golf_id AS "golfId",
              MAX(COALESCE(g.name, w.name, e.golf_name, e.golf_id)) AS "golfName",
              MAX(w.country) AS country,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_view' THEN 1 ELSE 0 END), 0)::int AS views,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_map_click' THEN 1 ELSE 0 END), 0)::int AS "mapClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_book_click' THEN 1 ELSE 0 END), 0)::int AS "bookingClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_website_click' THEN 1 ELSE 0 END), 0)::int AS "websiteClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_call_click' THEN 1 ELSE 0 END), 0)::int AS "callClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_directions_click' THEN 1 ELSE 0 END), 0)::int AS "directionsClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_share' THEN 1 ELSE 0 END), 0)::int AS shares,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_favorite' THEN 1 ELSE 0 END), 0)::int AS "favoriteClicks"
       FROM analytics_events e
       LEFT JOIN golfs g ON g.id = e.golf_id AND g.is_demo = 0
       LEFT JOIN world_golfs w ON w.id = e.golf_id
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS}) AND e.golf_id IS NOT NULL${evSinceSql}
       GROUP BY e.golf_id
       ORDER BY COUNT(*) DESC
       LIMIT 100`,
      ...evArgs,
    ),
    db.all<{ golfId: string; golfName: string; country: string | null; attempts: number; confirmed: number }>(
      `SELECT b.golf_id AS "golfId",
              MAX(COALESCE(g.name, w.name, b.golf_name, b.golf_id)) AS "golfName",
              MAX(w.country) AS country,
              COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed
       FROM booking_events b
       LEFT JOIN golfs g ON g.id = b.golf_id AND g.is_demo = 0
       LEFT JOIN world_golfs w ON w.id = b.golf_id
       WHERE ${NOT_OWNER_BOOKING}${bkSinceSql}
       GROUP BY b.golf_id
       ORDER BY COUNT(*) DESC
       LIMIT 100`,
      ...bkArgs,
    ),

    // 5. Réservations globales (par canal et par plateforme)
    db.get<{ attempts: number; confirmed: number; notBooked: number; pending: number }>(
      `SELECT COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed,
              COALESCE(SUM(CASE WHEN b.status = 'not_booked' THEN 1 ELSE 0 END), 0)::int AS "notBooked",
              COALESCE(SUM(CASE WHEN b.status = 'attempted' THEN 1 ELSE 0 END), 0)::int AS pending
       FROM booking_events b
       WHERE ${NOT_OWNER_BOOKING}${bkSinceSql}`,
      ...bkArgs,
    ),
    db.all<{ channel: string; attempts: number; confirmed: number }>(
      `SELECT b.channel,
              COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed
       FROM booking_events b
       WHERE ${NOT_OWNER_BOOKING}${bkSinceSql}
       GROUP BY b.channel
       ORDER BY attempts DESC`,
      ...bkArgs,
    ),
    db.all<{ platform: string; attempts: number; confirmed: number }>(
      `SELECT b.platform,
              COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed
       FROM booking_events b
       WHERE ${NOT_OWNER_BOOKING}${bkSinceSql}
       GROUP BY b.platform
       ORDER BY attempts DESC`,
      ...bkArgs,
    ),

    // 6. Favoris par golf (comptes synchronisés, agrégés uniquement, aucun user_id)
    db.get<{ totalActive: number; uniqueGolfs: number }>(
      `SELECT COUNT(*)::int AS "totalActive",
              COUNT(DISTINCT golf_id)::int AS "uniqueGolfs"
       FROM user_favorites
       WHERE removed_at IS NULL AND is_demo = false`,
    ),
    db.all<{ golfId: string; golfName: string; country: string | null; count: number }>(
      `SELECT f.golf_id AS "golfId",
              MAX(COALESCE(g.name, w.name, f.name, f.golf_id)) AS "golfName",
              MAX(w.country) AS country,
              COUNT(*)::int AS count
       FROM user_favorites f
       LEFT JOIN golfs g ON g.id = f.golf_id AND g.is_demo = 0
       LEFT JOIN world_golfs w ON w.id = f.golf_id
       WHERE f.removed_at IS NULL AND f.is_demo = false
       GROUP BY f.golf_id
       ORDER BY count DESC, "golfName" ASC
       LIMIT 100`,
    ),

    // 7. Comptes & communauté (totaux uniquement, zéro donnée personnelle)
    Promise.all([
      db.get<{ total: number; verifiedEmail: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE email_verified IS NOT NULL)::int AS "verifiedEmail"
         FROM users`,
      ),
      db.get<{ count: number }>(`SELECT COUNT(*)::int AS count FROM users${userSinceSql}`, ...userArgs),
    ]),
    db.all<{ lang: string; count: number }>(
      `SELECT COALESCE(NULLIF(TRIM(lang), ''), 'fr') AS lang,
              COUNT(*)::int AS count
       FROM users
       GROUP BY COALESCE(NULLIF(TRIM(lang), ''), 'fr')
       ORDER BY count DESC`,
    ),
    db.get<{ active: number }>("SELECT COUNT(*)::int AS active FROM outings WHERE status = 'active'"),
    db.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM reviews WHERE is_demo = 0 AND hidden_at IS NULL'),
    db.all<{ platform: string; count: number }>(
      `SELECT platform, COUNT(*)::int AS count
       FROM push_devices
       GROUP BY platform
       ORDER BY count DESC`,
    ),
    db.get<{ issued: number; used: number }>(
      `SELECT COUNT(*)::int AS issued,
              COUNT(*) FILTER (WHERE used_at IS NOT NULL)::int AS used
       FROM club_claim_tokens`,
    ),
  ]);

  const [
    golfsByZoneBuckets,
    installsByCityRows,
    zoneSearchAndPageRows,
    courseActivityByZoneBuckets,
    bookingsByZoneBuckets,
    favoritesByZoneBuckets,
  ] = await Promise.all([
    // 8. Regroupement par zone marketing (Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde)
    db.all<{
      bucket: string;
      totalGolfs: number;
      withWebsite: number;
      withBookingUrl: number;
      withPrice: number;
      verifiedByClub: number;
    }>(
      `SELECT ${worldBucket} AS bucket,
              COUNT(*)::int AS "totalGolfs",
              COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(g.website, w.website, '')), '') IS NOT NULL)::int AS "withWebsite",
              COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(g.booking_url, w.booking_url, '')), '') IS NOT NULL)::int AS "withBookingUrl",
              COUNT(*) FILTER (
                WHERE (w.prices IS NOT NULL AND w.prices <> '[]')
                   OR pr.golf_id IS NOT NULL
                   OR (g.offers IS NOT NULL AND g.offers <> '[]')
              )::int AS "withPrice",
              COUNT(*) FILTER (WHERE g.price_reliability = 'verified')::int AS "verifiedByClub"
       FROM world_golfs w
       LEFT JOIN golfs g ON g.id = w.id AND g.is_demo = 0
       LEFT JOIN (SELECT DISTINCT golf_id FROM prices WHERE amount > 0) pr ON pr.golf_id = w.id
       GROUP BY 1`,
    ),
    db.all<{
      country: string;
      city: string;
      total: number;
      ios: number;
      android: number;
      web: number;
      inWindow: number;
    }>(
      `SELECT COALESCE(NULLIF(TRIM(i.country), ''), '') AS country,
              COALESCE(NULLIF(TRIM(i.city), ''), '') AS city,
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int AS ios,
              COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int AS android,
              COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int AS web,
              ${since ? 'COALESCE(SUM(CASE WHEN i.first_seen_at >= ? THEN 1 ELSE 0 END), 0)::int' : 'COUNT(*)::int'} AS "inWindow"
       FROM analytics_installs i
       WHERE i.install_id NOT IN (${EXCLUDED_INSTALLS})
       GROUP BY 1, 2`,
      ...instArgs,
    ),
    db.all<{
      eventType: string;
      path: string | null;
      country: string | null;
      city: string | null;
      searchLabel: string | null;
      cnt: number;
    }>(
      `SELECT e.event_type AS "eventType",
              e.path,
              e.country,
              e.city,
              e.search_label AS "searchLabel",
              COUNT(*)::int AS cnt
       FROM analytics_events e
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS})${evSinceSql}
         AND e.event_type IN ('search', 'page_view')
       GROUP BY e.event_type, e.path, e.country, e.city, e.search_label`,
      ...evArgs,
    ),
    db.all<{
      bucket: string;
      golfViews: number;
      mapClicks: number;
      bookingClicks: number;
      websiteClicks: number;
      callClicks: number;
      directionsClicks: number;
      shares: number;
      favoriteClicks: number;
    }>(
      `SELECT ${joinedBucket} AS bucket,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_view' THEN 1 ELSE 0 END), 0)::int AS "golfViews",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_map_click' THEN 1 ELSE 0 END), 0)::int AS "mapClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_book_click' THEN 1 ELSE 0 END), 0)::int AS "bookingClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_website_click' THEN 1 ELSE 0 END), 0)::int AS "websiteClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_call_click' THEN 1 ELSE 0 END), 0)::int AS "callClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_directions_click' THEN 1 ELSE 0 END), 0)::int AS "directionsClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_share' THEN 1 ELSE 0 END), 0)::int AS shares,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_favorite' THEN 1 ELSE 0 END), 0)::int AS "favoriteClicks"
       FROM analytics_events e
       LEFT JOIN world_golfs w ON w.id = e.golf_id
       LEFT JOIN golfs g ON g.id = e.golf_id AND g.is_demo = 0
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS}) AND e.golf_id IS NOT NULL${evSinceSql}
       GROUP BY 1`,
      ...evArgs,
    ),
    db.all<{ bucket: string; attempts: number; confirmed: number }>(
      `SELECT ${joinedBucket} AS bucket,
              COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed
       FROM booking_events b
       LEFT JOIN world_golfs w ON w.id = b.golf_id
       LEFT JOIN golfs g ON g.id = b.golf_id AND g.is_demo = 0
       WHERE ${NOT_OWNER_BOOKING}${bkSinceSql}
       GROUP BY 1`,
      ...bkArgs,
    ),
    db.all<{ bucket: string; totalActive: number; uniqueGolfs: number }>(
      `SELECT ${joinedBucket} AS bucket,
              COUNT(*)::int AS "totalActive",
              COUNT(DISTINCT f.golf_id)::int AS "uniqueGolfs"
       FROM user_favorites f
       LEFT JOIN world_golfs w ON w.id = f.golf_id
       LEFT JOIN golfs g ON g.id = f.golf_id AND g.is_demo = 0
       WHERE f.removed_at IS NULL AND f.is_demo = false
       GROUP BY 1`,
    ),
  ]);

  // Fusion quotidienne (activité + réservations)
  const activityDayMap = new Map<
    string,
    { day: string; sessions: number; searches: number; golfViews: number; bookingClicks: number; bookingAttempts: number; bookingConfirmed: number }
  >();
  const ensureActivityDay = (day: string) => {
    let row = activityDayMap.get(day);
    if (!row) {
      row = { day, sessions: 0, searches: 0, golfViews: 0, bookingClicks: 0, bookingAttempts: 0, bookingConfirmed: 0 };
      activityDayMap.set(day, row);
    }
    return row;
  };
  for (const r of activityByDay) {
    const d = ensureActivityDay(r.day);
    d.sessions = r.sessions;
    d.searches = r.searches;
    d.golfViews = r.golfViews;
    d.bookingClicks = r.bookingClicks;
  }
  for (const r of bookingsByDay) {
    const d = ensureActivityDay(r.day);
    d.bookingAttempts = r.attempts;
    d.bookingConfirmed = r.confirmed;
  }

  // Fusion par golf (clics analytics + tentatives/confirmations de réservation)
  const golfMap = new Map<
    string,
    {
      golfId: string;
      golfName: string;
      country: string | null;
      views: number;
      mapClicks: number;
      bookingClicks: number;
      websiteClicks: number;
      callClicks: number;
      directionsClicks: number;
      shares: number;
      favoriteClicks: number;
      bookingAttempts: number;
      bookingConfirmed: number;
    }
  >();
  for (const g of topGolfsEvents) {
    golfMap.set(g.golfId, { ...g, bookingAttempts: 0, bookingConfirmed: 0 });
  }
  for (const b of topGolfsBookings) {
    const existing = golfMap.get(b.golfId);
    if (existing) {
      existing.bookingAttempts = b.attempts;
      existing.bookingConfirmed = b.confirmed;
      existing.bookingClicks = Math.max(existing.bookingClicks, b.attempts);
      if (!existing.country && b.country) existing.country = b.country;
    } else {
      golfMap.set(b.golfId, {
        golfId: b.golfId,
        golfName: b.golfName,
        country: b.country,
        views: 0,
        mapClicks: 0,
        bookingClicks: b.attempts,
        websiteClicks: 0,
        callClicks: 0,
        directionsClicks: 0,
        shares: 0,
        favoriteClicks: 0,
        bookingAttempts: b.attempts,
        bookingConfirmed: b.confirmed,
      });
    }
  }
  const topGolfs = [...golfMap.values()]
    .sort((a, b) => {
      const score = (x: typeof a) => x.bookingClicks * 3 + x.views + x.websiteClicks + x.callClicks + x.directionsClicks + x.favoriteClicks;
      return score(b) - score(a);
    })
    .slice(0, 100);

  const worldTotals = golfsByCountry.reduce(
    (acc, r) => {
      acc.worldGolfs += r.totalGolfs;
      acc.withWebsite += r.withWebsite;
      acc.withBookingUrl += r.withBookingUrl;
      acc.withPrice += r.withPrice;
      if (r.country !== 'UNKNOWN') acc.countries += 1;
      return acc;
    },
    { worldGolfs: 0, countries: 0, withWebsite: 0, withBookingUrl: 0, withPrice: 0 },
  );

  const attempts = bookingsSummary?.attempts ?? 0;
  const confirmed = bookingsSummary?.confirmed ?? 0;

  // Assemblage par zone marketing (strictement emboîté : Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde)
  const zoneMap = new Map(
    MARKETING_ZONES.map((z) => [
      z.id,
      {
        id: z.id,
        label: z.label,
        scope: z.scope,
        golfs: { totalGolfs: 0, withWebsite: 0, withBookingUrl: 0, withPrice: 0, verifiedByClub: 0 },
        installs: { total: 0, ios: 0, android: 0, web: 0, inWindow: 0 },
        activity: {
          searches: 0,
          destinationPageViews: 0,
          golfViews: 0,
          mapClicks: 0,
          bookingClicks: 0,
          websiteClicks: 0,
          callClicks: 0,
          directionsClicks: 0,
          shares: 0,
          favoriteClicks: 0,
        },
        bookings: { attempts: 0, confirmed: 0 },
        favorites: { totalActive: 0, uniqueGolfs: 0 },
      },
    ]),
  );

  for (const r of golfsByZoneBuckets) {
    for (const zid of zonesFromBucket(r.bucket)) {
      const z = zoneMap.get(zid)!;
      z.golfs.totalGolfs += r.totalGolfs;
      z.golfs.withWebsite += r.withWebsite;
      z.golfs.withBookingUrl += r.withBookingUrl;
      z.golfs.withPrice += r.withPrice;
      z.golfs.verifiedByClub += r.verifiedByClub;
    }
  }
  for (const r of installsByCityRows) {
    for (const zid of zonesForVisitorLocation(r.country, r.city)) {
      const z = zoneMap.get(zid)!;
      z.installs.total += r.total;
      z.installs.ios += r.ios;
      z.installs.android += r.android;
      z.installs.web += r.web;
      z.installs.inWindow += r.inWindow;
    }
  }
  for (const r of zoneSearchAndPageRows) {
    if (r.eventType === 'search') {
      for (const zid of zonesForSearchEvent(r.searchLabel, r.country, r.city)) {
        zoneMap.get(zid)!.activity.searches += r.cnt;
      }
    } else if (r.eventType === 'page_view') {
      for (const zid of zonesForDestinationPath(r.path)) {
        zoneMap.get(zid)!.activity.destinationPageViews += r.cnt;
      }
    }
  }
  for (const r of courseActivityByZoneBuckets) {
    for (const zid of zonesFromBucket(r.bucket)) {
      const z = zoneMap.get(zid)!;
      z.activity.golfViews += r.golfViews;
      z.activity.mapClicks += r.mapClicks;
      z.activity.bookingClicks += r.bookingClicks;
      z.activity.websiteClicks += r.websiteClicks;
      z.activity.callClicks += r.callClicks;
      z.activity.directionsClicks += r.directionsClicks;
      z.activity.shares += r.shares;
      z.activity.favoriteClicks += r.favoriteClicks;
    }
  }
  for (const r of bookingsByZoneBuckets) {
    for (const zid of zonesFromBucket(r.bucket)) {
      const z = zoneMap.get(zid)!;
      z.bookings.attempts += r.attempts;
      z.bookings.confirmed += r.confirmed;
    }
  }
  for (const r of favoritesByZoneBuckets) {
    for (const zid of zonesFromBucket(r.bucket)) {
      const z = zoneMap.get(zid)!;
      z.favorites.totalActive += r.totalActive;
      z.favorites.uniqueGolfs += r.uniqueGolfs;
    }
  }
  const byZone = MARKETING_ZONES.map((z) => zoneMap.get(z.id)!);

  const snapshot = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    windowDays,
    privacy: 'Aggregated anonymous metrics only. Owner/test devices excluded. No emails, names, IPs, device IDs, or message contents.',
    byZone,
    golfs: {
      totals: {
        ...worldTotals,
        curatedGolfs: curatedSummary?.total ?? 0,
        curatedWithPrice: curatedSummary?.withPrice ?? 0,
        verifiedByClub: curatedSummary?.verifiedByClub ?? 0,
      },
      byCountry: golfsByCountry,
    },
    installs: {
      totals: {
        total: installsAll?.total ?? 0,
        ios: installsAll?.ios ?? 0,
        android: installsAll?.android ?? 0,
        web: installsAll?.web ?? 0,
      },
      inWindow: {
        total: installsInWindow?.total ?? 0,
        ios: installsInWindow?.ios ?? 0,
        android: installsInWindow?.android ?? 0,
        web: installsInWindow?.web ?? 0,
      },
      byPlatform: [
        { platform: 'ios', total: installsAll?.ios ?? 0, inWindow: installsInWindow?.ios ?? 0 },
        { platform: 'android', total: installsAll?.android ?? 0, inWindow: installsInWindow?.android ?? 0 },
        { platform: 'web', total: installsAll?.web ?? 0, inWindow: installsInWindow?.web ?? 0 },
      ],
      byDay: installsByDay,
      byCountry: installsByCountry,
    },
    activity: {
      byCountry: activityByCountry,
      byDay: [...activityDayMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
      byGolf: topGolfs,
    },
    bookings: {
      totals: {
        attempts,
        confirmed,
        notBooked: bookingsSummary?.notBooked ?? 0,
        pending: bookingsSummary?.pending ?? 0,
        conversionRatePct: attempts ? Math.round((confirmed / attempts) * 1000) / 10 : 0,
      },
      byChannel: bookingsByChannel,
      byPlatform: bookingsByPlatform,
    },
    favorites: {
      totalActive: favoritesTotals?.totalActive ?? 0,
      uniqueGolfs: favoritesTotals?.uniqueGolfs ?? 0,
      byGolf: favoritesByGolf,
    },
    accounts: {
      totalAccounts: accountsTotals[0]?.total ?? 0,
      verifiedEmailAccounts: accountsTotals[0]?.verifiedEmail ?? 0,
      newAccountsInWindow: accountsTotals[1]?.count ?? 0,
      byLanguage: accountsByLang,
      activeOutings: outingsRow?.active ?? 0,
      reviewsCount: reviewsRow?.count ?? 0,
      pushDevicesByPlatform: pushByPlatform,
    },
    clubPortal: {
      verifiedClubs: curatedSummary?.verifiedByClub ?? 0,
      tokensIssued: clubPortalTokens?.issued ?? 0,
      tokensUsed: clubPortalTokens?.used ?? 0,
    },
  };

  assertNoPiiInSnapshot(snapshot);
  return snapshot;
}
