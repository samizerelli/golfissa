import { db } from '../db/index.ts';
import { pruneCache } from '../lib/cache.ts';
import { golfsAround } from './osm.ts';

/**
 * Grands bassins de golf suivis par GolFissa (Suisse, Europe, Moyen-Orient, Asie, Océan Indien).
 * Pré-chauffés à 50 km : grâce à la réutilisation des rayons plus grands dans osm.ts,
 * les recherches 10 km, 25 km et 50 km autour de ces pôles répondent instantanément depuis la base.
 */
export const SWISS_HUBS = [
  { name: 'Genève', lat: 46.2044, lon: 6.1432 },
  { name: 'Lausanne', lat: 46.5197, lon: 6.6323 },
  { name: 'Zurich', lat: 47.3769, lon: 8.5417 },
  { name: 'Bâle', lat: 47.5596, lon: 7.5886 },
  { name: 'Berne', lat: 46.948, lon: 7.4474 },
  { name: 'Lucerne', lat: 47.0502, lon: 8.3093 },
  { name: 'Lugano', lat: 46.0037, lon: 8.9511 },
  { name: 'Crans-Montana', lat: 46.3072, lon: 7.4816 },
  { name: 'St-Moritz', lat: 46.4908, lon: 9.8355 },
  { name: 'Évian', lat: 46.4006, lon: 6.59 },
  { name: 'Annecy', lat: 45.8992, lon: 6.1294 },
  { name: 'Marbella', lat: 36.51, lon: -4.885, radiusKm: 100 },
  { name: 'Algarve (Vilamoura)', lat: 37.08, lon: -8.12, radiusKm: 50 },
  { name: 'Majorque (Palma)', lat: 39.57, lon: 2.65, radiusKm: 50 },
  { name: 'Costa Blanca (Alicante)', lat: 38.25, lon: -0.65, radiusKm: 50 },
  { name: 'Belek', lat: 36.86, lon: 31.05, radiusKm: 50 },
  { name: 'Marrakech', lat: 31.63, lon: -8.0, radiusKm: 50 },
  { name: 'Dubaï', lat: 25.09, lon: 55.17, radiusKm: 50 },
  { name: 'Abu Dhabi', lat: 24.47, lon: 54.48, radiusKm: 50 },
  { name: 'Gand', lat: 51.05, lon: 3.72, radiusKm: 50 },
  { name: 'Dublin', lat: 53.3498, lon: -6.2603, radiusKm: 50 },
  { name: 'Édimbourg', lat: 55.9533, lon: -3.1883, radiusKm: 50 },
  { name: 'Glasgow', lat: 55.8642, lon: -4.2518, radiusKm: 50 },
  { name: 'Londres', lat: 51.5074, lon: -0.1278, radiusKm: 50 },
  { name: 'Lisbonne', lat: 38.7223, lon: -9.1393, radiusKm: 50 },
  { name: 'Miami', lat: 25.7617, lon: -80.1918, radiusKm: 50 },
  { name: 'Orlando', lat: 28.5383, lon: -81.3792, radiusKm: 50 },
  { name: 'Scottsdale', lat: 33.4942, lon: -111.9261, radiusKm: 50 },
  { name: 'Los Angeles', lat: 34.0522, lon: -118.2437, radiusKm: 50 },
  { name: 'Las Vegas', lat: 36.1699, lon: -115.1398, radiusKm: 50 },
  { name: 'Myrtle Beach', lat: 33.6891, lon: -78.8867, radiusKm: 50 },
  { name: 'Bangkok', lat: 13.7563, lon: 100.5018, radiusKm: 50 },
  { name: 'Île Maurice', lat: -20.27, lon: 57.58, radiusKm: 50 },
] as const;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function prewarmSwissCache(radiusKm = 50, pauseMs = 700, budgetMs = 24_000) {
  await db.ready();
  const deadline = Date.now() + budgetMs;
  let ok = 0;
  let total = 0;
  const errors: string[] = [];
  for (let i = 0; i < SWISS_HUBS.length; i++) {
    if (Date.now() > deadline) break;
    const hub = SWISS_HUBS[i];
    const t0 = Date.now();
    try {
      const r = 'radiusKm' in hub ? hub.radiusKm : radiusKm;
      const res = await golfsAround(hub.lat, hub.lon, r);
      ok++;
      total += res.value.length;
    } catch (e) {
      errors.push(`${hub.name}: ${(e as Error).message}`);
    }
    // Pas de pause si la réponse venait déjà du cache (< 250 ms)
    const elapsed = Date.now() - t0;
    if (i < SWISS_HUBS.length - 1 && pauseMs > 0 && elapsed >= 250 && Date.now() + pauseMs < deadline) {
      await sleep(pauseMs);
    }
  }
  await pruneCache().catch(() => undefined);
  return { hubs: SWISS_HUBS.length, ok, total, errors };
}
