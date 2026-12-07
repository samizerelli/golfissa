/**
 * Importe le répertoire mondial compressé (server/data/world-golfs.ndjson.gz) dans Postgres (`world_golfs`).
 *
 * - En local (PGlite) : npx tsx scripts/import-world-osm.mts
 * - En production (Netlify Postgres) : NETLIFY_DB_URL=... npx tsx scripts/import-world-osm.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../server/db/index.ts';
import { importWorldBatch, parseWorldNdjsonGz, worldSummary } from '../server/db/worldGolfs.ts';

const fileArg = process.argv[2] || './server/data/world-golfs.ndjson.gz';
const fullPath = path.resolve(fileArg);

if (!fs.existsSync(fullPath)) {
  console.error(`Fichier introuvable : ${fullPath}\nLancez d'abord : npx tsx scripts/fetch-world-osm.mts`);
  process.exit(1);
}

const t0 = Date.now();
await db.ready();
const records = parseWorldNdjsonGz(fs.readFileSync(fullPath));
console.log(`📦 ${records.length.toLocaleString('fr-FR')} parcours lus depuis ${path.basename(fullPath)}…`);

const BATCH = 4000;
for (let i = 0; i < records.length; i += BATCH) {
  const slice = records.slice(i, i + BATCH);
  await importWorldBatch(slice);
  console.log(`  ✓ ${Math.min(i + slice.length, records.length).toLocaleString('fr-FR')} / ${records.length.toLocaleString('fr-FR')}`);
}

const sum = await worldSummary();
console.log(
  `\n✅ Répertoire mondial en base (${((Date.now() - t0) / 1000).toFixed(1)} s) : ${sum.golfs.toLocaleString('fr-FR')} parcours dans ${sum.countries} pays (${sum.withWebsite.toLocaleString('fr-FR')} avec site web).`,
);
