import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';

const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');
const { assertNoPiiInSnapshot } = await import('../services/marketingSnapshot.ts');

let root = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
const VALID_TOKEN = 'mkt_test_token_0123456789abcdef0123456789abcdef';

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  delete process.env.MARKETING_READ_TOKEN;
  server.close();
});

test('marketing-snapshot : 503 sans jeton configuré ou trop court, 401 si jeton absent/erroné/en query string', async () => {
  delete process.env.MARKETING_READ_TOKEN;
  const r503 = await fetch(`${root}/api/admin/marketing-snapshot`);
  assert.equal(r503.status, 503);

  process.env.MARKETING_READ_TOKEN = 'trop-court';
  const rWeak = await fetch(`${root}/api/admin/marketing-snapshot`, {
    headers: { Authorization: 'Bearer trop-court' },
  });
  assert.equal(rWeak.status, 503);

  process.env.MARKETING_READ_TOKEN = VALID_TOKEN;
  assert.equal((await fetch(`${root}/api/admin/marketing-snapshot`)).status, 401);
  assert.equal(
    (await fetch(`${root}/api/admin/marketing-snapshot`, { headers: { Authorization: 'Bearer mauvais-jeton-de-meme-taille-0123456789abcdef' } })).status,
    401,
  );
  // Jamais accepté en paramètre d'URL
  assert.equal((await fetch(`${root}/api/admin/marketing-snapshot?token=${VALID_TOKEN}`)).status, 401);
  // Lecture seule : POST refusé
  const postRes = await fetch(`${root}/api/admin/marketing-snapshot`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${VALID_TOKEN}`, 'X-GF-CSRF': '1' },
  });
  assert.ok(postRes.status === 401 || postRes.status === 404);
});

test('marketing-snapshot : agrégats exacts (pays, installations, recherches, clics, favoris, comptes), exclusions respectées, zéro PII', async () => {
  process.env.MARKETING_READ_TOKEN = VALID_TOKEN;

  // Données de test contenant des canaris PII dans chaque table sensible
  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, website, booking_url, prices) VALUES
     ('osm-w1001', 'Marbella Test Golf', 36.51, -4.88, 'ES', 'https://marbellatest.es', 'https://book.marbellatest.es', '[{"category":"green_fee_18","amount":95,"currency":"EUR"}]'),
     ('osm-w1002', 'Munich Test Golf', 48.13, 11.58, 'DE', 'https://munichtest.de', NULL, '[]')`,
  );
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, website, price_reliability) VALUES
     ('osm-w1001', 'Marbella Test Golf', 36.51, -4.88, 0, 'https://marbellatest.es', 'verified')`,
  );
  await db.run(
    `INSERT INTO users (id, email, name, lang, email_verified) VALUES
     ('u-mkt-1', 'alice.secret@example.com', 'Alice SecretName', 'de', now()),
     ('u-mkt-2', 'bob.secret@example.com', 'Bob SecretName', 'nl', NULL)`,
  );
  await db.run(
    `INSERT INTO analytics_excluded_devices (install_id, booking_session_id, label)
     VALUES ('inst-owner-secret-999', 'sess-owner-secret-999', 'iPhone Sami')`,
  );
  await db.run(
    `INSERT INTO analytics_installs (install_id, platform, country, city) VALUES
     ('inst-real-ios-1', 'ios', 'ES', 'Marbella'),
     ('inst-real-and-2', 'android', 'DE', 'Munich'),
     ('inst-owner-secret-999', 'ios', 'CH', 'Geneva')`,
  );
  await db.run(
    `INSERT INTO analytics_events (event_type, install_id, session_id, platform, country, golf_id, golf_name, search_label) VALUES
     ('search', 'inst-real-ios-1', 'sess-real-1', 'ios', 'ES', NULL, NULL, '12 Rue Privee Secret 75001'),
     ('golf_view', 'inst-real-ios-1', 'sess-real-1', 'ios', 'ES', 'osm-w1001', 'Marbella Test Golf', NULL),
     ('golf_book_click', 'inst-real-ios-1', 'sess-real-1', 'ios', 'ES', 'osm-w1001', 'Marbella Test Golf', NULL),
     ('search', 'inst-real-and-2', 'sess-real-2', 'android', 'DE', NULL, NULL, 'Marbella'),
     ('search', 'inst-owner-secret-999', 'sess-owner-secret-999', 'ios', 'CH', NULL, NULL, 'Owner Test Search'),
     ('golf_book_click', 'inst-owner-secret-999', 'sess-owner-secret-999', 'ios', 'CH', 'osm-w1001', 'Marbella Test Golf', NULL)`,
  );
  await db.run(
    `INSERT INTO booking_events (id, user_id, session_id, platform, golf_id, golf_name, channel, status) VALUES
     ('bk-real-1', 'u-mkt-1', 'sess-real-1', 'ios', 'osm-w1001', 'Marbella Test Golf', 'club_online', 'confirmed'),
     ('bk-real-2', 'u-mkt-2', 'sess-real-2', 'android', 'osm-w1001', 'Marbella Test Golf', 'club_online', 'attempted'),
     ('bk-owner-1', NULL, 'sess-owner-secret-999', 'ios', 'osm-w1001', 'Marbella Test Golf', 'club_online', 'confirmed')`,
  );
  await db.run(
    `INSERT INTO user_favorites (user_id, golf_id, name, lat, lon, is_demo, added_at, removed_at) VALUES
     ('u-mkt-1', 'osm-w1001', 'Marbella Test Golf', 36.51, -4.88, false, now(), NULL),
     ('u-mkt-2', 'osm-w1001', 'Marbella Test Golf', 36.51, -4.88, false, now(), NULL),
     ('u-mkt-2', 'osm-w1002', 'Munich Test Golf', 48.13, 11.58, false, now(), now()),
     ('u-mkt-1', 'demo-1', 'Demo Golf', 36.5, -4.8, true, now(), NULL)`,
  );
  await db.run(
    `INSERT INTO contact_messages (email, topic, message)
     VALUES ('secret.contact@example.com', 'question', 'Message prive secret')`,
  );
  await db.run(
    `INSERT INTO club_claim_tokens (token_hash, golf_id, email, domain, expires_at)
     VALUES ('hash-secret-tok', 'osm-w1001', 'director.secret@club.es', 'club.es', now() + interval '2 hours')`,
  );
  await db.run(
    `INSERT INTO push_devices (token, user_id, platform, lang)
     VALUES (?, 'u-mkt-1', 'ios', 'de')`,
    'f'.repeat(64),
  );
  await db.run(
    `INSERT INTO reviews (golf_id, author, rating, comment, is_demo)
     VALUES ('osm-w1001', 'Jean SecretAuthor', 5, 'Commentaire prive secret', 0)`,
  );

  const res = await fetch(`${root}/api/admin/marketing-snapshot?days=30`, {
    headers: { Authorization: `Bearer ${VALID_TOKEN}` },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');

  const rawText = await res.text();
  const data = JSON.parse(rawText) as {
    schemaVersion: number;
    windowDays: number;
    golfs: { totals: { worldGolfs: number; countries: number; withWebsite: number; withPrice: number; verifiedByClub: number }; byCountry: { country: string; totalGolfs: number; withWebsite: number; withPrice: number }[] };
    installs: { totals: { total: number; ios: number; android: number; web: number }; byDay: { ios: number; android: number }[]; byCountry: { country: string; total: number }[] };
    activity: { byCountry: { country: string; searches: number; bookingClicks: number }[]; byGolf: { golfId: string; views: number; bookingClicks: number; bookingConfirmed: number }[] };
    bookings: { totals: { attempts: number; confirmed: number } };
    favorites: { totalActive: number; uniqueGolfs: number; byGolf: { golfId: string; count: number }[] };
    accounts: { totalAccounts: number; verifiedEmailAccounts: number; byLanguage: { lang: string; count: number }[]; reviewsCount: number };
    clubPortal: { verifiedClubs: number; tokensIssued: number; tokensUsed: number };
  };

  assert.equal(data.schemaVersion, 1);
  assert.equal(data.windowDays, 30);

  // Golfs par pays
  assert.equal(data.golfs.totals.worldGolfs, 2);
  assert.equal(data.golfs.totals.countries, 2);
  assert.equal(data.golfs.totals.withWebsite, 2);
  assert.equal(data.golfs.totals.withPrice, 1);
  assert.equal(data.golfs.totals.verifiedByClub, 1);
  const esGolfs = data.golfs.byCountry.find((c) => c.country === 'ES');
  const deGolfs = data.golfs.byCountry.find((c) => c.country === 'DE');
  assert.deepEqual({ total: esGolfs?.totalGolfs, web: esGolfs?.withWebsite, price: esGolfs?.withPrice }, { total: 1, web: 1, price: 1 });
  assert.deepEqual({ total: deGolfs?.totalGolfs, web: deGolfs?.withWebsite, price: deGolfs?.withPrice }, { total: 1, web: 1, price: 0 });

  // Installations (appareil propriétaire exclu !)
  assert.deepEqual(data.installs.totals, { total: 2, ios: 1, android: 1, web: 0 });
  assert.equal(data.installs.byDay.length, 1);
  assert.equal(data.installs.byCountry.some((c) => c.country === 'CH'), false);

  // Recherches & clics (appareil propriétaire exclu !)
  const esAct = data.activity.byCountry.find((c) => c.country === 'ES');
  assert.equal(esAct?.searches, 1);
  assert.equal(esAct?.bookingClicks, 1);
  assert.equal(data.activity.byCountry.some((c) => c.country === 'CH'), false);

  const marbella = data.activity.byGolf.find((g) => g.golfId === 'osm-w1001');
  assert.equal(marbella?.views, 1);
  assert.equal(marbella?.bookingClicks, 2); // max(1 clic analytics, 2 tentatives booking réelles)
  assert.equal(marbella?.bookingConfirmed, 1); // réservation propriétaire exclue
  assert.deepEqual({ attempts: data.bookings.totals.attempts, confirmed: data.bookings.totals.confirmed }, { attempts: 2, confirmed: 1 });

  // Favoris (retirés et démo exclus)
  assert.equal(data.favorites.totalActive, 2);
  assert.equal(data.favorites.uniqueGolfs, 1);
  assert.equal(data.favorites.byGolf[0]?.golfId, 'osm-w1001');
  assert.equal(data.favorites.byGolf[0]?.count, 2);

  // Comptes & portail club
  assert.equal(data.accounts.totalAccounts, 2);
  assert.equal(data.accounts.verifiedEmailAccounts, 1);
  assert.equal(data.accounts.reviewsCount, 1);
  assert.deepEqual(data.clubPortal, { verifiedClubs: 1, tokensIssued: 1, tokensUsed: 0 });

  // Vérification stricte anti-PII sur la totalité du JSON brut
  assertNoPiiInSnapshot(data);
  const piiCanaries = [
    'alice.secret@example.com',
    'bob.secret@example.com',
    'Alice SecretName',
    'Bob SecretName',
    'u-mkt-1',
    'u-mkt-2',
    'inst-real-ios-1',
    'inst-real-and-2',
    'inst-owner-secret-999',
    'sess-real-1',
    'sess-owner-secret-999',
    '12 Rue Privee Secret',
    'Owner Test Search',
    'secret.contact@example.com',
    'Message prive secret',
    'director.secret@club.es',
    'hash-secret-tok',
    'f'.repeat(64),
    'Jean SecretAuthor',
    'Commentaire prive secret',
  ];
  for (const secret of piiCanaries) {
    assert.ok(!rawText.includes(secret), `PII canary leaked into marketing snapshot: ${secret}`);
  }

  // Le garde-fou détecte bien une clé ou valeur PII
  assert.throws(() => assertNoPiiInSnapshot({ nested: { userEmail: 'test@example.com' } }), /forbidden key/);
  assert.throws(() => assertNoPiiInSnapshot({ label: 'contact@example.com' }), /email-like/);
});
