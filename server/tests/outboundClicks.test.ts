import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.ADMIN_PASSWORD ??= 'AdminPass2026!';
process.env.ADMIN_SESSION_SECRET ??= 'admin-session-secret-0123456789';

const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');
const { encodeOutboundContext } = await import('../../shared/bookingUrl.ts');
const { purgeExpiredAnalytics, sanitizeReferrerDomain } = await import('../lib/analytics.ts');
const {
  computeDailyVisitorHash,
  getOrCreateDailyOutboundSalt,
  OUTBOUND_CLICKS_RETENTION_DAYS,
  recordOutboundClick,
  resolveOutboundTarget,
} = await import('../lib/outbound.ts');
const { assertNoPiiInSnapshot, assertSnapshotConsistency } = await import('../services/marketingSnapshot.ts');
const { handleMarketingMcpRequest } = await import('../services/marketingMcp.ts');

let root = '';
let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
const MKT_TOKEN = 'mkt_p1_test_token_0123456789abcdef0123456789abcdef';

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base = `${root}/api`;

  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, website, booking_url, prices) VALUES
     ('osm-w99001', 'Marbella Club P1', 36.51, -4.88, 'ES', 'https://marbellaclubp1.es', 'https://marbellap1.golfmanager.com/consumer/ebookings', '[{"category":"green_fee_18","amount":120,"currency":"EUR"}]'),
     ('osm-w99002', 'Geneva Fairway P1', 46.20, 6.14, 'CH', 'https://genevap1.ch', 'https://open.teeone.golf/en/genevap1/disponibilidad', '[{"category":"green_fee_18","amount":140,"currency":"CHF"}]')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, website, booking_url, pricing_url, offers) VALUES
     ('osm-w99001', 'Marbella Club P1', 36.51, -4.88, 0, 'https://marbellaclubp1.es', 'https://marbellap1.golfmanager.com/consumer/ebookings', 'https://marbellaclubp1.es/green-fees', '[{"platform":"greenfee365","ref":"marbella-club-p1","amount":115,"currency":"EUR"},{"platform":"leadingcourses","ref":"clubs/europe+spain+andalusia/marbella-club-p1","amount":118,"currency":"EUR"}]'),
     ('osm-w99002', 'Geneva Fairway P1', 46.20, 6.14, 0, 'https://genevap1.ch', 'https://open.teeone.golf/en/genevap1/disponibilidad', 'https://genevap1.ch/tarifs', '[]')
     ON CONFLICT (id) DO NOTHING`,
  );
});

after(() => {
  delete process.env.MARKETING_READ_TOKEN;
  server.close();
});

const json = { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' };
const nfGeo = (obj: Record<string, unknown>) => Buffer.from(JSON.stringify(obj)).toString('base64');

test('P1 /go/:offer : redirection 302 sécurisée, pré-remplissage, zéro paramètre d’affiliation, zéro open-redirect', async () => {
  // 1. Redirection club_online (Golfmanager) avec date pré-remplie, sans paramètre d'affiliation
  const gmRes = await fetch(
    `${root}/go/osm-w99001~club_online?d=2026-12-20&tf=09:30&tt=12:30&p=2&pr=120&cur=EUR&pl=web&sid=sess_go_0001&iid=inst_go_0001&a=0`,
    {
      redirect: 'manual',
      headers: { 'x-nf-geo': nfGeo({ country: { code: 'ES' }, subdivision: { name: 'Andalusia' }, city: 'Marbella' }) },
    },
  );
  assert.equal(gmRes.status, 302);
  const gmLoc = gmRes.headers.get('location') ?? '';
  assert.equal(gmLoc, 'https://marbellap1.golfmanager.com/consumer/ebookings?date=2026-12-20');
  assert.ok(!/aff|utm_|ref=|partner_id|click_id/i.test(gmLoc), 'aucun paramètre d’affiliation ajouté');
  assert.equal(gmRes.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(gmRes.headers.get('cache-control') ?? '', /no-store/);

  // 2. Redirection plateforme greenfee365 (index 0) sans paramètre d'affiliation
  const gfRes = await fetch(
    `${root}/go/osm-w99001~greenfee365~0?d=2026-12-20&pr=115&cur=EUR&pl=ios&sid=sess_go_0001&iid=inst_go_0001&a=1`,
    {
      redirect: 'manual',
      headers: { 'x-nf-geo': nfGeo({ country: { code: 'ES' }, subdivision: { name: 'Andalusia' }, city: 'Marbella' }) },
    },
  );
  assert.equal(gfRes.status, 302);
  assert.equal(gfRes.headers.get('location'), 'https://greenfee365.com/golf-course/marbella-club-p1?date=2026-12-20');

  // 3. Redirection TeeOne (pré-remplissage fecha/numJug/hora) + site officiel via segment `:ctx` sans query string
  const teeOneCtx = encodeOutboundContext({
    d: '2026-12-21',
    tf: '09:30',
    tt: '12:30',
    p: '3',
    pr: '140',
    cur: 'CHF',
    pl: 'android',
    sid: 'sess_go_0002',
    iid: 'inst_go_0002',
    a: '0',
  });
  const teeOneRes = await fetch(`${root}/go/osm-w99002~club_online/${teeOneCtx}`, {
    redirect: 'manual',
    headers: { 'x-nf-geo': nfGeo({ country: { code: 'CH' }, subdivision: { name: 'Geneva' }, city: 'Geneva' }) },
  });
  assert.equal(teeOneRes.status, 302);
  assert.equal(teeOneRes.headers.get('location'), 'https://open.teeone.golf/en/genevap1/disponibilidad?fecha=20261221&numJug=3&hora=m');

  // Vérification schéma « B protégé » : aucune colonne session_id ni install_id dans outbound_clicks, uniquement visitor_hash HMAC-SHA256
  const cols = await db.all<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'outbound_clicks'`,
  );
  const colNames = new Set(cols.map((c) => c.column_name));
  assert.ok(colNames.has('visitor_hash'), 'outbound_clicks doit contenir visitor_hash');
  assert.ok(!colNames.has('session_id'), 'session_id brut ne doit plus exister dans outbound_clicks');
  assert.ok(!colNames.has('install_id'), 'install_id brut ne doit plus exister dans outbound_clicks');

  const todaySalt = await getOrCreateDailyOutboundSalt();
  const expectedTeeOneHash = computeDailyVisitorHash({ installId: 'inst_go_0002', sessionId: 'sess_go_0002' }, todaySalt);
  assert.ok(expectedTeeOneHash && /^[a-f0-9]{64}$/.test(expectedTeeOneHash));

  const teeOneRow = await db.get<{
    platform: string;
    visitor_hash: string | null;
    is_authenticated: boolean | null;
    displayed_price: number | null;
    currency: string | null;
  }>(`SELECT platform, visitor_hash, is_authenticated, displayed_price, currency FROM outbound_clicks WHERE visitor_hash = ? AND partner = 'teeone'`, expectedTeeOneHash);
  assert.equal(teeOneRow?.platform, 'android');
  assert.equal(teeOneRow?.visitor_hash, expectedTeeOneHash);
  assert.ok(!String(teeOneRow?.visitor_hash).includes('inst_go_0002'));
  assert.ok(!String(teeOneRow?.visitor_hash).includes('sess_go_0002'));
  assert.equal(teeOneRow?.is_authenticated, false);
  assert.equal(teeOneRow?.displayed_price, 140);
  assert.equal(teeOneRow?.currency, 'CHF');

  const webCtx = encodeOutboundContext({ pl: 'web', sid: 'sess_go_0002', iid: 'inst_go_0002' });
  const webRes = await fetch(`${root}/go/osm-w99002~website/${webCtx}`, { redirect: 'manual' });
  assert.equal(webRes.status, 302);
  assert.equal(webRes.headers.get('location'), 'https://genevap1.ch/');

  const pricingRes = await fetch(`${root}/go/osm-w99001~pricing?pl=web&sid=sess_go_0002&iid=inst_go_0002`, { redirect: 'manual' });
  assert.equal(pricingRes.status, 302);
  assert.equal(pricingRes.headers.get('location'), 'https://marbellaclubp1.es/green-fees');

  // 4. Sécurité anti-redirection ouverte : golf inexistant, canal invalide, URL arbitraire ignorée, hôte GORA non autorisé → 404
  assert.equal((await fetch(`${root}/go/osm-w9999999~club_online`, { redirect: 'manual' })).status, 404);
  assert.equal((await fetch(`${root}/go/osm-w99001~evil_channel`, { redirect: 'manual' })).status, 404);
  assert.equal((await fetch(`${root}/go/https://evil.example`, { redirect: 'manual' })).status, 404);
  assert.equal(
    (await fetch(`${root}/go/osm-w99001~gora?g=${encodeURIComponent('https://evil.example/phish')}`, { redirect: 'manual' })).status,
    404,
  );
  // Même si un attaquant ajoute ?url=https://evil.example sur un vrai golf, le serveur redirige uniquement vers la cible en base
  const tamperRes = await fetch(
    `${root}/go/osm-w99002~website?url=${encodeURIComponent('https://evil.example')}&sid=sess_tamper_01`,
    { redirect: 'manual' },
  );
  assert.equal(tamperRes.status, 302);
  assert.equal(tamperRes.headers.get('location'), 'https://genevap1.ch/');
});

