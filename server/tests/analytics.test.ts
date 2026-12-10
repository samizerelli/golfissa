import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.ADMIN_PASSWORD ??= 'AdminPass2026!';
process.env.ADMIN_SESSION_SECRET ??= 'admin-session-secret-0123456789';

const { createApp } = await import('../app.ts');
const { drainBackgroundTasks } = await import('../lib/background.ts');

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(async () => {
  await drainBackgroundTasks();
  server.close();
});

const json = { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' };
const nfGeo = (obj: Record<string, unknown>) => Buffer.from(JSON.stringify(obj)).toString('base64');

test('analytique propriétaire : ingestion Web + iOS, géoloc Netlify, stats admin & CSV', async () => {
  // 1. Session Web depuis Genève (CH)
  const w1 = await fetch(`${base}/t`, {
    method: 'POST',
    headers: {
      ...json,
      'x-nf-geo': nfGeo({ country: { code: 'CH', name: 'Switzerland' }, subdivision: { name: 'Geneva' }, city: 'Geneva' }),
    },
    body: JSON.stringify({
      installId: 'web_install_0001',
      sessionId: 'web_sess_0001',
      platform: 'web',
      lang: 'fr-CH',
      events: [
        { type: 'session_start', path: '/' },
        { type: 'page_view', path: '/' },
        { type: 'search', searchLabel: 'Genève, Suisse', searchLat: 46.2, searchLon: 6.14, radiusKm: 50, meta: { results: 24 } },
        { type: 'golf_view', golfId: 'curated-golf-club-geneve', golfName: 'Golf Club de Genève' },
        { type: 'golf_website_click', golfId: 'curated-golf-club-geneve', golfName: 'Golf Club de Genève' },
      ],
    }),
  });
  assert.equal(w1.status, 204);

  // 2. Session App iOS depuis Marbella (ES)
  const i1 = await fetch(`${base}/t`, {
    method: 'POST',
    headers: {
      ...json,
      'x-nf-geo': nfGeo({ country: { code: 'ES', name: 'Spain' }, subdivision: { name: 'Andalusia' }, city: 'Marbella' }),
    },
    body: JSON.stringify({
      installId: 'ios_install_0001',
      sessionId: 'ios_sess_0001',
      platform: 'ios',
      lang: 'fr-FR',
      appVersion: '1.0.3',
      events: [
        { type: 'session_start', path: '/' },
        { type: 'search', searchLabel: 'Marbella, Spain', searchLat: 36.51, searchLon: -4.88, radiusKm: 50, meta: { results: 31 } },
        { type: 'golf_map_click', golfId: 'osm-r3299800', golfName: 'Los Naranjos Golf Club' },
        { type: 'golf_favorite', golfId: 'osm-r3299800', golfName: 'Los Naranjos Golf Club', meta: { added: true } },
        { type: 'golf_book_click', golfId: 'osm-r3299800', golfName: 'Los Naranjos Golf Club', meta: { channel: 'club_online' } },
      ],
    }),
  });
  assert.equal(i1.status, 204);

  // 3. Connexion admin et lecture /admin/stats/overview
  const login = await fetch(`${base}/admin/login`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';

  const ovRes = await fetch(`${base}/admin/stats/overview?days=30`, { headers: { Cookie: cookie } });
  assert.equal(ovRes.status, 200);
  const ov = (await ovRes.json()) as {
    kpis: { iosInstalls: number; webVisitors: number; sessions: number; searches: number; golfViews: number; golfClicks: number; totalEvents: number };
    byCountry: { country: string; sessions: number }[];
    byRegion: { country: string; city: string; sessions: number }[];
    topDestinations: { searchLabel: string; searches: number }[];
    topGolfs: { golfId: string; views: number; mapClicks: number; favorites: number; bookClicks: number; websiteClicks: number }[];
    recentEvents: { eventType: string; country: string | null }[];
  };

  assert.ok(ov.kpis.iosInstalls >= 1);
  assert.ok(ov.kpis.webVisitors >= 1);
  assert.ok(ov.kpis.sessions >= 2);
  assert.ok(ov.kpis.searches >= 2);
  assert.ok(ov.kpis.golfViews >= 1);
  assert.ok(ov.kpis.golfClicks >= 5);
  assert.ok(ov.byCountry.some((c) => c.country === 'CH'));
  assert.ok(ov.byCountry.some((c) => c.country === 'ES'));
  assert.ok(ov.byRegion.some((r) => r.city === 'Marbella'));
  assert.ok(ov.topDestinations.some((d) => d.searchLabel === 'Marbella, Spain'));
  const naranjos = ov.topGolfs.find((g) => g.golfId === 'osm-r3299800');
  assert.ok(naranjos);
  assert.equal(naranjos.mapClicks, 1);
  assert.equal(naranjos.favorites, 1);
  assert.equal(naranjos.bookClicks, 1);

  // Filtre plateforme iOS uniquement
  const iosRes = await fetch(`${base}/admin/stats/overview?days=30&platform=ios`, { headers: { Cookie: cookie } });
  assert.equal(iosRes.status, 200);
  const iosOv = (await iosRes.json()) as { kpis: { webVisitors: number; iosInstalls: number } };
  assert.equal(iosOv.kpis.webVisitors, 0);
  assert.ok(iosOv.kpis.iosInstalls >= 1);

  // Export CSV complet
  const csvRes = await fetch(`${base}/admin/stats/events.csv?days=30`, { headers: { Cookie: cookie } });
  assert.equal(csvRes.status, 200);
  const csv = await csvRes.text();
  assert.match(csv, /Marbella, Spain/);
  assert.match(csv, /Los Naranjos Golf Club/);

  // Évolution d'un chiffre : une valeur par jour, totaux cohérents avec la vue d'ensemble
  type Series = { kind: string; points: { day: string; value: number }[] };
  const sRes = await fetch(`${base}/admin/stats/series?metric=searches&days=30`, { headers: { Cookie: cookie } });
  assert.equal(sRes.status, 200);
  const s30 = (await sRes.json()) as Series;
  assert.equal(s30.kind, 'daily');
  assert.equal(s30.points.length, 30);
  assert.equal(s30.points.reduce((t, p) => t + p.value, 0), ov.kpis.searches);
  const ios = (await (await fetch(`${base}/admin/stats/series?metric=iosInstalls&days=7`, { headers: { Cookie: cookie } })).json()) as Series;
  assert.equal(ios.kind, 'cumulative');
  assert.equal(ios.points.at(-1)?.value, iosOv.kpis.iosInstalls);
  assert.equal((await fetch(`${base}/admin/stats/series?metric=hack`, { headers: { Cookie: cookie } })).status, 400);
  assert.equal((await fetch(`${base}/admin/stats/series?metric=sessions`)).status, 401);

  // Nouveaux et fidèles : les deux appareils du test sont nouveaux, et la répartition par visites couvre tous les actifs
  const loyal = (await (await fetch(`${base}/admin/stats/loyalty?days=30`, { headers: { Cookie: cookie } })).json()) as {
    active: number;
    newCount: number;
    returningCount: number;
    visits: { count: number }[];
  };
  assert.ok(loyal.active >= 2);
  assert.equal(loyal.newCount + loyal.returningCount, loyal.active);
  assert.equal(loyal.visits.reduce((t, v) => t + v.count, 0), loyal.active);
  const nv = (await (await fetch(`${base}/admin/stats/series?metric=newVisitors&days=7`, { headers: { Cookie: cookie } })).json()) as Series;
  assert.equal(nv.kind, 'daily');
  assert.ok((nv.points.at(-1)?.value ?? 0) >= 2);
  assert.equal((await fetch(`${base}/admin/stats/series?metric=returningVisitors&days=7`, { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await fetch(`${base}/admin/stats/loyalty`)).status, 401);
});

test('mesure d’audience anonyme : jamais de coordonnées de recherche ni de lien avec un compte', async () => {
  const { db } = await import('../db/index.ts');
  const r = await fetch(`${base}/t`, {
    method: 'POST',
    headers: { ...json, Authorization: 'Bearer jeton-quelconque' },
    body: JSON.stringify({
      installId: 'anon_install_0001',
      sessionId: 'anon_sess_0001',
      platform: 'web',
      events: [{ type: 'search', searchLabel: 'Lausanne', searchLat: 46.52, searchLon: 6.63, radiusKm: 25 }],
    }),
  });
  assert.equal(r.status, 204);
  const ev = await db.get<{ user_id: string | null; search_lat: number | null; search_lon: number | null; search_label: string }>(
    "SELECT user_id, search_lat, search_lon, search_label FROM analytics_events WHERE install_id = 'anon_install_0001'",
  );
  assert.equal(ev?.search_label, 'Lausanne');
  assert.equal(ev?.user_id, null);
  assert.equal(ev?.search_lat, null);
  assert.equal(ev?.search_lon, null);
  const inst = await db.get<{ user_id: string | null }>("SELECT user_id FROM analytics_installs WHERE install_id = 'anon_install_0001'");
  assert.equal(inst?.user_id, null);
});

test('statistiques : les appareils du propriétaire sont exclus, historique compris, et peuvent être recomptés', async () => {
  const login = await fetch(`${base}/admin/login`, { method: 'POST', headers: json, body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }) });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  const headers = { ...json, Cookie: cookie };
  const owner = await fetch(`${base}/t`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ installId: 'owner_install_0001', sessionId: 'owner_sess_0001', platform: 'web', events: [{ type: 'session_start', path: '/' }, { type: 'page_view', path: '/' }] }),
  });
  assert.equal(owner.status, 204);
  const total = async () =>
    ((await (await fetch(`${base}/admin/stats/overview?days=30`, { headers })).json()) as { kpis: { totalEvents: number } }).kpis.totalEvents;
  const before = await total();
  const ex = await fetch(`${base}/admin/stats/exclude`, { method: 'POST', headers, body: JSON.stringify({ installId: 'owner_install_0001', label: 'test' }) });
  assert.equal(ex.status, 200);
  assert.equal(await total(), before - 2);
  const devices = (await (await fetch(`${base}/admin/stats/devices`, { headers })).json()) as { installId: string; excluded: boolean }[];
  assert.ok(devices.find((d) => d.installId === 'owner_install_0001')?.excluded);
  // Identifiant invalide refusé, accès sans session admin refusé
  assert.equal((await fetch(`${base}/admin/stats/exclude`, { method: 'POST', headers, body: JSON.stringify({ installId: "x'; DROP" }) })).status, 400);
  assert.equal((await fetch(`${base}/admin/stats/exclude`, { method: 'POST', headers: json, body: JSON.stringify({ installId: 'owner_install_0001' }) })).status, 401);
  await fetch(`${base}/admin/stats/exclude/owner_install_0001`, { method: 'DELETE', headers });
  assert.equal(await total(), before);

  // Appareil exclu AVANT d'avoir envoyé un premier événement : doit quand même apparaître dans /stats/devices (FULL OUTER JOIN)
  const freshEx = await fetch(`${base}/admin/stats/exclude`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ installId: 'owner_never_seen_01', label: 'Appareil neuf' }),
  });
  assert.equal(freshEx.status, 200);
  const devicesAfter = (await (await fetch(`${base}/admin/stats/devices`, { headers })).json()) as {
    installId: string;
    excluded: boolean;
    sessions: number;
  }[];
  const freshRow = devicesAfter.find((d) => d.installId === 'owner_never_seen_01');
  assert.ok(freshRow?.excluded);
  assert.equal(freshRow?.sessions, 0);
  await fetch(`${base}/admin/stats/exclude/owner_never_seen_01`, { method: 'DELETE', headers });

  // Série quotidienne androidInstalls acceptée et cumulée
  const androidEv = await fetch(`${base}/t`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ installId: 'android_install_001', sessionId: 'android_sess_001', platform: 'android', events: [{ type: 'session_start', path: '/' }] }),
  });
  assert.equal(androidEv.status, 204);
  const seriesRes = await fetch(`${base}/admin/stats/series?metric=androidInstalls&days=7`, { headers });
  assert.equal(seriesRes.status, 200);
  const series = (await seriesRes.json()) as { metric: string; kind: string; points: { value: number }[] };
  assert.equal(series.metric, 'androidInstalls');
  assert.equal(series.kind, 'cumulative');
  assert.ok((series.points.at(-1)?.value ?? 0) >= 1);
});

