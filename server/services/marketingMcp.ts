/**
 * Serveur MCP distant en lecture seule pour les statistiques marketing GolFissa (Streamable HTTP sans état).
 *
 * Compatible nativement avec :
 * - ChatGPT Plus & ChatGPT Work (Plugins / Connecteurs MCP via OAuth 2.1 + PKCE + DCR/CIMD)
 * - Claude Code, Cursor, MCP Inspector (OAuth 2.1 ou en-tête Authorization: Bearer <MARKETING_READ_TOKEN>)
 *
 * Sécurité :
 * - Uniquement 2 outils lecture seule (`getMarketingSummary`, `getMarketingSnapshot`), aucune écriture ni suppression.
 * - Zéro donnée personnelle (repose directement sur `buildMarketingSnapshotSummary` / `buildMarketingSnapshot` + garde-fou `assertNoPiiInSnapshot`).
 * - Les jetons OAuth 2.1 sont signés par HMAC-SHA256 dérivé de `MARKETING_READ_TOKEN` : une rotation de cette variable
 *   sur Netlify révoque instantanément tous les accès émis.
 */
import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { getMarketingReadToken } from '../config.ts';
import {
  buildMarketingSnapshot,
  buildMarketingSnapshotSummary,
  parseSnapshotFilters,
  parseSnapshotWindowDays,
  parseSnapshotZone,
} from './marketingSnapshot.ts';

export const MCP_SCOPE = 'marketing:read';
export const MCP_PUBLIC_ORIGIN = 'https://www.golfissa.com';
export const MCP_RESOURCE_URL = `${MCP_PUBLIC_ORIGIN}/mcp`;

const ACCESS_TOKEN_TTL_SEC = 24 * 3600;
const REFRESH_TOKEN_TTL_SEC = 180 * 24 * 3600;

export const MCP_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
};

const ALLOWED_REDIRECT_HOSTS = new Set([
  'chatgpt.com',
  'chat.openai.com',
  'platform.openai.com',
  'openai.com',
  'claude.ai',
]);

const ALLOWED_CIMD_HOSTS = new Set([
  'chatgpt.com',
  'openai.com',
  'platform.openai.com',
  'claude.ai',
]);

function signingKey(): Buffer | null {
  const secret = getMarketingReadToken();
  if (secret.length < 24) return null;
  return crypto.createHash('sha256').update(`golfissa-mcp-oauth-v1:${secret}`).digest();
}

function safeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function signToken(prefix: 'gfm_at_' | 'gfm_rt_', payload: Record<string, unknown>): string | null {
  const key = signingKey();
  if (!key) return null;
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(`${prefix}${body}`).digest('base64url');
  return `${prefix}${body}.${sig}`;
}

