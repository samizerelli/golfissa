/**
 * Couche OAuth 2.1 dédiée au serveur MCP Google Tasks (`https://www.golfissa.com/mcp-tasks`)
 * + flux de connexion 1-clic vers Google Tasks verrouillé sur la liste « GolFissa ».
 *
 * Totalement indépendante de `server/routes/mcpOAuth.ts` (MCP Marketing) :
 * - Métadonnées RFC 9728 dédiées : `/.well-known/oauth-protected-resource/mcp-tasks`
 * - Issuer RFC 8414 dédié : `https://www.golfissa.com/api/tasks-mcp/oauth`
 * - Préfixes Postgres distincts (`tasks_mcp:client:*`, `tasks_mcp:tx:*`, `tasks_mcp:code:*`)
 * - Jetons signés exclusivement par `TASKS_MCP_TOKEN` (`gft_at_` / `gft_rt_`, scope `golfissa:tasks`)
 * - Connexion Google Tasks 1-clic (`/api/tasks-mcp/google/connect` → `/callback`) qui chiffre
 *   le `refresh_token` en AES-256-GCM et verrouille strictement l'accès sur la seule liste « GolFissa ».
 */
import crypto from 'node:crypto';
import express, { type Request, type Response, Router } from 'express';
import { isAdmin } from '../auth.ts';
import {
  assertAdminConfigured,
  config,
  getAdminPassword,
  getGoogleTasksListTitle,
  getGoogleTasksOAuthConfig,
  getTasksMcpToken,
} from '../config.ts';
import { db } from '../db/index.ts';
import { rateLimit } from '../lib/rateLimit.ts';
import {
  disconnectGoogleTasks,
  fetchAllRawGolFissaTasks,
  getGoogleTasksConnectionStatus,
  GoogleTasksError,
  resolveAndVerifyGolFissaListWithToken,
  saveGoogleTasksConnection,
} from '../services/googleTasks.ts';
import {
  isAllowedTasksCimdClientId,
  isAllowedTasksRedirectUri,
  issueTasksMcpTokens,
  TASKS_MCP_PUBLIC_ORIGIN,
  TASKS_MCP_SCOPE,
  verifyTasksMcpRefreshToken,
} from '../services/tasksMcp.ts';

const ADMIN_CSRF_COOKIE = 'gf_tasks_mcp_csrf';
const CLIENT_TTL_MS = 365 * 24 * 3600_000;
const TX_TTL_MS = 15 * 60_000;
const CODE_TTL_MS = 5 * 60_000;
const GOOGLE_STATE_TTL_MS = 15 * 60_000;
const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_OAUTH_TOKEN_PROD = 'https://oauth2.googleapis.com/token';
const GOOGLE_TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';

interface RegisteredClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
}

interface StoredAuthTx {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  resource: string;
  scope: string;
}

interface StoredAuthCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scope: string;
}

function originOf(req: Request): string {
  if (config.isProd) return TASKS_MCP_PUBLIC_ORIGIN;
  const host = req.get('x-forwarded-host') || req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  return host ? `${proto}://${host}` : TASKS_MCP_PUBLIC_ORIGIN;
}

function issuerOf(req: Request): string {
  return `${originOf(req)}/api/tasks-mcp/oauth`;
}

function googleTokenUrl(): string {
  if (!config.isProd && process.env.GOOGLE_OAUTH_TOKEN_URL?.trim()) {
    return process.env.GOOGLE_OAUTH_TOKEN_URL.trim();
  }
  return GOOGLE_OAUTH_TOKEN_PROD;
}

