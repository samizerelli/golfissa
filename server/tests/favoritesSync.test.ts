import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

const APP = 'capacitor://localhost';
const json = { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' };
const fav = (id: string, addedAt: string) => ({ id, name: `Golf ${id}`, lat: 36.5, lon: -4.9, holes: 18, photo: null, isDemo: false, addedAt });

async function device(email: string) {
  const r = await fetch(`${base}/mobile/login`, { method: 'POST', headers: { ...json, Origin: APP }, body: JSON.stringify({ email, password: 'Birdie2026' }) });
  assert.equal(r.status, 200);
  const { token } = (await r.json()) as { token: string };
  return async (items: unknown[], removed: { id: string; at: string }[] = []) => {
    const s = await fetch(`${base}/me/favorites/sync`, {
      method: 'POST',
      headers: { ...json, Origin: APP, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ items, removed }),
    });
    assert.equal(s.status, 200);
    return ((await s.json()) as { favorites: { id: string }[] }).favorites.map((f) => f.id);
  };
}

test('favoris : même liste sur l’app et le site, fusion à la connexion, retrait propagé, compte supprimé = favoris supprimés', async () => {
  const email = 'favoris.miroir@example.com';
  const reg = await fetch(`${base}/account/register`, { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Birdie2026', name: 'Sam', lang: 'fr', terms: true }) });
  assert.equal(reg.status, 201);
  const iphone = await device(email);
  const site = await device(email);

  // Sans connexion : pas d'accès
  const anon = await fetch(`${base}/me/favorites/sync`, { method: 'POST', headers: json, body: '{}' });
  assert.equal(anon.status, 401);

  // Première connexion : les favoris déjà présents sur chaque appareil sont réunis, rien n'est perdu
  assert.deepEqual(await iphone([fav('alferini', '2026-12-01T10:00:00Z'), fav('flamingos', '2026-12-01T10:01:00Z')]), ['flamingos', 'alferini']);
  assert.deepEqual(await site([fav('lacala', '2026-12-01T11:00:00Z')]), ['lacala', 'flamingos', 'alferini']);
  assert.deepEqual(await iphone([fav('alferini', '2026-12-01T10:00:00Z'), fav('flamingos', '2026-12-01T10:01:00Z')]), ['lacala', 'flamingos', 'alferini']);

  // Retrait sur le site : l'iPhone, qui a encore l'ancienne liste, ne le fait pas réapparaître
  assert.deepEqual(await site([fav('lacala', '2026-12-01T11:00:00Z'), fav('alferini', '2026-12-01T10:00:00Z')], [{ id: 'flamingos', at: '2026-12-01T12:00:00Z' }]), ['lacala', 'alferini']);
  assert.deepEqual(
    await iphone([fav('lacala', '2026-12-01T11:00:00Z'), fav('flamingos', '2026-12-01T10:01:00Z'), fav('alferini', '2026-12-01T10:00:00Z')]),
    ['lacala', 'alferini'],
  );

  // Ajouté de nouveau plus tard sur l'iPhone : la dernière action l'emporte
  assert.deepEqual(await iphone([fav('flamingos', '2026-12-01T13:00:00Z')]), ['flamingos', 'lacala', 'alferini']);
  // Date d'appareil dans le futur ramenée à maintenant (ne bloque pas un retrait ultérieur)
  await site([fav('tramores', '2099-01-01T00:00:00Z')]);
  assert.deepEqual((await site([], [{ id: 'tramores', at: new Date(Date.now() + 1000).toISOString() }])).includes('tramores'), false);

  // Données invalides refusées
  const bad = await fetch(`${base}/me/favorites/sync`, { method: 'POST', headers: json, body: JSON.stringify({ items: [{ id: 'x', lat: 999 }] }) });
  assert.ok([400, 401].includes(bad.status));

  // Suppression du compte : ses favoris disparaissent avec lui
  const u = await db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', email);
  await db.run('DELETE FROM users WHERE id = ?', u!.id);
  const left = await db.get<{ n: number }>('SELECT count(*)::int AS n FROM user_favorites WHERE user_id = ?', u!.id);
  assert.equal(left?.n, 0);
});
