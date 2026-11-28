/** Pré-chauffe manuellement le cache OSM pour la Suisse et les régions frontalières. */
import { prewarmSwissCache } from '../server/services/prewarm.ts';

const r = await prewarmSwissCache();
console.log(`✓ Pré-chauffage terminé : ${r.ok}/${r.hubs} zones (${r.total} parcours cumulés)`);
if (r.errors.length) {
  for (const e of r.errors) console.warn(`⚠ ${e}`);
}
