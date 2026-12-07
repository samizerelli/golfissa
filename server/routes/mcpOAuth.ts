/**
 * Couche OAuth 2.1 (PKCE S256 + Dynamic Client Registration + CIMD + Protected Resource Metadata)
 * dédiée exclusivement au serveur MCP marketing lecture seule (`https://www.golfissa.com/mcp`).
 *
 * Permet à ChatGPT Plus et ChatGPT Work (Plugins / Connecteurs MCP) de s'authentifier proprement
 * sans jamais stocker ni exposer le jeton statique `MARKETING_READ_TOKEN` ni le mot de passe admin.
 */
import crypto from 'node:crypto';
import express, { type Request, type Response, Router } from 'express';
import { isAdmin } from '../auth.ts';
import { assertAdminConfigured, config, getMarketingReadToken } from '../config.ts';
import { db } from '../db/index.ts';
import { rateLimit } from '../lib/rateLimit.ts';
import {
  isAllowedCimdClientId,
  isAllowedRedirectUri,
  issueMcpTokens,
  MCP_PUBLIC_ORIGIN,
  MCP_SCOPE,
  verifyMcpRefreshToken,
} from '../services/marketingMcp.ts';

const CSRF_COOKIE = 'gf_mcp_csrf';
const CLIENT_TTL_MS = 365 * 24 * 3600_000;
const CODE_TTL_MS = 5 * 60_000;

interface RegisteredClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
}

interface StoredAuthCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scope: string;
}