test('B protégé anti-fraude /go/:offer : empreinte HMAC du jour, sel détruit J+1, doublon < 30 min, robot, propriétaire exclu, cadence anormale', async () => {
  // 1. Premier clic → valide
  const r1 = await fetch(`${root}/go/osm-w99001~club_online?pl=web&sid=sess_af_dup_01&iid=inst_af_dup_01&a=0`, { redirect: 'manual' });
  assert.equal(r1.status, 302);

  // 2. Même empreinte (même appareil/session du jour) + même golf + même partenaire < 30 min → duplicate_30m (qualified = false)
  const r2 = await fetch(`${root}/go/osm-w99001~club_online?pl=web&sid=sess_af_dup_01&iid=inst_af_dup_01&a=0`, { redirect: 'manual' });
  assert.equal(r2.status, 302);

  // 3. Même empreinte + même golf + AUTRE partenaire (greenfee365) → valide (mais toujours 1 seul golfeur unique ce jour-là)
  const r3 = await fetch(`${root}/go/osm-w99001~greenfee365~0?pl=web&sid=sess_af_dup_01&iid=inst_af_dup_01&a=0`, { redirect: 'manual' });
  assert.equal(r3.status, 302);

  const todaySalt = await getOrCreateDailyOutboundSalt();
  const dupHash = computeDailyVisitorHash({ installId: 'inst_af_dup_01', sessionId: 'sess_af_dup_01' }, todaySalt)!;
  const dupRows = await db.all<{ partner: string; qualified: boolean; disqualify_reason: string | null }>(
    `SELECT partner, qualified, disqualify_reason FROM outbound_clicks WHERE visitor_hash = ? ORDER BY created_at ASC, id ASC`,
    dupHash,
  );
  assert.equal(dupRows.length, 3);
  assert.equal(dupRows[0].qualified, true);
  assert.equal(dupRows[0].partner, 'golfmanager');
  assert.equal(dupRows[1].qualified, false);
  assert.equal(dupRows[1].disqualify_reason, 'duplicate_30m');
  assert.equal(dupRows[2].qualified, true);
  assert.equal(dupRows[2].partner, 'greenfee365');

  // 4. Robot / préchargement → disqualified 'bot'
  await fetch(`${root}/go/osm-w99001~website?pl=web&sid=sess_af_bot_01`, {
    redirect: 'manual',
    headers: { 'User-Agent': 'Mozilla/5.0 HeadlessChrome/125.0' },
  });
  await fetch(`${root}/go/osm-w99002~website?pl=web&sid=sess_af_bot_02`, {
    redirect: 'manual',
    headers: { 'Sec-Purpose': 'prefetch' },
  });
  const botHash1 = computeDailyVisitorHash({ sessionId: 'sess_af_bot_01' }, todaySalt)!;
  const botHash2 = computeDailyVisitorHash({ sessionId: 'sess_af_bot_02' }, todaySalt)!;
  const botRows = await db.all<{ qualified: boolean; disqualify_reason: string | null }>(
    `SELECT qualified, disqualify_reason FROM outbound_clicks WHERE visitor_hash IN (?, ?)`,
    botHash1,
    botHash2,
  );
  assert.equal(botRows.length, 2);
  assert.ok(botRows.every((r) => r.qualified === false && r.disqualify_reason === 'bot'));

  // 5. Propriétaire exclu → disqualified 'owner', visitor_hash NULL (aucun identifiant conservé)
  await db.run(
    `INSERT INTO analytics_excluded_devices (install_id, booking_session_id, label) VALUES ('inst_owner_p1', 'sess_owner_p1', 'Test Owner') ON CONFLICT DO NOTHING`,
  );
  await fetch(`${root}/go/osm-w99001~club_online?pl=ios&sid=sess_owner_p1&iid=inst_owner_p1`, { redirect: 'manual' });
  const ownerClick = await db.get<{ qualified: boolean; disqualify_reason: string | null; visitor_hash: string | null }>(
    `SELECT qualified, disqualify_reason, visitor_hash FROM outbound_clicks WHERE disqualify_reason = 'owner' ORDER BY created_at DESC LIMIT 1`,
  );
  assert.equal(ownerClick?.qualified, false);
  assert.equal(ownerClick?.disqualify_reason, 'owner');
  assert.equal(ownerClick?.visitor_hash, null);

  // 6. Cadence anormale (≥ 10 clics en 5 min pour la même empreinte du jour → 11e clic marqué rate_burst)
  const burstHash = computeDailyVisitorHash({ installId: 'inst_af_burst_01', sessionId: 'sess_af_burst_01' }, todaySalt)!;
  for (let i = 0; i < 10; i++) {
    await db.run(
      `INSERT INTO outbound_clicks (id, golf_id, golf_name, partner, channel, platform, visitor_hash, qualified)
       VALUES (?, ?, 'Burst Golf', ?, 'club_online', 'web', ?, true)`,
      `oc_burst_seed_${i}`,
      `osm-w99${100 + i}`,
      `partner_${i}`,
      burstHash,
    );
  }
  await fetch(`${root}/go/osm-w99002~club_online?pl=web&sid=sess_af_burst_01&iid=inst_af_burst_01`, { redirect: 'manual' });
  const burstClick = await db.get<{ qualified: boolean; disqualify_reason: string | null }>(
    `SELECT qualified, disqualify_reason FROM outbound_clicks WHERE visitor_hash = ? AND golf_id = 'osm-w99002'`,
    burstHash,
  );
  assert.equal(burstClick?.qualified, false);
  assert.equal(burstClick?.disqualify_reason, 'rate_burst');

  // 7. Rotation quotidienne du sel : le lendemain (J+1), l'ancien sel est détruit et le même joueur reçoit une empreinte totalement différente
  const resolved = await resolveOutboundTarget({ golfId: 'osm-w99001', channel: 'club_online' });
  assert.ok(resolved);
  const day1 = new Date('2026-11-10T10:00:00.000Z');
  const day2 = new Date('2026-11-11T10:00:00.000Z');
  const cDay1 = await recordOutboundClick(
    { headers: { 'user-agent': 'Mozilla/5.0 Safari/605.1.15' } },
    {
      resolved,
      platform: 'web',
      sessionId: 'sess_rollover_01',
      installId: 'inst_rollover_01',
      isAuthenticated: false,
      displayedPrice: 120,
      currency: 'EUR',
      geo: { country: 'ES', region: 'Andalusia', city: 'Marbella' },
      now: day1,
    },
  );
  const cDay2 = await recordOutboundClick(
    { headers: { 'user-agent': 'Mozilla/5.0 Safari/605.1.15' } },
    {
      resolved,
      platform: 'web',
      sessionId: 'sess_rollover_01',
      installId: 'inst_rollover_01',
      isAuthenticated: false,
      displayedPrice: 120,
      currency: 'EUR',
      geo: { country: 'ES', region: 'Andalusia', city: 'Marbella' },
      now: day2,
    },
  );
  assert.equal(cDay1.qualified, true);
  assert.equal(cDay2.qualified, true);
  assert.ok(cDay1.visitorHash && cDay2.visitorHash);
  assert.notEqual(cDay1.visitorHash, cDay2.visitorHash, 'même golfeur sur deux jours différents → empreintes non corrélables');
  // Le sel de day1 (2026-11-10) a été immédiatement détruit lors de la rotation vers day2 (2026-11-11)
  const day1SaltRow = await db.get<{ day: string }>(`SELECT day FROM outbound_daily_salts WHERE day = '2026-11-10'`);
  assert.equal(day1SaltRow, undefined, 'le sel de la veille ne doit jamais être conservé');
  // Nettoyage des 2 lignes historiques de novembre pour garder les assertions de fenêtre 30 j propres ensuite
  await db.run(`DELETE FROM outbound_clicks WHERE id IN (?, ?)`, cDay1.id, cDay2.id);
});