function setOAuthCors(res: Response) {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
  });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function safeEqualSha256(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function isSameOriginPost(req: Request): boolean {
  const secFetchSite = (req.get('sec-fetch-site') ?? '').trim().toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  const originHeader = (req.get('origin') ?? '').trim();
  if (originHeader && originHeader !== 'null') {
    let originHost = '';
    try {
      originHost = new URL(originHeader).host.toLowerCase();
    } catch {
      return false;
    }
    const allowedHosts = new Set(
      [req.get('host'), req.get('x-forwarded-host'), new URL(originOf(req)).host]
        .filter((h): h is string => Boolean(h))
        .map((h) => h.toLowerCase()),
    );
    if (!allowedHosts.has(originHost)) return false;
  }
  return true;
}

function consentCsp(redirectUri: string): string {
  const redirectOrigin = new URL(redirectUri).origin;
  return `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${redirectOrigin}; frame-ancestors 'none'`;
}

function verifyOwnerSecret(secret: string): boolean {
  const trimmed = secret.trim();
  if (!trimmed) return false;
  if (assertAdminConfigured() && safeEqualSha256(trimmed, getAdminPassword())) return true;
  const tok = getTasksMcpToken();
  if (tok.length >= 24 && safeEqualSha256(trimmed, tok)) return true;
  return false;
}

function parseBasicClientId(authHeader: string | undefined): string {
  const m = (authHeader ?? '').match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
  if (!m) return '';
  try {
    const decoded = Buffer.from(m[1], 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    return (colon >= 0 ? decoded.slice(0, colon) : decoded).trim();
  } catch {
    return '';
  }
}

async function loadRegisteredClient(clientId: string): Promise<RegisteredClient | null> {
  if (!clientId) return null;
  const row = await db.get<{ value: string; expires_at: number }>(
    'SELECT value, expires_at FROM api_cache WHERE key = ?',
    `tasks_mcp:client:${clientId}`,
  );
  if (!row || Number(row.expires_at) <= Date.now()) return null;
  try {
    return JSON.parse(row.value) as RegisteredClient;
  } catch {
    return null;
  }
}

async function resolveClientForAuth(clientId: string, redirectUri: string): Promise<{ clientName: string } | null> {
  if (!isAllowedTasksRedirectUri(redirectUri)) return null;
  const registered = await loadRegisteredClient(clientId);
  if (registered) {
    if (!registered.redirectUris.includes(redirectUri)) return null;
    return { clientName: registered.clientName };
  }
  if (isAllowedTasksCimdClientId(clientId)) {
    return { clientName: new URL(clientId).hostname };
  }
  return null;
}

async function loadAuthTx(txId: string): Promise<StoredAuthTx | null> {
  if (!txId || !txId.startsWith('gft_tx_')) return null;
  const row = await db.get<{ value: string; expires_at: number }>(
    'SELECT value, expires_at FROM api_cache WHERE key = ?',
    `tasks_mcp:tx:${sha256Hex(txId)}`,
  );
  if (!row || Number(row.expires_at) <= Date.now()) return null;
  try {
    return JSON.parse(row.value) as StoredAuthTx;
  } catch {
    return null;
  }
}

async function consumeAuthTx(txId: string): Promise<StoredAuthTx | null> {
  if (!txId || !txId.startsWith('gft_tx_')) return null;
  const row = await db.get<{ value: string; expires_at: number }>(
    'DELETE FROM api_cache WHERE key = ? RETURNING value, expires_at',
    `tasks_mcp:tx:${sha256Hex(txId)}`,
  );
  if (!row || Number(row.expires_at) <= Date.now()) return null;
  try {
    return JSON.parse(row.value) as StoredAuthTx;
  } catch {
    return null;
  }
}

function pageShell(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0e2a20; color: #f4f7f5; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
    .card { width: 100%; max-width: 480px; background: #14362a; border: 1px solid rgba(255,255,255,0.14); border-radius: 16px; padding: 24px; box-shadow: 0 20px 50px rgba(0,0,0,0.35); }
    h1 { margin: 0 0 10px; font-size: 20px; }
    p { margin: 0 0 14px; font-size: 14px; line-height: 1.5; color: #d5e3dc; }
    ul { margin: 0 0 18px; padding-left: 18px; font-size: 13px; color: #c4d8ce; line-height: 1.55; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
    input[type="password"] { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.22); background: #0b221a; color: #fff; font-size: 14px; margin-bottom: 14px; }
    .err { background: rgba(239,68,68,0.18); border: 1px solid rgba(248,113,113,0.5); color: #fecaca; padding: 10px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 14px; }
    .ok { background: rgba(16,185,129,0.18); border: 1px solid rgba(52,211,153,0.5); color: #d1fae5; padding: 10px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 14px; }
    .actions { display: flex; gap: 10px; }
    button { flex: 1; padding: 11px 14px; border-radius: 10px; border: 0; font-size: 14px; font-weight: 600; cursor: pointer; }
    .allow { background: #10b981; color: #052e1f; }
    .deny { background: rgba(255,255,255,0.12); color: #f4f7f5; }
    .danger { background: rgba(239,68,68,0.25); color: #fecaca; border: 1px solid rgba(248,113,113,0.45); }
    .meta { margin-top: 14px; font-size: 12px; color: #9ab5a8; word-break: break-all; }
    code { background: rgba(0,0,0,0.25); padding: 1px 5px; border-radius: 4px; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">${bodyHtml}</div>
</body>
</html>`;
}

function renderConsentPage(params: {
  txId: string;
  clientName: string;
  redirectUri: string;
  alreadyAdmin: boolean;
  listTitle: string;
  error?: string;
}): string {
  return pageShell(
    'GolFissa — Autorisation MCP Google Tasks',
    `<h1>Autoriser l’accès Google Tasks (« ${escapeHtml(params.listTitle)} »)</h1>
    <p>Le client <strong>${escapeHtml(params.clientName)}</strong> demande l’accès au serveur MCP Google Tasks dédié à GolFissa.</p>
    <ul>
      <li><strong>Liste unique verrouillée</strong> : uniquement la liste <code>${escapeHtml(params.listTitle)}</code> (aucun accès aux autres listes personnelles).</li>
      <li><strong>Identifiants & historique protégés</strong> : modifications par <code>PATCH</code> uniquement, <strong>aucune suppression</strong>, anti-doublon actif.</li>
      <li><strong>Lots sécurisés</strong> : simulation obligatoire + sauvegarde complète automatique avant toute modification en masse.</li>
      <li><strong>Isolé du MCP Marketing</strong> : révocable instantanément via <code>TASKS_MCP_TOKEN</code>.</li>
    </ul>
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ''}
    <form method="POST" action="/api/tasks-mcp/oauth/authorize">
      <input type="hidden" name="tx" value="${escapeHtml(params.txId)}" />
      ${
        params.alreadyAdmin
          ? '<p><em>Session administrateur GolFissa reconnue.</em></p>'
          : '<label for="secret">Mot de passe administrateur GolFissa (ou jeton TASKS_MCP_TOKEN)</label><input id="secret" name="secret" type="password" autocomplete="current-password" required autofocus />'
      }
      <div class="actions">
        <button class="deny" type="submit" name="decision" value="deny" formnovalidate>Refuser</button>
        <button class="allow" type="submit" name="decision" value="allow">Autoriser (liste ${escapeHtml(params.listTitle)})</button>
      </div>
    </form>
    <div class="meta">Scope : ${TASKS_MCP_SCOPE} · Redirection : ${escapeHtml(new URL(params.redirectUri).origin)}</div>`,
  );
}

/** RFC 9728 — Protected Resource Metadata (`/.well-known/oauth-protected-resource/mcp-tasks`). */
export function tasksMcpProtectedResourceMetadata(req: Request, res: Response) {
  setOAuthCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const origin = originOf(req);
  res.set('Cache-Control', 'public, max-age=300').json({
    resource: `${origin}/mcp-tasks`,
    authorization_servers: [issuerOf(req)],
    scopes_supported: [TASKS_MCP_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: `GolFissa Google Tasks (${getGoogleTasksListTitle()} uniquement)`,
  });
}

/** RFC 8414 — Authorization Server Metadata dédié à `/mcp-tasks`. */
export function tasksMcpAuthServerMetadata(req: Request, res: Response) {
  setOAuthCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const issuer = issuerOf(req);
  res.set('Cache-Control', 'public, max-age=300').json({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [TASKS_MCP_SCOPE],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  });
}

export const tasksMcpOAuthRouter = Router();
tasksMcpOAuthRouter.use(express.urlencoded({ extended: false, limit: '32kb' }));

tasksMcpOAuthRouter.use((req, res, next) => {
  setOAuthCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

// Permet aussi la découverte RFC 8414 / OIDC sous le préfixe de l'issuer `/api/tasks-mcp/oauth/.well-known/*`
tasksMcpOAuthRouter.all('/.well-known/oauth-authorization-server', tasksMcpAuthServerMetadata);
tasksMcpOAuthRouter.all('/.well-known/openid-configuration', tasksMcpAuthServerMetadata);

/** RFC 7591 — Dynamic Client Registration (`POST /api/tasks-mcp/oauth/register`). */
tasksMcpOAuthRouter.post('/register', rateLimit(20, 60_000), async (req, res) => {
  if (getTasksMcpToken().length < 24) {
    return res.status(503).json({ error: 'server_error', error_description: 'tasks_mcp_not_configured' });
  }
  const body = (req.body ?? {}) as { client_name?: unknown; redirect_uris?: unknown };
  const rawUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  const redirectUris = rawUris
    .filter((u): u is string => typeof u === 'string')
    .map((u) => u.trim())
    .filter((u) => isAllowedTasksRedirectUri(u));

  if (redirectUris.length === 0 || redirectUris.length !== rawUris.length) {
    return res.status(400).json({
      error: 'invalid_redirect_uri',
      error_description: 'Redirect URI must be an authorized ChatGPT, OpenAI, Claude, or localhost callback URL.',
    });
  }

  const clientName =
    typeof body.client_name === 'string' && body.client_name.trim()
      ? body.client_name.trim().slice(0, 80)
      : 'ChatGPT Tasks MCP Client';
  const clientId = `gft_cli_${crypto.randomBytes(16).toString('hex')}`;
  const stored: RegisteredClient = { clientId, clientName, redirectUris };
  const issuedAt = Math.floor(Date.now() / 1000);

  await db.run(
    `INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`,
    `tasks_mcp:client:${clientId}`,
    JSON.stringify(stored),
    Date.now() + CLIENT_TTL_MS,
  );

  res.status(201).set('Cache-Control', 'no-store').json({
    client_id: clientId,
    client_id_issued_at: issuedAt,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: TASKS_MCP_SCOPE,
  });
});

/** OAuth 2.1 Authorization Endpoint (`GET /api/tasks-mcp/oauth/authorize`). */
tasksMcpOAuthRouter.get('/authorize', rateLimit(30, 60_000), async (req, res) => {
  if (getTasksMcpToken().length < 24) {
    return res.status(503).type('text/plain').send('Tasks MCP OAuth not configured.');
  }
  const responseType = String(req.query.response_type ?? '');
  const clientId = String(req.query.client_id ?? '').trim();
  const redirectUri = String(req.query.redirect_uri ?? '').trim();
  const codeChallenge = String(req.query.code_challenge ?? '').trim();
  const codeChallengeMethod = String(req.query.code_challenge_method ?? '');
  const state = String(req.query.state ?? '');
  const resource = String(req.query.resource ?? `${originOf(req)}/mcp-tasks`).trim();

  if (responseType !== 'code') {
    return res.status(400).type('text/plain').send('Unsupported response_type (expected code).');
  }
  const client = await resolveClientForAuth(clientId, redirectUri);
  if (!client) {
    return res.status(400).type('text/plain').send('Unknown client_id or unauthorized redirect_uri.');
  }
  if (!codeChallenge || codeChallenge.length < 32 || codeChallengeMethod !== 'S256') {
    return res.status(400).type('text/plain').send('PKCE with code_challenge_method=S256 is required.');
  }

  const txId = `gft_tx_${crypto.randomBytes(32).toString('base64url')}`;
  const tx: StoredAuthTx = {
    clientId,
    clientName: client.clientName,
    redirectUri,
    codeChallenge,
    state,
    resource,
    scope: TASKS_MCP_SCOPE,
  };
  await db.run(
    `INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`,
    `tasks_mcp:tx:${sha256Hex(txId)}`,
    JSON.stringify(tx),
    Date.now() + TX_TTL_MS,
  );

  const alreadyAdmin = isAdmin(req);
  if (alreadyAdmin) {
    res.cookie(ADMIN_CSRF_COOKIE, sha256Hex(txId), {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      maxAge: TX_TTL_MS,
      path: '/api/tasks-mcp/oauth',
    });
  }

  res
    .set('Cache-Control', 'no-store')
    .set('Content-Security-Policy', consentCsp(redirectUri))
    .type('html')
    .send(
      renderConsentPage({
        txId,
        clientName: client.clientName,
        redirectUri,
        alreadyAdmin,
        listTitle: getGoogleTasksListTitle(),
      }),
    );
});

/** OAuth 2.1 Authorization Approval (`POST /api/tasks-mcp/oauth/authorize`). */
tasksMcpOAuthRouter.post('/authorize', rateLimit(15, 15 * 60_000), async (req, res) => {
  if (getTasksMcpToken().length < 24) {
    return res.status(503).type('text/plain').send('Tasks MCP OAuth not configured.');
  }
  if (!isSameOriginPost(req)) {
    return res.status(403).type('text/plain').send('Cross-site authorization request blocked.');
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const txId = String(body.tx ?? '').trim();
  const decision = String(body.decision ?? 'deny');
  const secret = String(body.secret ?? '');

  const tx = await loadAuthTx(txId);
  if (!tx) {
    return res.status(403).type('text/plain').send('Authorization request expired or already used. Please restart from ChatGPT.');
  }

  const issuer = issuerOf(req);
  const target = new URL(tx.redirectUri);

  if (decision !== 'allow') {
    await consumeAuthTx(txId);
    res.clearCookie(ADMIN_CSRF_COOKIE, { path: '/api/tasks-mcp/oauth' });
    target.searchParams.set('error', 'access_denied');
    if (tx.state) target.searchParams.set('state', tx.state);
    target.searchParams.set('iss', issuer);
    return res.redirect(302, target.toString());
  }

  const explicitOk = verifyOwnerSecret(secret);
  const adminCookieOk =
    !explicitOk &&
    !secret.trim() &&
    isAdmin(req) &&
    safeEqualSha256(readCookie(req, ADMIN_CSRF_COOKIE) ?? '', sha256Hex(txId));

  if (!explicitOk && !adminCookieOk) {
    return res
      .status(401)
      .set('Cache-Control', 'no-store')
      .set('Content-Security-Policy', consentCsp(tx.redirectUri))
      .type('html')
      .send(
        renderConsentPage({
          txId,
          clientName: tx.clientName,
          redirectUri: tx.redirectUri,
          alreadyAdmin: false,
          listTitle: getGoogleTasksListTitle(),
          error: secret.trim()
            ? 'Mot de passe administrateur (ou jeton TASKS_MCP_TOKEN) incorrect.'
            : 'Merci de saisir votre mot de passe administrateur GolFissa pour confirmer.',
        }),
      );
  }

  const consumed = await consumeAuthTx(txId);
  if (!consumed) {
    return res.status(403).type('text/plain').send('Authorization request expired or already used. Please restart from ChatGPT.');
  }

  const code = `gft_code_${crypto.randomBytes(24).toString('base64url')}`;
  const stored: StoredAuthCode = {
    clientId: consumed.clientId,
    redirectUri: consumed.redirectUri,
    codeChallenge: consumed.codeChallenge,
    resource: consumed.resource,
    scope: consumed.scope,
  };

  await db.run(
    `INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`,
    `tasks_mcp:code:${sha256Hex(code)}`,
    JSON.stringify(stored),
    Date.now() + CODE_TTL_MS,
  );

  res.clearCookie(ADMIN_CSRF_COOKIE, { path: '/api/tasks-mcp/oauth' });
  target.searchParams.set('code', code);
  if (consumed.state) target.searchParams.set('state', consumed.state);
  target.searchParams.set('iss', issuer);
  return res.redirect(302, target.toString());
});

/** OAuth 2.1 Token Endpoint (`POST /api/tasks-mcp/oauth/token`) — PKCE S256 & Refresh Token. */
tasksMcpOAuthRouter.post('/token', rateLimit(30, 60_000), async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  if (getTasksMcpToken().length < 24) {
    return res.status(503).json({ error: 'server_error', error_description: 'tasks_mcp_not_configured' });
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const grantType = String(body.grant_type ?? '');
  const basicClientId = parseBasicClientId(req.get('authorization'));
  const clientId = String(body.client_id ?? '').trim() || basicClientId;

  if (grantType === 'authorization_code') {
    const code = String(body.code ?? '').trim();
    const redirectUri = String(body.redirect_uri ?? '').trim();
    const codeVerifier = String(body.code_verifier ?? '').trim();

    if (!code || !clientId || !redirectUri || !codeVerifier) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Missing required token parameters.' });
    }

    const row = await db.get<{ value: string; expires_at: number }>(
      'DELETE FROM api_cache WHERE key = ? RETURNING value, expires_at',
      `tasks_mcp:code:${sha256Hex(code)}`,
    );
    if (!row || Number(row.expires_at) <= Date.now()) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or expired authorization code.' });
    }

    let stored: StoredAuthCode;
    try {
      stored = JSON.parse(row.value) as StoredAuthCode;
    } catch {
      return res.status(400).json({ error: 'invalid_grant' });
    }

    if (stored.clientId !== clientId || stored.redirectUri !== redirectUri) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Client or redirect_uri mismatch.' });
    }

    const computedChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    if (!safeEqualSha256(computedChallenge, stored.codeChallenge)) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE code_verifier verification failed.' });
    }

    const tokens = issueTasksMcpTokens({ clientId, resource: stored.resource });
    if (!tokens) return res.status(503).json({ error: 'server_error' });
    return res.json(tokens);
  }

  if (grantType === 'refresh_token') {
    const refreshToken = String(body.refresh_token ?? '').trim();
    const verified = verifyTasksMcpRefreshToken(refreshToken);
    if (!verified || (clientId && verified.clientId !== clientId)) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or expired refresh token.' });
    }
    const tokens = issueTasksMcpTokens({ clientId: verified.clientId, resource: verified.resource });
    if (!tokens) return res.status(503).json({ error: 'server_error' });
    return res.json(tokens);
  }

  return res.status(400).json({ error: 'unsupported_grant_type' });
});

// ---------------------------------------------------------------------------
// Connexion 1-clic vers Google Tasks (`/api/tasks-mcp/google/connect` → `/callback`)
// ---------------------------------------------------------------------------

export const tasksMcpGoogleRouter = Router();
tasksMcpGoogleRouter.use(express.urlencoded({ extended: false, limit: '16kb' }));

function renderGoogleConnectPage(params: {
  hasToken: boolean;
  hasGoogleOAuth: boolean;
  status: Awaited<ReturnType<typeof getGoogleTasksConnectionStatus>>;
  callbackUrl: string;
  error?: string;
  success?: string;
}): string {
  const ready = params.hasToken && params.hasGoogleOAuth;
  const statusBlock = params.status.connected
    ? `<div class="ok"><strong>Google Tasks connecté</strong> — liste verrouillée : <code>${escapeHtml(params.status.listTitle)}</code>${
        params.status.listId ? ` (ID <code>${escapeHtml(params.status.listId)}</code>)` : ''
      } · source : ${params.status.source === 'env' ? 'variable Netlify' : 'base chiffrée AES-256-GCM'}.</div>`
    : `<p>Statut : <strong>non connecté</strong>. La connexion ne donnera accès qu’à la seule liste <code>${escapeHtml(params.status.listTitle)}</code>.</p>`;

  const missingBlock = !ready
    ? `<div class="err">Configuration Netlify incomplète : ajoutez ${[
        !params.hasToken ? '<code>TASKS_MCP_TOKEN</code> (≥ 24 car.)' : '',
        !params.hasGoogleOAuth ? '<code>GOOGLE_TASKS_CLIENT_ID</code> et <code>GOOGLE_TASKS_CLIENT_SECRET</code>' : '',
      ]
        .filter(Boolean)
        .join(', ')} puis redéployez.</div>`
    : '';

  return pageShell(
    'GolFissa — Connexion Google Tasks (MCP)',
    `<h1>Connexion Google Tasks (« ${escapeHtml(params.status.listTitle)} »)</h1>
    ${params.success ? `<div class="ok">${escapeHtml(params.success)}</div>` : ''}
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ''}
    ${statusBlock}
    ${missingBlock}
    <ul>
      <li><strong>Liste unique</strong> : verrouillage serveur strict sur <code>${escapeHtml(params.status.listTitle)}</code>.</li>
      <li><strong>Aucune autre liste personnelle</strong> n’est lue ni exposée.</li>
      <li><strong>Chiffrement</strong> : le jeton Google est chiffré en AES-256-GCM en base et révocable à tout moment.</li>
    </ul>
    ${
      ready
        ? `<form method="POST" action="/api/tasks-mcp/google/connect">
            <label for="secret">Mot de passe administrateur GolFissa (ou jeton TASKS_MCP_TOKEN)</label>
            <input id="secret" name="secret" type="password" autocomplete="current-password" required autofocus />
            <div class="actions">
              <button class="allow" type="submit">${params.status.connected ? 'Reconnecter Google Tasks' : 'Connecter Google Tasks (liste GolFissa)'}</button>
            </div>
          </form>`
        : ''
    }
    ${
      params.status.connected && params.status.source === 'db'
        ? `<form method="POST" action="/api/tasks-mcp/google/disconnect" style="margin-top:12px">
            <label for="dsecret">Déconnexion immédiate (mot de passe admin ou TASKS_MCP_TOKEN)</label>
            <input id="dsecret" name="secret" type="password" autocomplete="current-password" required />
            <div class="actions">
              <button class="danger" type="submit">Déconnecter Google Tasks</button>
            </div>
          </form>`
        : ''
    }
    <div class="meta">URI de redirection Google Cloud : <code>${escapeHtml(params.callbackUrl)}</code></div>`,
  );
}

tasksMcpGoogleRouter.get('/connect', rateLimit(30, 60_000), async (req, res) => {
  const status = await getGoogleTasksConnectionStatus();
  const callbackUrl = `${originOf(req)}/api/tasks-mcp/google/callback`;
  res
    .set('Cache-Control', 'no-store')
    .set('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'`)
    .type('html')
    .send(
      renderGoogleConnectPage({
        hasToken: getTasksMcpToken().length >= 24,
        hasGoogleOAuth: Boolean(getGoogleTasksOAuthConfig()),
        status,
        callbackUrl,
      }),
    );
});

tasksMcpGoogleRouter.post('/connect', rateLimit(15, 15 * 60_000), async (req, res) => {
  if (!isSameOriginPost(req)) {
    return res.status(403).type('text/plain').send('Cross-site request blocked.');
  }
  const oauth = getGoogleTasksOAuthConfig();
  const callbackUrl = `${originOf(req)}/api/tasks-mcp/google/callback`;
  const status = await getGoogleTasksConnectionStatus();

  if (getTasksMcpToken().length < 24 || !oauth) {
    return res
      .status(503)
      .set('Cache-Control', 'no-store')
      .type('html')
      .send(renderGoogleConnectPage({ hasToken: getTasksMcpToken().length >= 24, hasGoogleOAuth: Boolean(oauth), status, callbackUrl }));
  }

  const secret = String((req.body as Record<string, unknown> | undefined)?.secret ?? '');
  if (!verifyOwnerSecret(secret)) {
    return res
      .status(401)
      .set('Cache-Control', 'no-store')
      .type('html')
      .send(
        renderGoogleConnectPage({
          hasToken: true,
          hasGoogleOAuth: true,
          status,
          callbackUrl,
          error: 'Mot de passe administrateur (ou jeton TASKS_MCP_TOKEN) incorrect.',
        }),
      );
  }

  const state = `gt_oauth_${crypto.randomBytes(24).toString('base64url')}`;
  await db.run(
    `INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`,
    `tasks_mcp:gstate:${sha256Hex(state)}`,
    JSON.stringify({ callbackUrl, createdAt: Date.now() }),
    Date.now() + GOOGLE_STATE_TTL_MS,
  );

  const authUrl = new URL(GOOGLE_OAUTH_AUTH_URL);
  authUrl.searchParams.set('client_id', oauth.clientId);
  authUrl.searchParams.set('redirect_uri', callbackUrl);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', GOOGLE_TASKS_SCOPE);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'false');
  authUrl.searchParams.set('state', state);

  res.set('Cache-Control', 'no-store').redirect(302, authUrl.toString());
});

tasksMcpGoogleRouter.get('/callback', rateLimit(20, 15 * 60_000), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const callbackUrl = `${originOf(req)}/api/tasks-mcp/google/callback`;
  const oauth = getGoogleTasksOAuthConfig();
  const status = await getGoogleTasksConnectionStatus();

  const googleErr = String(req.query.error ?? '').trim();
  if (googleErr) {
    return res.status(400).type('html').send(
      renderGoogleConnectPage({
        hasToken: getTasksMcpToken().length >= 24,
        hasGoogleOAuth: Boolean(oauth),
        status,
        callbackUrl,
        error: `Autorisation Google refusée (${googleErr}).`,
      }),
    );
  }

  const code = String(req.query.code ?? '').trim();
  const state = String(req.query.state ?? '').trim();
  if (!code || !state.startsWith('gt_oauth_') || !oauth || getTasksMcpToken().length < 24) {
    return res.status(400).type('html').send(
      renderGoogleConnectPage({
        hasToken: getTasksMcpToken().length >= 24,
        hasGoogleOAuth: Boolean(oauth),
        status,
        callbackUrl,
        error: 'Paramètres OAuth Google invalides ou expirés. Recommencez depuis /api/tasks-mcp/google/connect.',
      }),
    );
  }

  const stateRow = await db.get<{ value: string; expires_at: number }>(
    'DELETE FROM api_cache WHERE key = ? RETURNING value, expires_at',
    `tasks_mcp:gstate:${sha256Hex(state)}`,
  );
  if (!stateRow || Number(stateRow.expires_at) <= Date.now()) {
    return res.status(403).type('html').send(
      renderGoogleConnectPage({
        hasToken: true,
        hasGoogleOAuth: true,
        status,
        callbackUrl,
        error: 'Session OAuth Google expirée ou déjà utilisée. Relancez la connexion.',
      }),
    );
  }

  let storedCallback = callbackUrl;
  try {
    const parsed = JSON.parse(stateRow.value) as { callbackUrl?: string };
    if (parsed.callbackUrl) storedCallback = parsed.callbackUrl;
  } catch {
    /* ignore */
  }

  try {
    const tokenRes = await fetch(googleTokenUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: oauth.clientId,
        client_secret: oauth.clientSecret,
        redirect_uri: storedCallback,
        grant_type: 'authorization_code',
      }).toString(),
      signal: AbortSignal.timeout(12_000),
    });
    const tokenData = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      error?: string;
    };
    if (!tokenRes.ok || !tokenData.access_token || !tokenData.refresh_token) {
      throw new GoogleTasksError(
        'google_token_exchange_failed',
        `Google n’a pas renvoyé de refresh_token (${tokenData.error || tokenRes.status}). Vérifiez prompt=consent et réessayez.`,
        502,
      );
    }

    const lockedList = await resolveAndVerifyGolFissaListWithToken(tokenData.access_token);
    const tasks = await fetchAllRawGolFissaTasks(lockedList, {
      showCompleted: true,
      showHidden: true,
      accessToken: tokenData.access_token,
    });
    await saveGoogleTasksConnection({
      refreshToken: tokenData.refresh_token,
      listId: lockedList.id,
      listTitle: lockedList.title,
    });

    const newStatus = await getGoogleTasksConnectionStatus();
    return res.type('html').send(
      renderGoogleConnectPage({
        hasToken: true,
        hasGoogleOAuth: true,
        status: newStatus,
        callbackUrl,
        success: `Connecté avec succès à la seule liste « ${lockedList.title} » (${tasks.length} tâches détectées, ID ${lockedList.id}). Vous pouvez maintenant connecter https://www.golfissa.com/mcp-tasks dans ChatGPT.`,
      }),
    );
  } catch (e) {
    return res.status(502).type('html').send(
      renderGoogleConnectPage({
        hasToken: true,
        hasGoogleOAuth: true,
        status,
        callbackUrl,
        error: (e as Error).message || 'Erreur lors de la connexion à Google Tasks.',
      }),
    );
  }
});

tasksMcpGoogleRouter.post('/disconnect', rateLimit(15, 15 * 60_000), async (req, res) => {
  if (!isSameOriginPost(req)) {
    return res.status(403).type('text/plain').send('Cross-site request blocked.');
  }
  const secret = String((req.body as Record<string, unknown> | undefined)?.secret ?? '');
  const callbackUrl = `${originOf(req)}/api/tasks-mcp/google/callback`;
  if (!verifyOwnerSecret(secret)) {
    const status = await getGoogleTasksConnectionStatus();
    return res.status(401).type('html').send(
      renderGoogleConnectPage({
        hasToken: getTasksMcpToken().length >= 24,
        hasGoogleOAuth: Boolean(getGoogleTasksOAuthConfig()),
        status,
        callbackUrl,
        error: 'Mot de passe administrateur (ou jeton TASKS_MCP_TOKEN) incorrect.',
      }),
    );
  }
  await disconnectGoogleTasks();
  const status = await getGoogleTasksConnectionStatus();
  res.set('Cache-Control', 'no-store').type('html').send(
    renderGoogleConnectPage({
      hasToken: getTasksMcpToken().length >= 24,
      hasGoogleOAuth: Boolean(getGoogleTasksOAuthConfig()),
      status,
      callbackUrl,
      success: 'Connexion Google Tasks supprimée de la base GolFissa.',
    }),
  );
});
