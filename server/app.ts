import { ExpressAuth } from '@auth/express';
import express, { type NextFunction, type Request, type Response } from 'express';
import { authConfig } from './auth/config.ts';
import { mobileRouter } from './auth/mobile.ts';
import { attachUser, csrfGuard } from './auth/session.ts';
import { config } from './config.ts';
import { accountRouter } from './routes/account.ts';
import { adminRouter } from './routes/admin.ts';
import { clubPortalRouter } from './routes/clubPortal.ts';
import { publicRouter } from './routes/public.ts';
import { socialRouter } from './routes/social.ts';
import { appleAppSiteAssociation, pushRouter } from './routes/push.ts';
import { sitemapLocaleXml, sitemapXml } from './routes/seo.ts';
import { moderationRouter } from './routes/moderation.ts';
import { mcpAuthServerMetadata, mcpOAuthRouter, mcpProtectedResourceMetadata } from './routes/mcpOAuth.ts';
import {
  tasksMcpAuthServerMetadata,
  tasksMcpGoogleRouter,
  tasksMcpOAuthRouter,
  tasksMcpProtectedResourceMetadata,
} from './routes/tasksMcpOAuth.ts';
import { outboundRouter } from './routes/outbound.ts';
import { handleMarketingMcpRequest } from './services/marketingMcp.ts';
import { handleTasksMcpRequest } from './services/tasksMcp.ts';
import { rateLimit } from './lib/rateLimit.ts';

/** Application Express (API) : utilisée par le serveur Node (server/index.ts) et par la fonction Netlify. */
export function createApp(extra?: (app: express.Express) => void) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '200kb' }));
  // Derrière le relais Netlify : l'hôte public est transmis dans X-Forwarded-Host (utilisé par Auth.js pour ses URL)
  if (process.env.TRUST_FORWARDED_HOST === '1') {
    app.use((req, _res, next) => {
      const fwd = req.get('x-forwarded-host');
      if (fwd) req.headers.host = fwd;
      next();
    });
  }

  // En-têtes de sécurité de base
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
    });
    next();
  });

  // App iOS (Capacitor) : la page vient de capacitor://localhost, l'API de golfissa.com → CORS limité à ces origines,
  // sans cookies (l'app s'authentifie par jeton)
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (origin && config.appOrigins.includes(origin)) {
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-GF-CSRF',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      });
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });

  // Aucun journal des requêtes : les coordonnées présentes dans les URL ne sont jamais écrites.
  app.use('/api', rateLimit(240, 60_000));
  // Connexion (Auth.js) : /api/auth/signin, /callback, /session, /signout…
  app.use('/api/auth', rateLimit(40, 60_000), ExpressAuth(authConfig));
  // Universal Links de l'app iOS, découverte OAuth 2.1 MCP & index de sitemaps SEO multilingue
  app.get('/.well-known/apple-app-site-association', appleAppSiteAssociation);
  app.all('/.well-known/oauth-protected-resource', mcpProtectedResourceMetadata);
  app.all('/.well-known/oauth-protected-resource/mcp', mcpProtectedResourceMetadata);
  app.all('/.well-known/oauth-protected-resource/mcp-tasks', tasksMcpProtectedResourceMetadata);
  app.all('/.well-known/oauth-authorization-server', mcpAuthServerMetadata);
  app.all('/.well-known/oauth-authorization-server/api/tasks-mcp/oauth', tasksMcpAuthServerMetadata);
  app.all('/.well-known/openid-configuration', mcpAuthServerMetadata);
  app.all('/.well-known/openid-configuration/api/tasks-mcp/oauth', tasksMcpAuthServerMetadata);
  app.get('/sitemap.xml', sitemapXml);
  app.get('/sitemaps/:file', sitemapLocaleXml);
  // Redirection serveur des clics sortants (/go/:offer → 302 + journalisation outbound_clicks, anti-fraude)
  app.use('/go', outboundRouter);
  // Serveur MCP marketing lecture seule (utilisé en dev/tests ; en prod Netlify, netlify/functions/mcp.mts répond directement)
  app.all('/mcp', async (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || '127.0.0.1';
    const origin = `${proto}://${host}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) headers.set(k, v.join(', '));
      else if (typeof v === 'string') headers.set(k, v);
    }
    const init: RequestInit = { method: req.method, headers };
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      init.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    }
    const webRes = await handleMarketingMcpRequest(new Request(`${origin}${req.originalUrl}`, init), origin);
    res.status(webRes.status);
    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'transfer-encoding') res.setHeader(key, value);
    });
    const buf = Buffer.from(await webRes.arrayBuffer());
    res.send(buf);
  });
  // OAuth 2.1 dédié au serveur MCP marketing (avant csrfGuard : utilise son propre CSRF + PKCE S256)
  app.use('/api/mcp/oauth', mcpOAuthRouter);
  // Serveur MCP Google Tasks (liste GolFissa uniquement, isolé du MCP marketing) + OAuth 2.1 dédié + connexion Google 1-clic
  app.all('/mcp-tasks', async (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || '127.0.0.1';
    const origin = `${proto}://${host}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) headers.set(k, v.join(', '));
      else if (typeof v === 'string') headers.set(k, v);
    }
    const init: RequestInit = { method: req.method, headers };
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      init.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    }
    const webRes = await handleTasksMcpRequest(new Request(`${origin}${req.originalUrl}`, init), origin);
    res.status(webRes.status);
    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'transfer-encoding') res.setHeader(key, value);
    });
    const buf = Buffer.from(await webRes.arrayBuffer());
    res.send(buf);
  });
  app.use('/api/tasks-mcp/oauth', tasksMcpOAuthRouter);
  app.use('/api/tasks-mcp/google', tasksMcpGoogleRouter);
  // Connexion de l'app iOS par jeton (avant la protection CSRF, qui concerne les cookies du site)
  app.use('/api', mobileRouter);
  app.use('/api', csrfGuard, attachUser);
  app.use('/api/admin', adminRouter);
  app.use('/api', accountRouter);
  app.use('/api', socialRouter);
  app.use('/api', pushRouter);
  app.use('/api', moderationRouter);
  app.use('/api', clubPortalRouter);
  app.use('/api', publicRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));

  extra?.(app);

  app.use((err: Error & { type?: string; status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    // Corps de requête mal formé ou trop gros : erreur du client, pas du serveur
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
    console.error('[api]', err.message);
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}
