/**
 * Export marketing agrégé et strictement anonyme (lecture seule : uniquement des SELECT).
 * Source unique de référence pour ChatGPT (MCP / OpenAPI), Codex (`docs/marketing/donnees/snapshot.json`)
 * et les tableaux de bord commerciaux.
 *
 * Principes de fiabilité :
 * - Date d'extraction unique (`generatedAt`) et bornes temporelles (`since`, `since7d`, `since30d`) calculées sur le même instant.
 * - Catalogue golfs unifié et dédoublonné (`loadUnifiedGolfCatalog` dans `server/lib/golfMetrics.ts`) :
 *   `byZone`, `golfs.byCountry`, `golfs.totals` et `clubPortal.verifiedClubs` dérivent tous du même ensemble canonique.
 * - Installations, utilisateurs actifs, réservations et favoris calculés chacun à partir d'une seule requête atomique.
 * - Validation automatique des invariants (`assertSnapshotConsistency`) et garde-fou anti-PII (`assertNoPiiInSnapshot`).
 *
 * Règle RGPD / sécurité : aucune donnée personnelle ne doit jamais apparaître dans cet export
 * (pas d'e-mail, nom, IP, identifiant d'appareil, identifiant de session, identifiant utilisateur,
 * jeton, téléphone ni contenu libre de message/avis/recherche).
 */
import { db } from '../db/index.ts';
import {
  addCourseToMetricsBucket,
  emptyGolfMetricsBucket,
  loadUnifiedGolfCatalog,
  zonesForCourse,
  type GolfMetricsBucket,
  type MarketingZoneId,
  type UnifiedGolfCourse,
} from '../lib/golfMetrics.ts';
import {
  OUTBOUND_CLICKS_RETENTION_DAYS,
  OUTBOUND_DUPLICATE_WINDOW_MINUTES,
} from '../lib/outbound.ts';
import {
  assertPriceReliabilityInvariants,
  buildPriceReliabilityReport,
  type PriceReliabilityReport,
} from '../lib/priceReliability.ts';
import { zoneOf } from './coverage.ts';

export { zonesForCourse, type MarketingZoneId };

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

const EXCLUDED_INSTALLS = 'SELECT install_id FROM analytics_excluded_devices';
const EXCLUDED_BOOKING_SESSIONS =
  'SELECT booking_session_id FROM analytics_excluded_devices WHERE booking_session_id IS NOT NULL';

const NOT_OWNER_BOOKING = `NOT (b.session_id IN (${EXCLUDED_BOOKING_SESSIONS}) OR (b.user_id IS NOT NULL AND b.user_id IN (SELECT x.user_id FROM booking_events x WHERE x.user_id IS NOT NULL AND x.session_id IN (${EXCLUDED_BOOKING_SESSIONS}))))`;
const NOT_OWNER_OUTBOUND = `(o.disqualify_reason IS NULL OR o.disqualify_reason <> 'owner')`;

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
  'visitorhash',
  'visitor_hash',
  'salt',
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

export function parseSnapshotZone(raw: unknown): MarketingZoneId | null {
  if (typeof raw !== 'string') return null;
  const norm = normalizeGeoText(raw);
  if (!norm) return null;
  if (norm === 'marbella') return 'marbella';
  if (norm === 'costa del sol' || norm === 'costadelsol') return 'costa-del-sol';
  if (norm === 'espagne' || norm === 'spain' || norm === 'espana' || norm === 'es') return 'espagne';
  if (norm === 'monde' || norm === 'world' || norm === 'global') return 'monde';
  return null;
}

export interface MarketingSnapshotFilters {
  country?: string | null;
  region?: string | null;
  golfId?: string | null;
  partner?: string | null;
  platform?: 'web' | 'ios' | 'android' | null;
  authenticated?: boolean | null;
}

export function parseSnapshotFilters(q: Record<string, unknown> | undefined | null): MarketingSnapshotFilters {
  if (!q) return {};
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const rawCountry = str(q.country).toUpperCase();
  const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : null;
  const rawRegion = str(q.region).slice(0, 100) || null;
  const rawGolfId = str(q.golfId);
  const golfId = /^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/.test(rawGolfId) ? rawGolfId : null;
  const rawPartner = str(q.partner).toLowerCase();
  const partner = /^[a-z0-9_-]{2,40}$/.test(rawPartner) ? rawPartner : null;
  const rawPlat = str(q.platform).toLowerCase();
  const platform: 'web' | 'ios' | 'android' | null = rawPlat === 'web' || rawPlat === 'ios' || rawPlat === 'android' ? rawPlat : null;
  const rawAuth = str(q.authenticated).toLowerCase();
  const authenticated =
    rawAuth === 'yes' || rawAuth === 'true' || rawAuth === '1'
      ? true
      : rawAuth === 'no' || rawAuth === 'false' || rawAuth === '0'
        ? false
        : typeof q.authenticated === 'boolean'
          ? q.authenticated
          : null;
  return { country, region: rawRegion, golfId, partner, platform, authenticated };
}

function assertGolfBucketInvariants(label: string, g: GolfMetricsBucket): void {
  const nums: [string, number][] = [
    ['totalGolfs', g.totalGolfs],
    ['contactable', g.contactable],
    ['withWebsite', g.withWebsite],
    ['withBookingUrl', g.withBookingUrl],
    ['withDirectBooking', g.withDirectBooking],
    ['withLiveAvailability', g.withLiveAvailability],
    ['withPrice', g.withPrice],
    ['curatedGolfs', g.curatedGolfs],
    ['curatedWithPrice', g.curatedWithPrice],
    ['verifiedByClub', g.verifiedByClub],
  ];
  for (const [k, v] of nums) {
    if (!Number.isInteger(v) || v < 0) {
      throw new Error(`Consistency guard (${label}): ${k}=${v} must be a non-negative integer`);
    }
  }
  const checks: [boolean, string][] = [
    [g.withLiveAvailability <= g.withDirectBooking, `withLiveAvailability (${g.withLiveAvailability}) > withDirectBooking (${g.withDirectBooking})`],
    [g.withDirectBooking <= g.withBookingUrl, `withDirectBooking (${g.withDirectBooking}) > withBookingUrl (${g.withBookingUrl})`],
    [g.withBookingUrl <= g.contactable, `withBookingUrl (${g.withBookingUrl}) > contactable (${g.contactable})`],
    [g.withWebsite <= g.contactable, `withWebsite (${g.withWebsite}) > contactable (${g.contactable})`],
    [g.contactable <= g.totalGolfs, `contactable (${g.contactable}) > totalGolfs (${g.totalGolfs})`],
    [g.curatedWithPrice <= g.curatedGolfs, `curatedWithPrice (${g.curatedWithPrice}) > curatedGolfs (${g.curatedGolfs})`],
    [g.curatedGolfs <= g.totalGolfs, `curatedGolfs (${g.curatedGolfs}) > totalGolfs (${g.totalGolfs})`],
    [g.curatedWithPrice <= g.withPrice, `curatedWithPrice (${g.curatedWithPrice}) > withPrice (${g.withPrice})`],
    [g.withLiveAvailability <= g.withPrice, `withLiveAvailability (${g.withLiveAvailability}) > withPrice (${g.withPrice})`],
    [g.withPrice <= g.totalGolfs, `withPrice (${g.withPrice}) > totalGolfs (${g.totalGolfs})`],
    [g.verifiedByClub <= g.curatedGolfs, `verifiedByClub (${g.verifiedByClub}) > curatedGolfs (${g.curatedGolfs})`],
  ];
  for (const [ok, msg] of checks) {
    if (!ok) throw new Error(`Consistency guard (${label}): ${msg}`);
  }
}

export interface SnapshotConsistencyInput {
  generatedAt: string;
  windowDays: number | null;
  byZone: {
    id: MarketingZoneId;
    golfs: GolfMetricsBucket;
    installs: { total: number; ios: number; android: number; web: number; inWindow: number };
    activeUsers: { last7Days: number; last30Days: number; inWindow: number; sessionsInWindow: number };
    activity: { searches: number; destinationPageViews: number; golfViews: number; bookingClicks: number };
    outboundClicks?: { total: number; rawClicks?: number; qualified: number; validClicks?: number; uniqueGolfers?: number };
    bookings: { attempts: number; confirmed: number };
    favorites: { totalActive: number; uniqueGolfs: number };
  }[];
  golfs: {
    totals: GolfMetricsBucket & { worldGolfs: number; countries: number };
    byCountry?: (GolfMetricsBucket & { country: string })[];
  };
  installs: {
    totals: { total: number; ios: number; android: number; web: number };
    inWindow: { total: number; ios: number; android: number; web: number };
  };
  activeUsers: { last7Days: number; last30Days: number; inWindow: number; sessionsInWindow: number };
  outboundClicks?: {
    totals: {
      total: number;
      rawClicks?: number;
      qualified: number;
      validClicks?: number;
      uniqueGolfers?: number;
      disqualified: number;
    };
    byDay?: { total: number; rawClicks?: number; qualified: number; validClicks?: number; uniqueGolfers?: number }[];
    byPartner: { total: number; rawClicks?: number; qualified: number; validClicks?: number; uniqueGolfers?: number }[];
    byChannel: { total: number; rawClicks?: number; qualified: number; validClicks?: number; uniqueGolfers?: number }[];
    byPlatform: { total: number; rawClicks?: number; qualified: number; validClicks?: number; uniqueGolfers?: number }[];
    topGolfs?: { total: number; rawClicks?: number; qualified: number; validClicks?: number; uniqueGolfers?: number }[];
  };
  bookings: {
    totals: { attempts: number; confirmed: number; notBooked: number; pending: number };
    byChannel: { attempts: number; confirmed: number }[];
    byPlatform: { attempts: number; confirmed: number }[];
  };
  favorites: { totalActive: number; uniqueGolfs: number };
  clubPortal: { verifiedClubs: number };
}

