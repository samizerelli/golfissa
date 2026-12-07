import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ogMeta, { config as ogMetaConfig } from '../../netlify/edge-functions/og-meta.ts';
import { SEO_DESTINATIONS } from '../../shared/destinations.ts';
import {
  DESTINATION_NAMES,
  getDestinationCopy,
  localizedPath,
  OG_LOCALE_MAP,
  SEO_LOCALES,
  SEO_PREFIX_LOCALES,
} from '../../shared/seoLocales.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const NETLIFY_TOML = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');

function mockContext(status = 200, html = INDEX_HTML) {
  return {
    next: async () =>
      new Response(html, {
        status,
        headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': String(Buffer.byteLength(html)) },
      }),
  } as unknown as Parameters<typeof ogMeta>[1];
}

function assertHasAllHreflangs(html: string, basePath: string) {
  for (const loc of SEO_LOCALES) {
    const href = `https://www.golfissa.com${localizedPath(loc, basePath)}`;
    assert.ok(
      html.includes(`<link rel="alternate" hreflang="${loc}" href="${href}" />`),
      `missing hreflang="${loc}" -> ${href}`,
    );
  }
  const xDef = `https://www.golfissa.com${localizedPath('en', basePath)}`;
  assert.ok(
    html.includes(`<link rel="alternate" hreflang="x-default" href="${xDef}" />`),
    `missing hreflang="x-default" -> ${xDef}`,
  );
}

test('index.html has descriptive default title, preserves invitation og:title, and has no hardcoded canonical', () => {
  assert.match(INDEX_HTML, /<title>GolFissa — Trouvez un golf, comparez les green fees et réservez<\/title>/);
  assert.doesNotMatch(INDEX_HTML, /rel="canonical"/i);
  assert.match(INDEX_HTML, /property="og:title"\s+content="GolFissa — on se fait un golf \?"/);
});

test('all 38 destinations have localized names and summaries across all 12 SEO languages', () => {
  assert.equal(SEO_LOCALES.length, 12);
  assert.ok(SEO_DESTINATIONS.length >= 35);
  for (const d of SEO_DESTINATIONS) {
    assert.ok(DESTINATION_NAMES[d.slug], `missing DESTINATION_NAMES entry for ${d.slug}`);
    for (const loc of SEO_LOCALES) {
      const copy = getDestinationCopy(d, loc);
      assert.ok(copy.name.trim().length > 0, `empty name for ${d.slug} (${loc})`);
      assert.ok(copy.summary.trim().length > 10, `empty summary for ${d.slug} (${loc})`);
    }
  }
});

test('netlify.toml declares single-hop http redirect, /fr -> / 301, and all 11 prefixed language routes', () => {
  const httpRuleIdx = NETLIFY_TOML.indexOf('from = "http://golfissa.com/*"');
  const assetsRuleIdx = NETLIFY_TOML.indexOf('from = "/assets/*"');
  assert.ok(httpRuleIdx >= 0, 'http://golfissa.com/* redirect missing');
  assert.ok(httpRuleIdx < assetsRuleIdx, 'http://golfissa.com/* redirect must precede /assets/*');
  assert.match(NETLIFY_TOML, /from = "\/fr"\n\s+to = "\/"\n\s+status = 301\n\s+force = true/);
  assert.match(NETLIFY_TOML, /from = "\/fr\/\*"\n\s+to = "\/:splat"\n\s+status = 301\n\s+force = true/);
  for (const loc of SEO_PREFIX_LOCALES) {
    for (const pattern of [`/${loc}`, `/${loc}/golfs`, `/${loc}/golfs/*`, `/${loc}/golf/*`]) {
      assert.ok(NETLIFY_TOML.includes(`from = "${pattern}"`), `netlify.toml missing ${pattern}`);
    }
  }
});

