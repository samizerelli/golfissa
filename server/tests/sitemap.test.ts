import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { SEO_LOCALES } from '../../shared/seoLocales.ts';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';

const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');

let root = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, is_demo, price_reliability)
     VALUES ('curated-sitemap-test', 'Sitemap Golf Club', 36.51, -4.88, 0, 'verified')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, booking_url, prices)
     VALUES ('osm-w42424242', 'World Sitemap Golf', 46.2, 6.14, 'CH', 'https://book.example.com', '[]')
     ON CONFLICT (id) DO NOTHING`,
  );
});
after(() => server.close());

test('sitemap : /sitemap.xml sert un index des 12 sitemaps par langue, chaque langue expose ses URL propres', async () => {
  const idxRes = await fetch(`${root}/sitemap.xml`);
  assert.equal(idxRes.status, 200);
  assert.match(idxRes.headers.get('content-type') ?? '', /^application\/xml/);
  const idxXml = await idxRes.text();
  assert.match(idxXml, /<sitemapindex\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  for (const loc of SEO_LOCALES) {
    assert.ok(idxXml.includes(`/sitemaps/${loc}.xml</loc>`), `missing child sitemap for ${loc}`);
  }

  // Français (sans préfixe + 4 pages légales/aide)
  const frRes = await fetch(`${root}/sitemaps/fr.xml`);
  assert.equal(frRes.status, 200);
  const frXml = await frRes.text();
  assert.match(frXml, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(frXml, /<loc>[^<]+\/<\/loc>/);
  assert.match(frXml, /<loc>[^<]+\/golfs<\/loc>/);
  assert.match(frXml, /<loc>[^<]+\/aide<\/loc>/);
  assert.match(frXml, /<loc>[^<]+\/mentions-legales<\/loc>/);
  assert.match(frXml, /<loc>[^<]+\/golfs\/marbella<\/loc>/);
  assert.match(frXml, /<loc>[^<]+\/golf\/curated-sitemap-test<\/loc>/);
  assert.match(frXml, /<loc>[^<]+\/golf\/osm-w42424242<\/loc>/);

  // Langues préfixées (ex. en, de, ja, ko, sv, da, nb) : préfixe présent, pas de pages légales FR
  for (const loc of ['en', 'de', 'ja', 'ko', 'sv', 'da', 'nb'] as const) {
    const res = await fetch(`${root}/sitemaps/${loc}.xml`);
    assert.equal(res.status, 200, loc);
    assert.match(res.headers.get('content-type') ?? '', /^application\/xml/);
    const xml = await res.text();
    assert.match(xml, new RegExp(`<loc>[^<]+/${loc}</loc>`), `${loc} home missing`);
    assert.match(xml, new RegExp(`<loc>[^<]+/${loc}/golfs</loc>`), `${loc} dir missing`);
    assert.match(xml, new RegExp(`<loc>[^<]+/${loc}/golfs/marbella</loc>`), `${loc} dest missing`);
    assert.match(xml, new RegExp(`<loc>[^<]+/${loc}/golf/curated-sitemap-test</loc>`), `${loc} curated missing`);
    assert.match(xml, new RegExp(`<loc>[^<]+/${loc}/golf/osm-w42424242</loc>`), `${loc} world missing`);
    assert.doesNotMatch(xml, /\/aide<\/loc>/);
    assert.doesNotMatch(xml, /\/mentions-legales<\/loc>/);
  }

  // Langue ou extension inconnue → 404
  assert.equal((await fetch(`${root}/sitemaps/xx.xml`)).status, 404);
  assert.equal((await fetch(`${root}/sitemaps/fr.txt`)).status, 404);
});
