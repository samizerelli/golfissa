import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';

const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');
const {
  assertNoPiiInSnapshot,
  assertSnapshotConsistency,
  buildMarketingSnapshot,
  buildMarketingSnapshotSummary,
  zonesForCourse,
  zonesForDestinationPath,
  zonesForSearchEvent,
  zonesForVisitorLocation,
} = await import('../services/marketingSnapshot.ts');
const {
  addCourseToMetricsBucket,
  buildUnifiedGolfCatalogFromRows,
  emptyGolfMetricsBucket,
  GREEN_FEE_CATEGORIES,
} = await import('../lib/golfMetrics.ts');
const { CURATED_GOLFS } = await import('../db/curatedData.ts');
const { loadWorldDataset } = await import('../db/worldGolfs.ts');
const { zoneOf } = await import('../services/coverage.ts');

let root = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
const VALID_TOKEN = 'mkt_test_token_0123456789abcdef0123456789abcdef';

before(async () => {
  await db.get('SELECT 1');
  server = createApp().listen(0);
  server.keepAliveTimeout = 60_000;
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

test('marketing-snapshot : regroupement emboîté par zone (Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde)', async () => {
  process.env.MARKETING_READ_TOKEN = VALID_TOKEN;

  // Vérification des règles de classification pures
  assert.deepEqual(zonesForCourse('ES', 36.51, -4.88), ['marbella', 'costa-del-sol', 'espagne', 'monde']);
  assert.deepEqual(zonesForCourse('ES', 36.28, -5.33), ['costa-del-sol', 'espagne', 'monde']); // Valderrama / Sotogrande (> 35 km)
  assert.deepEqual(zonesForCourse('ES', 40.42, -3.7), ['espagne', 'monde']); // Madrid
  assert.deepEqual(zonesForCourse('DE', 48.13, 11.58), ['monde']);

  assert.deepEqual(zonesForVisitorLocation('ES', 'Benahavís'), ['marbella', 'costa-del-sol', 'espagne', 'monde']);
  assert.deepEqual(zonesForVisitorLocation('ES', 'Málaga'), ['costa-del-sol', 'espagne', 'monde']);
  assert.deepEqual(zonesForVisitorLocation('ES', 'Madrid'), ['espagne', 'monde']);
  assert.deepEqual(zonesForVisitorLocation('DE', 'Munich'), ['monde']);

  assert.deepEqual(zonesForSearchEvent('Marbella', 'DE', 'Munich'), ['marbella', 'costa-del-sol', 'espagne', 'monde']);
  assert.deepEqual(zonesForSearchEvent('Sotogrande', 'GB', 'London'), ['costa-del-sol', 'espagne', 'monde']);
  assert.deepEqual(zonesForSearchEvent('Mallorca', 'DE', 'Berlin'), ['espagne', 'monde']);
  assert.deepEqual(zonesForSearchEvent('Ma position', 'ES', 'Málaga'), ['costa-del-sol', 'espagne', 'monde']);
  assert.deepEqual(zonesForSearchEvent('Algarve', 'ES', 'Marbella'), ['monde']);

  assert.deepEqual(zonesForDestinationPath('/en/golfs/marbella'), ['marbella', 'costa-del-sol', 'espagne', 'monde']);
  assert.deepEqual(zonesForDestinationPath('/de/golfs/majorque'), ['espagne', 'monde']);
  assert.deepEqual(zonesForDestinationPath('/golfs/algarve'), ['monde']);
  assert.deepEqual(zonesForDestinationPath('/'), []);

  // Ajoute un golf Costa del Sol hors Marbella (Sotogrande) et un golf Madrid (Espagne hors Costa del Sol)
  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, website, booking_url, prices) VALUES
     ('osm-w2001', 'Sotogrande Test Golf', 36.28, -5.33, 'ES', 'https://sotogrande.es', NULL, '[{"category":"green_fee_18","amount":120,"currency":"EUR"}]'),
     ('osm-w2002', 'Madrid Test Golf', 40.42, -3.70, 'ES', 'https://madridgolf.es', NULL, '[]')`,
  );
  await db.run(
    `INSERT INTO analytics_installs (install_id, platform, country, city) VALUES
     ('inst-malaga-web-3', 'web', 'ES', 'Málaga'),
     ('inst-madrid-ios-4', 'ios', 'ES', 'Madrid')`,
  );
  await db.run(
    `INSERT INTO analytics_events (event_type, install_id, session_id, platform, path, country, city, golf_id, golf_name, search_label) VALUES
     ('page_view', 'inst-real-and-2', 'sess-real-2', 'android', '/en/golfs/marbella', 'DE', 'Munich', NULL, NULL, NULL),
     ('page_view', 'inst-real-and-2', 'sess-real-2', 'android', '/de/golfs/majorque', 'DE', 'Munich', NULL, NULL, NULL),
     ('search', 'inst-malaga-web-3', 'sess-malaga-3', 'web', '/', 'ES', 'Málaga', NULL, NULL, 'Sotogrande'),
     ('golf_view', 'inst-malaga-web-3', 'sess-malaga-3', 'web', '/golf/osm-w2001', 'ES', 'Málaga', 'osm-w2001', 'Sotogrande Test Golf', NULL),
     ('golf_view', 'inst-madrid-ios-4', 'sess-madrid-4', 'ios', '/golf/osm-w2002', 'ES', 'Madrid', 'osm-w2002', 'Madrid Test Golf', NULL)`,
  );
  await db.run(
    `INSERT INTO booking_events (id, user_id, session_id, platform, golf_id, golf_name, channel, status) VALUES
     ('bk-soto-1', 'u-mkt-1', 'sess-malaga-3', 'web', 'osm-w2001', 'Sotogrande Test Golf', 'club_online', 'attempted')`,
  );
  await db.run(
    `INSERT INTO user_favorites (user_id, golf_id, name, lat, lon, is_demo, added_at, removed_at) VALUES
     ('u-mkt-1', 'osm-w2001', 'Sotogrande Test Golf', 36.28, -5.33, false, now(), NULL)`,
  );

  const res = await fetch(`${root}/api/admin/marketing-snapshot?days=30`, {
    headers: { Authorization: `Bearer ${VALID_TOKEN}` },
  });
  assert.equal(res.status, 200);
  const rawText = await res.text();
  const data = JSON.parse(rawText) as {
    byZone: {
      id: string;
      label: string;
      golfs: { totalGolfs: number; withPrice: number; verifiedByClub: number };
      installs: { total: number; ios: number; android: number; web: number; inWindow: number };
      activity: { searches: number; destinationPageViews: number; golfViews: number; bookingClicks: number };
      bookings: { attempts: number; confirmed: number };
      favorites: { totalActive: number; uniqueGolfs: number };
    }[];
  };

  assertNoPiiInSnapshot(data);
  assert.deepEqual(
    data.byZone.map((z) => z.id),
    ['marbella', 'costa-del-sol', 'espagne', 'monde'],
  );

  const byId = Object.fromEntries(data.byZone.map((z) => [z.id, z]));
  // Golfs cumulés : Marbella (1) ⊂ Costa del Sol (2) ⊂ Espagne (3) ⊂ Monde (4)
  assert.equal(byId['marbella'].golfs.totalGolfs, 1);
  assert.equal(byId['marbella'].golfs.verifiedByClub, 1);
  assert.equal(byId['costa-del-sol'].golfs.totalGolfs, 2);
  assert.equal(byId['costa-del-sol'].golfs.withPrice, 2);
  assert.equal(byId['espagne'].golfs.totalGolfs, 3);
  assert.equal(byId['monde'].golfs.totalGolfs, 4);

  // Installations par localisation visiteur (propriétaire CH toujours exclu)
  assert.equal(byId['marbella'].installs.total, 1); // inst-real-ios-1 (Marbella)
  assert.equal(byId['costa-del-sol'].installs.total, 2); // + inst-malaga-web-3 (Málaga)
  assert.equal(byId['espagne'].installs.total, 3); // + inst-madrid-ios-4 (Madrid)
  assert.equal(byId['monde'].installs.total, 4); // + inst-real-and-2 (Munich)

  // Demande ciblée (y compris voyageur allemand cherchant Marbella) + clics par parcours
  assert.equal(byId['marbella'].activity.searches, 1); // recherche "Marbella" depuis Munich
  assert.equal(byId['marbella'].activity.destinationPageViews, 1); // /en/golfs/marbella
  assert.equal(byId['marbella'].activity.golfViews, 1);
  assert.equal(byId['costa-del-sol'].activity.searches, 2); // + "Sotogrande"
  assert.equal(byId['costa-del-sol'].activity.golfViews, 2); // + osm-w2001
  assert.equal(byId['espagne'].activity.destinationPageViews, 2); // + /de/golfs/majorque
  assert.equal(byId['espagne'].activity.golfViews, 3); // + osm-w2002
  assert.equal(byId['monde'].activity.searches, 3); // + "12 Rue Privee Secret 75001" (jamais divulgué)

  // Réservations & favoris par zone
  assert.deepEqual(byId['marbella'].bookings, { attempts: 2, confirmed: 1 });
  assert.deepEqual(byId['costa-del-sol'].bookings, { attempts: 3, confirmed: 1 });
  assert.deepEqual(byId['monde'].bookings, { attempts: 3, confirmed: 1 });
  assert.deepEqual(byId['marbella'].favorites, { totalActive: 2, uniqueGolfs: 1 });
  assert.deepEqual(byId['costa-del-sol'].favorites, { totalActive: 3, uniqueGolfs: 2 });

  // Aucune donnée personnelle ni chaîne privée de recherche n'a fuité
  assert.ok(!rawText.includes('12 Rue Privee Secret'));
  assert.ok(!rawText.includes('inst-malaga-web-3'));
  assert.ok(!rawText.includes('inst-madrid-ios-4'));
  assert.ok(!rawText.includes('sess-malaga-3'));
  assert.ok(!rawText.includes('sess-madrid-4'));
});

test('marketing-snapshot : /summary, filtre ?zone=, joignables/temps réel/résa directe/utilisateurs actifs et schéma OpenAPI 3.1', async () => {
  process.env.MARKETING_READ_TOKEN = VALID_TOKEN;

  // Ajoute un golf Marbella avec moteur temps réel Golfmanager (sans tarif statique) et un golf non joignable en Espagne
  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, phone, email, website, booking_url, prices) VALUES
     ('osm-w3001', 'Marbella Live GM', 36.50, -4.87, 'ES', NULL, NULL, 'https://marbellalive.es', 'https://marbellalive.golfmanager.com/consumer/ebookings', '[]'),
     ('osm-w3002', 'Espagne Sans Contact', 41.38, 2.17, 'ES', NULL, NULL, NULL, NULL, '[]')`,
  );

  // /summary exige Bearer, refuse POST/DELETE, et renvoie un résumé compact filtrable par zone
  assert.equal((await fetch(`${root}/api/admin/marketing-snapshot/summary`)).status, 401);
  assert.equal(
    (await fetch(`${root}/api/admin/marketing-snapshot/summary`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${VALID_TOKEN}`, 'X-GF-CSRF': '1' },
    })).status,
    401,
  );

  const sumRes = await fetch(`${root}/api/admin/marketing-snapshot/summary?days=30&zone=marbella`, {
    headers: { Authorization: `Bearer ${VALID_TOKEN}` },
  });
  assert.equal(sumRes.status, 200);
  const sumRaw = await sumRes.text();
  const sum = JSON.parse(sumRaw) as {
    mode: string;
    zoneFilter: string;
    byZone: {
      id: string;
      golfs: {
        totalGolfs: number;
        contactable: number;
        withDirectBooking: number;
        withLiveAvailability: number;
        withPrice: number;
        curatedWithPrice: number;
        verifiedByClub: number;
      };
      activeUsers: { last7Days: number; last30Days: number; inWindow: number; sessionsInWindow: number };
    }[];
    activeUsers: { last7Days: number; last30Days: number; inWindow: number; sessionsInWindow: number };
  };

  assertNoPiiInSnapshot(sum);
  assert.equal(sum.mode, 'summary');
  assert.equal(sum.zoneFilter, 'marbella');
  assert.equal(sum.byZone.length, 1);
  const mb = sum.byZone[0];
  assert.equal(mb.id, 'marbella');
  assert.equal(mb.golfs.totalGolfs, 2); // osm-w1001 + osm-w3001
  assert.equal(mb.golfs.contactable, 2);
  assert.equal(mb.golfs.withDirectBooking, 2);
  assert.equal(mb.golfs.withLiveAvailability, 1); // Golfmanager live uniquement
  assert.equal(mb.golfs.withPrice, 2); // osm-w1001 (tarif stocké) + osm-w3001 (temps réel)
  assert.equal(mb.golfs.verifiedByClub, 1);
  assert.ok(mb.activeUsers.last7Days >= 1);
  assert.ok(sum.activeUsers.last7Days >= 4);

  // Vérifie que le golf sans contact en Espagne n'est pas compté dans contactable
  const esRes = await fetch(`${root}/api/admin/marketing-snapshot/summary?days=30&zone=espagne`, {
    headers: { Authorization: `Bearer ${VALID_TOKEN}` },
  });
  assert.equal(esRes.status, 200);
  const esData = (await esRes.json()) as { byZone: { id: string; golfs: { totalGolfs: number; contactable: number } }[] };
  assert.equal(esData.byZone[0].id, 'espagne');
  assert.equal(esData.byZone[0].golfs.totalGolfs, 5); // w1001, w2001, w2002, w3001, w3002
  assert.equal(esData.byZone[0].golfs.contactable, 4); // w3002 exclu

  // Schéma OpenAPI 3.1.0 public (aucun secret, GET uniquement)
  const oaRes = await fetch(`${root}/api/admin/marketing-snapshot/openapi.json`);
  assert.equal(oaRes.status, 200);
  const oaRaw = await oaRes.text();
  assert.ok(!oaRaw.includes(VALID_TOKEN));
  const oa = JSON.parse(oaRaw) as {
    openapi: string;
    servers: { url: string }[];
    paths: Record<string, Record<string, unknown>>;
    components: { securitySchemes: { bearerAuth: { type: string; scheme: string } } };
  };
  assert.equal(oa.openapi, '3.1.0');
  assert.equal(oa.servers[0]?.url, 'https://www.golfissa.com');
  assert.deepEqual(Object.keys(oa.paths['/api/admin/marketing-snapshot/summary'] ?? {}), ['get']);
  assert.deepEqual(Object.keys(oa.paths['/api/admin/marketing-snapshot'] ?? {}), ['get']);
  assert.equal(oa.components.securitySchemes.bearerAuth.scheme, 'bearer');
});

test('marketing-snapshot : catalogue unifié dédoublonné, égalité byZone[monde] === golfs.totals, summary === snapshot et filtrage faux prix', async () => {
  process.env.MARKETING_READ_TOKEN = VALID_TOKEN;

  // 1. Fiche curatée manuelle absente de world_golfs (ex. curated-*) avec tarif green fee (en Espagne / Marbella)
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, website, booking_url, price_reliability) VALUES
     ('curated-marbella-absent', 'Marbella Absent World Club', 36.52, -4.89, 0, 'https://absentmarbella.es', 'https://open.teeone.golf/es/absent/disponibilidad', 'verified')`,
  );
  await db.run(
    `INSERT INTO prices (golf_id, category, season, day_type, amount, currency) VALUES
     ('curated-marbella-absent', 'green_fee_18', 'all', 'all', 135, 'EUR')`,
  );

  // 2. Doublon interne curaté (ex. El Chaparral osm-w vs osm-r) : même nom à 200 m, doit compter UNE seule fois !
  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, website, booking_url, prices) VALUES
     ('osm-r99001', 'El Chaparral Dup Test', 36.5135, -4.6641, 'ES', 'https://chaparral-test.es', 'https://open.teeone.golf/es/chaparral-test', '[]')`,
  );
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, website, booking_url, price_reliability) VALUES
     ('osm-r99001', 'El Chaparral Dup Test', 36.5135, -4.6641, 0, 'https://chaparral-test.es', 'https://open.teeone.golf/es/chaparral-test', 'indicative'),
     ('osm-w99001', 'El Chaparral Dup Test', 36.5136, -4.6617, 0, 'https://chaparral-test.es', 'https://open.teeone.golf/es/chaparral-test', 'indicative')`,
  );
  await db.run(
    `INSERT INTO prices (golf_id, category, season, day_type, amount, currency) VALUES
     ('osm-r99001', 'green_fee_18', 'all', 'all', 90, 'EUR'),
     ('osm-w99001', 'green_fee_18', 'all', 'all', 95, 'EUR')`,
  );

  // 3. Fiche curatée avec offre SANS montant (type Las Brisas) + fiche avec accessoires SEULS (type Paradis) -> ne doivent PAS compter comme curatedWithPrice/withPrice
  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, website, prices) VALUES
     ('osm-w99002', 'Las Brisas No Amount Test', 36.50, -4.97, 'ES', 'https://lasbrisas-test.es', '[]'),
     ('osm-w99003', 'Paradis Buggy Only Test', -20.44, 57.32, 'MU', 'https://paradis-test.mu', '[]')`,
  );
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, website, offers, price_reliability) VALUES
     ('osm-w99002', 'Las Brisas No Amount Test', 36.50, -4.97, 0, 'https://lasbrisas-test.es', '[{"platform":"leadingcourses","ref":"test-ref"}]', 'indicative'),
     ('osm-w99003', 'Paradis Buggy Only Test', -20.44, 57.32, 0, 'https://paradis-test.mu', '[]', 'indicative')`,
  );
  await db.run(
    `INSERT INTO prices (golf_id, category, season, day_type, amount, currency) VALUES
     ('osm-w99003', 'buggy', 'all', 'all', 50, 'EUR'),
     ('osm-w99003', 'range_balls', 'all', 'all', 4, 'EUR')`,
  );

  // 4. Session multi-villes (Marbella + Málaga) -> doit être dédoublonnée à 1 seule session en Costa del Sol / Espagne / Monde
  await db.run(
    `INSERT INTO analytics_events (event_type, install_id, session_id, platform, country, city, golf_id, golf_name) VALUES
     ('golf_view', 'inst-real-ios-1', 'sess-multi-city-1', 'ios', 'ES', 'Marbella', 'curated-marbella-absent', 'Marbella Absent World Club'),
     ('golf_view', 'inst-real-ios-1', 'sess-multi-city-1', 'ios', 'ES', 'Málaga', 'osm-w99001', 'El Chaparral Dup Test')`,
  );
  // Favori sur le golf curaté absent de world_golfs + sur l'alias du doublon El Chaparral -> doivent résoudre country = 'ES' et zone Marbella
  await db.run(
    `INSERT INTO user_favorites (user_id, golf_id, name, lat, lon, is_demo, added_at, removed_at) VALUES
     ('u-mkt-1', 'curated-marbella-absent', 'Marbella Absent World Club', 36.52, -4.89, false, now(), NULL),
     ('u-mkt-2', 'osm-w99001', 'El Chaparral Dup Test', 36.5136, -4.6617, false, now(), NULL)`,
  );

  const [full, summary] = await Promise.all([buildMarketingSnapshot(30, null), buildMarketingSnapshotSummary(30, null)]);

  // Validation globale de tous les invariants
  assertSnapshotConsistency(full);
  assertSnapshotConsistency(summary);

  // Égalité stricte entre Summary et Snapshot sur tous les blocs partagés
  assert.deepEqual(summary.byZone, full.byZone);
  const stripHistoryCapturedAt = (pr: typeof full.priceReliability) => ({
    ...pr,
    weeklyHistory: pr.weeklyHistory.map(({ capturedAt: _c, ...rest }) => rest),
  });
  assert.deepEqual(stripHistoryCapturedAt(summary.priceReliability), stripHistoryCapturedAt(full.priceReliability));
  assert.equal(full.priceReliability.byZone.length, 4);
  const prMb = full.priceReliability.byZone.find((z) => z.id === 'marbella')!;
  assert.ok(prMb.liveGolfmanager >= 1, 'Marbella Live GM doit apparaître en liveGolfmanager');
  assert.ok(prMb.official >= 1, 'Marbella doit compter des grilles officielles ⚪');
  assert.equal(prMb.reliable, prMb.live + prMb.official);
  assert.ok(full.priceReliability.weeklyHistory.length >= 4);
  assert.deepEqual(summary.golfs.totals, full.golfs.totals);
  assert.deepEqual(summary.installs.totals, full.installs.totals);
  assert.deepEqual(summary.installs.inWindow, full.installs.inWindow);
  assert.deepEqual(summary.activeUsers, full.activeUsers);
  assert.deepEqual(summary.bookings, full.bookings);
  assert.equal(summary.favorites.totalActive, full.favorites.totalActive);
  assert.equal(summary.favorites.uniqueGolfs, full.favorites.uniqueGolfs);
  assert.deepEqual(summary.accounts, full.accounts);
  assert.deepEqual(summary.clubPortal, full.clubPortal);

  // Égalité stricte byZone[monde].golfs === golfs.totals (zéro écart sur curatedWithPrice !)
  const monde = full.byZone.find((z) => z.id === 'monde')!;
  assert.equal(monde.golfs.curatedWithPrice, full.golfs.totals.curatedWithPrice);
  assert.equal(monde.golfs.curatedGolfs, full.golfs.totals.curatedGolfs);
  assert.equal(monde.golfs.totalGolfs, full.golfs.totals.totalGolfs);
  assert.equal(monde.golfs.totalGolfs, full.golfs.totals.worldGolfs);
  assert.equal(monde.golfs.verifiedByClub, full.golfs.totals.verifiedByClub);
  assert.equal(full.clubPortal.verifiedClubs, full.golfs.totals.verifiedByClub);

  // Vérifications précises des cas limites :
  // - curated-marbella-absent (ES, verified, green_fee_18) + osm-r99001/osm-w99001 fusionné en 1 seul -> curatedWithPrice = 2 (ni Las Brisas ni Paradis !)
  assert.equal(full.golfs.totals.curatedWithPrice, 2);
  assert.equal(full.golfs.totals.catalogSources.curatedInternalDuplicatesMerged, 1);
  assert.equal(full.golfs.totals.catalogSources.curatedDistinctAdded, 1);
  // Paradis (MU) ne doit pas être compté dans withPrice ni curatedWithPrice
  const mu = full.golfs.byCountry.find((c) => c.country === 'MU');
  assert.ok(mu);
  assert.equal(mu.totalGolfs, 1);
  assert.equal(mu.withPrice, 0);
  assert.equal(mu.curatedWithPrice, 0);

  // curated-marbella-absent et l'alias osm-w99001 résolvent bien country = 'ES' (jamais null) dans activity.byGolf et favorites.byGolf
  const favAbsent = full.favorites.byGolf.find((f) => f.golfId === 'curated-marbella-absent');
  assert.equal(favAbsent?.country, 'ES');
  const favChap = full.favorites.byGolf.find((f) => f.golfId === 'osm-r99001');
  assert.equal(favChap?.country, 'ES');
  assert.equal(full.favorites.byGolf.some((f) => f.golfId === 'osm-w99001'), false);

  // Le garde-fou détecte immédiatement une incohérence injectée (ex. écart de 50 sur curatedWithPrice)
  const broken = structuredClone(full);
  broken.golfs.totals.curatedWithPrice += 50;
  assert.throws(() => assertSnapshotConsistency(broken), /curatedWithPrice/);

  const brokenSubset = structuredClone(full);
  brokenSubset.byZone[0].golfs.withLiveAvailability = brokenSubset.byZone[0].golfs.withDirectBooking + 1;
  assert.throws(() => assertSnapshotConsistency(brokenSubset), /withLiveAvailability/);
});