/**
 * Vérifie les invariants de cohérence internes d'un snapshot marketing (égalité monde/totaux,
 * somme par pays, emboîtement strict Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde, inclusions statistiques).
 */
export function assertSnapshotConsistency(s: SnapshotConsistencyInput): void {
  if (!s.generatedAt || Number.isNaN(Date.parse(s.generatedAt))) {
    throw new Error(`Consistency guard: invalid generatedAt "${s.generatedAt}"`);
  }
  assertGolfBucketInvariants('golfs.totals', s.golfs.totals);
  if (s.golfs.totals.worldGolfs !== s.golfs.totals.totalGolfs) {
    throw new Error(`Consistency guard: golfs.totals.worldGolfs (${s.golfs.totals.worldGolfs}) !== totalGolfs (${s.golfs.totals.totalGolfs})`);
  }
  if (s.clubPortal.verifiedClubs !== s.golfs.totals.verifiedByClub) {
    throw new Error(`Consistency guard: clubPortal.verifiedClubs (${s.clubPortal.verifiedClubs}) !== golfs.totals.verifiedByClub (${s.golfs.totals.verifiedByClub})`);
  }

  for (const z of s.byZone) {
    assertGolfBucketInvariants(`byZone[${z.id}]`, z.golfs);
    if (z.activeUsers.last7Days > z.activeUsers.last30Days) {
      throw new Error(`Consistency guard (byZone[${z.id}]): activeUsers.last7Days > last30Days`);
    }
    if (z.activeUsers.last30Days > z.installs.total) {
      throw new Error(`Consistency guard (byZone[${z.id}]): activeUsers.last30Days > installs.total`);
    }
    if (z.bookings.confirmed > z.bookings.attempts) {
      throw new Error(`Consistency guard (byZone[${z.id}]): bookings.confirmed > attempts`);
    }
    if (z.favorites.uniqueGolfs > z.favorites.totalActive) {
      throw new Error(`Consistency guard (byZone[${z.id}]): favorites.uniqueGolfs > totalActive`);
    }
  }

  const byId = new Map(s.byZone.map((z) => [z.id, z]));
  const monde = byId.get('monde');
  if (monde) {
    const golfFields: (keyof GolfMetricsBucket)[] = [
      'totalGolfs',
      'contactable',
      'withWebsite',
      'withBookingUrl',
      'withDirectBooking',
      'withLiveAvailability',
      'withPrice',
      'curatedGolfs',
      'curatedWithPrice',
      'verifiedByClub',
    ];
    for (const k of golfFields) {
      if (monde.golfs[k] !== s.golfs.totals[k]) {
        throw new Error(`Consistency guard: byZone[monde].golfs.${k} (${monde.golfs[k]}) !== golfs.totals.${k} (${s.golfs.totals[k]})`);
      }
    }
    if (
      monde.installs.total !== s.installs.totals.total ||
      monde.installs.ios !== s.installs.totals.ios ||
      monde.installs.android !== s.installs.totals.android ||
      monde.installs.web !== s.installs.totals.web ||
      monde.installs.inWindow !== s.installs.inWindow.total
    ) {
      throw new Error('Consistency guard: byZone[monde].installs !== installs.totals/inWindow');
    }
    if (
      monde.activeUsers.last7Days !== s.activeUsers.last7Days ||
      monde.activeUsers.last30Days !== s.activeUsers.last30Days ||
      monde.activeUsers.inWindow !== s.activeUsers.inWindow ||
      monde.activeUsers.sessionsInWindow !== s.activeUsers.sessionsInWindow
    ) {
      throw new Error('Consistency guard: byZone[monde].activeUsers !== activeUsers');
    }
    if (monde.bookings.attempts !== s.bookings.totals.attempts || monde.bookings.confirmed !== s.bookings.totals.confirmed) {
      throw new Error('Consistency guard: byZone[monde].bookings !== bookings.totals');
    }
    if (s.outboundClicks && monde.outboundClicks) {
      if (
        monde.outboundClicks.total !== s.outboundClicks.totals.total ||
        monde.outboundClicks.qualified !== s.outboundClicks.totals.qualified ||
        (monde.outboundClicks.uniqueGolfers ?? 0) !== (s.outboundClicks.totals.uniqueGolfers ?? 0)
      ) {
        throw new Error('Consistency guard: byZone[monde].outboundClicks !== outboundClicks.totals');
      }
    }
    if (monde.favorites.totalActive !== s.favorites.totalActive || monde.favorites.uniqueGolfs !== s.favorites.uniqueGolfs) {
      throw new Error('Consistency guard: byZone[monde].favorites !== favorites');
    }
  }

  // Emboîtement strict Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde
  const chain: MarketingZoneId[] = ['marbella', 'costa-del-sol', 'espagne', 'monde'];
  if (chain.every((id) => byId.has(id))) {
    for (let i = 0; i < chain.length - 1; i++) {
      const sub = byId.get(chain[i])!;
      const sup = byId.get(chain[i + 1])!;
      const golfKeys: (keyof GolfMetricsBucket)[] = [
        'totalGolfs',
        'contactable',
        'withWebsite',
        'withBookingUrl',
        'withDirectBooking',
        'withLiveAvailability',
        'withPrice',
        'curatedGolfs',
        'curatedWithPrice',
        'verifiedByClub',
      ];
      for (const k of golfKeys) {
        if (sub.golfs[k] > sup.golfs[k]) {
          throw new Error(`Consistency guard: ${sub.id}.golfs.${k} (${sub.golfs[k]}) > ${sup.id}.golfs.${k} (${sup.golfs[k]})`);
        }
      }
      if (sub.installs.total > sup.installs.total || sub.installs.inWindow > sup.installs.inWindow) {
        throw new Error(`Consistency guard: ${sub.id}.installs > ${sup.id}.installs`);
      }
      if (
        sub.activeUsers.last7Days > sup.activeUsers.last7Days ||
        sub.activeUsers.last30Days > sup.activeUsers.last30Days ||
        sub.activeUsers.inWindow > sup.activeUsers.inWindow ||
        sub.activeUsers.sessionsInWindow > sup.activeUsers.sessionsInWindow
      ) {
        throw new Error(`Consistency guard: ${sub.id}.activeUsers > ${sup.id}.activeUsers`);
      }
      if (
        sub.activity.searches > sup.activity.searches ||
        sub.activity.destinationPageViews > sup.activity.destinationPageViews ||
        sub.activity.golfViews > sup.activity.golfViews ||
        sub.activity.bookingClicks > sup.activity.bookingClicks
      ) {
        throw new Error(`Consistency guard: ${sub.id}.activity > ${sup.id}.activity`);
      }
      if (sub.bookings.attempts > sup.bookings.attempts || sub.bookings.confirmed > sup.bookings.confirmed) {
        throw new Error(`Consistency guard: ${sub.id}.bookings > ${sup.id}.bookings`);
      }
      if (sub.outboundClicks && sup.outboundClicks) {
        if (
          sub.outboundClicks.total > sup.outboundClicks.total ||
          sub.outboundClicks.qualified > sup.outboundClicks.qualified ||
          (sub.outboundClicks.uniqueGolfers ?? 0) > (sup.outboundClicks.uniqueGolfers ?? 0)
        ) {
          throw new Error(`Consistency guard: ${sub.id}.outboundClicks > ${sup.id}.outboundClicks`);
        }
      }
      if (sub.favorites.totalActive > sup.favorites.totalActive || sub.favorites.uniqueGolfs > sup.favorites.uniqueGolfs) {
        throw new Error(`Consistency guard: ${sub.id}.favorites > ${sup.id}.favorites`);
      }
    }
  }

  // Cohérence réservations globales
  const bk = s.bookings.totals;
  if (bk.confirmed + bk.notBooked + bk.pending !== bk.attempts) {
    throw new Error(`Consistency guard: bookings status sum (${bk.confirmed + bk.notBooked + bk.pending}) !== attempts (${bk.attempts})`);
  }
  const chSum = s.bookings.byChannel.reduce((acc, r) => acc + r.attempts, 0);
  const plSum = s.bookings.byPlatform.reduce((acc, r) => acc + r.attempts, 0);
  if (chSum !== bk.attempts || plSum !== bk.attempts) {
    throw new Error(`Consistency guard: bookings channel/platform sums (${chSum}/${plSum}) !== attempts (${bk.attempts})`);
  }

  // Cohérence clics sortants côté serveur (B protégé)
  if (s.outboundClicks) {
    const oc = s.outboundClicks.totals;
    if (oc.qualified + oc.disqualified !== oc.total) {
      throw new Error(`Consistency guard: outboundClicks qualified+disqualified (${oc.qualified + oc.disqualified}) !== total (${oc.total})`);
    }
    if (oc.rawClicks !== undefined && oc.rawClicks !== oc.total) {
      throw new Error(`Consistency guard: outboundClicks rawClicks (${oc.rawClicks}) !== total (${oc.total})`);
    }
    if (oc.validClicks !== undefined && oc.validClicks !== oc.qualified) {
      throw new Error(`Consistency guard: outboundClicks validClicks (${oc.validClicks}) !== qualified (${oc.qualified})`);
    }
    if (oc.uniqueGolfers !== undefined && (oc.uniqueGolfers < 0 || oc.uniqueGolfers > oc.qualified)) {
      throw new Error(`Consistency guard: outboundClicks uniqueGolfers (${oc.uniqueGolfers}) > qualified (${oc.qualified})`);
    }
    const checkOcRow = (label: string, r: { total: number; rawClicks?: number; qualified: number; validClicks?: number; uniqueGolfers?: number }) => {
      if (r.rawClicks !== undefined && r.rawClicks !== r.total) throw new Error(`Consistency guard (${label}): rawClicks !== total`);
      if (r.validClicks !== undefined && r.validClicks !== r.qualified) throw new Error(`Consistency guard (${label}): validClicks !== qualified`);
      if (r.qualified > r.total) throw new Error(`Consistency guard (${label}): qualified > total`);
      if (r.uniqueGolfers !== undefined && (r.uniqueGolfers < 0 || r.uniqueGolfers > r.qualified)) {
        throw new Error(`Consistency guard (${label}): uniqueGolfers (${r.uniqueGolfers}) > qualified (${r.qualified})`);
      }
    };
    for (const r of s.outboundClicks.byPartner) checkOcRow('outboundClicks.byPartner', r);
    for (const r of s.outboundClicks.byChannel) checkOcRow('outboundClicks.byChannel', r);
    for (const r of s.outboundClicks.byPlatform) checkOcRow('outboundClicks.byPlatform', r);
    for (const r of s.outboundClicks.byDay ?? []) checkOcRow('outboundClicks.byDay', r);
    for (const r of s.outboundClicks.topGolfs ?? []) checkOcRow('outboundClicks.topGolfs', r);
    const ocPartSum = s.outboundClicks.byPartner.reduce((acc, r) => acc + r.total, 0);
    const ocChanSum = s.outboundClicks.byChannel.reduce((acc, r) => acc + r.total, 0);
    const ocPlatSum = s.outboundClicks.byPlatform.reduce((acc, r) => acc + r.total, 0);
    if (ocPartSum !== oc.total || ocChanSum !== oc.total || ocPlatSum !== oc.total) {
      throw new Error(`Consistency guard: outboundClicks breakdown sums (${ocPartSum}/${ocChanSum}/${ocPlatSum}) !== total (${oc.total})`);
    }
    if (s.outboundClicks.byDay) {
      const ocDaySum = s.outboundClicks.byDay.reduce((acc, r) => acc + r.total, 0);
      const ocDayValSum = s.outboundClicks.byDay.reduce((acc, r) => acc + r.qualified, 0);
      if (ocDaySum !== oc.total || ocDayValSum !== oc.qualified) {
        throw new Error(`Consistency guard: outboundClicks byDay sums (${ocDaySum}/${ocDayValSum}) !== totals (${oc.total}/${oc.qualified})`);
      }
    }
  }

  // Cohérence ventilations par pays (dans le snapshot complet)
  if (s.golfs.byCountry) {
    const sum = emptyGolfMetricsBucket();
    let knownCountries = 0;
    for (const c of s.golfs.byCountry) {
      assertGolfBucketInvariants(`golfs.byCountry[${c.country}]`, c);
      sum.totalGolfs += c.totalGolfs;
      sum.contactable += c.contactable;
      sum.withWebsite += c.withWebsite;
      sum.withBookingUrl += c.withBookingUrl;
      sum.withDirectBooking += c.withDirectBooking;
      sum.withLiveAvailability += c.withLiveAvailability;
      sum.withPrice += c.withPrice;
      sum.curatedGolfs += c.curatedGolfs;
      sum.curatedWithPrice += c.curatedWithPrice;
      sum.verifiedByClub += c.verifiedByClub;
      if (c.country !== 'UNKNOWN') knownCountries += 1;
    }
    if (knownCountries !== s.golfs.totals.countries) {
      throw new Error(`Consistency guard: byCountry known countries (${knownCountries}) !== totals.countries (${s.golfs.totals.countries})`);
    }
    for (const k of Object.keys(sum) as (keyof GolfMetricsBucket)[]) {
      if (sum[k] !== s.golfs.totals[k]) {
        throw new Error(`Consistency guard: sum(golfs.byCountry.${k}) (${sum[k]}) !== golfs.totals.${k} (${s.golfs.totals[k]})`);
      }
    }
    const esZone = byId.get('espagne');
    const esRow = s.golfs.byCountry.find((c) => c.country === 'ES');
    if (esZone && esRow) {
      for (const k of Object.keys(sum) as (keyof GolfMetricsBucket)[]) {
        if (esZone.golfs[k] !== esRow[k]) {
          throw new Error(`Consistency guard: byZone[espagne].golfs.${k} (${esZone.golfs[k]}) !== golfs.byCountry[ES].${k} (${esRow[k]})`);
        }
      }
    }
  }
}

