import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ogMeta, { config as ogMetaConfig } from '../../netlify/edge-functions/og-meta.ts';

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

test('index.html has descriptive default title, preserves invitation og:title, and has no hardcoded canonical', () => {
  assert.match(INDEX_HTML, /<title>GolFissa — Trouvez un golf, comparez les green fees et réservez<\/title>/);
  assert.doesNotMatch(INDEX_HTML, /rel="canonical"/i);
  assert.match(INDEX_HTML, /property="og:title"\s+content="GolFissa — on se fait un golf \?"/);
});

test('netlify.toml declares single-hop 301 redirect from http://golfissa.com/* before /assets/*', () => {
  const httpRuleIdx = NETLIFY_TOML.indexOf('from = "http://golfissa.com/*"');
  const assetsRuleIdx = NETLIFY_TOML.indexOf('from = "/assets/*"');
  assert.ok(httpRuleIdx >= 0, 'http://golfissa.com/* redirect missing');
  assert.ok(httpRuleIdx < assetsRuleIdx, 'http://golfissa.com/* redirect must precede /assets/*');
  const snippet = NETLIFY_TOML.slice(httpRuleIdx, assetsRuleIdx);
  assert.match(snippet, /to = "https:\/\/www\.golfissa\.com\/:splat"/);
  assert.match(snippet, /status = 301/);
  assert.match(snippet, /force = true/);
});

test('og-meta config covers home, static pages, /golfs and /golf', () => {
  const paths = Array.isArray(ogMetaConfig.path) ? ogMetaConfig.path : [ogMetaConfig.path];
  for (const p of ['/', '/aide', '/conditions', '/confidentialite', '/mentions-legales', '/golfs', '/golfs/*', '/golf/*']) {
    assert.ok(paths.includes(p), `config.path should include ${p}`);
  }
});

test('og-meta injects title, canonical and WebSite JSON-LD on / (including query params)', async () => {
  const res = await ogMeta(new Request('https://www.golfissa.com/?holes=18&players=2&radius=25'), mockContext());
  assert.ok(res);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=3600, stale-while-revalidate=86400');
  const html = await res.text();
  assert.match(html, /<title>GolFissa — Trouvez un golf, comparez les green fees et réservez<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.golfissa\.com\/" \/>/);
  assert.match(html, /"@type":"WebSite"/);
  assert.doesNotMatch(html, /name="robots"/i);
});

test('og-meta injects dedicated title and canonical on static public pages (with or without trailing slash)', async () => {
  const cases = [
    { path: '/aide', title: 'Aide et contact | GolFissa', canon: 'https://www.golfissa.com/aide' },
    { path: '/aide/', title: 'Aide et contact | GolFissa', canon: 'https://www.golfissa.com/aide' },
    { path: '/conditions', title: 'Conditions d’utilisation | GolFissa', canon: 'https://www.golfissa.com/conditions' },
    { path: '/confidentialite', title: 'Politique de confidentialité | GolFissa', canon: 'https://www.golfissa.com/confidentialite' },
    { path: '/mentions-legales', title: 'Mentions légales | GolFissa', canon: 'https://www.golfissa.com/mentions-legales' },
    { path: '/golfs/', title: 'Destinations golf dans le monde | GolFissa', canon: 'https://www.golfissa.com/golfs' },
  ];
  for (const c of cases) {
    // Simule même un statut amont 404 sur slash final : une page statique reconnue doit répondre 200
    const res = await ogMeta(new Request(`https://www.golfissa.com${c.path}`), mockContext(c.path.endsWith('/') ? 404 : 200));
    assert.ok(res);
    assert.equal(res.status, 200, c.path);
    const html = await res.text();
    assert.ok(html.includes(`<title>${c.title}</title>`), `expected title for ${c.path}`);
    assert.ok(html.includes(`<link rel="canonical" href="${c.canon}" />`), `expected canonical for ${c.path}`);
  }
});

test('og-meta returns 200 for known destination (case/slash insensitive) and true 404 + noindex for unknown slug', async () => {
  const okRes = await ogMeta(new Request('https://www.golfissa.com/golfs/Marbella/'), mockContext());
  assert.ok(okRes);
  assert.equal(okRes.status, 200);
  const okHtml = await okRes.text();
  assert.match(okHtml, /<link rel="canonical" href="https:\/\/www\.golfissa\.com\/golfs\/marbella" \/>/);
  assert.match(okHtml, /"@type":"CollectionPage"/);

  for (const badPath of ['/golfs/destination-inexistante', '/golfs/marbella/extra', '/golfs/%E0%A4%A']) {
    const res = await ogMeta(new Request(`https://www.golfissa.com${badPath}`), mockContext());
    assert.ok(res);
    assert.equal(res.status, 404, badPath);
    assert.equal(res.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=300');
    const html = await res.text();
    assert.match(html, /<meta name="robots" content="noindex" \/>/);
    assert.doesNotMatch(html, /rel="canonical"/i);
  }
});

test('og-meta returns true 404 without API call for invalid /golf/ IDs', async () => {
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (const badPath of ['/golf/', '/golf/inexistant', '/golf/foo/bar', '/golf/%E0%A4%A']) {
      const res = await ogMeta(new Request(`https://www.golfissa.com${badPath}`), mockContext());
      assert.ok(res);
      assert.equal(res.status, 404, badPath);
      const html = await res.text();
      assert.match(html, /<meta name="robots" content="noindex" \/>/);
      assert.doesNotMatch(html, /rel="canonical"/i);
    }
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('og-meta handles /golf/:id API 404 (including HEAD), 200, and fail-open on 503/timeout', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. API 404 (GET & HEAD)
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })) as typeof fetch;
    const res404 = await ogMeta(new Request('https://www.golfissa.com/golf/osm-w999999999'), mockContext());
    assert.ok(res404);
    assert.equal(res404.status, 404);
    assert.equal(res404.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=300');
    const html404 = await res404.text();
    assert.match(html404, /<meta name="robots" content="noindex" \/>/);
    assert.doesNotMatch(html404, /rel="canonical"/i);

    const head404 = await ogMeta(new Request('https://www.golfissa.com/golf/osm-w999999999', { method: 'HEAD' }), mockContext());
    assert.ok(head404);
    assert.equal(head404.status, 404);
    assert.equal(await head404.text(), '');

    // 2. API 503 → fail-open 200 sans cache CDN
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'osm_unavailable' }), { status: 503 })) as typeof fetch;
    const res503 = await ogMeta(new Request('https://www.golfissa.com/golf/osm-w123456'), mockContext());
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

    // 4. API 200 → 200 + GolfCourse JSON-LD + canonique + cache CDN 1 h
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
    const res200 = await ogMeta(new Request('https://www.golfissa.com/golf/curated-cabopino'), mockContext());
    assert.ok(res200);
    assert.equal(res200.status, 200);
    assert.equal(res200.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=3600, stale-while-revalidate=86400');
    const html200 = await res200.text();
    assert.match(html200, /Cabopino Golf Marbella — Green fees &amp; réservation directe \| GolFissa/);
    assert.match(html200, /<link rel="canonical" href="https:\/\/www\.golfissa\.com\/golf\/curated-cabopino" \/>/);
    assert.match(html200, /"@type":"GolfCourse"/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
