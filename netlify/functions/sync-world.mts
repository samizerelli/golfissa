/**
 * Fonction Netlify d'arrière-plan (jusqu'à 15 min) : charge l'intégralité du répertoire mondial
 * (`server/data/world-golfs.ndjson.gz`, embarqué via `included_files`, non exposé publiquement) dans Netlify Postgres (`world_golfs`).
 *
 * Déclenchée automatiquement une seule fois au démarrage de `api.mts` si `world_golfs` est vide,
 * protégée par secret interne (ADMIN_SESSION_SECRET / AUTH_SECRET).
 */
import crypto from 'node:crypto';
import { db } from '../../server/db/index.ts';
import { importWorldBatch, loadWorldDataset, pruneWorldGolfs, WORLD_DATA_VERSION, worldSummary } from '../../server/db/worldGolfs.ts';

function internalKey(): string | null {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.AUTH_SECRET || '';
  if (secret.length < 16) return null;
  return crypto.createHash('sha256').update(`golfissa-world-sync:${secret}`).digest('hex');
}

export default async (req: Request) => {
  process.env.NODE_ENV ??= 'production';
  const expected = internalKey();
  const provided = req.headers.get('x-internal-key') ?? '';
  if (!expected || provided.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) {
    return new Response('Unauthorized', { status: 401 });
  }

  await db.ready();
  const url = new URL(req.url);
  const origin = `${url.protocol}//${url.host}`;
  const all = await loadWorldDataset(origin);
  const version = WORLD_DATA_VERSION;
  const existing = await db.get<{ value: string }>('SELECT value FROM api_cache WHERE key = ?', 'world:version');
  const current = await worldSummary();
  if (existing?.value === version && current.golfs >= all.length) {
    console.log(`🌍 Répertoire mondial déjà à jour (${current.golfs} parcours, ${current.countries} pays)`);
    return;
  }

  const t0 = Date.now();
  const BATCH = 4000;
  for (let i = 0; i < all.length; i += BATCH) {
    await importWorldBatch(all.slice(i, i + BATCH));
  }
  const removed = await pruneWorldGolfs(all);
  if (removed) console.log(`🌍 ${removed} fiches retirées du répertoire (plus dans le fichier)`);
  await db.run(
    'INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
    'world:version',
    version,
    Number.MAX_SAFE_INTEGER,
  );
  const after = await worldSummary();
  const { coverageReport } = await import('../../server/services/coverage.ts');
  await coverageReport({ recordSnapshot: 'world_sync' }).catch(() => undefined);
  console.log(`🌍 Répertoire mondial importé en ${((Date.now() - t0) / 1000).toFixed(1)} s : ${after.golfs} parcours dans ${after.countries} pays`);
};

export const config = { background: true };
