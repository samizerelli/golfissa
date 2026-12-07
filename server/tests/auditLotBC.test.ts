import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import zlib from 'node:zlib';
import { SEO_DESTINATIONS } from '../../shared/destinations.ts';
import { extractPdfText } from '../lib/pdfText.ts';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.ADMIN_PASSWORD ??= 'AdminPass2026!';
process.env.ADMIN_SESSION_SECRET ??= 'admin-session-secret-0123456789';

const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');
const { getGolf } = await import('../services/golfs.ts');

let root = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

before(async () => {
  await db.ready();
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

test('Lot B — sitemap.xml dynamique inclut les 30 destinations /golfs/:slug et les fiches parcours', async () => {
  await db.run(
    "INSERT INTO golfs (id, name, lat, lon, is_demo) VALUES ('man-seo-1', 'Royal SEO Golf', 36.51, -4.88, 0) ON CONFLICT (id) DO NOTHING",
  );
  const res = await fetch(`${root}/sitemap.xml`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /application\/xml/);
  assert.match(res.headers.get('cache-control') ?? '', /s-maxage=86400/);
  const idxXml = await res.text();
  assert.ok(idxXml.includes('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(idxXml.includes('/sitemaps/fr.xml</loc>'));
  const frRes = await fetch(`${root}/sitemaps/fr.xml`);
  assert.equal(frRes.status, 200);
  const xml = await frRes.text();
  assert.ok(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(xml.includes('/golfs</loc>'));
  assert.ok(xml.includes(`/golfs/${SEO_DESTINATIONS[0].slug}</loc>`));
  assert.ok(xml.includes('/golfs/irlande</loc>'));
  assert.ok(xml.includes('/golfs/afrique-du-sud</loc>'));
  assert.ok(xml.includes('/golf/man-seo-1</loc>'));
  assert.ok(SEO_DESTINATIONS.length >= 31);
});

test('Destinations nationales : /api/destinations/irlande et /afrique-du-sud renvoient CURATED_IE et CURATED_ZA en lecture seule', async () => {
  const { CURATED_IE } = await import('../db/curatedIE.ts');
  const { CURATED_ZA } = await import('../db/curatedZA.ts');

  const ieRes = await fetch(`${root}/api/destinations/irlande`);
  assert.equal(ieRes.status, 200);
  const ie = (await ieRes.json()) as { golfs: { id: string; name: string; prices: { currency: string; note?: string | null }[] }[] };
  assert.equal(ie.golfs.length, CURATED_IE.length);
  assert.ok(ie.golfs.some((g) => g.name.includes('Portmarnock')));
  assert.ok(ie.golfs.some((g) => g.name.includes('Ballybunion') && g.prices.some((p) => p.currency === 'EUR')));

  const zaRes = await fetch(`${root}/api/destinations/afrique-du-sud`);
  assert.equal(zaRes.status, 200);
  const za = (await zaRes.json()) as { golfs: { id: string; name: string; prices: { currency: string }[] }[] };
  assert.equal(za.golfs.length, CURATED_ZA.length);
  assert.ok(za.golfs.some((g) => g.name.includes('Royal Cape') && g.prices.some((p) => p.currency === 'ZAR')));
  assert.ok(za.golfs.some((g) => g.name.includes('Glendower')));

  const missing = await fetch(`${root}/api/destinations/introuvable`);
  assert.equal(missing.status, 404);
});

test('Destinations nationales Europe : /api/destinations/{italie,danemark,suede,norvege,finlande,autriche,pays-bas}', async () => {
  const expected: [string, string, number][] = [
    ['italie', 'EUR', 20],
    ['danemark', 'DKK', 10],
    ['suede', 'SEK', 20],
    ['norvege', 'NOK', 10],
    ['finlande', 'EUR', 5],
    ['autriche', 'EUR', 5],
    ['pays-bas', 'EUR', 5],
  ];
  for (const [slug, currency, minCount] of expected) {
    const res = await fetch(`${root}/api/destinations/${slug}`);
    assert.equal(res.status, 200, `slug ${slug}`);
    const body = (await res.json()) as { golfs: { id: string; name: string; prices: { currency: string }[] }[] };
    assert.ok(body.golfs.length >= minCount, `${slug}: attendu >= ${minCount}, reçu ${body.golfs.length}`);
    assert.ok(body.golfs.some((g) => g.prices.some((p) => p.currency === currency)), `${slug}: devise ${currency} attendue`);
  }
  const sm = await (await fetch(`${root}/sitemaps/fr.xml`)).text();
  for (const [slug] of expected) {
    assert.ok(sm.includes(`/golfs/${slug}</loc>`), `${slug} manquant dans /sitemaps/fr.xml`);
  }
});

test('Lot C — extractPdfText lit un flux FlateDecode avec opérateurs Tj et TJ', () => {
  const streamContent = 'BT\n/F1 12 Tf\n(Green Fee 18 Holes) Tj\n[(95 ) -20 (EUR)] TJ\n(Green Fee 9 Holes 55 EUR) Tj\nET';
  const compressed = zlib.deflateSync(Buffer.from(streamContent, 'latin1'));
  const pdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length ' + compressed.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1'),
    compressed,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
  ]);
  const text = extractPdfText(pdf);
  assert.match(text, /Green Fee 18 Holes/);
  assert.match(text, /95\s+EUR/);
  assert.match(text, /Green Fee 9 Holes 55 EUR/);
});

test('Lot C — validation en 1 clic POST /api/admin/extractions/:id/apply publie tarifs + lien moteur', async () => {
  await db.run(
    "INSERT INTO golfs (id, name, lat, lon, is_demo, website) VALUES ('man-collect-1', 'Club Test Collecte', 46.2, 6.1, 0, 'https://club-collecte.test/') ON CONFLICT (id) DO NOTHING",
  );
  const extractionData = {
    site: 'https://club-collecte.test/',
    scannedAt: '2026-12-05T08:00:00Z',
    pages: [{ url: 'https://club-collecte.test/tarifs-2026.pdf', status: 'ok', note: 'PDF' }],
    prices: [
      {
        amount: 95,
        currency: 'EUR',
        label: 'Green Fee 18 trous',
        context: 'Green Fee 18 trous 95 EUR',
        category: 'green_fee_18',
        season: 'all',
        dayType: 'all',
        suggested: true,
        sourceUrl: 'https://club-collecte.test/tarifs-2026.pdf',
      },
    ],
    holes: 18,
    phones: ['+33 4 50 00 00 00'],
    emails: ['contact@club-collecte.test'],
    openingHours: null,
    pricingUrl: 'https://club-collecte.test/tarifs-2026.pdf',
    bookingUrl: 'https://clubcollecte.book.teeitup.com/',
  };
  const ins = await db.get<{ id: number }>(
    "INSERT INTO site_extractions (golf_id, golf_name, site, data, price_count, suggested_count, status) VALUES ('man-collect-1', 'Club Test Collecte', 'https://club-collecte.test/', ?, 1, 1, 'pending') RETURNING id",
    JSON.stringify(extractionData),
  );
  assert.ok(ins?.id);

  // Connexion admin
  const login = await fetch(`${root}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  assert.ok(cookie);

  // Liste pending retourne l'aperçu PDF + tarifs suggérés
  const listRes = await fetch(`${root}/api/admin/extractions?status=pending`, { headers: { Cookie: cookie } });
  assert.equal(listRes.status, 200);
  const items = (await listRes.json()) as { id: number; usedPdf: boolean; suggestedPrices: { amount: number }[] }[];
  const item = items.find((x) => x.id === ins!.id);
  assert.ok(item);
  assert.equal(item.usedPdf, true);
  assert.equal(item.suggestedPrices[0]?.amount, 95);

  // Publication en 1 clic
  const applyRes = await fetch(`${root}/api/admin/extractions/${ins!.id}/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1', Cookie: cookie },
  });
  assert.equal(applyRes.status, 200);
  const applied = (await applyRes.json()) as { ok: boolean; appliedPrices: number; bookingUrl: string };
  assert.equal(applied.ok, true);
  assert.equal(applied.appliedPrices, 1);
  assert.equal(applied.bookingUrl, 'https://clubcollecte.book.teeitup.com/');

  const g = await getGolf('man-collect-1');
  assert.equal(g?.prices[0]?.amount, 95);
  assert.equal(g?.bookingUrl, 'https://clubcollecte.book.teeitup.com/');
  assert.equal(g?.pricingUrl, 'https://club-collecte.test/tarifs-2026.pdf');
});