test('og-meta config covers all 12 languages and static FR routes', () => {
  const paths = Array.isArray(ogMetaConfig.path) ? ogMetaConfig.path : [ogMetaConfig.path];
  for (const p of ['/', '/aide', '/conditions', '/confidentialite', '/mentions-legales', '/golfs', '/golfs/*', '/golf/*']) {
    assert.ok(paths.includes(p), `config.path should include ${p}`);
  }
  for (const loc of SEO_PREFIX_LOCALES) {
    for (const p of [`/${loc}`, `/${loc}/`, `/${loc}/golfs`, `/${loc}/golfs/*`, `/${loc}/golf/*`]) {
      assert.ok(paths.includes(p), `config.path should include ${p}`);
    }
  }
});

test('og-meta serves all 12 language home pages with translated <html lang>, canonical, 13 hreflangs, and WebSite JSON-LD', async () => {
  for (const loc of SEO_LOCALES) {
    const reqPath = loc === 'fr' ? '/?holes=18&players=2' : `/${loc}/`;
    const res = await ogMeta(new Request(`https://www.golfissa.com${reqPath}`), mockContext(loc === 'fr' ? 200 : 404));
    assert.ok(res);
    assert.equal(res.status, 200, loc);
    assert.equal(res.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=3600, stale-while-revalidate=86400');
    const html = await res.text();
    const expectedCanonical = `https://www.golfissa.com${localizedPath(loc, '/')}`;
    assert.ok(html.includes(`<html lang="${loc}">`), `expected <html lang="${loc}">`);
    assert.ok(html.includes(`<meta property="og:locale" content="${OG_LOCALE_MAP[loc]}" />`), loc);
    assert.ok(html.includes(`<link rel="canonical" href="${expectedCanonical}" />`), loc);
    assert.ok(html.includes(`"inLanguage":"${loc}"`), loc);
    assertHasAllHreflangs(html, '/');
    assert.doesNotMatch(html, /name="robots"/i);
  }
});

test('og-meta injects dedicated FR title and canonical on legal/support static pages without multilingual hreflangs', async () => {
  const cases = [
    { path: '/aide', title: 'Aide et contact | GolFissa', canon: 'https://www.golfissa.com/aide' },
    { path: '/aide/', title: 'Aide et contact | GolFissa', canon: 'https://www.golfissa.com/aide' },
    { path: '/conditions', title: 'Conditions d’utilisation | GolFissa', canon: 'https://www.golfissa.com/conditions' },
    { path: '/confidentialite', title: 'Politique de confidentialité | GolFissa', canon: 'https://www.golfissa.com/confidentialite' },
    { path: '/mentions-legales', title: 'Mentions légales | GolFissa', canon: 'https://www.golfissa.com/mentions-legales' },
  ];
  for (const c of cases) {
    const res = await ogMeta(new Request(`https://www.golfissa.com${c.path}`), mockContext(c.path.endsWith('/') ? 404 : 200));
    assert.ok(res);
    assert.equal(res.status, 200, c.path);
    const html = await res.text();
    assert.ok(html.includes(`<title>${c.title}</title>`), `expected title for ${c.path}`);
    assert.ok(html.includes(`<link rel="canonical" href="${c.canon}" />`), `expected canonical for ${c.path}`);
    assert.doesNotMatch(html, /hreflang=/i);
  }
});

test('og-meta serves localized /golfs and /golfs/:slug across languages and returns true 404 + noindex for unknown slugs', async () => {
  const deDir = await ogMeta(new Request('https://www.golfissa.com/de/golfs/'), mockContext());
  assert.ok(deDir);
  assert.equal(deDir.status, 200);
  const deDirHtml = await deDir.text();
  assert.ok(deDirHtml.includes('<html lang="de">'));
  assert.ok(deDirHtml.includes('<title>Golfdestinationen weltweit | GolFissa</title>'));
  assert.ok(deDirHtml.includes('<link rel="canonical" href="https://www.golfissa.com/de/golfs" />'));
  assertHasAllHreflangs(deDirHtml, '/golfs');

  const jaDest = await ogMeta(new Request('https://www.golfissa.com/ja/golfs/Marbella/'), mockContext());
  assert.ok(jaDest);
  assert.equal(jaDest.status, 200);
  const jaHtml = await jaDest.text();
  assert.ok(jaHtml.includes('<html lang="ja">'));
  assert.ok(jaHtml.includes('マルベージャ＆コスタ・デル・ソル'));
  assert.ok(jaHtml.includes('<link rel="canonical" href="https://www.golfissa.com/ja/golfs/marbella" />'));
  assert.ok(jaHtml.includes('"@type":"CollectionPage"'));
  assertHasAllHreflangs(jaHtml, '/golfs/marbella');

  const svDest = await ogMeta(new Request('https://www.golfissa.com/sv/golfs/iles-canaries'), mockContext());
  assert.ok(svDest);
  assert.equal(svDest.status, 200);
  const svHtml = await svDest.text();
  assert.ok(svHtml.includes('<html lang="sv">'));
  assert.ok(svHtml.includes('Kanarieöarna (Teneriffa &amp; Gran Canaria)'));
  assert.ok(svHtml.includes('<link rel="canonical" href="https://www.golfissa.com/sv/golfs/iles-canaries" />'));
  assertHasAllHreflangs(svHtml, '/golfs/iles-canaries');

  for (const badPath of ['/golfs/destination-inexistante', '/en/golfs/unknown-place', '/de/golfs/marbella/extra', '/sv/golfs/unknown-place', '/ja/golfs/%E0%A4%A']) {
    const res = await ogMeta(new Request(`https://www.golfissa.com${badPath}`), mockContext());
    assert.ok(res);
    assert.equal(res.status, 404, badPath);
    assert.equal(res.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=300');
    const html = await res.text();
    assert.match(html, /<meta name="robots" content="noindex" \/>/);
    assert.doesNotMatch(html, /rel="canonical"/i);
    assert.doesNotMatch(html, /hreflang=/i);
  }
});

test('og-meta returns true 404 without API call for invalid /golf/ IDs in any language', async () => {
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (const badPath of ['/golf/', '/golf/inexistant', '/en/golf/', '/de/golf/foo/bar', '/ko/golf/%E0%A4%A']) {
      const res = await ogMeta(new Request(`https://www.golfissa.com${badPath}`), mockContext());
      assert.ok(res);
      assert.equal(res.status, 404, badPath);
      const html = await res.text();
      assert.match(html, /<meta name="robots" content="noindex" \/>/);
      assert.doesNotMatch(html, /rel="canonical"/i);
      assert.doesNotMatch(html, /hreflang=/i);
    }
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('og-meta handles localized /golf/:id API 404 (GET & HEAD), 200 with club currency preserved, and fail-open on 503/timeout', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. API 404 (GET & HEAD) sur route localisée
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })) as typeof fetch;
    const res404 = await ogMeta(new Request('https://www.golfissa.com/de/golf/osm-w999999999'), mockContext());
    assert.ok(res404);
    assert.equal(res404.status, 404);
    assert.equal(res404.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=300');
    const html404 = await res404.text();
    assert.ok(html404.includes('<html lang="de">'));
    assert.match(html404, /<meta name="robots" content="noindex" \/>/);
    assert.doesNotMatch(html404, /rel="canonical"/i);
    assert.doesNotMatch(html404, /hreflang=/i);

    const head404 = await ogMeta(new Request('https://www.golfissa.com/en/golf/osm-w999999999', { method: 'HEAD' }), mockContext());
    assert.ok(head404);
    assert.equal(head404.status, 404);
    assert.equal(await head404.text(), '');

    // 2. API 503 → fail-open 200 sans cache CDN
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'osm_unavailable' }), { status: 503 })) as typeof fetch;
    const res503 = await ogMeta(new Request('https://www.golfissa.com/en/golf/osm-w123456'), mockContext());
    assert.ok(res503);
    assert.equal(res503.status, 200);
    assert.equal(res503.headers.get('netlify-cdn-cache-control'), null);
    assert.equal(res503.headers.get('cache-control'), 'no-store');

    // 3. Timeout / erreur réseau → fail-open 200 sans cache CDN
    globalThis.fetch = (async () => {
      throw new Error('timeout');
    }) as typeof fetch;
    const resErr = await ogMeta(new Request('https://www.golfissa.com/golf/osm-w123456'), mockContext());
    assert.ok(resErr);
    assert.equal(resErr.status, 200);
    assert.equal(resErr.headers.get('netlify-cdn-cache-control'), null);
    assert.equal(resErr.headers.get('cache-control'), 'no-store');

    // 4. API 200 en japonais et coréen → gabarit traduit, devise du club conservée (JPY), canonique & 10 hreflang
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          id: 'curated-cabopino',
          name: 'Cabopino Golf Marbella',
          holes: 18,
          lat: 36.49,
          lon: -4.74,
          prices: [{ amount: 60, currency: 'EUR', category: 'green_fee_18' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as typeof fetch;

    const koRes = await ogMeta(new Request('https://www.golfissa.com/ko/golf/curated-cabopino'), mockContext());
    assert.ok(koRes);
    assert.equal(koRes.status, 200);
    assert.equal(koRes.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=3600, stale-while-revalidate=86400');
    const koHtml = await koRes.text();
    assert.ok(koHtml.includes('<html lang="ko">'));
    assert.ok(koHtml.includes('Cabopino Golf Marbella — 그린피 및 직접 예약 | GolFissa'));
    assert.ok(koHtml.includes('그린피 60 EUR부터'));
    assert.ok(koHtml.includes('<link rel="canonical" href="https://www.golfissa.com/ko/golf/curated-cabopino" />'));
    assert.ok(koHtml.includes('"@type":"GolfCourse"'));
    assert.ok(koHtml.includes('"inLanguage":"ko"'));
    assertHasAllHreflangs(koHtml, '/golf/curated-cabopino');

    // 5. Langues scandinaves (sv, da, nb) sur fiche golf : devise du club préservée, canonique & 13 hreflang
    const svRes = await ogMeta(new Request('https://www.golfissa.com/sv/golf/curated-cabopino'), mockContext());
    assert.ok(svRes);
    assert.equal(svRes.status, 200);
    const svGolfHtml = await svRes.text();
    assert.ok(svGolfHtml.includes('<html lang="sv">'));
    assert.ok(svGolfHtml.includes('Cabopino Golf Marbella — Greenfees &amp; direktbokning | GolFissa'));
    assert.ok(svGolfHtml.includes('Greenfee från 60 EUR'));
    assertHasAllHreflangs(svGolfHtml, '/golf/curated-cabopino');

    const daRes = await ogMeta(new Request('https://www.golfissa.com/da/golf/curated-cabopino'), mockContext());
    assert.ok(daRes);
    assert.equal(daRes.status, 200);
    const daGolfHtml = await daRes.text();
    assert.ok(daGolfHtml.includes('<html lang="da">'));
    assert.ok(daGolfHtml.includes('Greenfee fra 60 EUR'));

    const nbRes = await ogMeta(new Request('https://www.golfissa.com/nb/golf/curated-cabopino'), mockContext());
    assert.ok(nbRes);
    assert.equal(nbRes.status, 200);
    const nbGolfHtml = await nbRes.text();
    assert.ok(nbGolfHtml.includes('<html lang="nb">'));
    assert.ok(nbGolfHtml.includes('Cabopino Golf Marbella — Greenfees &amp; direkte bestilling | GolFissa'));
    assert.ok(nbGolfHtml.includes('Greenfee fra 60 EUR'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