test('P1 mesure d’audience enrichie (connecté oui/non, UTM/domaine seul, price_compare_open, 0 résultat, purge 13 mois) + Admin + API Marketing + MCP', async () => {
  process.env.MARKETING_READ_TOKEN = MKT_TOKEN;

  // Vérifier la sanitisation stricte du domaine référent (jamais de chemin/query, jamais golfissa.com)
  assert.equal(sanitizeReferrerDomain('https://www.google.fr/search?q=golf+marbella&secret=1'), 'google.fr');
  assert.equal(sanitizeReferrerDomain('https://www.golfissa.com/golfs/marbella'), null);
  assert.equal(sanitizeReferrerDomain('http://127.0.0.1:5173/'), null);

  // Ingestion d'une session connectée avec UTM + référent + comparateur + recherche sans résultat
  const t1 = await fetch(`${base}/t`, {
    method: 'POST',
    headers: {
      ...json,
      'x-nf-geo': nfGeo({ country: { code: 'ES' }, subdivision: { name: 'Andalusia' }, city: 'Marbella' }),
    },
    body: JSON.stringify({
      installId: 'inst_p1_auth_01',
      sessionId: 'sess_p1_auth_01',
      platform: 'ios',
      authenticated: true,
      acquisition: {
        utmSource: 'Instagram',
        utmMedium: 'Social',
        utmCampaign: 'Costa_2026',
        referrerDomain: 'https://l.instagram.com/some/private/path?secret=foo',
      },
      events: [
        { type: 'session_start', path: '/' },
        { type: 'search', searchLabel: 'Sahara Vide', radiusKm: 25, meta: { results: 0 } },
        { type: 'search_no_result', searchLabel: 'Sahara Vide', radiusKm: 25, meta: { results: 0 } },
        { type: 'price_compare_open', golfId: 'osm-w99001', golfName: 'Marbella Club P1', meta: { choices: 3 } },
      ],
    }),
  });
  assert.equal(t1.status, 204);

  // Vérifier en base : user_id NULL, is_authenticated = true, referrer_domain = 'l.instagram.com' (sans chemin/query), UTM uniquement sur session_start
  const evRows = await db.all<{
    event_type: string;
    user_id: string | null;
    is_authenticated: boolean | null;
    utm_source: string | null;
    referrer_domain: string | null;
  }>(`SELECT event_type, user_id, is_authenticated, utm_source, referrer_domain FROM analytics_events WHERE install_id = 'inst_p1_auth_01'`);
  assert.equal(evRows.length, 4);
  assert.ok(evRows.every((r) => r.user_id === null && r.is_authenticated === true));
  const startEv = evRows.find((r) => r.event_type === 'session_start');
  assert.equal(startEv?.utm_source, 'instagram');
  assert.equal(startEv?.referrer_domain, 'l.instagram.com');
  const cmpEv = evRows.find((r) => r.event_type === 'price_compare_open');
  assert.equal(cmpEv?.utm_source, null, 'UTM enregistré uniquement sur session_start');

  // Purge automatique : outbound_clicks > 90 j + sels des jours précédents + analytics_events > 13 mois
  await db.run(
    `INSERT INTO outbound_clicks (id, golf_id, golf_name, partner, channel, platform, qualified, created_at)
     VALUES ('oc_old_100d', 'osm-w99001', 'Old Golf', 'golfmanager', 'club_online', 'web', true, now() - interval '100 days')`,
  );
  await db.run(
    `INSERT INTO outbound_daily_salts (day, salt) VALUES ('2025-01-01', 'stale_salt_should_be_deleted') ON CONFLICT DO NOTHING`,
  );
  await db.run(
    `INSERT INTO analytics_events (event_type, install_id, session_id, platform, created_at)
     VALUES ('page_view', 'inst_old_14m', 'sess_old_14m', 'web', now() - interval '14 months')`,
  );
  const purged = await purgeExpiredAnalytics(13, OUTBOUND_CLICKS_RETENTION_DAYS);
  assert.ok(purged.outboundClicks >= 1);
  assert.ok(purged.outboundSalts >= 1);
  assert.ok(purged.events >= 1);
  assert.equal(await db.get("SELECT 1 FROM outbound_clicks WHERE id = 'oc_old_100d'"), undefined);
  assert.equal(await db.get("SELECT 1 FROM outbound_daily_salts WHERE day = '2025-01-01'"), undefined);
  assert.ok(await db.get("SELECT 1 FROM analytics_events WHERE install_id = 'inst_p1_auth_01'"));

  // Admin stats overview + filtres (pays, partenaire, connecté) + colonnes clics bruts/valides/golfeurs uniques + CSV /outbound.csv
  const login = await fetch(`${base}/admin/login`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';

  const ovRes = await fetch(
    `${base}/admin/stats/overview?days=30&country=ES&region=Andalusia&golfId=osm-w99001&partner=greenfee365&platform=ios&authenticated=yes`,
    { headers: { Cookie: cookie } },
  );
  assert.equal(ovRes.status, 200);
  const ov = (await ovRes.json()) as {
    dataRange: { periodDays: number | null; firstEventAt: string | null; firstOutboundAt: string | null };
    kpis: { priceCompareOpens: number; authenticatedEvents: number; outboundClicksQualified: number; outboundUniqueGolfers: number };
    acquisition: { bySource: { source: string }[]; byReferrer: { domain: string }[] };
    outbound: {
      total: number;
      qualified: number;
      uniqueGolfers: number;
      byDay: { day: string; total: number; qualified: number; uniqueGolfers: number }[];
      byPartner: { partner: string; total: number; qualified: number; uniqueGolfers: number }[];
      byPlatform: { platform: string; total: number; qualified: number; uniqueGolfers: number }[];
      byGolf: { golfId: string; total: number; qualified: number; uniqueGolfers: number }[];
    };
  };
  assert.equal(ov.dataRange.periodDays, 30);
  assert.ok(ov.dataRange.firstEventAt);
  assert.ok(ov.dataRange.firstOutboundAt);
  assert.ok(ov.kpis.priceCompareOpens >= 1);
  assert.ok(ov.kpis.authenticatedEvents >= 1);
  assert.equal(ov.kpis.outboundUniqueGolfers, 1);
  assert.equal(ov.outbound.qualified, 1);
  assert.equal(ov.outbound.uniqueGolfers, 1);
  assert.equal(ov.outbound.byPartner[0]?.partner, 'greenfee365');
  assert.equal(ov.outbound.byPartner[0]?.uniqueGolfers, 1);
  assert.equal(ov.outbound.byPlatform[0]?.uniqueGolfers, 1);
  assert.equal(ov.outbound.byGolf[0]?.uniqueGolfers, 1);
  assert.ok(ov.outbound.byDay.length >= 1 && ov.outbound.byDay[0].uniqueGolfers === 1);

  const csvOut = await fetch(`${base}/admin/stats/outbound.csv?days=30&partner=greenfee365`, { headers: { Cookie: cookie } });
  assert.equal(csvOut.status, 200);
  const csvText = await csvOut.text();
  assert.match(csvText, /greenfee365/);
  assert.doesNotMatch(csvText, /inst_owner_p1/, 'clics propriétaire absents du CSV');
  assert.doesNotMatch(csvText, /visitor_hash/, 'aucune empreinte HMAC dans le CSV');

  // API Marketing REST (/summary) + filtres + cohérence (clics bruts, clics valides, golfeurs uniques par jour/golf/plateforme) + 0 PII
  const mktRes = await fetch(`${base}/admin/marketing-snapshot/summary?days=30`, {
    headers: { Authorization: `Bearer ${MKT_TOKEN}` },
  });
  assert.equal(mktRes.status, 200);
  const mkt = (await mktRes.json()) as {
    audience: {
      authenticatedSplit: { authenticatedEvents: number; guestEvents: number };
      priceCompareOpens: number;
      zeroResultSearches: number;
      acquisition: { byUtmSource: { source: string }[]; byReferrerDomain: { domain: string }[] };
    };
    outboundClicks: {
      totals: {
        total: number;
        rawClicks: number;
        qualified: number;
        validClicks: number;
        uniqueGolfers: number;
        disqualified: number;
        countingModel: string;
        byReason: { bot: number; duplicate_30m: number; rate_burst: number };
      };
      byDay: { day: string; rawClicks: number; validClicks: number; uniqueGolfers: number }[];
      byPartner: { partner: string; total: number; qualified: number; uniqueGolfers: number }[];
      byPlatform: { platform: string; rawClicks: number; validClicks: number; uniqueGolfers: number }[];
      topGolfs: { golfId: string; rawClicks: number; validClicks: number; uniqueGolfers: number }[];
    };
  };
  assertNoPiiInSnapshot(mkt);
  assert.ok(mkt.audience.priceCompareOpens >= 1);
  assert.ok(mkt.audience.zeroResultSearches >= 1);
  assert.ok(mkt.audience.authenticatedSplit.authenticatedEvents >= 4);
  assert.ok(mkt.audience.acquisition.byUtmSource.some((u) => u.source === 'instagram'));
  assert.ok(mkt.audience.acquisition.byReferrerDomain.some((r) => r.domain === 'l.instagram.com'));
  assert.equal(mkt.outboundClicks.totals.countingModel, 'b_protected_daily_hmac_sha256');
  assert.equal(mkt.outboundClicks.totals.rawClicks, mkt.outboundClicks.totals.total);
  assert.equal(mkt.outboundClicks.totals.validClicks, mkt.outboundClicks.totals.qualified);
  assert.ok(mkt.outboundClicks.totals.validClicks >= 4);
  assert.ok(mkt.outboundClicks.totals.uniqueGolfers >= 1 && mkt.outboundClicks.totals.uniqueGolfers < mkt.outboundClicks.totals.validClicks, 'un même golfeur qui clique plusieurs offres compte pour 1');
  assert.ok(mkt.outboundClicks.byDay.length >= 1);
  assert.ok(mkt.outboundClicks.byPlatform.every((p) => p.uniqueGolfers <= p.validClicks && p.validClicks <= p.rawClicks));
  assert.ok(mkt.outboundClicks.topGolfs.every((g) => g.uniqueGolfers <= g.validClicks && g.validClicks <= g.rawClicks));
  assert.ok(mkt.outboundClicks.totals.byReason.bot >= 2);
  assert.ok(mkt.outboundClicks.totals.byReason.duplicate_30m >= 1);
  assert.ok(mkt.outboundClicks.totals.byReason.rate_burst >= 1);

  // API Marketing filtrée par partenaire + pays + connecté
  const mktFiltRes = await fetch(
    `${base}/admin/marketing-snapshot/summary?days=30&country=ES&partner=greenfee365&platform=ios&authenticated=yes`,
    { headers: { Authorization: `Bearer ${MKT_TOKEN}` } },
  );
  assert.equal(mktFiltRes.status, 200);
  const mktFilt = (await mktFiltRes.json()) as {
    filters: Record<string, unknown>;
    outboundClicks: { totals: { qualified: number; validClicks: number; uniqueGolfers: number }; byPartner: { partner: string }[] };
  };
  assertNoPiiInSnapshot(mktFilt);
  assert.equal(mktFilt.filters.partner, 'greenfee365');
  assert.equal(mktFilt.filters.authenticated, true);
  assert.equal(mktFilt.outboundClicks.totals.qualified, 1);
  assert.equal(mktFilt.outboundClicks.totals.validClicks, 1);
  assert.equal(mktFilt.outboundClicks.totals.uniqueGolfers, 1);
  assert.equal(mktFilt.outboundClicks.byPartner[0]?.partner, 'greenfee365');

  // MCP `getMarketingSummary` avec filtres P1 + B protégé (bruts/valides/golfeurs uniques par jour/golf/plateforme) + zéro PII + invariants
  const mcpReq = new Request(`${root}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${MKT_TOKEN}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'getMarketingSummary',
        arguments: { days: '30', country: 'ES', partner: 'greenfee365', platform: 'ios', authenticated: 'yes' },
      },
    }),
  });
  const mcpRes = await handleMarketingMcpRequest(mcpReq, root);
  assert.equal(mcpRes.status, 200);
  const rpc = (await mcpRes.json()) as { result: { content: { text: string }[] } };
  const payload = JSON.parse(rpc.result.content[0].text);
  assertNoPiiInSnapshot(payload);
  assertSnapshotConsistency(payload);
  assert.equal(payload.outboundClicks.totals.rawClicks, 1);
  assert.equal(payload.outboundClicks.totals.validClicks, 1);
  assert.equal(payload.outboundClicks.totals.uniqueGolfers, 1);
  assert.equal(payload.outboundClicks.byDay.length, 1);
  assert.equal(payload.outboundClicks.byDay[0].uniqueGolfers, 1);
  assert.equal(payload.outboundClicks.byPlatform[0].uniqueGolfers, 1);
  assert.equal(payload.outboundClicks.topGolfs[0].uniqueGolfers, 1);
});
