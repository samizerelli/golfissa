/**
 * API GolFissa sur Netlify Functions (format v2, ESM natif).
 *
 * L'application Express tourne à l'intérieur de la fonction sur un port local ; chaque requête Netlify
 * lui est relayée telle quelle (méthode, en-têtes, corps, cookies), puis la réponse est renvoyée.
 * Base de données : Netlify Database (Postgres managé, NETLIFY_DB_URL fournie par Netlify).
 * Chaque requête dispose d'environ 10 s : les délais OpenStreetMap sont raccourcis.
 */
import crypto from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV ??= 'production';
process.env.TRUST_FORWARDED_HOST = '1';
process.env.OVERPASS_TIMEOUT_MS ??= '8500';
process.env.NOMINATIM_MAX_PAGES ??= '2';
process.env.EXTRACT_BUDGET_MS ??= '7000';

let base: Promise<string> | null = null;
let worldSyncTriggered = false;

function maybeTriggerWorldSync(origin: string, waitUntil?: (p: Promise<unknown>) => void) {
  if (worldSyncTriggered) return;
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.AUTH_SECRET || '';
  if (secret.length < 16) return;
  worldSyncTriggered = true;
  const job = (async () => {
    const { db } = await import('../../server/db/index.ts');
    const { WORLD_DATA_VERSION, hasWorldGolfs } = await import('../../server/db/worldGolfs.ts');
    const ver = await db.get<{ value: string }>('SELECT value FROM api_cache WHERE key = ?', 'world:version');
    if (ver?.value === WORLD_DATA_VERSION && (await hasWorldGolfs())) return;
    const key = crypto.createHash('sha256').update(`golfissa-world-sync:${secret}`).digest('hex');
    await fetch(`${origin}/.netlify/functions/sync-world`, {
      method: 'POST',
      headers: { 'x-internal-key': key },
      signal: AbortSignal.timeout(2500),
    }).catch(() => {
      worldSyncTriggered = false;
    });
  })();
  if (waitUntil) waitUntil(job);
  return job;
}

async function start() {
  const { createApp } = await import('../../server/app.ts');
  const { db } = await import('../../server/db/index.ts');
  // Première mise en route de la base : insertion des golfs de démonstration
  const r = await db.get<{ n: number }>('SELECT COUNT(*)::int AS n FROM golfs WHERE is_demo = 1');
  if (!r?.n) await (await import('../../server/db/seed.ts')).seedDemo();
  // Fiches de golf vérifiées : importées une fois par version du fichier de données
  await (await import('../../server/db/curated.ts')).importCurated();
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export default async (req: Request, context: { ip?: string; waitUntil?: (p: Promise<unknown>) => void }) => {
  base ??= start().catch((e) => {
    base = null;
    throw e;
  });
  const url = new URL(req.url);
  const target = await base;
  const syncJob = maybeTriggerWorldSync(`${url.protocol}//${url.host}`, context.waitUntil);
  if (syncJob && !context.waitUntil) await syncJob;
  const headers = new Headers(req.headers);
  headers.delete('host');
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
  if (context.ip) headers.set('x-forwarded-for', context.ip);
  const res = await fetch(`${target}${url.pathname}${url.search}`, {
    method: req.method,
    headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.arrayBuffer(),
    redirect: 'manual',
  });
  if (context.waitUntil) {
    const { drainBackgroundTasks } = await import('../../server/lib/background.ts');
    context.waitUntil(drainBackgroundTasks());
  }
  return new Response(res.body, { status: res.status, headers: res.headers });
};

// Universal Links (app iOS), découverte OAuth 2.1 MCP, clics sortants /go/* & sitemaps SEO multilingues servis par l'API
export const config = {
  path: [
    '/api/*',
    '/go/*',
    '/.well-known/apple-app-site-association',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/*',
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-authorization-server/*',
    '/.well-known/openid-configuration',
    '/.well-known/openid-configuration/*',
    '/sitemap.xml',
    '/sitemaps/*',
  ],
};