test('marketing-snapshot : invariants de cohérence vérifiés sur le jeu de données réel complet (world-golfs + CURATED_GOLFS)', async () => {
  const world = await loadWorldDataset();
  const catalog = buildUnifiedGolfCatalogFromRows(
    world.map((w) => ({
      id: w.id,
      name: w.name,
      lat: w.lat,
      lon: w.lon,
      country: w.country,
      phone: w.phone,
      email: w.email,
      website: w.website,
      bookingUrl: w.bookingUrl ?? null,
      pricesJson: w.prices?.length ? JSON.stringify(w.prices) : null,
    })),
    CURATED_GOLFS.map((c) => ({
      id: c.id,
      name: c.name,
      lat: c.lat,
      lon: c.lon,
      phone: c.phone ?? null,
      email: c.email ?? null,
      website: c.website ?? null,
      bookingUrl: c.bookingUrl ?? null,
      offersJson: c.offers?.length ? JSON.stringify(c.offers) : null,
      priceReliability: c.priceReliability ?? 'indicative',
      hasGreenFeePrice: (c.prices ?? []).some((p) => GREEN_FEE_CATEGORIES.has(p.category) && p.amount > 0),
    })),
    (lat, lon) => zoneOf(lat, lon, null)?.country ?? null,
  );

  // Vérifie que les parcours d'un même complexe multi-parcours ne sont pas fusionnés entre eux
  assert.ok(catalog.byId.get('curated-hi-wailea-gold')?.id !== catalog.byId.get('curated-hi-wailea-emerald')?.id);
  assert.ok(catalog.byId.get('osm-w290619725')?.id !== catalog.byId.get('curated-fr-le-golf-national-l-aigle')?.id);
  assert.ok(catalog.byId.get('osm-r17880819')?.id !== catalog.byId.get('curated-amendoeira-oconnor')?.id);
  // Vérifie que le doublon réel El Chaparral (osm-w172432255 / osm-r22001041) est bien fusionné en 1 seul parcours canonique
  assert.equal(catalog.byId.get('osm-w172432255')?.id, catalog.byId.get('osm-r22001041')?.id);
  // Vérifie que Las Brisas (offre sans prix) et Paradis (accessoires seuls) ne sont pas comptés comme curatedWithPrice
  assert.equal(catalog.byId.get('osm-w97671239')?.curatedWithPrice, false);
  assert.equal(catalog.byId.get('osm-w126471836')?.curatedWithPrice, false);
  // Vérifie que Golf Club de Genève et Bonmont résolvent bien country = 'CH'
  assert.equal(catalog.byId.get('curated-golf-club-geneve')?.country, 'CH');
  assert.equal(catalog.byId.get('curated-golf-bonmont')?.country, 'CH');

  const zoneBuckets = {
    marbella: emptyGolfMetricsBucket(),
    'costa-del-sol': emptyGolfMetricsBucket(),
    espagne: emptyGolfMetricsBucket(),
    monde: emptyGolfMetricsBucket(),
  };
  const countryMap = new Map<string, ReturnType<typeof emptyGolfMetricsBucket>>();
  for (const c of catalog.courses) {
    let cb = countryMap.get(c.country);
    if (!cb) {
      cb = emptyGolfMetricsBucket();
      countryMap.set(c.country, cb);
    }
    addCourseToMetricsBucket(cb, c);
    for (const z of c.zones) addCourseToMetricsBucket(zoneBuckets[z], c);
  }
  const byCountry = [...countryMap.entries()].map(([country, b]) => ({ country, ...b }));
  const knownCountries = byCountry.filter((c) => c.country !== 'UNKNOWN').length;

  assertSnapshotConsistency({
    generatedAt: new Date().toISOString(),
    windowDays: 90,
    byZone: (['marbella', 'costa-del-sol', 'espagne', 'monde'] as const).map((id) => ({
      id,
      golfs: zoneBuckets[id],
      installs: { total: 0, ios: 0, android: 0, web: 0, inWindow: 0 },
      activeUsers: { last7Days: 0, last30Days: 0, inWindow: 0, sessionsInWindow: 0 },
      activity: { searches: 0, destinationPageViews: 0, golfViews: 0, bookingClicks: 0 },
      bookings: { attempts: 0, confirmed: 0 },
      favorites: { totalActive: 0, uniqueGolfs: 0 },
    })),
    golfs: {
      totals: { ...zoneBuckets.monde, worldGolfs: zoneBuckets.monde.totalGolfs, countries: knownCountries },
      byCountry,
    },
    installs: {
      totals: { total: 0, ios: 0, android: 0, web: 0 },
      inWindow: { total: 0, ios: 0, android: 0, web: 0 },
    },
    activeUsers: { last7Days: 0, last30Days: 0, inWindow: 0, sessionsInWindow: 0 },
    bookings: {
      totals: { attempts: 0, confirmed: 0, notBooked: 0, pending: 0 },
      byChannel: [],
      byPlatform: [],
    },
    favorites: { totalActive: 0, uniqueGolfs: 0 },
    clubPortal: { verifiedClubs: zoneBuckets.monde.verifiedByClub },
  });
});