function originOf(req: Request): string {
  if (config.isProd) return MCP_PUBLIC_ORIGIN;
  const host = req.get('x-forwarded-host') || req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  return host ? `${proto}://${host}` : MCP_PUBLIC_ORIGIN;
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

function safeEqualSha256(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function loadRegisteredClient(clientId: string): Promise<RegisteredClient | null> {
  if (!clientId) return null;
  const row = await db.get<{ value: string; expires_at: number }>(
    'SELECT value, expires_at FROM api_cache WHERE key = ?',
    `mcp:client:${clientId}`,
  );
  if (!row || Number(row.expires_at) <= Date.now()) return null;
  try {
    return JSON.parse(row.value) as RegisteredClient;
  } catch {
    return null;
  }
}

async function resolveClientForAuth(clientId: string, redirectUri: string): Promise<{ clientName: string } | null> {
  if (!isAllowedRedirectUri(redirectUri)) return null;
  const registered = await loadRegisteredClient(clientId);
  if (registered) {
    if (!registered.redirectUris.includes(redirectUri)) return null;
    return { clientName: registered.clientName };
  }
  if (isAllowedCimdClientId(clientId)) {
    const host = new URL(clientId).hostname;
    return { clientName: host };
  }
  return null;
}

function verifyOwnerSecret(req: Request, secret: string): boolean {
  if (isAdmin(req)) return true;
  const trimmed = secret.trim();
  if (!trimmed) return false;
  if (assertAdminConfigured() && safeEqualSha256(trimmed, config.adminPassword)) return true;
  const mkt = getMarketingReadToken();
  if (mkt.length >= 24 && safeEqualSha256(trimmed, mkt)) return true;
  return false;
}

function renderConsentPage(params: {
  clientName: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  resource: string;
  csrf: string;
  alreadyAdmin: boolean;
  error?: string;
}): string {
  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GolFissa — Autorisation MCP lecture seule</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0e2a20; color: #f4f7f5; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
    .card { width: 100%; max-width: 440px; background: #14362a; border: 1px solid rgba(255,255,255,0.14); border-radius: 16px; padding: 24px; box-shadow: 0 20px 50px rgba(0,0,0,0.35); }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0 0 14px; font-size: 14px; line-height: 1.5; color: #d5e3dc; }
    ul { margin: 0 0 18px; padding-left: 18px; font-size: 13px; color: #c4d8ce; line-height: 1.55; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
    input[type="password"] { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.22); background: #0b221a; color: #fff; font-size: 14px; margin-bottom: 14px; }
    .err { background: rgba(239,68,68,0.18); border: 1px solid rgba(248,113,113,0.5); color: #fecaca; padding: 10px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 14px; }
    .actions { display: flex; gap: 10px; }
    button { flex: 1; padding: 11px 14px; border-radius: 10px; border: 0; font-size: 14px; font-weight: 600; cursor: pointer; }
    .allow { background: #10b981; color: #052e1f; }
    .deny { background: rgba(255,255,255,0.12); color: #f4f7f5; }
    .meta { margin-top: 14px; font-size: 12px; color: #9ab5a8; word-break: break-all; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Autoriser l’accès marketing GolFissa</h1>
    <p>Le client <strong>${escapeHtml(params.clientName)}</strong> demande l’accès au serveur MCP marketing de GolFissa.</p>
    <ul>
      <li><strong>Lecture seule stricte</strong> : <code>getMarketingSummary</code> et <code>getMarketingSnapshot</code>.</li>
      <li><strong>Aucune donnée personnelle</strong> : agrégats anonymes uniquement (Marbella, Costa del Sol, Espagne, Monde).</li>
      <li><strong>Aucune écriture ni suppression</strong> possible. Révocable instantanément via <code>MARKETING_READ_TOKEN</code>.</li>
    </ul>
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ''}
    <form method="POST" action="/api/mcp/oauth/authorize">
      <input type="hidden" name="csrf" value="${escapeHtml(params.csrf)}" />
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="S256" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />
      ${
        params.alreadyAdmin
          ? '<p><em>Session administrateur GolFissa reconnue.</em></p>'
          : '<label for="secret">Mot de passe administrateur GolFissa (ou jeton MARKETING_READ_TOKEN)</label><input id="secret" name="secret" type="password" autocomplete="current-password" required autofocus />'
      }
      <div class="actions">
        <button class="deny" type="submit" name="decision" value="deny" formnovalidate>Refuser</button>
        <button class="allow" type="submit" name="decision" value="allow">Autoriser (lecture seule)</button>
      </div>
    </form>
    <div class="meta">Scope : ${MCP_SCOPE} · Redirection : ${escapeHtml(new URL(params.redirectUri).origin)}</div>
  </div>
</body>
</html>`;
}

/** RFC 9728 — Protected Resource Metadata (`/.well-known/oauth-protected-resource`). */
export function mcpProtectedResourceMetadata(req: Request, res: Response) {
  setOAuthCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const origin = originOf(req);
  res.set('Cache-Control', 'public, max-age=300').json({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'GolFissa Marketing Analytics (Read-Only)',
  });
}

/** RFC 8414 — Authorization Server Metadata (`/.well-known/oauth-authorization-server`). */
export function mcpAuthServerMetadata(req: Request, res: Response) {
  setOAuthCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const origin = originOf(req);
  res.set('Cache-Control', 'public, max-age=300').json({
    issuer: origin,
    authorization_endpoint: `${origin}/api/mcp/oauth/authorize`,
    token_endpoint: `${origin}/api/mcp/oauth/token`,
    registration_endpoint: `${origin}/api/mcp/oauth/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: [MCP_SCOPE],
    client_id_metadata_document_supported: true,
  });
}

export const mcpOAuthRouter = Router();
mcpOAuthRouter.use(express.urlencoded({ extended: false, limit: '32kb' }));

mcpOAuthRouter.use((req, res, next) => {
  setOAuthCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

/** RFC 7591 — Dynamic Client Registration (`POST /api/mcp/oauth/register`). */
mcpOAuthRouter.post('/register', rateLimit(20, 60_000), async (req, res) => {
  if (getMarketingReadToken().length < 24) {
    return res.status(503).json({ error: 'server_error', error_description: 'marketing_mcp_not_configured' });
  }
  const body = (req.body ?? {}) as { client_name?: unknown; redirect_uris?: unknown };
  const rawUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  const redirectUris = rawUris
    .filter((u): u is string => typeof u === 'string')
    .map((u) => u.trim())
    .filter((u) => isAllowedRedirectUri(u));

  if (redirectUris.length === 0 || redirectUris.length !== rawUris.length) {
    return res.status(400).json({
      error: 'invalid_redirect_uri',
      error_description: 'Redirect URI must be an authorized ChatGPT, OpenAI, Claude, or localhost callback URL.',
    });
  }

  const clientName =
    typeof body.client_name === 'string' && body.client_name.trim()
      ? body.client_name.trim().slice(0, 80)
      : 'ChatGPT MCP Client';
  const clientId = `gfm_cli_${crypto.randomBytes(16).toString('hex')}`;
  const stored: RegisteredClient = { clientId, clientName, redirectUris };
  const issuedAt = Math.floor(Date.now() / 1000);

  await db.run(
    `INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`,
    `mcp:client:${clientId}`,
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
    scope: MCP_SCOPE,
  });
});

/** OAuth 2.1 Authorization Endpoint — Consent Screen (`GET /api/mcp/oauth/authorize`). */
mcpOAuthRouter.get('/authorize', rateLimit(30, 60_000), async (req, res) => {
  if (getMarketingReadToken().length < 24) {
    return res.status(503).type('text/plain').send('Marketing MCP OAuth not configured.');
  }
  const responseType = String(req.query.response_type ?? '');
  const clientId = String(req.query.client_id ?? '').trim();
  const redirectUri = String(req.query.redirect_uri ?? '').trim();
  const codeChallenge = String(req.query.code_challenge ?? '').trim();
  const codeChallengeMethod = String(req.query.code_challenge_method ?? '');
  const state = String(req.query.state ?? '');
  const resource = String(req.query.resource ?? `${originOf(req)}/mcp`).trim();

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

  const csrf = crypto.randomBytes(24).toString('base64url');
  res.cookie(CSRF_COOKIE, csrf, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: 15 * 60_000,
    path: '/api/mcp/oauth',
  });
  res
    .set('Cache-Control', 'no-store')
    .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
    .type('html')
    .send(
      renderConsentPage({
        clientName: client.clientName,
        clientId,
        redirectUri,
        codeChallenge,
        state,
        resource,
        csrf,
        alreadyAdmin: isAdmin(req),
      }),
    );
});

/** OAuth 2.1 Authorization Approval (`POST /api/mcp/oauth/authorize`). */
mcpOAuthRouter.post('/authorize', rateLimit(15, 15 * 60_000), async (req, res) => {
  if (getMarketingReadToken().length < 24) {
    return res.status(503).type('text/plain').send('Marketing MCP OAuth not configured.');
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const csrf = String(body.csrf ?? '');
  const csrfCookie = readCookie(req, CSRF_COOKIE) ?? '';
  const clientId = String(body.client_id ?? '').trim();
  const redirectUri = String(body.redirect_uri ?? '').trim();
  const codeChallenge = String(body.code_challenge ?? '').trim();
  const codeChallengeMethod = String(body.code_challenge_method ?? '');
  const state = String(body.state ?? '');
  const resource = String(body.resource ?? `${originOf(req)}/mcp`).trim();
  const decision = String(body.decision ?? 'deny');
  const secret = String(body.secret ?? '');

  const client = await resolveClientForAuth(clientId, redirectUri);
  if (!client || !codeChallenge || codeChallengeMethod !== 'S256') {
    return res.status(400).type('text/plain').send('Invalid authorization request.');
  }
  if (!csrf || !csrfCookie || !safeEqualSha256(csrf, csrfCookie)) {
    return res.status(403).type('text/plain').send('Session expired. Please restart authorization from ChatGPT.');
  }

  const target = new URL(redirectUri);
  if (decision !== 'allow') {
    target.searchParams.set('error', 'access_denied');
    if (state) target.searchParams.set('state', state);
    res.clearCookie(CSRF_COOKIE, { path: '/api/mcp/oauth' });
    return res.redirect(302, target.toString());
  }

  if (!verifyOwnerSecret(req, secret)) {
    const nextCsrf = crypto.randomBytes(24).toString('base64url');
    res.cookie(CSRF_COOKIE, nextCsrf, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      maxAge: 15 * 60_000,
      path: '/api/mcp/oauth',
    });
    return res
      .status(401)
      .set('Cache-Control', 'no-store')
      .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
      .type('html')
      .send(
        renderConsentPage({
          clientName: client.clientName,
          clientId,
          redirectUri,
          codeChallenge,
          state,
          resource,
          csrf: nextCsrf,
          alreadyAdmin: false,
          error: 'Mot de passe administrateur (ou jeton MARKETING_READ_TOKEN) incorrect.',
        }),
      );
  }

  const code = `gfm_code_${crypto.randomBytes(24).toString('base64url')}`;
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  const stored: StoredAuthCode = { clientId, redirectUri, codeChallenge, resource, scope: MCP_SCOPE };

  await db.run(
    `INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`,
    `mcp:code:${codeHash}`,
    JSON.stringify(stored),
    Date.now() + CODE_TTL_MS,
  );

  res.clearCookie(CSRF_COOKIE, { path: '/api/mcp/oauth' });
  target.searchParams.set('code', code);
  if (state) target.searchParams.set('state', state);
  return res.redirect(302, target.toString());
});

/** OAuth 2.1 Token Endpoint (`POST /api/mcp/oauth/token`) — PKCE S256 & Refresh Token. */
mcpOAuthRouter.post('/token', rateLimit(30, 60_000), async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  if (getMarketingReadToken().length < 24) {
    return res.status(503).json({ error: 'server_error', error_description: 'marketing_mcp_not_configured' });
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const grantType = String(body.grant_type ?? '');

  if (grantType === 'authorization_code') {
    const code = String(body.code ?? '').trim();
    const clientId = String(body.client_id ?? '').trim();
    const redirectUri = String(body.redirect_uri ?? '').trim();
    const codeVerifier = String(body.code_verifier ?? '').trim();

    if (!code || !clientId || !redirectUri || !codeVerifier) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Missing required token parameters.' });
    }

    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    const row = await db.get<{ value: string; expires_at: number }>(
      'DELETE FROM api_cache WHERE key = ? RETURNING value, expires_at',
      `mcp:code:${codeHash}`,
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

    const tokens = issueMcpTokens({ clientId, resource: stored.resource });
    if (!tokens) return res.status(503).json({ error: 'server_error' });
    return res.json(tokens);
  }

  if (grantType === 'refresh_token') {
    const refreshToken = String(body.refresh_token ?? '').trim();
    const clientId = String(body.client_id ?? '').trim();
    const verified = verifyMcpRefreshToken(refreshToken);
    if (!verified || (clientId && verified.clientId !== clientId)) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or expired refresh token.' });
    }
    const tokens = issueMcpTokens({ clientId: verified.clientId, resource: verified.resource });
    if (!tokens) return res.status(503).json({ error: 'server_error' });
    return res.json(tokens);
  }

  return res.status(400).json({ error: 'unsupported_grant_type' });
});
