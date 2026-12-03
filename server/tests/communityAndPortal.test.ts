import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../app.ts';
import { db } from '../db/index.ts';
import { allowedClubDomains, extractRegistrableDomain } from '../routes/clubPortal.ts';
import { getGolf } from '../services/golfs.ts';
import { latestCommunityPrices, recordPaidPrice } from '../services/paidPrices.ts';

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