function verifySignedToken<T extends Record<string, unknown>>(prefix: 'gfm_at_' | 'gfm_rt_', raw: string): T | null {
  if (!raw.startsWith(prefix)) return null;
  const key = signingKey();
  if (!key) return null;
  const rest = raw.slice(prefix.length);
  const dot = rest.indexOf('.');
  if (dot <= 0) return null;
  const body = rest.slice(0, dot);
  const sig = rest.slice(dot + 1);
  if (!sig) return null;
  const expectedSig = crypto.createHmac('sha256', key).update(`${prefix}${body}`).digest('base64url');
  if (!safeEqualStr(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { exp?: number; scope?: string };
    if (typeof parsed.exp !== 'number' || parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    if (parsed.scope !== MCP_SCOPE) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isAllowedRedirectUri(raw: string): boolean {
  if (!raw || raw.length > 500) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  const host = u.hostname.toLowerCase();
  if ((host === 'localhost' || host === '127.0.0.1') && (u.protocol === 'http:' || u.protocol === 'https:')) {
    return true;
  }
  return u.protocol === 'https:' && ALLOWED_REDIRECT_HOSTS.has(host);
}

export function isAllowedCimdClientId(raw: string): boolean {
  if (!raw || raw.length > 500) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return u.protocol === 'https:' && !u.username && !u.password && ALLOWED_CIMD_HOSTS.has(u.hostname.toLowerCase());
}

export function issueMcpTokens(params: { clientId: string; resource?: string | null }) {
  const now = Math.floor(Date.now() / 1000);
  const aud = params.resource?.trim() || MCP_RESOURCE_URL;
  const accessToken = signToken('gfm_at_', {
    sub: 'golfissa-marketing-reader',
    cid: params.clientId,
    aud,
    scope: MCP_SCOPE,
    iat: now,
    exp: now + ACCESS_TOKEN_TTL_SEC,
    jti: crypto.randomBytes(12).toString('base64url'),
  });
  const refreshToken = signToken('gfm_rt_', {
    sub: 'golfissa-marketing-reader',
    cid: params.clientId,
    aud,
    scope: MCP_SCOPE,
    iat: now,
    exp: now + REFRESH_TOKEN_TTL_SEC,
    jti: crypto.randomBytes(12).toString('base64url'),
  });
  if (!accessToken || !refreshToken) return null;
  return {
    access_token: accessToken,
    token_type: 'Bearer' as const,
    expires_in: ACCESS_TOKEN_TTL_SEC,
    refresh_token: refreshToken,
    scope: MCP_SCOPE,
  };
}

export function verifyMcpRefreshToken(raw: string): { clientId: string; resource: string } | null {
  const parsed = verifySignedToken<{ cid?: string; aud?: string }>( 'gfm_rt_', raw);
  if (!parsed || typeof parsed.cid !== 'string' || !parsed.cid) return null;
  return { clientId: parsed.cid, resource: typeof parsed.aud === 'string' && parsed.aud ? parsed.aud : MCP_RESOURCE_URL };
}

export function verifyMcpBearer(
  authHeader: string | null | undefined,
): { ok: true; mode: 'oauth' | 'static' } | { ok: false; reason: 'not_configured' | 'unauthorized' } {
  const expected = getMarketingReadToken();
  if (expected.length < 24) return { ok: false, reason: 'not_configured' };
  const match = (authHeader ?? '').match(/^Bearer\s+(\S+)$/i);
  const provided = match?.[1] ?? '';
  if (!provided) return { ok: false, reason: 'unauthorized' };

  // 1. Jeton OAuth 2.1 signé (ChatGPT Plus / Work, Claude Desktop…)
  if (provided.startsWith('gfm_at_')) {
    const claims = verifySignedToken<{ sub?: string }>('gfm_at_', provided);
    return claims ? { ok: true, mode: 'oauth' } : { ok: false, reason: 'unauthorized' };
  }

  // 2. Jeton Bearer statique dédié (Claude Code, Cursor, MCP Inspector…)
  const sha = (s: string) => crypto.createHash('sha256').update(s).digest();
  if (crypto.timingSafeEqual(sha(provided), sha(expected))) {
    return { ok: true, mode: 'static' };
  }
  return { ok: false, reason: 'unauthorized' };
}

const daysSchema = z
  .enum(['7', '30', '90', '180', '365', 'all'])
  .optional()
  .describe('Fenêtre temporelle en jours (7, 30, 90, 180, 365 ou all). Défaut : 90.');

const zoneSchema = z
  .enum(['marbella', 'costa-del-sol', 'espagne', 'monde'])
  .optional()
  .describe('Zone géographique à filtrer : marbella, costa-del-sol, espagne ou monde. Omis = les 4 zones.');

const countrySchema = z
  .string()
  .regex(/^[A-Za-z]{2}$/)
  .optional()
  .describe('Code pays ISO-2 facultatif pour filtrer audience, installations et clics sortants (ex. ES, FR, CH, DE, NL).');

const regionSchema = z
  .string()
  .max(100)
  .optional()
  .describe('Nom de région facultatif pour filtrer audience, installations et clics sortants (ex. Andalusia, Geneva).');

const golfIdSchema = z
  .string()
  .max(80)
  .optional()
  .describe('Identifiant d’un parcours précis (ex. osm-r3299800) pour filtrer activité, réservations et clics sortants.');

const partnerSchema = z
  .string()
  .max(40)
  .optional()
  .describe('Partenaire ou moteur de réservation (ex. golfmanager, teeone, greenfee365, leadingcourses, club_direct, club_website).');

const platformSchema = z
  .enum(['web', 'ios', 'android'])
  .optional()
  .describe('Plateforme à filtrer : web, ios ou android.');

const authenticatedSchema = z
  .enum(['yes', 'no'])
  .optional()
  .describe('État de connexion anonyme : yes (visiteur connecté) ou no (sans compte).');

const commonInputSchema = {
  days: daysSchema,
  zone: zoneSchema,
  country: countrySchema,
  region: regionSchema,
  golfId: golfIdSchema,
  partner: partnerSchema,
  platform: platformSchema,
  authenticated: authenticatedSchema,
};

function buildMarketingMcpServer(): McpServer {
  const server = new McpServer({
    name: 'golfissa-marketing',
    version: '1.2.0',
  });

  server.registerTool(
    'getMarketingSummary',
    {
      title: 'GolFissa Marketing Summary (Read-Only)',
      description:
        'Retourne le résumé marketing agrégé et anonyme de GolFissa en lecture seule (catalogue unifié et dédoublonné, zones strictement emboîtées Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde — ne jamais les additionner) : golfs, KPI hebdomadaire « prix fiables » (`priceReliability` : part des prix 🟢 en direct ou ⚪ officiels du club par zone et par niveau + historique hebdomadaire), installations, utilisateurs actifs, audience enrichie (connecté oui/non, acquisition UTM/domaine, ouvertures comparateur, recherches sans résultat), clics sortants côté serveur (/go/, modèle « B protégé » HMAC-SHA256 à sel journalier détruit chaque jour, sans IP ni suivi inter-jours : clics bruts `rawClicks`/`total`, clics valides `validClicks`/`qualified` et `uniqueGolfers` par jour, golf, partenaire, canal, plateforme et zone), réservations déclarées, favoris, comptes et top 20 pays. Filtres : days, zone, country, region, golfId, partner, platform, authenticated. Aucune donnée personnelle.',
      inputSchema: commonInputSchema,
      annotations: {
        title: 'GolFissa Marketing Summary',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const windowDays = parseSnapshotWindowDays(args.days);
      const zoneFilter = parseSnapshotZone(args.zone);
      const filters = parseSnapshotFilters(args);
      console.info('[mcp] getMarketingSummary', { days: windowDays, zone: zoneFilter ?? 'all', ...filters });
      const data = await buildMarketingSnapshotSummary(windowDays, zoneFilter, filters);
      return {
        content: [{ type: 'text', text: JSON.stringify(data) }],
      };
    },
  );

  server.registerTool(
    'getMarketingSnapshot',
    {
      title: 'GolFissa Marketing Full Snapshot (Read-Only)',
      description:
        'Retourne le snapshot marketing complet en lecture seule (catalogue unifié et dédoublonné, zones emboîtées Marbella ⊂ Costa del Sol ⊂ Espagne ⊂ Monde — ne jamais additionner les zones), KPI hebdomadaire « prix fiables » (`priceReliability` : 🟢 en direct / ⚪ officiel / 🔘 indicatif / NA + historique hebdomadaire), tous les pays (~191), audience enrichie, clics sortants côté serveur (/go/, modèle « B protégé » : clics bruts, clics valides et golfeurs uniques par jour, golf, partenaire, canal, plateforme et zone), séries quotidiennes et top 100 golfs. Filtres : days, zone, country, region, golfId, partner, platform, authenticated. Préférer getMarketingSummary pour les synthèses rapides. Aucune donnée personnelle.',
      inputSchema: commonInputSchema,
      annotations: {
        title: 'GolFissa Marketing Full Snapshot',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const windowDays = parseSnapshotWindowDays(args.days);
      const zoneFilter = parseSnapshotZone(args.zone);
      const filters = parseSnapshotFilters(args);
      console.info('[mcp] getMarketingSnapshot', { days: windowDays, zone: zoneFilter ?? 'all', ...filters });
      const data = await buildMarketingSnapshot(windowDays, zoneFilter, filters);
      return {
        content: [{ type: 'text', text: JSON.stringify(data) }],
      };
    },
  );

  return server;
}

function withCors(res: Response, extra?: Record<string, string>): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(MCP_CORS_HEADERS)) headers.set(k, v);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** Gestionnaire Web-standard Streamable HTTP (utilisé par netlify/functions/mcp.mts et les tests). */
export async function handleMarketingMcpRequest(req: Request, origin = MCP_PUBLIC_ORIGIN): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { ...MCP_CORS_HEADERS, 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' },
    });
  }

  const auth = verifyMcpBearer(req.headers.get('authorization'));
  if (!auth.ok) {
    if (auth.reason === 'not_configured') {
      return new Response(JSON.stringify({ error: 'marketing_mcp_not_configured' }), {
        status: 503,
        headers: { ...MCP_CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }
    const cleanOrigin = origin.replace(/\/+$/, '');
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: {
        ...MCP_CORS_HEADERS,
        'Content-Type': 'application/json',
        'WWW-Authenticate': `Bearer realm="golfissa-marketing", resource_metadata="${cleanOrigin}/.well-known/oauth-protected-resource", scope="${MCP_SCOPE}"`,
      },
    });
  }

  const server = buildMarketingMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  const res = await transport.handleRequest(req);
  return withCors(res, { 'Cache-Control': 'no-store' });
}
