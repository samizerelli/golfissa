import { db } from '../db/index.ts';
import { pruneCache } from '../lib/cache.ts';
import { golfsAround } from './osm.ts';

/**
 * Grands bassins de golf en Suisse et zones frontalières.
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
] as const;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function prewarmSwissCache(radiusKm = 50, pauseMs = 1200) {
  await db.ready();
  let ok = 0;
  let total = 0;
  const errors: string[] = [];
  for (let i = 0; i < SWISS_HUBS.length; i++) {
    const hub = SWISS_HUBS[i];
    try {
      const r = 'radiusKm' in hub ? hub.radiusKm : radiusKm;
      const res = await golfsAround(hub.lat, hub.lon, r);
      ok++;
      total += res.value.length;
    } catch (e) {
      errors.push(`${hub.name}: ${(e as Error).message}`);
    }
    if (i < SWISS_HUBS.length - 1 && pauseMs > 0) await sleep(pauseMs);
  }
  await pruneCache().catch(() => undefined);
  return { hubs: SWISS_HUBS.length, ok, total, errors };
}