export async function buildMarketingSnapshot(
  windowDays: number | null = 90,
  zoneFilter: MarketingZoneId | null = null,
  rawFilters?: MarketingSnapshotFilters,
) {
  const filters: MarketingSnapshotFilters = rawFilters ?? {};
  const activeFilters: Record<string, string | boolean> = {};
  if (filters.country) activeFilters.country = filters.country;
  if (filters.region) activeFilters.region = filters.region;
  if (filters.golfId) activeFilters.golfId = filters.golfId;
  if (filters.partner) activeFilters.partner = filters.partner;
  if (filters.platform) activeFilters.platform = filters.platform;
  if (typeof filters.authenticated === 'boolean') activeFilters.authenticated = filters.authenticated;

  // Date d'extraction commune à toutes les fenêtres et au champ `generatedAt`
  const nowMs = Date.now();
  const generatedAt = new Date(nowMs).toISOString();
  const since = windowDays ? new Date(nowMs - windowDays * 86_400_000).toISOString() : null;
  const since7d = new Date(nowMs - 7 * 86_400_000).toISOString();
  const since30d = new Date(nowMs - 30 * 86_400_000).toISOString();

  const evConds: string[] = [];
  const evArgs: unknown[] = [];
  if (since) {
    evConds.push('e.created_at >= ?');
    evArgs.push(since);
  }
  if (filters.platform) {
    evConds.push('e.platform = ?');
    evArgs.push(filters.platform);
  }
  if (filters.country) {
    evConds.push('UPPER(e.country) = ?');
    evArgs.push(filters.country);
  }
  if (filters.region) {
    evConds.push("LOWER(COALESCE(e.region, '')) = LOWER(?)");
    evArgs.push(filters.region);
  }
  if (filters.golfId) {
    evConds.push('e.golf_id = ?');
    evArgs.push(filters.golfId);
  }
  if (typeof filters.authenticated === 'boolean') {
    evConds.push('e.is_authenticated = ?');
    evArgs.push(filters.authenticated);
  }
  const evSinceSql = evConds.length ? ` AND ${evConds.join(' AND ')}` : '';

  const instBaseConds: string[] = [];
  const instBaseArgs: unknown[] = [];
  if (filters.platform) {
    instBaseConds.push('i.platform = ?');
    instBaseArgs.push(filters.platform);
  }
  if (filters.country) {
    instBaseConds.push('UPPER(i.country) = ?');
    instBaseArgs.push(filters.country);
  }
  if (filters.region) {
    instBaseConds.push("LOWER(COALESCE(i.region, '')) = LOWER(?)");
    instBaseArgs.push(filters.region);
  }
  const instBaseSql = instBaseConds.length ? ` AND ${instBaseConds.join(' AND ')}` : '';
  const instSinceSql = `${instBaseSql}${since ? ' AND i.first_seen_at >= ?' : ''}`;
  const instArgs = since ? [...instBaseArgs, since] : [...instBaseArgs];

  const bkConds: string[] = [];
  const bkArgs: unknown[] = [];
  if (since) {
    bkConds.push('b.created_at >= ?');
    bkArgs.push(since);
  }
  if (filters.platform) {
    bkConds.push('b.platform = ?');
    bkArgs.push(filters.platform);
  }
  if (filters.golfId) {
    bkConds.push('b.golf_id = ?');
    bkArgs.push(filters.golfId);
  }
  if (filters.partner) {
    bkConds.push('b.channel = ?');
    bkArgs.push(filters.partner);
  }
  if (typeof filters.authenticated === 'boolean') {
    bkConds.push(filters.authenticated ? 'b.user_id IS NOT NULL' : 'b.user_id IS NULL');
  }
  const bkSinceSql = bkConds.length ? ` AND ${bkConds.join(' AND ')}` : '';

  const ocConds: string[] = [];
  const ocArgs: unknown[] = [];
  if (since) {
    ocConds.push('o.created_at >= ?');
    ocArgs.push(since);
  }
  if (filters.platform) {
    ocConds.push('o.platform = ?');
    ocArgs.push(filters.platform);
  }
  if (filters.country) {
    ocConds.push('UPPER(o.country) = ?');
    ocArgs.push(filters.country);
  }
  if (filters.region) {
    ocConds.push("LOWER(COALESCE(o.region, '')) = LOWER(?)");
    ocArgs.push(filters.region);
  }
  if (filters.golfId) {
    ocConds.push('o.golf_id = ?');
    ocArgs.push(filters.golfId);
  }
  if (filters.partner) {
    ocConds.push('o.partner = ?');
    ocArgs.push(filters.partner);
  }
  if (typeof filters.authenticated === 'boolean') {
    ocConds.push('o.is_authenticated = ?');
    ocArgs.push(filters.authenticated);
  }
  const ocSinceSql = ocConds.length ? ` AND ${ocConds.join(' AND ')}` : '';

  const userSinceSql = since ? ' WHERE created_at >= ?' : '';
  const userArgs = since ? [since] : [];

  // Lot 1 : catalogue golfs unifié + installations + séries quotidiennes (uniquement des SELECT)
  const [catalog, installsByCityRows, installsByDay, activityByCountry, activityByDay, bookingsByDay] = await Promise.all([
    loadUnifiedGolfCatalog((lat, lon) => zoneOf(lat, lon, null)?.country ?? null),
    // Requête atomique unique pour installations (totaux, fenêtre, par plateforme, par pays et par zone) + utilisateurs actifs
    db.all<{
      country: string;
      city: string;
      total: number;
      ios: number;
      android: number;
      web: number;
      inWindow: number;
      iosInWindow: number;
      androidInWindow: number;
      webInWindow: number;
      active7d: number;
      active30d: number;
      activeInWindow: number;
    }>(
      `SELECT COALESCE(NULLIF(TRIM(i.country), ''), '') AS country,
              COALESCE(NULLIF(TRIM(i.city), ''), '') AS city,
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int AS ios,
              COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int AS android,
              COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int AS web,
              ${since ? 'COALESCE(SUM(CASE WHEN i.first_seen_at >= ? THEN 1 ELSE 0 END), 0)::int' : 'COUNT(*)::int'} AS "inWindow",
              ${since ? "COALESCE(SUM(CASE WHEN i.first_seen_at >= ? AND i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int" : "COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int"} AS "iosInWindow",
              ${since ? "COALESCE(SUM(CASE WHEN i.first_seen_at >= ? AND i.platform = 'android' THEN 1 ELSE 0 END), 0)::int" : "COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int"} AS "androidInWindow",
              ${since ? "COALESCE(SUM(CASE WHEN i.first_seen_at >= ? AND i.platform = 'web' THEN 1 ELSE 0 END), 0)::int" : "COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int"} AS "webInWindow",
              COALESCE(SUM(CASE WHEN i.last_seen_at >= ? THEN 1 ELSE 0 END), 0)::int AS "active7d",
              COALESCE(SUM(CASE WHEN i.last_seen_at >= ? THEN 1 ELSE 0 END), 0)::int AS "active30d",
              ${since ? 'COALESCE(SUM(CASE WHEN i.last_seen_at >= ? THEN 1 ELSE 0 END), 0)::int' : 'COUNT(*)::int'} AS "activeInWindow"
       FROM analytics_installs i
       WHERE i.install_id NOT IN (${EXCLUDED_INSTALLS})${instBaseSql}
       GROUP BY 1, 2`,
      ...(since ? [since, since, since, since, since7d, since30d, since, ...instBaseArgs] : [since7d, since30d, ...instBaseArgs]),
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

  // Lot 2 : événements parcours, réservations, favoris, sessions distinctes, comptes & communauté
  const [
    courseEventsRows,
    bookingsAggRows,
    favoritesAggRows,
    sessionLocRows,
    zoneSearchAndPageRows,
    accountsTotals,
    accountsByLang,
    outingsRow,
    reviewsRow,
    pushByPlatform,
    clubPortalTokens,
  ] = await Promise.all([
    // Activité par parcours (non tronquée avant agrégation par zone ; top 100 appliqué ensuite)
    db.all<{
      golfId: string;
      fallbackName: string;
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
              MAX(COALESCE(e.golf_name, e.golf_id)) AS "fallbackName",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_view' THEN 1 ELSE 0 END), 0)::int AS views,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_map_click' THEN 1 ELSE 0 END), 0)::int AS "mapClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_book_click' THEN 1 ELSE 0 END), 0)::int AS "bookingClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_website_click' THEN 1 ELSE 0 END), 0)::int AS "websiteClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_call_click' THEN 1 ELSE 0 END), 0)::int AS "callClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_directions_click' THEN 1 ELSE 0 END), 0)::int AS "directionsClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_share' THEN 1 ELSE 0 END), 0)::int AS shares,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_favorite' THEN 1 ELSE 0 END), 0)::int AS "favoriteClicks"
       FROM analytics_events e
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS}) AND e.golf_id IS NOT NULL${evSinceSql}
       GROUP BY e.golf_id`,
      ...evArgs,
    ),
    // Requête atomique unique pour réservations (totaux, par canal, par plateforme, par golf et par zone)
    db.all<{
      golfId: string;
      fallbackName: string;
      channel: string;
      platform: string;
      status: string;
      cnt: number;
    }>(
      `SELECT b.golf_id AS "golfId",
              MAX(COALESCE(b.golf_name, b.golf_id)) AS "fallbackName",
              b.channel,
              b.platform,
              b.status,
              COUNT(*)::int AS cnt
       FROM booking_events b
       WHERE ${NOT_OWNER_BOOKING}${bkSinceSql}
       GROUP BY b.golf_id, b.channel, b.platform, b.status`,
      ...bkArgs,
    ),
    // Requête atomique unique pour favoris actifs (totaux, top golfs et par zone)
    db.all<{ golfId: string; fallbackName: string; count: number }>(
      `SELECT f.golf_id AS "golfId",
              MAX(COALESCE(f.name, f.golf_id)) AS "fallbackName",
              COUNT(*)::int AS count
       FROM user_favorites f
       WHERE f.removed_at IS NULL AND f.is_demo = false
       GROUP BY f.golf_id`,
    ),
    // Sessions distinctes par localisation (dédoublonnées par zone via Set pour éviter tout double comptage multi-villes)
    db.all<{ sessionId: string; country: string; city: string }>(
      `SELECT DISTINCT e.session_id AS "sessionId",
              COALESCE(NULLIF(TRIM(e.country), ''), '') AS country,
              COALESCE(NULLIF(TRIM(e.city), ''), '') AS city
       FROM analytics_events e
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS})${evSinceSql}`,
      ...evArgs,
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

  // Lot 3 (P1) : audience enrichie (connecté oui/non, acquisition UTM/référent, comparateur, 0 résultat) + clics sortants côté serveur
  const [audienceSummaryRow, acqUtmRows, acqRefRows, outboundAggRows] = await Promise.all([
    db.get<{
      authenticatedEvents: number;
      guestEvents: number;
      unknownEvents: number;
      authenticatedSessions: number;
      guestSessions: number;
      priceCompareOpens: number;
      searchNoResultEv: number;
      searchZeroMeta: number;
    }>(
      `SELECT COALESCE(SUM(CASE WHEN e.is_authenticated = true THEN 1 ELSE 0 END), 0)::int AS "authenticatedEvents",
              COALESCE(SUM(CASE WHEN e.is_authenticated = false THEN 1 ELSE 0 END), 0)::int AS "guestEvents",
              COALESCE(SUM(CASE WHEN e.is_authenticated IS NULL THEN 1 ELSE 0 END), 0)::int AS "unknownEvents",
              COUNT(DISTINCT CASE WHEN e.is_authenticated = true THEN e.session_id END)::int AS "authenticatedSessions",
              COUNT(DISTINCT CASE WHEN e.is_authenticated = false THEN e.session_id END)::int AS "guestSessions",
              COALESCE(SUM(CASE WHEN e.event_type = 'price_compare_open' THEN 1 ELSE 0 END), 0)::int AS "priceCompareOpens",
              COALESCE(SUM(CASE WHEN e.event_type = 'search_no_result' THEN 1 ELSE 0 END), 0)::int AS "searchNoResultEv",
              COALESCE(SUM(CASE WHEN e.event_type = 'search' AND COALESCE(e.meta->>'results', '') = '0' THEN 1 ELSE 0 END), 0)::int AS "searchZeroMeta"
       FROM analytics_events e
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS})${evSinceSql}`,
      ...evArgs,
    ),
    db.all<{ source: string; medium: string | null; campaign: string | null; sessions: number; installs: number }>(
      `SELECT e.utm_source AS source,
              e.utm_medium AS medium,
              e.utm_campaign AS campaign,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COUNT(DISTINCT e.install_id)::int AS installs
       FROM analytics_events e
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS})
         AND e.event_type = 'session_start'
         AND e.utm_source IS NOT NULL${evSinceSql}
       GROUP BY e.utm_source, e.utm_medium, e.utm_campaign
       ORDER BY sessions DESC, installs DESC
       LIMIT 25`,
      ...evArgs,
    ),
    db.all<{ domain: string; sessions: number; installs: number }>(
      `SELECT e.referrer_domain AS domain,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COUNT(DISTINCT e.install_id)::int AS installs
       FROM analytics_events e
       WHERE e.install_id NOT IN (${EXCLUDED_INSTALLS})
         AND e.event_type = 'session_start'
         AND e.referrer_domain IS NOT NULL${evSinceSql}
       GROUP BY e.referrer_domain
       ORDER BY sessions DESC, installs DESC
       LIMIT 25`,
      ...evArgs,
    ),
    db.all<{
      day: string;
      golfId: string;
      fallbackName: string;
      partner: string;
      channel: string;
      platform: string;
      qualified: boolean;
      disqualifyReason: string | null;
      golferKey: string | null;
      cnt: number;
    }>(
      `SELECT to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              o.golf_id AS "golfId",
              MAX(COALESCE(o.golf_name, o.golf_id)) AS "fallbackName",
              o.partner,
              o.channel,
              o.platform,
              o.qualified,
              o.disqualify_reason AS "disqualifyReason",
              CASE WHEN o.qualified THEN COALESCE(o.visitor_hash, o.id) ELSE NULL END AS "golferKey",
              COUNT(*)::int AS cnt
       FROM outbound_clicks o
       WHERE ${NOT_OWNER_OUTBOUND}${ocSinceSql}
       GROUP BY 1, o.golf_id, o.partner, o.channel, o.platform, o.qualified, o.disqualify_reason, 9`,
      ...ocArgs,
    ),
  ]);

  // ── 1. Agrégation unifiée des golfs (par pays, par zone et totaux mondiaux issus du même catalogue) ──
  const zoneMap = new Map(
    MARKETING_ZONES.map((z) => [
      z.id,
      {
        id: z.id,
        label: z.label,
        scope: z.scope,
        golfs: emptyGolfMetricsBucket(),
        installs: { total: 0, ios: 0, android: 0, web: 0, inWindow: 0 },
        activeUsers: { last7Days: 0, last30Days: 0, inWindow: 0, sessionsInWindow: 0 },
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
        outboundClicks: { total: 0, rawClicks: 0, qualified: 0, validClicks: 0, uniqueGolfers: 0 },
        bookings: { attempts: 0, confirmed: 0 },
        favorites: { totalActive: 0, uniqueGolfs: 0 },
      },
    ]),
  );

  const countryBuckets = new Map<string, GolfMetricsBucket>();
  for (const c of catalog.courses) {
    let cb = countryBuckets.get(c.country);
    if (!cb) {
      cb = emptyGolfMetricsBucket();
      countryBuckets.set(c.country, cb);
    }
    addCourseToMetricsBucket(cb, c);
    for (const zid of c.zones) {
      addCourseToMetricsBucket(zoneMap.get(zid)!.golfs, c);
    }
  }

  const golfsByCountry = [...countryBuckets.entries()]
    .map(([country, b]) => ({ country, ...b }))
    .sort((a, b) => b.totalGolfs - a.totalGolfs || a.country.localeCompare(b.country));

  const worldZone = zoneMap.get('monde')!;
  const knownCountryCount = golfsByCountry.filter((r) => r.country !== 'UNKNOWN').length;

  // ── 2. Agrégation atomique des installations & utilisateurs actifs ──
  const installsTotals = { total: 0, ios: 0, android: 0, web: 0 };
  const installsInWindow = { total: 0, ios: 0, android: 0, web: 0 };
  const installsCountryMap = new Map<string, { country: string; total: number; ios: number; android: number; web: number }>();

  for (const r of installsByCityRows) {
    installsTotals.total += r.total;
    installsTotals.ios += r.ios;
    installsTotals.android += r.android;
    installsTotals.web += r.web;
    installsInWindow.total += r.inWindow;
    installsInWindow.ios += r.iosInWindow;
    installsInWindow.android += r.androidInWindow;
    installsInWindow.web += r.webInWindow;

    const cc = r.country || 'UNKNOWN';
    let cr = installsCountryMap.get(cc);
    if (!cr) {
      cr = { country: cc, total: 0, ios: 0, android: 0, web: 0 };
      installsCountryMap.set(cc, cr);
    }
    cr.total += r.total;
    cr.ios += r.ios;
    cr.android += r.android;
    cr.web += r.web;

    for (const zid of zonesForVisitorLocation(r.country, r.city)) {
      const z = zoneMap.get(zid)!;
      z.installs.total += r.total;
      z.installs.ios += r.ios;
      z.installs.android += r.android;
      z.installs.web += r.web;
      z.installs.inWindow += r.inWindow;
      z.activeUsers.last7Days += r.active7d;
      z.activeUsers.last30Days += r.active30d;
      z.activeUsers.inWindow += r.activeInWindow;
    }
  }
  const installsByCountry = [...installsCountryMap.values()]
    .sort((a, b) => b.total - a.total || a.country.localeCompare(b.country))
    .slice(0, 80);

  // Sessions distinctes dédoublonnées par zone
  const zoneSessionSets = new Map<MarketingZoneId, Set<string>>(MARKETING_ZONES.map((z) => [z.id, new Set<string>()]));
  for (const r of sessionLocRows) {
    for (const zid of zonesForVisitorLocation(r.country, r.city)) {
      zoneSessionSets.get(zid)!.add(r.sessionId);
    }
  }
  for (const z of MARKETING_ZONES) {
    zoneMap.get(z.id)!.activeUsers.sessionsInWindow = zoneSessionSets.get(z.id)!.size;
  }

  // ── 3. Recherches, pages destinations et activité par parcours (canonique via catalog.byId) ──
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

  const resolveCourseMeta = (
    golfId: string,
    fallbackName: string,
  ): { canonicalId: string; golfName: string; country: string | null; zones: MarketingZoneId[] } => {
    const course: UnifiedGolfCourse | undefined = catalog.byId.get(golfId);
    if (course) {
      return {
        canonicalId: course.id,
        golfName: course.name,
        country: course.country !== 'UNKNOWN' ? course.country : null,
        zones: course.zones,
      };
    }
    return { canonicalId: golfId, golfName: fallbackName || golfId, country: null, zones: ['monde'] };
  };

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

  for (const r of courseEventsRows) {
    const meta = resolveCourseMeta(r.golfId, r.fallbackName);
    let entry = golfMap.get(meta.canonicalId);
    if (!entry) {
      entry = {
        golfId: meta.canonicalId,
        golfName: meta.golfName,
        country: meta.country,
        views: 0,
        mapClicks: 0,
        bookingClicks: 0,
        websiteClicks: 0,
        callClicks: 0,
        directionsClicks: 0,
        shares: 0,
        favoriteClicks: 0,
        bookingAttempts: 0,
        bookingConfirmed: 0,
      };
      golfMap.set(meta.canonicalId, entry);
    }
    entry.views += r.views;
    entry.mapClicks += r.mapClicks;
    entry.bookingClicks += r.bookingClicks;
    entry.websiteClicks += r.websiteClicks;
    entry.callClicks += r.callClicks;
    entry.directionsClicks += r.directionsClicks;
    entry.shares += r.shares;
    entry.favoriteClicks += r.favoriteClicks;

    for (const zid of meta.zones) {
      const z = zoneMap.get(zid)!;
      z.activity.golfViews += r.views;
      z.activity.mapClicks += r.mapClicks;
      z.activity.bookingClicks += r.bookingClicks;
      z.activity.websiteClicks += r.websiteClicks;
      z.activity.callClicks += r.callClicks;
      z.activity.directionsClicks += r.directionsClicks;
      z.activity.shares += r.shares;
      z.activity.favoriteClicks += r.favoriteClicks;
    }
  }

  // ── 4. Réservations agrégées atomiquement ──
  let attempts = 0;
  let confirmed = 0;
  let notBooked = 0;
  let pending = 0;
  const channelMap = new Map<string, { channel: string; attempts: number; confirmed: number }>();
  const platformMap = new Map<string, { platform: string; attempts: number; confirmed: number }>();
  const bookingByCanonicalGolf = new Map<string, { meta: ReturnType<typeof resolveCourseMeta>; attempts: number; confirmed: number }>();

  for (const r of bookingsAggRows) {
    const isConfirmed = r.status === 'confirmed';
    const conf = isConfirmed ? r.cnt : 0;
    attempts += r.cnt;
    confirmed += conf;
    if (r.status === 'not_booked') notBooked += r.cnt;
    else if (r.status === 'attempted') pending += r.cnt;

    let ch = channelMap.get(r.channel);
    if (!ch) {
      ch = { channel: r.channel, attempts: 0, confirmed: 0 };
      channelMap.set(r.channel, ch);
    }
    ch.attempts += r.cnt;
    ch.confirmed += conf;

    let pl = platformMap.get(r.platform);
    if (!pl) {
      pl = { platform: r.platform, attempts: 0, confirmed: 0 };
      platformMap.set(r.platform, pl);
    }
    pl.attempts += r.cnt;
    pl.confirmed += conf;

    const meta = resolveCourseMeta(r.golfId, r.fallbackName);
    let bg = bookingByCanonicalGolf.get(meta.canonicalId);
    if (!bg) {
      bg = { meta, attempts: 0, confirmed: 0 };
      bookingByCanonicalGolf.set(meta.canonicalId, bg);
    }
    bg.attempts += r.cnt;
    bg.confirmed += conf;

    for (const zid of meta.zones) {
      const z = zoneMap.get(zid)!;
      z.bookings.attempts += r.cnt;
      z.bookings.confirmed += conf;
    }
  }

  for (const bg of bookingByCanonicalGolf.values()) {
    const existing = golfMap.get(bg.meta.canonicalId);
    if (existing) {
      existing.bookingAttempts = bg.attempts;
      existing.bookingConfirmed = bg.confirmed;
      existing.bookingClicks = Math.max(existing.bookingClicks, bg.attempts);
      if (!existing.country && bg.meta.country) existing.country = bg.meta.country;
    } else {
      golfMap.set(bg.meta.canonicalId, {
        golfId: bg.meta.canonicalId,
        golfName: bg.meta.golfName,
        country: bg.meta.country,
        views: 0,
        mapClicks: 0,
        bookingClicks: bg.attempts,
        websiteClicks: 0,
        callClicks: 0,
        directionsClicks: 0,
        shares: 0,
        favoriteClicks: 0,
        bookingAttempts: bg.attempts,
        bookingConfirmed: bg.confirmed,
      });
    }
  }

  const bookingsByChannel = [...channelMap.values()].sort((a, b) => b.attempts - a.attempts || a.channel.localeCompare(b.channel));
  const bookingsByPlatform = [...platformMap.values()].sort((a, b) => b.attempts - a.attempts || a.platform.localeCompare(b.platform));

  // ── 4b. Clics sortants côté serveur (/go/:offer, modèle « B protégé ») agrégés atomiquement ──
  // Les ensembles `Set<string>` dédoublonnent les empreintes journalières HMAC en mémoire uniquement
  // (aucune empreinte n'est jamais renvoyée dans la sortie JSON).
  let ocTotal = 0;
  let ocQualified = 0;
  let ocDisqualified = 0;
  const ocTotalGolfers = new Set<string>();
  const ocZoneGolfers = new Map<MarketingZoneId, Set<string>>(MARKETING_ZONES.map((z) => [z.id, new Set<string>()]));
  const ocByReason = { bot: 0, duplicate_30m: 0, rate_burst: 0 };
  const ocDayMap = new Map<string, { day: string; total: number; qualified: number; golfers: Set<string> }>();
  const ocPartnerMap = new Map<string, { partner: string; total: number; qualified: number; golfers: Set<string> }>();
  const ocChannelMap = new Map<string, { channel: string; total: number; qualified: number; golfers: Set<string> }>();
  const ocPlatformMap = new Map<string, { platform: string; total: number; qualified: number; golfers: Set<string> }>();
  const ocGolfMap = new Map<string, { golfId: string; golfName: string; country: string | null; total: number; qualified: number; golfers: Set<string> }>();

  for (const r of outboundAggRows) {
    const qCnt = r.qualified ? r.cnt : 0;
    const gKey = r.qualified && r.golferKey ? `${r.day}:${r.golferKey}` : null;
    ocTotal += r.cnt;
    ocQualified += qCnt;
    if (gKey) ocTotalGolfers.add(gKey);
    if (!r.qualified) {
      ocDisqualified += r.cnt;
      if (r.disqualifyReason === 'bot') ocByReason.bot += r.cnt;
      else if (r.disqualifyReason === 'duplicate_30m') ocByReason.duplicate_30m += r.cnt;
      else if (r.disqualifyReason === 'rate_burst') ocByReason.rate_burst += r.cnt;
    }

    let dm = ocDayMap.get(r.day);
    if (!dm) {
      dm = { day: r.day, total: 0, qualified: 0, golfers: new Set<string>() };
      ocDayMap.set(r.day, dm);
    }
    dm.total += r.cnt;
    dm.qualified += qCnt;
    if (gKey) dm.golfers.add(gKey);

    let pm = ocPartnerMap.get(r.partner);
    if (!pm) {
      pm = { partner: r.partner, total: 0, qualified: 0, golfers: new Set<string>() };
      ocPartnerMap.set(r.partner, pm);
    }
    pm.total += r.cnt;
    pm.qualified += qCnt;
    if (gKey) pm.golfers.add(gKey);

    let cm = ocChannelMap.get(r.channel);
    if (!cm) {
      cm = { channel: r.channel, total: 0, qualified: 0, golfers: new Set<string>() };
      ocChannelMap.set(r.channel, cm);
    }
    cm.total += r.cnt;
    cm.qualified += qCnt;
    if (gKey) cm.golfers.add(gKey);

    let plm = ocPlatformMap.get(r.platform);
    if (!plm) {
      plm = { platform: r.platform, total: 0, qualified: 0, golfers: new Set<string>() };
      ocPlatformMap.set(r.platform, plm);
    }
    plm.total += r.cnt;
    plm.qualified += qCnt;
    if (gKey) plm.golfers.add(gKey);

    const meta = resolveCourseMeta(r.golfId, r.fallbackName);
    let gm = ocGolfMap.get(meta.canonicalId);
    if (!gm) {
      gm = { golfId: meta.canonicalId, golfName: meta.golfName, country: meta.country, total: 0, qualified: 0, golfers: new Set<string>() };
      ocGolfMap.set(meta.canonicalId, gm);
    }
    gm.total += r.cnt;
    gm.qualified += qCnt;
    if (gKey) gm.golfers.add(gKey);

    for (const zid of meta.zones) {
      const z = zoneMap.get(zid)!;
      z.outboundClicks.total += r.cnt;
      z.outboundClicks.rawClicks += r.cnt;
      z.outboundClicks.qualified += qCnt;
      z.outboundClicks.validClicks += qCnt;
      if (gKey) ocZoneGolfers.get(zid)!.add(gKey);
    }
  }
  for (const z of MARKETING_ZONES) {
    zoneMap.get(z.id)!.outboundClicks.uniqueGolfers = ocZoneGolfers.get(z.id)!.size;
  }

  const outboundByDay = [...ocDayMap.values()]
    .map(({ day, total, qualified, golfers }) => ({
      day,
      total,
      rawClicks: total,
      qualified,
      validClicks: qualified,
      uniqueGolfers: golfers.size,
    }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const outboundByPartner = [...ocPartnerMap.values()]
    .map(({ partner, total, qualified, golfers }) => ({
      partner,
      total,
      rawClicks: total,
      qualified,
      validClicks: qualified,
      uniqueGolfers: golfers.size,
    }))
    .sort((a, b) => b.qualified - a.qualified || b.total - a.total || a.partner.localeCompare(b.partner));
  const outboundByChannel = [...ocChannelMap.values()]
    .map(({ channel, total, qualified, golfers }) => ({
      channel,
      total,
      rawClicks: total,
      qualified,
      validClicks: qualified,
      uniqueGolfers: golfers.size,
    }))
    .sort((a, b) => b.qualified - a.qualified || b.total - a.total || a.channel.localeCompare(b.channel));
  const outboundByPlatform = [...ocPlatformMap.values()]
    .map(({ platform, total, qualified, golfers }) => ({
      platform,
      total,
      rawClicks: total,
      qualified,
      validClicks: qualified,
      uniqueGolfers: golfers.size,
    }))
    .sort((a, b) => b.qualified - a.qualified || b.total - a.total || a.platform.localeCompare(b.platform));
  const outboundTopGolfs = [...ocGolfMap.values()]
    .map(({ golfId, golfName, country, total, qualified, golfers }) => ({
      golfId,
      golfName,
      country,
      total,
      rawClicks: total,
      qualified,
      validClicks: qualified,
      uniqueGolfers: golfers.size,
    }))
    .sort((a, b) => b.qualified - a.qualified || b.total - a.total || a.golfName.localeCompare(b.golfName))
    .slice(0, 100);
  const zeroResultSearches = Math.max(audienceSummaryRow?.searchNoResultEv ?? 0, audienceSummaryRow?.searchZeroMeta ?? 0);

  const topGolfs = [...golfMap.values()]
    .sort((a, b) => {
      const score = (x: typeof a) => x.bookingClicks * 3 + x.views + x.websiteClicks + x.callClicks + x.directionsClicks + x.favoriteClicks;
      return score(b) - score(a);
    })
    .slice(0, 100);

  // ── 5. Favoris agrégés atomiquement (résolus via catalog.byId) ──
  const favByCanonical = new Map<string, { golfId: string; golfName: string; country: string | null; count: number; zones: MarketingZoneId[] }>();
  for (const r of favoritesAggRows) {
    const meta = resolveCourseMeta(r.golfId, r.fallbackName);
    let entry = favByCanonical.get(meta.canonicalId);
    if (!entry) {
      entry = { golfId: meta.canonicalId, golfName: meta.golfName, country: meta.country, count: 0, zones: meta.zones };
      favByCanonical.set(meta.canonicalId, entry);
    }
    entry.count += r.count;
  }
  let favoritesTotalActive = 0;
  for (const f of favByCanonical.values()) {
    favoritesTotalActive += f.count;
    for (const zid of f.zones) {
      const z = zoneMap.get(zid)!;
      z.favorites.totalActive += f.count;
      z.favorites.uniqueGolfs += 1;
    }
  }
  const favoritesByGolf = [...favByCanonical.values()]
    .map(({ golfId, golfName, country, count }) => ({ golfId, golfName, country, count }))
    .sort((a, b) => b.count - a.count || a.golfName.localeCompare(b.golfName))
    .slice(0, 100);

  // ── 6. Fusion quotidienne (activité + réservations) ──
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

  const allZones = MARKETING_ZONES.map((z) => zoneMap.get(z.id)!);
  const byZone = zoneFilter ? allZones.filter((z) => z.id === zoneFilter) : allZones;
  const priceReliabilityFull: PriceReliabilityReport = await buildPriceReliabilityReport(catalog.courses, {
    now: new Date(nowMs),
    persist: false,
  });
  const priceReliability: PriceReliabilityReport = zoneFilter
    ? {
        ...priceReliabilityFull,
        byZone: priceReliabilityFull.byZone.filter((z) => z.id === zoneFilter),
        weeklyHistory: priceReliabilityFull.weeklyHistory.filter((r) => r.zone === zoneFilter),
      }
    : priceReliabilityFull;

  const fullSnapshot = {
    schemaVersion: 1,
    generatedAt,
    windowDays,
    ...(zoneFilter ? { zoneFilter } : {}),
    ...(Object.keys(activeFilters).length ? { filters: activeFilters } : {}),
    privacy: 'Aggregated anonymous metrics only. Owner/test devices excluded. No emails, names, IPs, device IDs, or message contents.',
    byZone: allZones,
    priceReliability: priceReliabilityFull,
    golfs: {
      totals: {
        totalGolfs: worldZone.golfs.totalGolfs,
        worldGolfs: worldZone.golfs.totalGolfs,
        countries: knownCountryCount,
        contactable: worldZone.golfs.contactable,
        withWebsite: worldZone.golfs.withWebsite,
        withBookingUrl: worldZone.golfs.withBookingUrl,
        withDirectBooking: worldZone.golfs.withDirectBooking,
        withLiveAvailability: worldZone.golfs.withLiveAvailability,
        withPrice: worldZone.golfs.withPrice,
        curatedGolfs: worldZone.golfs.curatedGolfs,
        curatedWithPrice: worldZone.golfs.curatedWithPrice,
        verifiedByClub: worldZone.golfs.verifiedByClub,
        catalogSources: catalog.sources,
      },
      byCountry: golfsByCountry,
    },
    installs: {
      totals: installsTotals,
      inWindow: installsInWindow,
      byPlatform: [
        { platform: 'ios', total: installsTotals.ios, inWindow: installsInWindow.ios },
        { platform: 'android', total: installsTotals.android, inWindow: installsInWindow.android },
        { platform: 'web', total: installsTotals.web, inWindow: installsInWindow.web },
      ],
      byDay: installsByDay,
      byCountry: installsByCountry,
    },
    activeUsers: { ...worldZone.activeUsers },
    audience: {
      authenticatedSplit: {
        authenticatedEvents: audienceSummaryRow?.authenticatedEvents ?? 0,
        guestEvents: audienceSummaryRow?.guestEvents ?? 0,
        unknownEvents: audienceSummaryRow?.unknownEvents ?? 0,
        authenticatedSessions: audienceSummaryRow?.authenticatedSessions ?? 0,
        guestSessions: audienceSummaryRow?.guestSessions ?? 0,
      },
      priceCompareOpens: audienceSummaryRow?.priceCompareOpens ?? 0,
      zeroResultSearches,
      acquisition: {
        byUtmSource: acqUtmRows,
        byReferrerDomain: acqRefRows,
      },
    },
    outboundClicks: {
      totals: {
        total: ocTotal,
        rawClicks: ocTotal,
        qualified: ocQualified,
        validClicks: ocQualified,
        uniqueGolfers: ocTotalGolfers.size,
        disqualified: ocDisqualified,
        byReason: ocByReason,
        countingModel: 'b_protected_daily_hmac_sha256',
        duplicateWindowMinutes: OUTBOUND_DUPLICATE_WINDOW_MINUTES,
        retentionDays: OUTBOUND_CLICKS_RETENTION_DAYS,
      },
      byDay: outboundByDay,
      byPartner: outboundByPartner,
      byChannel: outboundByChannel,
      byPlatform: outboundByPlatform,
      byZone: allZones.map((z) => ({
        id: z.id,
        total: z.outboundClicks.total,
        rawClicks: z.outboundClicks.rawClicks,
        qualified: z.outboundClicks.qualified,
        validClicks: z.outboundClicks.validClicks,
        uniqueGolfers: z.outboundClicks.uniqueGolfers,
      })),
      topGolfs: outboundTopGolfs,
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
        notBooked,
        pending,
        conversionRatePct: attempts ? Math.round((confirmed / attempts) * 1000) / 10 : 0,
      },
      byChannel: bookingsByChannel,
      byPlatform: bookingsByPlatform,
    },
    favorites: {
      totalActive: favoritesTotalActive,
      uniqueGolfs: favByCanonical.size,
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
      verifiedClubs: worldZone.golfs.verifiedByClub,
      tokensIssued: clubPortalTokens?.issued ?? 0,
      tokensUsed: clubPortalTokens?.used ?? 0,
    },
  };

  // Contrôle systématique de cohérence interne avant retour (sur les 4 zones complètes)
  assertSnapshotConsistency(fullSnapshot);
  assertPriceReliabilityInvariants(priceReliabilityFull.byZone);

  const snapshot = zoneFilter ? { ...fullSnapshot, byZone, priceReliability } : fullSnapshot;
  assertNoPiiInSnapshot(snapshot);
  return snapshot;
}

/** Version compacte optimisée pour ChatGPT (MCP `getMarketingSummary` et `/api/admin/marketing-snapshot/summary`). */
export async function buildMarketingSnapshotSummary(
  windowDays: number | null = 90,
  zoneFilter: MarketingZoneId | null = null,
  rawFilters?: MarketingSnapshotFilters,
) {
  const full = await buildMarketingSnapshot(windowDays, zoneFilter, rawFilters);
  const summary = {
    schemaVersion: full.schemaVersion,
    mode: 'summary' as const,
    generatedAt: full.generatedAt,
    windowDays: full.windowDays,
    ...(zoneFilter ? { zoneFilter } : {}),
    ...('filters' in full && full.filters ? { filters: full.filters } : {}),
    privacy: full.privacy,
    byZone: full.byZone,
    priceReliability: full.priceReliability,
    golfs: {
      totals: full.golfs.totals,
      topCountries: full.golfs.byCountry.slice(0, 20),
    },
    installs: {
      totals: full.installs.totals,
      inWindow: full.installs.inWindow,
      byPlatform: full.installs.byPlatform,
      topCountries: full.installs.byCountry.slice(0, 15),
    },
    activeUsers: full.activeUsers,
    audience: {
      ...full.audience,
      acquisition: {
        byUtmSource: full.audience.acquisition.byUtmSource.slice(0, 15),
        byReferrerDomain: full.audience.acquisition.byReferrerDomain.slice(0, 15),
      },
    },
    outboundClicks: {
      ...full.outboundClicks,
      topGolfs: full.outboundClicks.topGolfs.slice(0, 20),
    },
    bookings: full.bookings,
    favorites: {
      totalActive: full.favorites.totalActive,
      uniqueGolfs: full.favorites.uniqueGolfs,
      topGolfs: full.favorites.byGolf.slice(0, 15),
    },
    accounts: full.accounts,
    clubPortal: full.clubPortal,
  };
  assertNoPiiInSnapshot(summary);
  return summary;
}

/** Schéma OpenAPI 3.1.0 public (aucune donnée ni secret) pour l'import direct dans ChatGPT Custom GPT Actions. */
export function buildMarketingOpenApiSpec(origin = 'https://www.golfissa.com') {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const daysParam = {
    name: 'days',
    in: 'query',
    required: false,
    description: 'Fenêtre temporelle en jours (7, 30, 90, 180, 365 ou all). Défaut : 90.',
    schema: { type: 'string', enum: ['7', '30', '90', '180', '365', 'all'], default: '90' },
  };
  const zoneParam = {
    name: 'zone',
    in: 'query',
    required: false,
    description: 'Filtrer byZone sur une zone précise : marbella, costa-del-sol, espagne ou monde. Omis = les 4 zones (emboîtées, ne pas additionner).',
    schema: { type: 'string', enum: ['marbella', 'costa-del-sol', 'espagne', 'monde'] },
  };
  const countryParam = {
    name: 'country',
    in: 'query',
    required: false,
    description: 'Filtrer l’audience, les installations et les clics sortants par code pays ISO-2 (ex. ES, FR, CH, DE, NL).',
    schema: { type: 'string', pattern: '^[A-Z]{2}$' },
  };
  const regionParam = {
    name: 'region',
    in: 'query',
    required: false,
    description: 'Filtrer l’audience, les installations et les clics sortants par région (ex. Andalusia, Geneva).',
    schema: { type: 'string' },
  };
  const golfIdParam = {
    name: 'golfId',
    in: 'query',
    required: false,
    description: 'Filtrer l’activité, les réservations et les clics sortants sur un club précis (ex. osm-r3299800).',
    schema: { type: 'string' },
  };
  const partnerParam = {
    name: 'partner',
    in: 'query',
    required: false,
    description: 'Filtrer les clics sortants par partenaire ou moteur (ex. golfmanager, teeone, greenfee365, leadingcourses, club_direct, club_website).',
    schema: { type: 'string' },
  };
  const platformParam = {
    name: 'platform',
    in: 'query',
    required: false,
    description: 'Filtrer par plateforme : web, ios ou android.',
    schema: { type: 'string', enum: ['web', 'ios', 'android'] },
  };
  const authenticatedParam = {
    name: 'authenticated',
    in: 'query',
    required: false,
    description: 'Filtrer par état de connexion anonyme : yes (connecté) ou no (sans compte).',
    schema: { type: 'string', enum: ['yes', 'no'] },
  };
  const allParams = [daysParam, zoneParam, countryParam, regionParam, golfIdParam, partnerParam, platformParam, authenticatedParam];
  return {
    openapi: '3.1.0',
    info: {
      title: 'GolFissa Marketing Analytics API (Read-Only)',
      version: '1.4.0',
      description:
        'API strictement en lecture seule (GET uniquement) exposant des indicateurs marketing agrégés et anonymes de GolFissa issus du catalogue unifié et dédoublonné pour Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde (zones emboîtées : ne jamais les additionner), incluant les clics sortants côté serveur (/go/, modèle « B protégé » par empreinte journalière HMAC-SHA256 sans IP ni suivi inter-jours : clics bruts, clics valides et golfeurs uniques par jour, golf, partenaire, canal, plateforme et zone), la source d’acquisition (UTM / domaine), les ouvertures comparateur, les recherches sans résultat et la répartition connecté / sans compte. Aucune donnée personnelle.',
    },
    servers: [{ url: cleanOrigin, description: 'Production GolFissa' }],
    security: [{ bearerAuth: [] }],
    paths: {
      '/api/admin/marketing-snapshot/summary': {
        get: {
          operationId: 'getMarketingSummary',
          'x-openai-isConsequential': false,
          summary: 'Résumé marketing compact par zone (recommandé pour ChatGPT)',
          description:
            'Renvoie les indicateurs agrégés et anonymes pour Marbella, la Costa del Sol, l’Espagne et le monde, plus les clics sortants prouvés côté serveur (/go/, qualifiés vs filtrés), l’acquisition UTM/domaine, les comparaisons tarifaires, les recherches sans résultat et le top 20 pays.',
          parameters: allParams,
          responses: {
            '200': {
              description: 'Résumé marketing agrégé et anonyme',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/MarketingSummaryResponse' },
                },
              },
            },
            '401': { description: 'Jeton Bearer absent ou invalide' },
            '503': { description: 'API marketing non configurée côté serveur' },
          },
        },
      },
      '/api/admin/marketing-snapshot': {
        get: {
          operationId: 'getMarketingSnapshot',
          'x-openai-isConsequential': false,
          summary: 'Snapshot marketing complet (tous pays, séries quotidiennes, top 100 golfs)',
          description:
            'Renvoie le snapshot complet incluant byZone, tous les pays (golfs.byCountry), l’audience enrichie, les clics sortants prouvés côté serveur, les séries par jour (installs.byDay, activity.byDay) et le top 100 parcours. Préférer /summary pour les synthèses rapides.',
          parameters: allParams,
          responses: {
            '200': {
              description: 'Snapshot marketing complet agrégé et anonyme',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/MarketingSnapshotResponse' },
                },
              },
            },
            '401': { description: 'Jeton Bearer absent ou invalide' },
            '503': { description: 'API marketing non configurée côté serveur' },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Jeton dédié lecture seule MARKETING_READ_TOKEN (en-tête Authorization: Bearer <token>).',
        },
      },
      schemas: {
        ZoneMetrics: {
          type: 'object',
          properties: {
            id: { type: 'string', enum: ['marbella', 'costa-del-sol', 'espagne', 'monde'] },
            label: { type: 'string' },
            scope: { type: 'string' },
            golfs: {
              type: 'object',
              properties: {
                totalGolfs: { type: 'integer', description: 'Nombre total de parcours uniques recensés dans la zone (catalogue unifié dédoublonné)' },
                contactable: { type: 'integer', description: 'Golfs joignables (téléphone, e-mail, site officiel ou lien de réservation)' },
                withWebsite: { type: 'integer', description: 'Golfs disposant d’un site web officiel' },
                withBookingUrl: { type: 'integer', description: 'Golfs ayant une URL de réservation renseignée' },
                withDirectBooking: { type: 'integer', description: 'Golfs accessibles en réservation directe (moteur temps réel ou page de réservation dédiée, hors simple accueil vitrine)' },
                withLiveAvailability: { type: 'integer', description: 'Golfs avec disponibilités et tarifs en temps réel (Golfmanager live, TeeItUp, ClubV1)' },
                withPrice: { type: 'integer', description: 'Golfs disposant d’au moins un green fee publié/relevé (> 0) ou d’un tarif temps réel' },
                curatedGolfs: { type: 'integer', description: 'Parcours uniques disposant d’une fiche vérifiée (table golfs hors démo)' },
                curatedWithPrice: { type: 'integer', description: 'Fiches vérifiées uniques contenant au moins un green fee (> 0) ou une offre tarifée (> 0)' },
                verifiedByClub: { type: 'integer', description: 'Clubs ayant eux-mêmes confirmé leurs tarifs (price_reliability = verified)' },
              },
            },
            installs: {
              type: 'object',
              properties: {
                total: { type: 'integer' },
                ios: { type: 'integer' },
                android: { type: 'integer' },
                web: { type: 'integer' },
                inWindow: { type: 'integer' },
              },
            },
            activeUsers: {
              type: 'object',
              properties: {
                last7Days: { type: 'integer', description: 'Appareils/visiteurs distincts actifs sur les 7 derniers jours (propriétaire exclu)' },
                last30Days: { type: 'integer', description: 'Appareils/visiteurs distincts actifs sur les 30 derniers jours (propriétaire exclu)' },
                inWindow: { type: 'integer', description: 'Appareils/visiteurs distincts actifs sur la fenêtre demandée' },
                sessionsInWindow: { type: 'integer', description: 'Sessions distinctes dédoublonnées dans la zone sur la fenêtre demandée' },
              },
            },
            activity: { type: 'object' },
            bookings: {
              type: 'object',
              properties: {
                attempts: { type: 'integer' },
                confirmed: { type: 'integer' },
              },
            },
            favorites: {
              type: 'object',
              properties: {
                totalActive: { type: 'integer' },
                uniqueGolfs: { type: 'integer' },
              },
            },
          },
        },
        MarketingSummaryResponse: {
          type: 'object',
          properties: {
            schemaVersion: { type: 'integer' },
            mode: { type: 'string', enum: ['summary'] },
            generatedAt: { type: 'string', format: 'date-time' },
            windowDays: { type: ['integer', 'null'] },
            privacy: { type: 'string' },
            byZone: { type: 'array', items: { $ref: '#/components/schemas/ZoneMetrics' } },
            priceReliability: { type: 'object', description: 'KPI hebdomadaire « prix fiables » (🟢 en direct + ⚪ tarif officiel du club par zone et historique hebdomadaire)' },
            golfs: { type: 'object' },
            installs: { type: 'object' },
            activeUsers: { type: 'object' },
            bookings: { type: 'object' },
            favorites: { type: 'object' },
            accounts: { type: 'object' },
            clubPortal: { type: 'object' },
          },
        },
        MarketingSnapshotResponse: {
          type: 'object',
          properties: {
            schemaVersion: { type: 'integer' },
            generatedAt: { type: 'string', format: 'date-time' },
            windowDays: { type: ['integer', 'null'] },
            privacy: { type: 'string' },
            byZone: { type: 'array', items: { $ref: '#/components/schemas/ZoneMetrics' } },
            priceReliability: { type: 'object', description: 'KPI hebdomadaire « prix fiables » (🟢 en direct + ⚪ tarif officiel du club par zone et historique hebdomadaire)' },
            golfs: { type: 'object' },
            installs: { type: 'object' },
            activeUsers: { type: 'object' },
            activity: { type: 'object' },
            bookings: { type: 'object' },
            favorites: { type: 'object' },
            accounts: { type: 'object' },
            clubPortal: { type: 'object' },
          },
        },
      },
    },
  };
}
