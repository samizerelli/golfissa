import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { realBookingUrl } from '../../shared/engines.ts';
import { createApp } from '../app.ts';
import { db } from '../db/index.ts';
import { bumpRateLimit, isRateLimited, resetRateLimit } from '../lib/rateLimit.ts';
import { timeZoneForCoords } from '../lib/timezone.ts';
import { sendPostRoundRatingEmails } from '../services/postRoundRating.ts';
import { sendDayBeforeReminders } from '../services/reminders.ts';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

before(async () => {
  await db.ready();
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

test('Lot A — tracking réservation accepte les devises > 5 000 (JPY, HUF) et le canal gora', async () => {
  const res = await fetch(`${base}/bookings/attempt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({
      golfId: 'osm-w90001234',
      golfName: 'Kasumigaseki Country Club',
      channel: 'gora',
      platform: 'ios',
      sessionId: 'sess_jpy_12345678',
      playDate: '2026-12-20',
      timeFrom: '08:30',
      players: 2,
      estimatedPrice: 18500,
      currency: 'JPY',
    }),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { id: string };
  assert.ok(body.id);
});

test('Lot A — realBookingUrl filtre les pages d’accueil identiques au site vitrine', () => {
  assert.equal(realBookingUrl('https://www.golfisleadam.com', 'https://golfisleadam.com/'), null);
  assert.equal(realBookingUrl('https://www.biltmorehotel.com/golf/', 'https://www.biltmorehotel.com/golf'), null);
  assert.equal(realBookingUrl('https://club.book.teeitup.com/', 'https://www.club.com/'), 'https://club.book.teeitup.com/');
  assert.equal(realBookingUrl('https://www.club.com/book-tee-time', 'https://www.club.com/'), 'https://www.club.com/book-tee-time');
});

test('Lot A — fuseaux horaires mondiaux (post-partie +5h à Los Angeles, rappel veille à Tokyo)', async () => {
  assert.equal(timeZoneForCoords(36.54, -4.72), 'Europe/Madrid');
  assert.equal(timeZoneForCoords(51.5, -0.12), 'Europe/London');
  assert.equal(timeZoneForCoords(34.05, -118.24), 'America/Los_Angeles');
  assert.equal(timeZoneForCoords(35.68, 139.65), 'Asia/Tokyo');
  assert.equal(timeZoneForCoords(-33.87, 151.21), 'Australia/Sydney');

  await db.run("INSERT INTO users (id, email, name, lang) VALUES ('u-la', 'la@golfissa.test', 'Sam', 'en')");
  await db.run(
    `INSERT INTO outings (id, organizer_id, golf_id, golf_name, golf_lat, golf_lon, date, time_from, time_to, holes, players, share_token, status)
     VALUES ('out-la', 'u-la', 'osm-w9999', 'Riviera CC', 34.05, -118.49, '2026-11-29', '09:00', '13:00', 18, 2, 'tok-la', 'active')`,
  );

  // 14:00 heure de Madrid (13:00 UTC) = 05:00 heure de Los Angeles → NE DOIT PAS être envoyé !
  const early = await sendPostRoundRatingEmails(new Date('2026-11-29T13:00:00Z'));
  assert.equal(early.sent, 0);

  // 14:00 heure de Los Angeles (PST = UTC-8 → 22:00 UTC) → DOIT être envoyé !
  const onTime = await sendPostRoundRatingEmails(new Date('2026-11-29T22:00:00Z'));
  assert.equal(onTime.sent, 1);

  // Rappel veille à Tokyo (JST = UTC+9) : le 2026-12-05 à 09:00 UTC = 18:00 JST la veille du 2026-12-06
  await db.run(
    `INSERT INTO outings (id, organizer_id, golf_id, golf_name, golf_lat, golf_lon, date, time_from, time_to, holes, players, share_token, status)
     VALUES ('out-jp', 'u-la', 'osm-w8888', 'Tokyo Golf Club', 35.68, 139.65, '2026-12-06', '08:00', '12:00', 18, 2, 'tok-jp', 'active')`,
  );
  // 07:00 UTC = 16:00 JST (< 17h) → trop tôt
  assert.equal((await sendDayBeforeReminders(new Date('2026-12-05T07:00:00Z'))).sent, 0);
  // 09:00 UTC = 18:00 JST (>= 17h) → rappel envoyé !
  assert.equal((await sendDayBeforeReminders(new Date('2026-12-05T09:00:00Z'))).sent, 1);
});

test('Lot A — rate-limit persistant en Postgres (empreinte SHA-256 uniquement)', async () => {
  await resetRateLimit('test_scope', 'secret-user@example.com');
  const r1 = await bumpRateLimit('test_scope', 'secret-user@example.com', 2, 60_000);
  const r2 = await bumpRateLimit('test_scope', 'secret-user@example.com', 2, 60_000);
  const r3 = await bumpRateLimit('test_scope', 'secret-user@example.com', 2, 60_000);
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
  assert.equal(await isRateLimited('test_scope', 'secret-user@example.com', 2), true);
  // Vérifie qu'aucun e-mail en clair n'est présent dans rate_limits
  const raw = await db.all<{ k: string }>('SELECT k FROM rate_limits');
  assert.ok(raw.every((row) => !row.k.includes('secret-user')));
  await resetRateLimit('test_scope', 'secret-user@example.com');
});
