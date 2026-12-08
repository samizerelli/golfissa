import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.ADMIN_PASSWORD ??= 'admin-test-password-golfissa';
process.env.ADMIN_SESSION_SECRET ??= 'admin-session-secret-0123456789abcdef';

const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');
const { assertNoPiiInSnapshot } = await import('../services/marketingSnapshot.ts');

let root = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
const VALID_TOKEN = 'mkt_mcp_test_token_0123456789abcdef0123456789abcdef';
const MCP_HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
};

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Peuple un jeu minimal avec un canari PII pour vérifier zéro fuite côté MCP
  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, website, booking_url, prices) VALUES
     ('osm-w9001', 'Marbella MCP Golf', 36.51, -4.88, 'ES', 'https://marbellamcp.es', 'https://marbellamcp.golfmanager.com/consumer/ebookings', '[{"category":"green_fee_18","amount":110,"currency":"EUR"}]'),
     ('osm-w9002', 'Paris MCP Golf', 48.85, 2.35, 'FR', 'https://parismcp.fr', NULL, '[]')`,
  );
  await db.run(
    `INSERT INTO users (id, email, name, lang, email_verified) VALUES
     ('u-mcp-1', 'secret.mcp.user@example.com', 'Secret MCP User', 'fr', now())`,
  );
  await db.run(
    `INSERT INTO analytics_installs (install_id, platform, country, city) VALUES
     ('inst-mcp-1', 'ios', 'ES', 'Marbella')`,
  );
});

after(() => {
  delete process.env.MARKETING_READ_TOKEN;
  server.close();
});

test('MCP marketing : 401 avec WWW-Authenticate RFC 9728, découverte OAuth 2.1, CORS et méthodes autorisées', async () => {
  process.env.MARKETING_READ_TOKEN = VALID_TOKEN;

  const optRes = await fetch(`${root}/mcp`, { method: 'OPTIONS' });
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('access-control-allow-origin'), '*');

  const getRes = await fetch(`${root}/mcp`, { method: 'GET' });
  assert.equal(getRes.status, 405);

  const unauthRes = await fetch(`${root}/mcp`, {
    method: 'POST',
    headers: MCP_HEADERS,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(unauthRes.status, 401);
  const wwwAuth = unauthRes.headers.get('www-authenticate') ?? '';
  assert.ok(wwwAuth.includes('resource_metadata='), `Expected resource_metadata in WWW-Authenticate, got: ${wwwAuth}`);
  assert.ok(wwwAuth.includes('/.well-known/oauth-protected-resource'));

  const prmRes = await fetch(`${root}/.well-known/oauth-protected-resource`);
  assert.equal(prmRes.status, 200);
  const prm = (await prmRes.json()) as { resource: string; authorization_servers: string[]; scopes_supported: string[] };
  assert.ok(prm.resource.endsWith('/mcp'));
  assert.equal(prm.authorization_servers.length, 1);
  assert.deepEqual(prm.scopes_supported, ['marketing:read']);

  const prmSubRes = await fetch(`${root}/.well-known/oauth-protected-resource/mcp`);
  assert.equal(prmSubRes.status, 200);

  const asmRes = await fetch(`${root}/.well-known/oauth-authorization-server`);
  assert.equal(asmRes.status, 200);
  const asm = (await asmRes.json()) as {
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint: string;
    code_challenge_methods_supported: string[];
    authorization_response_iss_parameter_supported: boolean;
    client_id_metadata_document_supported: boolean;
  };
  assert.ok(asm.authorization_endpoint.endsWith('/api/mcp/oauth/authorize'));
  assert.ok(asm.token_endpoint.endsWith('/api/mcp/oauth/token'));
  assert.ok(asm.registration_endpoint.endsWith('/api/mcp/oauth/register'));
  assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);
  assert.equal(asm.authorization_response_iss_parameter_supported, true);
  assert.equal(asm.client_id_metadata_document_supported, true);

  const oidcRes = await fetch(`${root}/.well-known/openid-configuration`);
  assert.equal(oidcRes.status, 200);
});

test('MCP marketing : OAuth 2.1 complet sans cookie (WebView/Safari ITP), double GET, CSP form-action, anti-CSRF cross-site, PKCE, refresh et révocation', async () => {
  process.env.MARKETING_READ_TOKEN = VALID_TOKEN;

  // 1. Dynamic Client Registration refuse un domaine tiers non autorisé
  const badReg = await fetch(`${root}/api/mcp/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Evil', redirect_uris: ['https://evil.example/cb'] }),
  });
  assert.equal(badReg.status, 400);

  // 2. Dynamic Client Registration accepte ChatGPT
  const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const regRes = await fetch(`${root}/api/mcp/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [redirectUri] }),
  });
  assert.equal(regRes.status, 201);
  const reg = (await regRes.json()) as { client_id: string };
  assert.ok(reg.client_id.startsWith('gfm_cli_'));

  // 3. PKCE S256 + double GET simultané (préchargement/double onglet ne doit PAS invalider le 1er formulaire)
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = 'chatgpt-state-12345';

  const authUrl = new URL(`${root}/api/mcp/oauth/authorize`);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', reg.client_id);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('resource', `${root}/mcp`);

  const consentRes1 = await fetch(authUrl);
  assert.equal(consentRes1.status, 200);
  // CSP doit autoriser la redirection 302 post-POST vers https://chatgpt.com
  const csp = consentRes1.headers.get('content-security-policy') ?? '';
  assert.ok(csp.includes("form-action 'self' https://chatgpt.com"), `Unexpected CSP: ${csp}`);
  const tx1 = (await consentRes1.text()).match(/name="tx" value="([^"]+)"/)?.[1] ?? '';
  assert.ok(tx1.startsWith('gfm_tx_'));

  // Second GET simultané (simule préchargement ou 2e onglet)
  const consentRes2 = await fetch(authUrl);
  assert.equal(consentRes2.status, 200);
  const tx2 = (await consentRes2.text()).match(/name="tx" value="([^"]+)"/)?.[1] ?? '';
  assert.ok(tx2.startsWith('gfm_tx_') && tx2 !== tx1);

  // 4. Protection CSRF : un POST cross-site (Origin tiers ou Sec-Fetch-Site: cross-site) est bloqué (403)
  const crossOriginRes = await fetch(`${root}/api/mcp/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example' },
    body: new URLSearchParams({ tx: tx1, decision: 'allow', secret: process.env.ADMIN_PASSWORD! }),
  });
  assert.equal(crossOriginRes.status, 403);

  const crossSiteFetchRes = await fetch(`${root}/api/mcp/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'cross-site' },
    body: new URLSearchParams({ tx: tx1, decision: 'allow', secret: process.env.ADMIN_PASSWORD! }),
  });
  assert.equal(crossSiteFetchRes.status, 403);

  // 5. Mauvais mot de passe (SANS AUCUN COOKIE) → 401, mais tx1 reste utilisable pour réessayer
  const badApprove = await fetch(`${root}/api/mcp/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: root, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ tx: tx1, decision: 'allow', secret: 'mauvais-mot-de-passe' }),
  });
  assert.equal(badApprove.status, 401);

  // 6. Approbation SANS AUCUN COOKIE (simule WebView ChatGPT / Safari ITP) sur le 1er formulaire tx1 → 302 + code + state + iss
  const approveRes = await fetch(`${root}/api/mcp/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: root, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ tx: tx1, decision: 'allow', secret: process.env.ADMIN_PASSWORD! }),
  });
  assert.equal(approveRes.status, 302);
  const location = new URL(approveRes.headers.get('location') ?? '');
  assert.equal(`${location.origin}${location.pathname}`, redirectUri);
  assert.equal(location.searchParams.get('state'), state);
  assert.equal(location.searchParams.get('iss'), root);
  const code = location.searchParams.get('code') ?? '';
  assert.ok(code.startsWith('gfm_code_'));

  // Rejeu de la même transaction tx1 après approbation → 403 (usage unique)
  const replayTxRes = await fetch(`${root}/api/mcp/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: root, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ tx: tx1, decision: 'allow', secret: process.env.ADMIN_PASSWORD! }),
  });
  assert.equal(replayTxRes.status, 403);

  // 7. Mauvais PKCE code_verifier → 400 (et le code est consommé)
  const badTokRes = await fetch(`${root}/api/mcp/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      code_verifier: 'wrong-verifier-000000000000000000000000000000',
    }),
  });
  assert.equal(badTokRes.status, 400);

  // Approbation du 2e formulaire tx2 (avec MARKETING_READ_TOKEN, toujours sans cookie) → code2 valide
  const app2 = await fetch(`${root}/api/mcp/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: root, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ tx: tx2, decision: 'allow', secret: VALID_TOKEN }),
  });
  assert.equal(app2.status, 302);
  const code2 = new URL(app2.headers.get('location') ?? '').searchParams.get('code') ?? '';

  const tokRes = await fetch(`${root}/api/mcp/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code2,
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
  });
  assert.equal(tokRes.status, 200);
  const tok = (await tokRes.json()) as { access_token: string; refresh_token: string; token_type: string; scope: string };
  assert.equal(tok.token_type, 'Bearer');
  assert.equal(tok.scope, 'marketing:read');
  assert.ok(tok.access_token.startsWith('gfm_at_'));
  assert.ok(tok.refresh_token.startsWith('gfm_rt_'));

  // Rejeu du même code → 400
  const replayCodeRes = await fetch(`${root}/api/mcp/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code2,
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
  });
  assert.equal(replayCodeRes.status, 400);

  // 8. Refresh token (également testé avec Authorization: Basic client_id) → nouveaux jetons valides
  const refRes = await fetch(`${root}/api/mcp/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${reg.client_id}:`).toString('base64')}`,
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tok.refresh_token,
    }),
  });
  assert.equal(refRes.status, 200);
  const refTok = (await refRes.json()) as { access_token: string };
  assert.ok(refTok.access_token.startsWith('gfm_at_'));

  // 9. MCP initialize + tools/list + tools/call getMarketingSummary via OAuth access_token
  const initRes = await fetch(`${root}/mcp`, {
    method: 'POST',
    headers: { ...MCP_HEADERS, Authorization: `Bearer ${refTok.access_token}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'ChatGPT', version: '1.0' } },
    }),
  });
  assert.equal(initRes.status, 200);
  const initJson = (await initRes.json()) as { result?: { serverInfo?: { name?: string } } };
  assert.equal(initJson.result?.serverInfo?.name, 'golfissa-marketing');

  const listRes = await fetch(`${root}/mcp`, {
    method: 'POST',
    headers: { ...MCP_HEADERS, Authorization: `Bearer ${refTok.access_token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  });
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as {
    result: { tools: { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }[] };
  };
  assert.deepEqual(
    listJson.result.tools.map((t) => t.name),
    ['getMarketingSummary', 'getMarketingSnapshot'],
  );
  for (const t of listJson.result.tools) {
    assert.equal(t.annotations?.readOnlyHint, true);
    assert.equal(t.annotations?.destructiveHint, false);
  }

  const callRes = await fetch(`${root}/mcp`, {
    method: 'POST',
    headers: { ...MCP_HEADERS, Authorization: `Bearer ${refTok.access_token}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'getMarketingSummary', arguments: { zone: 'marbella', days: '30' } },
    }),
  });
  assert.equal(callRes.status, 200);
  const callRaw = await callRes.text();
  assert.ok(!callRaw.includes('secret.mcp.user@example.com'));
  assert.ok(!callRaw.includes('Secret MCP User'));
  assert.ok(!callRaw.includes('inst-mcp-1'));
  const callJson = JSON.parse(callRaw) as { result: { content: { type: string; text: string }[] } };
  const payload = JSON.parse(callJson.result.content[0].text) as {
    mode: string;
    byZone: { id: string; golfs: { totalGolfs: number; withLiveAvailability: number } }[];
  };
  assertNoPiiInSnapshot(payload);
  assert.equal(payload.mode, 'summary');
  assert.equal(payload.byZone.length, 1);
  assert.equal(payload.byZone[0].id, 'marbella');
  assert.equal(payload.byZone[0].golfs.totalGolfs, 1);
  assert.equal(payload.byZone[0].golfs.withLiveAvailability, 1);

  // 10. Bearer statique direct toujours accepté (Claude Code / Cursor / MCP Inspector)
  const staticRes = await fetch(`${root}/mcp`, {
    method: 'POST',
    headers: { ...MCP_HEADERS, Authorization: `Bearer ${VALID_TOKEN}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }),
  });
  assert.equal(staticRes.status, 200);

  // 11. Rotation de MARKETING_READ_TOKEN révoque instantanément les jetons OAuth déjà émis
  process.env.MARKETING_READ_TOKEN = 'rotated_new_token_0123456789abcdef0123456789abcdef';
  const revokedRes = await fetch(`${root}/mcp`, {
    method: 'POST',
    headers: { ...MCP_HEADERS, Authorization: `Bearer ${refTok.access_token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} }),
  });
  assert.equal(revokedRes.status, 401);
});