test('analytique : robots / HeadlessChrome ignorés à l’entrée et purge rétroactive d’Ashburn sans toucher aux vrais visiteurs', async () => {
  const { db } = await import('../db/index.ts');
  const { isAutomatedUserAgent, purgeAshburnBotVisits } = await import('../lib/analytics.ts');

  assert.equal(isAutomatedUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36'), true);
  assert.equal(isAutomatedUserAgent('Mozilla/5.0 (Linux; Android 11) Chrome-Lighthouse'), true);
  assert.equal(isAutomatedUserAgent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), true);
  assert.equal(isAutomatedUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'), false);

  // 1. Les requêtes /t avec User-Agent robot/HeadlessChrome répondent 204 mais n'écrivent rien en base
  for (const ua of [
    'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/125.0.0.0 Safari/537.36',
    'Mozilla/5.0 Chrome-Lighthouse',
    'Mozilla/5.0 (compatible; Googlebot/2.1)',
  ]) {
    const r = await fetch(`${base}/t`, {
      method: 'POST',
      headers: { ...json, 'User-Agent': ua },
      body: JSON.stringify({
        installId: 'bot_headless_0001',
        sessionId: 'bot_sess_0001',
        platform: 'web',
        events: [{ type: 'session_start', path: '/' }, { type: 'page_view', path: '/' }],
      }),
    });
    assert.equal(r.status, 204);
  }
  const botRow = await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM analytics_events WHERE install_id = 'bot_headless_0001'");
  assert.equal(botRow?.n, 0);

  // 2. Purge rétroactive Ashburn : supprime la visite robot (web, US/Ashburn, 1 session, / seul, ≤ 30 s) mais garde un vrai visiteur d'Ashburn
  const ashburnGeo = nfGeo({ country: { code: 'US', name: 'United States' }, subdivision: { name: 'Virginia' }, city: 'Ashburn' });
  await fetch(`${base}/t`, {
    method: 'POST',
    headers: { ...json, 'x-nf-geo': ashburnGeo },
    body: JSON.stringify({
      installId: 'ashburn_bot_0001',
      sessionId: 'ashburn_bot_s1',
      platform: 'web',
      events: [{ type: 'session_start', path: '/' }, { type: 'page_view', path: '/' }],
    }),
  });
  await fetch(`${base}/t`, {
    method: 'POST',
    headers: { ...json, 'x-nf-geo': ashburnGeo },
    body: JSON.stringify({
      installId: 'ashburn_human_01',
      sessionId: 'ashburn_human_s1',
      platform: 'web',
      events: [
        { type: 'session_start', path: '/' },
        { type: 'page_view', path: '/' },
        { type: 'search', searchLabel: 'Reston, VA', radiusKm: 25 },
      ],
    }),
  });

  const purged = await purgeAshburnBotVisits();
  assert.equal(purged, 1);
  const botLeft = await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM analytics_installs WHERE install_id = 'ashburn_bot_0001'");
  const botEvLeft = await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM analytics_events WHERE install_id = 'ashburn_bot_0001'");
  const humanLeft = await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM analytics_installs WHERE install_id = 'ashburn_human_01'");
  assert.equal(botLeft?.n, 0);
  assert.equal(botEvLeft?.n, 0);
  assert.equal(humanLeft?.n, 1);
});

test('alerte nouvelle installation : 1 seule alerte par install_id (iOS/Android), aucune pour web/robot/exclu, admin uniquement', async () => {
  const { db } = await import('../db/index.ts');
  const { adminPushText, listAdminUserIds, PUSH_TYPES } = await import('../services/push.ts');
  const { formatInstallLocation, formatMadridTime, notifyNewAppInstall } = await import('../services/installAlert.ts');

  await drainBackgroundTasks();
  await db.run('DELETE FROM dev_outbox');

  // 1. Première ouverture iOS (Marbella, ES) → 1 e-mail à contact@golfissa.com, aucune donnée personnelle
  const marbellaGeo = nfGeo({ country: { code: 'ES', name: 'Spain' }, subdivision: { name: 'Andalusia' }, city: 'Marbella' });
  const firstIos = await fetch(`${base}/t`, {
    method: 'POST',
    headers: { ...json, 'x-nf-geo': marbellaGeo },
    body: JSON.stringify({
      installId: 'alert_ios_0001',
      sessionId: 'alert_ios_s1',
      platform: 'ios',
      appVersion: '1.0.5',
      events: [{ type: 'session_start', path: '/' }],
    }),
  });
  assert.equal(firstIos.status, 204);
  await drainBackgroundTasks();

  const outbox1 = await db.all<{ to_email: string; subject: string; text: string }>('SELECT to_email, subject, text FROM dev_outbox ORDER BY id');
  assert.equal(outbox1.length, 1);
  assert.equal(outbox1[0].to_email, 'contact@golfissa.com');
  assert.match(outbox1[0].subject, /^📲 Nouvelle installation · iPhone · Marbella, Espagne · \d{2}:\d{2}$/);
  assert.match(outbox1[0].text, /Version de l’app : 1\.0\.5/);
  assert.doesNotMatch(outbox1[0].text, /alert_ios_0001/);

  // 2. Seconde ouverture du même install_id → aucune alerte supplémentaire
  const secondIos = await fetch(`${base}/t`, {
    method: 'POST',
    headers: { ...json, 'x-nf-geo': marbellaGeo },
    body: JSON.stringify({
      installId: 'alert_ios_0001',
      sessionId: 'alert_ios_s2',
      platform: 'ios',
      appVersion: '1.0.5',
      events: [{ type: 'session_start', path: '/' }],
    }),
  });
  assert.equal(secondIos.status, 204);
  await drainBackgroundTasks();
  assert.equal((await db.get<{ n: number }>('SELECT COUNT(*)::int AS n FROM dev_outbox'))?.n, 1);

  // 3. Deux requêtes simultanées pour une nouvelle installation Android → strictement 1 seule alerte (atomique)
  const genevaGeo = nfGeo({ country: { code: 'CH', name: 'Switzerland' }, subdivision: { name: 'Geneva' }, city: 'Geneva' });
  const androidPayload = JSON.stringify({
    installId: 'alert_android_race_01',
    sessionId: 'alert_android_s1',
    platform: 'android',
    appVersion: '1.0.0',
    events: [{ type: 'session_start', path: '/' }],
  });
  const [a1, a2] = await Promise.all([
    fetch(`${base}/t`, { method: 'POST', headers: { ...json, 'x-nf-geo': genevaGeo }, body: androidPayload }),
    fetch(`${base}/t`, { method: 'POST', headers: { ...json, 'x-nf-geo': genevaGeo }, body: androidPayload }),
  ]);
  assert.equal(a1.status, 204);
  assert.equal(a2.status, 204);
  await drainBackgroundTasks();
  const outbox2 = await db.all<{ subject: string; text: string }>('SELECT subject, text FROM dev_outbox ORDER BY id');
  assert.equal(outbox2.length, 2);
  assert.match(outbox2[1].subject, /^📲 Nouvelle installation · Android · Geneva, Suisse · \d{2}:\d{2}$/);
  assert.match(outbox2[1].text, /Version de l’app : 1\.0\.0/);

  // 4. Web, robot, et appareil pré-exclu → 0 alerte supplémentaire
  await db.run("INSERT INTO analytics_excluded_devices (install_id, label) VALUES ('alert_excluded_ios_01', 'iPhone de test') ON CONFLICT DO NOTHING");
  for (const [hdrs, body] of [
    [json, { installId: 'alert_web_only_01', sessionId: 'alert_web_s1', platform: 'web', events: [{ type: 'session_start', path: '/' }] }],
    [
      { ...json, 'User-Agent': 'Mozilla/5.0 HeadlessChrome/125.0.0.0' },
      { installId: 'alert_bot_ios_01', sessionId: 'alert_bot_s1', platform: 'ios', events: [{ type: 'session_start', path: '/' }] },
    ],
    [
      { ...json, 'x-nf-geo': marbellaGeo },
      { installId: 'alert_excluded_ios_01', sessionId: 'alert_ex_s1', platform: 'ios', appVersion: '1.0.5', events: [{ type: 'session_start', path: '/' }] },
    ],
  ] as const) {
    const r = await fetch(`${base}/t`, { method: 'POST', headers: hdrs, body: JSON.stringify(body) });
    assert.equal(r.status, 204);
  }
  await drainBackgroundTasks();
  assert.equal((await db.get<{ n: number }>('SELECT COUNT(*)::int AS n FROM dev_outbox'))?.n, 2);

  // 5. Type push réservé admin + ciblage exclusif role = 'admin' + formatage heure Europe/Madrid + résilience aux erreurs
  assert.equal((PUSH_TYPES as readonly string[]).includes('admin_new_install'), false);
  await db.run("INSERT INTO users (id, email, name, role) VALUES ('u-adm-1', 'adm@example.com', 'Admin', 'admin') ON CONFLICT DO NOTHING");
  await db.run("INSERT INTO users (id, email, name, role) VALUES ('u-usr-1', 'usr@example.com', 'User', 'user') ON CONFLICT DO NOTHING");
  const admins = await listAdminUserIds();
  assert.ok(admins.includes('u-adm-1'));
  assert.ok(!admins.includes('u-usr-1'));

  assert.equal(formatMadridTime(new Date('2026-12-07T13:32:00Z')), '14:32');
  assert.equal(formatMadridTime(new Date('2026-07-07T12:32:00Z')), '14:32');
  assert.equal(formatMadridTime(new Date('2026-12-06T23:00:00Z')), '00:00');
  assert.equal(formatInstallLocation({ country: 'ES', region: 'Andalusia', city: 'Marbella' }, 'fr'), 'Marbella, Espagne');
  assert.equal(formatInstallLocation({ country: null, region: null, city: null }, 'fr'), 'Lieu inconnu');
  assert.equal(
    adminPushText('admin_new_install', 'fr', { device: 'iPhone', location_fr: 'Marbella, Espagne', time: '14:32' }),
    '📲 Nouvelle installation · iPhone · Marbella, Espagne · 14:32',
  );

  let pushCalled = 0;
  let mailCalled = 0;
  const res = await notifyNewAppInstall(
    { installId: 'alert_resilient_01', platform: 'ios', geo: { country: 'ES', region: null, city: 'Marbella' }, appVersion: '1.0.5' },
    {
      now: () => new Date('2026-12-07T13:32:00Z'),
      push: async () => {
        pushCalled++;
        throw new Error('APNs down');
      },
      mail: async () => {
        mailCalled++;
      },
    },
  );
  assert.equal(res.notified, true);
  assert.equal(pushCalled, 1);
  assert.equal(mailCalled, 1);
});

test('stats admin : filtrage strict période par période (24 h / 7 j / 30 j / 90 j / Tout) sur événements, réservations, clics sortants, installations, fidélité et courbes', async () => {
  const { db } = await import('../db/index.ts');
  const login = await fetch(`${base}/admin/login`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  const headers = { Cookie: cookie };

  // Peuple 5 tranches temporelles isolées (pays = 'PT' + golfId = 'osm-w77001') :
  // -2 h (24 h), -3 j (7 j), -15 j (30 j), -45 j (90 j), -120 j (Tout uniquement)
  const now = Date.now();
  const buckets = [
    { key: '2h', ts: new Date(now - 2 * 3_600_000).toISOString() },
    { key: '3d', ts: new Date(now - 3 * 86_400_000).toISOString() },
    { key: '15d', ts: new Date(now - 15 * 86_400_000).toISOString() },
    { key: '45d', ts: new Date(now - 45 * 86_400_000).toISOString() },
    { key: '120d', ts: new Date(now - 120 * 86_400_000).toISOString() },
  ];

  for (const b of buckets) {
    await db.run(
      `INSERT INTO analytics_installs (install_id, platform, country, city, first_seen_at, last_seen_at, session_count)
       VALUES (?, 'web', 'PT', 'Faro', ?, ?, 1) ON CONFLICT (install_id) DO NOTHING`,
      `inst_period_${b.key}`,
      b.ts,
      b.ts,
    );
    await db.run(
      `INSERT INTO analytics_events (event_type, install_id, session_id, platform, country, city, golf_id, golf_name, created_at)
       VALUES ('golf_view', ?, ?, 'web', 'PT', 'Faro', 'osm-w77001', 'Algarve Period Test', ?)`,
      `inst_period_${b.key}`,
      `sess_period_${b.key}`,
      b.ts,
    );
    await db.run(
      `INSERT INTO booking_events (id, session_id, platform, golf_id, golf_name, channel, status, created_at)
       VALUES (?, ?, 'web', 'osm-w77001', 'Algarve Period Test', 'club_online', 'confirmed', ?)`,
      `bk_period_${b.key}`,
      `sess_period_${b.key}`,
      b.ts,
    );
    await db.run(
      `INSERT INTO outbound_clicks (id, golf_id, golf_name, partner, channel, platform, visitor_hash, country, qualified, created_at)
       VALUES (?, 'osm-w77001', 'Algarve Period Test', 'golfmanager', 'club_online', 'web', ?, 'PT', true, ?)`,
      `oc_period_${b.key}`,
      `vh_period_${b.key}`,
      b.ts,
    );
  }

  const expectedByPeriod: [string, number][] = [
    ['1', 1],
    ['7', 2],
    ['30', 3],
    ['90', 4],
    ['all', 5],
  ];

  for (const [days, expected] of expectedByPeriod) {
    const ov = (await (
      await fetch(`${base}/admin/stats/overview?days=${days}&country=PT&golfId=osm-w77001`, { headers })
    ).json()) as {
      dataRange: { periodDays: number | null; periodSince: string | null; firstEventAt: string | null; firstOutboundAt: string | null };
      kpis: {
        newInstalls: number;
        totalEvents: number;
        sessions: number;
        bookingAttempts: number;
        bookingConfirmed: number;
        outboundClicksTotal: number;
        outboundClicksQualified: number;
        outboundUniqueGolfers: number;
      };
      outbound: { total: number; qualified: number; uniqueGolfers: number };
    };
    assert.equal(ov.dataRange.periodDays, days === 'all' ? null : Number(days), `dataRange.periodDays pour days=${days}`);
    assert.ok(ov.dataRange.firstEventAt, 'firstEventAt doit être renseigné');
    assert.ok(ov.dataRange.firstOutboundAt, 'firstOutboundAt doit être renseigné');
    assert.equal(ov.kpis.newInstalls, expected, `newInstalls pour days=${days}`);
    assert.equal(ov.kpis.totalEvents, expected, `totalEvents pour days=${days}`);
    assert.equal(ov.kpis.sessions, expected, `sessions pour days=${days}`);
    assert.equal(ov.kpis.bookingAttempts, expected, `bookingAttempts pour days=${days}`);
    assert.equal(ov.kpis.bookingConfirmed, expected, `bookingConfirmed pour days=${days}`);
    assert.equal(ov.kpis.outboundClicksTotal, expected, `outboundClicksTotal pour days=${days}`);
    assert.equal(ov.kpis.outboundClicksQualified, expected, `outboundClicksQualified pour days=${days}`);
    assert.equal(ov.kpis.outboundUniqueGolfers, expected, `outboundUniqueGolfers pour days=${days}`);
    assert.equal(ov.outbound.uniqueGolfers, expected, `outbound.uniqueGolfers pour days=${days}`);

    // /stats/bookings doit appliquer exactement la même période
    const bk = (await (
      await fetch(`${base}/admin/stats/bookings?days=${days}&golfId=osm-w77001`, { headers })
    ).json()) as { summary: { totalAttempts: number; confirmed: number } };
    assert.equal(bk.summary.totalAttempts, expected, `/stats/bookings totalAttempts pour days=${days}`);
    assert.equal(bk.summary.confirmed, expected, `/stats/bookings confirmed pour days=${days}`);

    // /stats/loyalty doit appliquer la période ET le filtre pays/golf
    const loy = (await (
      await fetch(`${base}/admin/stats/loyalty?days=${days}&country=PT&golfId=osm-w77001`, { headers })
    ).json()) as { active: number; newCount: number };
    assert.equal(loy.active, expected, `/stats/loyalty active pour days=${days}`);
    assert.equal(loy.newCount, expected, `/stats/loyalty newCount pour days=${days}`);

    // /stats/series (y compris days=1 pour 24 h) doit appliquer exactement la même période
    const ser = (await (
      await fetch(`${base}/admin/stats/series?metric=outboundClicks${days !== 'all' ? `&days=${days}` : ''}&country=PT&golfId=osm-w77001`, {
        headers,
      })
    ).json()) as { points: { value: number; value2?: number; value3?: number }[] };
    const sumVal = ser.points.reduce((acc, p) => acc + p.value, 0);
    const sumRaw = ser.points.reduce((acc, p) => acc + (p.value2 ?? 0), 0);
    const sumUniq = ser.points.reduce((acc, p) => acc + (p.value3 ?? 0), 0);
    assert.equal(sumVal, expected, `/stats/series outboundClicks valid pour days=${days}`);
    assert.equal(sumRaw, expected, `/stats/series outboundClicks raw pour days=${days}`);
    assert.equal(sumUniq, expected, `/stats/series outboundClicks uniqueGolfers pour days=${days}`);
  }
});
