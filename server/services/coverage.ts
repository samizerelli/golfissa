/**
 * Couverture des prix par région (rapport administrateur) : combien de golfs ont un prix relevé,
 * un lien de réservation, et un moteur relié en temps réel. Calculé sur la base en ligne (fiches relevées
 * et fiches modifiées dans /admin), jamais estimé.
 */
import { db } from '../db/index.ts';
import { AUTO_KEY_PREFIX } from './golfs.ts';
import { isLiveGolfmanagerHost } from './availability.ts';

interface Zone {
  name: string;
  country: string;
  box: [minLat: number, maxLat: number, minLon: number, maxLon: number];
}

/** Zones suivies (la première qui contient le golf l'emporte) */
export const ZONES: Zone[] = [
  { name: 'Abu Dhabi', country: 'AE', box: [23.5, 25.2, 51.5, 54.9] },
  { name: 'Dubaï / Sharjah', country: 'AE', box: [24.6, 25.8, 54.9, 56.5] },
  { name: 'Miami', country: 'US', box: [25, 27, -81, -79] },
  { name: 'Austin', country: 'US', box: [29, 31.5, -99, -97] },
  { name: 'Genève / Léman / Annecy', country: 'CH', box: [45.7, 46.8, 5.5, 7.2] },
  { name: 'Gand / Flandres', country: 'BE', box: [50.5, 51.8, 2.5, 4.5] },
  { name: 'Costa del Sol / Andalousie', country: 'ES', box: [36, 37.6, -6.6, -3.3] },
  { name: 'Majorque', country: 'ES', box: [39.2, 40.0, 2.3, 3.5] },
  { name: 'Algarve', country: 'PT', box: [36.9, 37.5, -9.0, -7.39] },
  { name: 'Nord du Maroc', country: 'MA', box: [35, 36, -6.6, -4.5] },
];

export type LiveEngine = 'golfmanager' | 'teeone' | 'rioreal' | 'other' | 'none';

export function engineOf(url: string | null): LiveEngine {
  if (!url) return 'none';
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return 'other';
  }
  if (isLiveGolfmanagerHost(host)) return 'golfmanager';
  if (host === 'open.teeone.golf') return 'teeone';
  if (host === 'reservas-golf.rioreal.com') return 'rioreal';
  return 'other';
}

export function zoneOf(lat: number, lon: number): Zone | null {
  return ZONES.find((z) => lat >= z.box[0] && lat <= z.box[1] && lon >= z.box[2] && lon <= z.box[3]) ?? null;
}

export interface CoverageRegion {
  name: string;
  country: string;
  golfs: number;
  /** Prix affiché : relevé (grille officielle, moteur du club, plateforme) ou lu en temps réel */
  withPrice: number;
  officialGrid: number;
  clubOnline: number;
  platform: number;
  bookingLink: number;
  /** Prix et créneaux du jour lus en direct sur le moteur du club */
  live: number;
  engines: Record<LiveEngine, number>;
  oldestUpdate: string | null;
  newestUpdate: string | null;
  /** Fiches dont le dernier relevé date de plus de 6 mois */
  stale: number;
}

export interface CoverageReport {
  generatedAt: string;
  totals: { golfs: number; withPrice: number; bookingLink: number; live: number; regions: number; stale: number };
  regions: CoverageRegion[];
  /** Relevés automatiques sur les sites officiels (golfs hors fiches relevées) encore en cache */
  autoScans: { scanned: number; withPrice: number };
}

const STALE_DAYS = 183;

export async function coverageReport(): Promise<CoverageReport> {
  const golfs = await db.all<{ id: string; lat: number | null; lon: number | null; booking_url: string | null; offers: string; price_updated_at: string | null; grid: number }>(
    `SELECT g.id, g.lat, g.lon, g.booking_url, g.offers, g.price_updated_at,
            (SELECT COUNT(*)::int FROM prices p WHERE p.golf_id = g.id AND p.category IN ('green_fee_18', 'green_fee_9', 'twilight')) AS grid
     FROM golfs g WHERE g.is_demo = 0 AND g.lat IS NOT NULL AND g.lon IS NOT NULL`,
  );
  const staleBefore = new Date(Date.now() - STALE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const byName = new Map<string, CoverageRegion>();
  for (const g of golfs) {
    const z = zoneOf(g.lat!, g.lon!);
    const name = z?.name ?? 'Autres (hors zones suivies)';
    const r =
      byName.get(name) ??
      ({
        name,
        country: z?.country ?? '',
        golfs: 0,
        withPrice: 0,
        officialGrid: 0,
        clubOnline: 0,
        platform: 0,
        bookingLink: 0,
        live: 0,
        engines: { golfmanager: 0, teeone: 0, rioreal: 0, other: 0, none: 0 },
        oldestUpdate: null,
        newestUpdate: null,
        stale: 0,
      } satisfies CoverageRegion);
    byName.set(name, r);
    let offers: { platform?: string; amount?: number | null }[] = [];
    try {
      offers = JSON.parse(g.offers || '[]');
    } catch {
      /* fiche sans offres lisibles */
    }
    const grid = g.grid > 0;
    const online = offers.some((o) => o.platform === 'club_online' && o.amount != null);
    const plat = offers.some((o) => o.platform !== 'club_online' && o.amount != null);
    const engine = engineOf(g.booking_url);
    r.golfs++;
    if (grid) r.officialGrid++;
    if (online) r.clubOnline++;
    if (plat) r.platform++;
    // Prix affiché : relevé (grille, moteur du club, plateforme) ou lu en direct sur le moteur du club
    if (grid || online || plat || engine === 'golfmanager') r.withPrice++;
    if (g.booking_url) r.bookingLink++;
    if (engine === 'golfmanager') r.live++;
    r.engines[engine]++;
    const d = g.price_updated_at?.slice(0, 10) ?? null;
    if (d) {
      if (!r.oldestUpdate || d < r.oldestUpdate) r.oldestUpdate = d;
      if (!r.newestUpdate || d > r.newestUpdate) r.newestUpdate = d;
    }
    if ((grid || online || plat) && (!d || d < staleBefore)) r.stale++;
  }
  const regions = [...byName.values()].sort((a, b) => Number(a.country === '') - Number(b.country === '') || b.golfs - a.golfs);
  const sum = (k: 'golfs' | 'withPrice' | 'bookingLink' | 'live' | 'stale') => regions.reduce((s, r) => s + r[k], 0);

  const auto = await db.get<{ scanned: number; priced: number }>(
    `SELECT COUNT(*)::int AS scanned, COUNT(*) FILTER (WHERE value NOT LIKE '%"prices":[]%')::int AS priced
     FROM api_cache WHERE key LIKE ? AND expires_at > ?`,
    `${AUTO_KEY_PREFIX}%`,
    Date.now(),
  );

  return {
    generatedAt: new Date().toISOString(),
    totals: { golfs: sum('golfs'), withPrice: sum('withPrice'), bookingLink: sum('bookingLink'), live: sum('live'), stale: sum('stale'), regions: regions.filter((r) => r.country).length },
    regions,
    autoScans: { scanned: auto?.scanned ?? 0, withPrice: auto?.priced ?? 0 },
  };
}
