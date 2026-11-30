import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.ADMIN_PASSWORD ??= 'AdminPass2026!';
process.env.ADMIN_SESSION_SECRET ??= 'admin-session-secret-0123456789';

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

async function account(email: string, name: string) {
  await fetch(`${base}/account/register`, { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Birdie2026', name, lang: 'fr', terms: true }) });
  const { token } = (await (await fetch(`${base}/mobile/login`, { method: 'POST', headers: { ...json, Origin: APP }, body: JSON.stringify({ email, password: 'Birdie2026' }) })).json()) as { token: string };
  const id = (await db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', email))!.id;
  return { id, h: { ...json, Origin: APP, Authorization: `Bearer ${token}` } };
}

test('traçabilité réservations : tentative -> non réservée / confirmée -> lien sortie + stats admin', async () => {
  const player = await account('golfeur.stats@example.com', 'Sami');

  // 1. Tentative non finalisée (web)
  const a1 = await fetch(`${base}/bookings/attempt`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({
      golfId: 'osm-r3299800',
      golfName: 'Los Naranjos Golf Club',
      channel: 'club_online',
      platform: 'web',
      sessionId: 'sess_web_12345678',
      playDate: '2026-12-15',
      timeFrom: '09:30',
      players: 2,
      estimatedPrice: 139,
      currency: 'EUR',
    }),
  });
  assert.equal(a1.status, 201);
  const { id: id1 } = (await a1.json()) as { id: string };

  // Mauvaise session refusée
  const wrong = await fetch(`${base}/bookings/${id1}/resolve`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ status: 'confirmed', sessionId: 'sess_other_99999999' }),
  });
  assert.equal(wrong.status, 403);

  // Marquée non réservée
  const r1 = await fetch(`${base}/bookings/${id1}/resolve`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ status: 'not_booked', sessionId: 'sess_web_12345678' }),
  });
  assert.equal(r1.status, 200);

  // 2. Tentative confirmée sur iOS + parcours curated-* + invitation d'amis
  const a2 = await fetch(`${base}/bookings/attempt`, {
    method: 'POST',
    headers: player.h,
    body: JSON.stringify({
      golfId: 'curated-golf-club-geneve',
      golfName: 'Golf Club de Genève',
      channel: 'greenfee365',
      platform: 'ios',
      sessionId: 'sess_ios_87654321',
      playDate: '2026-12-20',
      timeFrom: '10:00',
      players: 4,
      estimatedPrice: 280,
      currency: 'CHF',
    }),
  });
  assert.equal(a2.status, 201);
  const { id: id2 } = (await a2.json()) as { id: string };

  const r2 = await fetch(`${base}/bookings/${id2}/resolve`, {
    method: 'POST',
    headers: player.h,
    body: JSON.stringify({ status: 'confirmed', sessionId: 'sess_ios_87654321' }),
  });
  assert.equal(r2.status, 200);

  // Le joueur voit uniquement sa réservation confirmée
  const mine = (await (await fetch(`${base}/me/bookings`, { headers: player.h })).json()) as { id: string; status: string }[];
  assert.equal(mine.length, 1);
  assert.equal(mine[0].id, id2);
  assert.equal(mine[0].status, 'confirmed');

  // Création d'une partie (invitation amis) liée à la réservation confirmée
  const outRes = await fetch(`${base}/outings`, {
    method: 'POST',
    headers: player.h,
    body: JSON.stringify({
      golfId: 'curated-golf-club-geneve',
      golfName: 'Golf Club de Genève',
      golfLat: 46.21889,
      golfLon: 6.17583,
      date: '2026-12-20',
      timeFrom: '10:00',
      timeTo: '14:00',
      holes: 18,
      players: 4,
      message: 'Départ confirmé !',
      friendIds: [],
    }),
  });
  assert.equal(outRes.status, 201);
  const outing = (await outRes.json()) as { id: string };

  const linkRes = await fetch(`${base}/bookings/${id2}/resolve`, {
    method: 'POST',
    headers: player.h,
    body: JSON.stringify({ status: 'confirmed', sessionId: 'sess_ios_87654321', outingId: outing.id }),
  });
  assert.equal(linkRes.status, 200);

  // 3. Connexion admin + lecture des stats + CSV
  const login = await fetch(`${base}/admin/login`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  assert.ok(cookie);

  const statsRes = await fetch(`${base}/admin/stats/bookings?days=30`, { headers: { Cookie: cookie } });
  assert.equal(statsRes.status, 200);
  const stats = (await statsRes.json()) as {
    summary: { totalAttempts: number; confirmed: number; notBooked: number; conversionRate: number; withInvites: number; webCount: number; iosCount: number };
    topGolfs: { golfId: string }[];
  };
  assert.equal(stats.summary.totalAttempts, 2);
  assert.equal(stats.summary.confirmed, 1);
  assert.equal(stats.summary.notBooked, 1);
  assert.equal(stats.summary.conversionRate, 50);
  assert.equal(stats.summary.withInvites, 1);
  assert.equal(stats.summary.webCount, 1);
  assert.equal(stats.summary.iosCount, 1);
  assert.equal(stats.topGolfs[0].golfId, 'curated-golf-club-geneve');

  const csvRes = await fetch(`${base}/admin/stats/bookings.csv?days=30`, { headers: { Cookie: cookie } });
  assert.equal(csvRes.status, 200);
  const csv = await csvRes.text();
  assert.ok(csv.includes('Golf Club de Genève'));
  assert.ok(csv.includes('Los Naranjos Golf Club'));
});
