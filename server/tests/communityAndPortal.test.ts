import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.ADMIN_PASSWORD ??= 'AdminPass2026!';
process.env.ADMIN_SESSION_SECRET ??= 'admin-session-secret-0123456789';

const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');
const { allowedClubDomains, extractRegistrableDomain } = await import('../routes/clubPortal.ts');
const { getGolf } = await import('../services/golfs.ts');
const { latestCommunityPrices, recordPaidPrice } = await import('../services/paidPrices.ts');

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

test('prix payé par les golfeurs : bornes de vraisemblance, anti-doublon et médiane anti-aberration', async () => {
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, website)
     VALUES ('man-paid-test', 'Golf Communautaire Test', 46.22, 6.14, 0, 'https://www.golf-comm-test.ch')`,
  );

  // Montant aberrant refusé (400)
  const badRes = await fetch(`${base}/api/golfs/man-paid-test/paid-price`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({ amount: 5000, currency: 'EUR', holes: 18 }),
  });
  assert.equal(badRes.status, 400);
  const badBody = (await badRes.json()) as { error: string };
  assert.equal(badBody.error, 'implausible_price');

  // Premier partage valide via l'API (95 €)
  const today = new Date().toISOString().slice(0, 10);
  const ok1 = await fetch(`${base}/api/golfs/man-paid-test/paid-price`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1', 'User-Agent': 'Golfer-A' },
    body: JSON.stringify({ amount: 95, currency: 'EUR', holes: 18, playedOn: today }),
  });
  assert.equal(ok1.status, 201);
  const b1 = (await ok1.json()) as { ok: true; communityPrice: { amount: number; currency: string; holes: number; reports: number } };
  assert.equal(b1.communityPrice.amount, 95);
  assert.equal(b1.communityPrice.currency, 'EUR');
  assert.equal(b1.communityPrice.holes, 18);
  assert.equal(b1.communityPrice.reports, 1);

  // Même golfeur (même reporterHash + même jour) corrige sa saisie → 1 seul retour, pas de doublon
  const ok1Fix = await fetch(`${base}/api/golfs/man-paid-test/paid-price`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1', 'User-Agent': 'Golfer-A' },
    body: JSON.stringify({ amount: 90, currency: 'EUR', holes: 18, playedOn: today }),
  });
  assert.equal(ok1Fix.status, 201);
  const b1Fix = (await ok1Fix.json()) as { communityPrice: { amount: number; reports: number } };
  assert.equal(b1Fix.communityPrice.amount, 90);
  assert.equal(b1Fix.communityPrice.reports, 1);

  // 2 autres golfeurs partagent (dont 1 valeur haute à 400 €) → médiane (90, 95, 400) = 95 € !
  await recordPaidPrice({ golfId: 'man-paid-test', amount: 95, currency: 'EUR', holes: 18, playedOn: today, reporterHash: 'golfer-b' });
  await recordPaidPrice({ golfId: 'man-paid-test', amount: 400, currency: 'EUR', holes: 18, playedOn: today, reporterHash: 'golfer-c' });

  const map = await latestCommunityPrices(['man-paid-test']);
  const agg = map.get('man-paid-test');
  assert.ok(agg);
  assert.equal(agg.amount, 95);
  assert.equal(agg.reports, 3);

  // Visible directement dans getGolf()
  const golf = await getGolf('man-paid-test');
  assert.equal(golf?.communityPrice?.amount, 95);
  assert.equal(golf?.communityPrice?.reports, 3);
});

test('extraction de domaine officiel club & filtrage webmails gratuits', () => {
  assert.equal(extractRegistrableDomain('https://www.reservations.golf-evian.fr/tarifs'), 'golf-evian.fr');
  assert.equal(extractRegistrableDomain('proshop@standrews.co.uk'), 'standrews.co.uk');
  assert.deepEqual(allowedClubDomains({ website: 'https://www.golf-leman.ch', email: 'contact@gmail.com' }), ['golf-leman.ch']);
  assert.deepEqual(allowedClubDomains({ website: null, email: 'club@yahoo.fr' }), []);
});

test('portail gratuit Clubs : domaine vérifié, lien magique à usage unique, publication vérifiée & journal admin', async () => {
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, website, email)
     VALUES ('man-portal-test', 'Royal Test Golf Club', 55.95, -3.19, 0, 'https://www.royaltestgolf.co.uk', 'proshop@royaltestgolf.co.uk')`,
  );

  // 1. Info renvoie le domaine officiel attendu
  const infoR = await fetch(`${base}/api/club-portal/info/man-portal-test`);
  assert.equal(infoR.status, 200);
  const info = (await infoR.json()) as { expectedDomains: string[]; hasOfficialDomain: boolean };
  assert.equal(info.hasOfficialDomain, true);
  assert.deepEqual(info.expectedDomains, ['royaltestgolf.co.uk']);

  // 2. Gmail refusé (403 free_email_not_allowed)
  const gmailR = await fetch(`${base}/api/club-portal/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({ golfId: 'man-portal-test', email: 'manager@gmail.com', lang: 'en' }),
  });
  assert.equal(gmailR.status, 403);
  assert.equal(((await gmailR.json()) as { error: string }).error, 'free_email_not_allowed');

  // 3. Autre domaine refusé (403 domain_mismatch)
  const wrongR = await fetch(`${base}/api/club-portal/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({ golfId: 'man-portal-test', email: 'proshop@otherclub.co.uk', lang: 'en' }),
  });
  assert.equal(wrongR.status, 403);
  assert.equal(((await wrongR.json()) as { error: string }).error, 'domain_mismatch');

  // 4. Domaine officiel accepté → lien magique envoyé dans dev_outbox
  const reqR = await fetch(`${base}/api/club-portal/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({ golfId: 'man-portal-test', email: 'director@royaltestgolf.co.uk', lang: 'en' }),
  });
  assert.equal(reqR.status, 200);

  const outbox = await db.get<{ to_email: string; url: string }>(
    "SELECT to_email, url FROM dev_outbox WHERE to_email = 'director@royaltestgolf.co.uk' ORDER BY id DESC LIMIT 1",
  );
  assert.ok(outbox?.url);
  const token = new URL(outbox.url).searchParams.get('token')!;
  assert.ok(token.length >= 20);

  // 5. Session valide le jeton et renvoie les données du club
  const sessR = await fetch(`${base}/api/club-portal/session?token=${encodeURIComponent(token)}`);
  assert.equal(sessR.status, 200);
  const sess = (await sessR.json()) as { golf: { id: string; name: string }; domain: string };
  assert.equal(sess.golf.id, 'man-portal-test');
  assert.equal(sess.domain, 'royaltestgolf.co.uk');

  // 6. Enregistrement avec prix aberrant refusé (400), sans consommer le jeton
  const badSave = await fetch(`${base}/api/club-portal/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({
      token,
      prices: [{ category: 'green_fee_18', season: 'all', dayType: 'all', amount: 9999, currency: 'GBP' }],
    }),
  });
  assert.equal(badSave.status, 400);
  assert.equal(((await badSave.json()) as { error: string }).error, 'implausible_price');

  // 7. Enregistrement valide → fiche vérifiée + audit dans contact_messages
  const saveR = await fetch(`${base}/api/club-portal/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({
      token,
      bookingUrl: 'https://visitors.brsgolf.com/royaltest',
      pricingUrl: 'https://www.royaltestgolf.co.uk/visitors',
      phone: '+44 131 555 0100',
      holes: 18,
      prices: [
        { category: 'green_fee_18', season: 'high', dayType: 'all', amount: 145, currency: 'GBP', fromDate: '04-01', toDate: '10-31' },
        { category: 'green_fee_18', season: 'low', dayType: 'all', amount: 85, currency: 'GBP', fromDate: '11-01', toDate: '03-31' },
      ],
    }),
  });
  assert.equal(saveR.status, 200);

  const updated = await getGolf('man-portal-test');
  assert.equal(updated?.bookingUrl, 'https://visitors.brsgolf.com/royaltest');
  assert.equal(updated?.priceReliability, 'verified');
  assert.equal(updated?.prices.length, 2);
  assert.equal(updated?.prices[0].amount, 145);

  const audit = await db.get<{ topic: string; email: string; message: string }>(
    "SELECT topic, email, message FROM contact_messages WHERE topic = 'club_portal' ORDER BY id DESC LIMIT 1",
  );
  assert.equal(audit?.email, 'director@royaltestgolf.co.uk');
  assert.match(audit?.message ?? '', /Royal Test Golf Club/);

  // 8. Réutilisation du jeton immédiatement refusée (401)
  const reuseR = await fetch(`${base}/api/club-portal/session?token=${encodeURIComponent(token)}`);
  assert.equal(reuseR.status, 401);
});

test('portail Club admin 1-clic : génère un lien privé 30j pour un golf du répertoire mondial, le club modifie ses tarifs', async () => {
  // Club présent uniquement dans world_golfs (pas encore de fiche dans golfs, comme les clubs sans tarif public)
  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, holes, website, phone, address)
     VALUES ('osm-w888777666', 'Waterville Demo Links', 51.83, -10.18, 'IE', 18, 'https://watervilledemo.ie/', '+353 66 947 4102', 'Waterville, Co. Kerry')
     ON CONFLICT (id) DO NOTHING`,
  );

  // 1. Sans authentification admin → 401
  const unauth = await fetch(`${base}/api/admin/golfs/osm-w888777666/club-portal-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({}),
  });
  assert.equal(unauth.status, 401);

  // 2. Connexion admin → génération en 1 clic du lien privé 30 jours
  const login = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  assert.ok(cookie);

  const linkRes = await fetch(`${base}/api/admin/golfs/osm-w888777666/club-portal-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1', Cookie: cookie },
    body: JSON.stringify({}),
  });
  assert.equal(linkRes.status, 200);
  const linkData = (await linkRes.json()) as { url: string; expiresAt: string; ttlDays: number; golfName: string };
  assert.equal(linkData.ttlDays, 30);
  assert.equal(linkData.golfName, 'Waterville Demo Links');
  const parsedUrl = new URL(linkData.url);
  assert.equal(parsedUrl.pathname, '/gerer/osm-w888777666');
  const token = parsedUrl.searchParams.get('token') ?? '';
  assert.ok(token.length >= 20);
  // Expiration d'environ 30 jours
  const deltaDays = (new Date(linkData.expiresAt).getTime() - Date.now()) / (24 * 3600_000);
  assert.ok(deltaDays >= 29 && deltaDays <= 31);

  // 3. Le club ouvre le lien privé → récupère ses infos pré-remplies depuis world_golfs
  const sessRes = await fetch(`${base}/api/club-portal/session?token=${encodeURIComponent(token)}`);
  assert.equal(sessRes.status, 200);
  const sess = (await sessRes.json()) as { golf: { id: string; name: string; website: string }; viaAdminInvite: boolean };
  assert.equal(sess.golf.id, 'osm-w888777666');
  assert.equal(sess.golf.name, 'Waterville Demo Links');
  assert.equal(sess.golf.website, 'https://watervilledemo.ie/');
  assert.equal(sess.viaAdminInvite, true);

  // 4. Le club enregistre ses tarifs (avec période datée et note)
  const saveRes = await fetch(`${base}/api/club-portal/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({
      token,
      bookingUrl: 'https://visitors.brsgolf.com/watervilledemo',
      prices: [
        {
          category: 'green_fee_18',
          season: 'high',
          dayType: 'all',
          amount: 325.5,
          currency: 'EUR',
          fromDate: '04-01',
          toDate: '10-31',
          note: 'Visiteur international, été (membre Golf Ireland : €120)',
        },
      ],
    }),
  });
  assert.equal(saveRes.status, 200);

  // 5. La fiche publique reflète immédiatement les tarifs vérifiés + coordonnées conservées de world_golfs
  const saved = await getGolf('osm-w888777666');
  assert.equal(saved?.name, 'Waterville Demo Links');
  assert.equal(saved?.website, 'https://watervilledemo.ie/');
  assert.equal(saved?.bookingUrl, 'https://visitors.brsgolf.com/watervilledemo');
  assert.equal(saved?.priceReliability, 'verified');
  assert.equal(saved?.prices.length, 1);
  assert.equal(saved?.prices[0].amount, 325.5);
  assert.equal(saved?.prices[0].note, 'Visiteur international, été (membre Golf Ireland : €120)');
  assert.ok(saved?.priceUpdatedAt);

  // 6. Lien privé consommé après enregistrement
  const reuse = await fetch(`${base}/api/club-portal/session?token=${encodeURIComponent(token)}`);
  assert.equal(reuse.status, 401);

  // 7. Cockpit admin : recherche parmi world_golfs + suivi des liens + révocation d'un lien actif
  const searchRes = await fetch(`${base}/api/admin/golfs-search?q=Waterville`, { headers: { Cookie: cookie } });
  assert.equal(searchRes.status, 200);
  const hits = (await searchRes.json()) as { id: string; name: string; priceReliability: string }[];
  assert.ok(hits.some((h) => h.id === 'osm-w888777666' && h.priceReliability === 'verified'));

  const freshLinkRes = await fetch(`${base}/api/admin/golfs/osm-w888777666/club-portal-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1', Cookie: cookie },
    body: JSON.stringify({}),
  });
  const freshUrl = ((await freshLinkRes.json()) as { url: string }).url;
  const freshToken = new URL(freshUrl).searchParams.get('token')!;

  const ovRes = await fetch(`${base}/api/admin/club-portal/overview`, { headers: { Cookie: cookie } });
  assert.equal(ovRes.status, 200);
  const ov = (await ovRes.json()) as {
    summary: { activeLinks: number; usedLinks: number; verifiedClubs: number };
    links: { tokenHash: string; golfId: string; status: string }[];
    updates: { id: number; message: string }[];
  };
  assert.ok(ov.summary.activeLinks >= 1);
  assert.ok(ov.summary.usedLinks >= 1);
  assert.ok(ov.summary.verifiedClubs >= 1);
  assert.ok(ov.updates.some((u) => u.message.includes('Waterville Demo Links')));

  const activeEntry = ov.links.find((l) => l.golfId === 'osm-w888777666' && l.status === 'active');
  assert.ok(activeEntry);
  const revRes = await fetch(`${base}/api/admin/club-portal/links/${activeEntry!.tokenHash}`, {
    method: 'DELETE',
    headers: { 'X-GF-CSRF': '1', Cookie: cookie },
  });
  assert.equal(revRes.status, 200);

  // Le lien révoqué est immédiatement refusé (401)
  const revokedSess = await fetch(`${base}/api/club-portal/session?token=${encodeURIComponent(freshToken)}`);
  assert.equal(revokedSess.status, 401);
});
