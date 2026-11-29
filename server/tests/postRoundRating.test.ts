import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../app.ts';
import { db } from '../db/index.ts';
import { getGolf } from '../services/golfs.ts';
import { isRoundFinished, sendPostRoundRatingEmails } from '../services/postRoundRating.ts';

let server: Server;
let base = '';

before(async () => {
  await db.ready();
  const app = createApp();
  server = app.listen(0);
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

after(() => server.close());

test('post-partie (+5h) : 09:00 → pas envoyé à 13:55, envoyé à 14:00, notation en 1 clic ★★★★★', async () => {
  // 2026-11-29 en Europe/Madrid = UTC+1 : 13:55 CET = 12:55 UTC, 14:00 CET = 13:00 UTC
  assert.equal(isRoundFinished('2026-11-29', '09:00', new Date('2026-11-29T12:55:00Z')), false);
  assert.equal(isRoundFinished('2026-11-29', '09:00', new Date('2026-11-29T13:00:00Z')), true);
  assert.equal(isRoundFinished('2026-11-29', '09:00', new Date('2026-11-30T15:00:00Z')), false);

  // Créer 3 joueurs : organisateur, invité « Partant » et invité « Non »
  await db.run("INSERT INTO users (id, email, name, lang) VALUES ('u-org', 'org@golfissa.test', 'Sami', 'fr')");
  await db.run("INSERT INTO users (id, email, name, lang) VALUES ('u-yes', 'yes@golfissa.test', 'Alex', 'en')");
  await db.run("INSERT INTO users (id, email, name, lang) VALUES ('u-no', 'no@golfissa.test', 'Pat', 'es')");
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, web_rating, web_rating_source)
     VALUES ('man-test-rate', 'La Cala Test', 36.54, -4.72, 0, 4.0, 'Leading Courses')`,
  );
  await db.run(
    `INSERT INTO outings (id, organizer_id, golf_id, golf_name, date, time_from, time_to, holes, players, share_token, status)
     VALUES ('out-1', 'u-org', 'man-test-rate', 'La Cala Test', '2026-11-29', '09:00', '13:00', 18, 2, 'tok-out-1', 'active')`,
  );
  await db.run("INSERT INTO outing_guests (id, outing_id, user_id, response) VALUES ('g-yes', 'out-1', 'u-yes', 'yes')");
  await db.run("INSERT INTO outing_guests (id, outing_id, user_id, response) VALUES ('g-no', 'out-1', 'u-no', 'no')");

  // Avant +5h (13:55 CET) : aucun e-mail envoyé ; la note web (4.0 Leading Courses) est affichée
  const beforeFive = await sendPostRoundRatingEmails(new Date('2026-11-29T12:55:00Z'));
  assert.equal(beforeFive.sent, 0);
  const golfBefore = await getGolf('man-test-rate');
  assert.deepEqual(golfBefore?.rating, { average: 4.0, count: 0, source: 'Leading Courses' });

  // À +5h (14:00 CET) : envoyé uniquement à l'organisateur et à l'invité « Partant » (2 e-mails)
  const atFive = await sendPostRoundRatingEmails(new Date('2026-11-29T13:00:00Z'));
  assert.equal(atFive.outings, 1);
  assert.equal(atFive.sent, 2);

  // Second appel : ne renvoie rien (verrou atomique rated_email_at)
  const second = await sendPostRoundRatingEmails(new Date('2026-11-29T13:30:00Z'));
  assert.equal(second.sent, 0);

  const mails = await db.all<{ to_email: string; url: string }>('SELECT to_email, url FROM dev_outbox ORDER BY id');
  assert.deepEqual(mails.map((m) => m.to_email).sort(), ['org@golfissa.test', 'yes@golfissa.test']);

  // Clic en 1 geste sur l'étoile 5 dans l'e-mail de Sami
  const url5 = new URL(mails[0].url);
  const res5 = await fetch(`${base}${url5.pathname}${url5.search}`);
  assert.equal(res5.status, 200);
  const html5 = await res5.text();
  assert.match(html5, /5\/5/);

  // La note GolFissa en direct remplace la note web (1 avis à 5.0)
  const golfRated = await getGolf('man-test-rate');
  assert.deepEqual(golfRated?.rating, { average: 5, count: 1 });

  // Changement d'avis en 1 clic (4★) : met à jour le même avis sans doublon
  const tParam = url5.searchParams.get('t')!;
  const res4 = await fetch(`${base}/api/rate?t=${encodeURIComponent(tParam)}&s=4`);
  assert.equal(res4.status, 200);
  const golfUpdated = await getGolf('man-test-rate');
  assert.deepEqual(golfUpdated?.rating, { average: 4, count: 1 });

  // Jeton altéré ou note invalide : refusé (400)
  const bad = await fetch(`${base}/api/rate?t=${encodeURIComponent(tParam)}x&s=5`);
  assert.equal(bad.status, 400);
  const badStars = await fetch(`${base}/api/rate?t=${encodeURIComponent(tParam)}&s=6`);
  assert.equal(badStars.status, 400);
});
