import path from 'node:path';

function bool(v: string | undefined, def: boolean) {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'oui'].includes(v.toLowerCase());
}

const contact = process.env.CONTACT_EMAIL?.trim();

/**
 * Clé privée Apple (.p8) collée dans une variable d'environnement : les retours à la ligne sont souvent perdus
 * (remplacés par des espaces, des « \\n » ou supprimés). On reconstruit un PEM valide à partir du contenu base64.
 */
export function pemKey(raw: string | undefined) {
  const v = (raw || '').replace(/\\n/g, '\n').trim().replace(/^["']|["']$/g, '');
  if (!v) return '';
  const body = v.replace(/-----(BEGIN|END)[A-Z ]*-----/g, '').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!body) return '';
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
}

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

/**
 * Compte de service Firebase (secret serveur `FCM_SERVICE_ACCOUNT`, JSON brut ou encodé base64).
 * Sans lui, aucun push Android n'est envoyé : les notifications restent dans l'app.
 */
export function parseFcmServiceAccount(raw: string | undefined): FcmConfig | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  let jsonStr = trimmed;
  if (!jsonStr.startsWith('{')) {
    try {
      const decoded = Buffer.from(jsonStr, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) jsonStr = decoded;
    } catch {
      return null;
    }
  }
  try {
    const obj = JSON.parse(jsonStr) as Record<string, unknown>;
    const projectId = typeof obj.project_id === 'string' ? obj.project_id.trim() : '';
    const clientEmail = typeof obj.client_email === 'string' ? obj.client_email.trim() : '';
    const privateKey = pemKey(typeof obj.private_key === 'string' ? obj.private_key : '');
    const tokenUri =
      typeof obj.token_uri === 'string' && obj.token_uri.startsWith('https://')
        ? obj.token_uri.trim()
        : 'https://oauth2.googleapis.com/token';
    if (!projectId || !clientEmail || !privateKey) return null;
    return { projectId, clientEmail, privateKey, tokenUri };
  } catch {
    return null;
  }
}

export const config = {
  // API_PORT (développement) prime sur PORT (fourni par l'hébergeur en production)
  port: Number(process.env.API_PORT || process.env.PORT || 8787),
  isProd: process.env.NODE_ENV === 'production',
  adminPassword: process.env.ADMIN_PASSWORD ?? '',
  adminSecret: process.env.ADMIN_SESSION_SECRET ?? '',
  databasePath: process.env.DATABASE_PATH === ':memory:' ? ':memory:' : path.resolve(process.env.DATABASE_PATH || './data/golfus.db'),
  // Golfs de démonstration (tarifs fictifs) : visibles en local, masqués en ligne sauf SHOW_DEMO_DATA=true
  showDemo: bool(process.env.SHOW_DEMO_DATA, process.env.NODE_ENV !== 'production'),
  cacheTtlMs: Number(process.env.CACHE_TTL_HOURS ?? 24) * 3600_000,
  userAgent: `GolFissa/1.0 (+self-hosted${contact ? `; ${contact}` : ''})`,
  contactEmail: contact || null,
  /**
   * Notifications push iOS (APNs). Sans clé, rien n'est envoyé : les notifications restent dans l'app.
   * La clé .p8 (contenu, retours à la ligne en \\n) reste dans les variables d'environnement, jamais dans le code.
   */
  apns: {
    keyId: process.env.APNS_KEY_ID?.trim() || '',
    teamId: process.env.APPLE_TEAM_ID?.trim() || '',
    privateKey: pemKey(process.env.APNS_PRIVATE_KEY),
    bundleId: process.env.APNS_BUNDLE_ID?.trim() || 'ch.golfus.app',
    // false = serveur « sandbox » (app lancée depuis Xcode) ; true = TestFlight et App Store
    production: bool(process.env.APNS_PRODUCTION, true),
  },
  /** Notifications push Android (Firebase Cloud Messaging HTTP v1, secret serveur FCM_SERVICE_ACCOUNT) */
  fcm: parseFcmServiceAccount(process.env.FCM_SERVICE_ACCOUNT),
  /** « Se connecter avec Apple » : clé facultative, sert seulement à révoquer l'accès à la suppression du compte */
  appleNative: {
    siwaKeyId: process.env.APPLE_SIWA_KEY_ID?.trim() || '',
    siwaPrivateKey: pemKey(process.env.APPLE_SIWA_PRIVATE_KEY),
  },
  /** Origines des apps mobiles Capacitor (iOS : capacitor://localhost, Android : https://localhost) toujours autorisées en CORS */
  appOrigins: Array.from(
    new Set([
      'capacitor://localhost',
      'ionic://localhost',
      'https://localhost',
      ...(process.env.APP_ORIGINS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ]),
  ),
  overpassUrls: (
    process.env.OVERPASS_URLS ||
    'https://overpass-api.de/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter,https://overpass.kumi.systems/api/interpreter'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  osrmUrl: (process.env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/$/, ''),
  orsKey: process.env.ORS_API_KEY?.trim() || null,
  googlePlacesKey: process.env.GOOGLE_PLACES_API_KEY?.trim() || null,
  /** Rakuten Web Service (GORA, Japon) : identifiant d'application et identifiant d'affilié, côté serveur uniquement */
  rakutenAppId: process.env.RAKUTEN_APP_ID?.trim() || null,
  rakutenAffiliateId: process.env.RAKUTEN_AFFILIATE_ID?.trim() || null,
  googlePlacesMonthlyLimit: Number(process.env.GOOGLE_PLACES_MONTHLY_LIMIT ?? 900),

  // Comptes (Auth.js)
  authSecret: process.env.AUTH_SECRET || '',
  // Adresse du site dans les e-mails : www.golfissa.com en ligne si APP_URL n'est pas défini
  appUrl: (process.env.APP_URL || (process.env.NODE_ENV === 'production' ? 'https://www.golfissa.com' : 'http://localhost:5173')).replace(/\/$/, ''),
  emailServer: process.env.EMAIL_SERVER?.trim() || null,
  emailFrom: process.env.EMAIL_FROM?.trim() || 'GolFissa <no-reply@golfissa.com>',
  google: process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET ? { id: process.env.AUTH_GOOGLE_ID, secret: process.env.AUTH_GOOGLE_SECRET } : null,
  /**
   * « Se connecter avec Apple » sur le site : AUTH_APPLE_ID = identifiant du Services ID Apple du site.
   * Le secret est fabriqué automatiquement par le serveur à partir de la clé « Sign in with Apple »
   * (APPLE_SIWA_KEY_ID + APPLE_SIWA_PRIVATE_KEY + APPLE_TEAM_ID) ; AUTH_APPLE_SECRET reste possible en secours.
   */
  appleWebId: process.env.AUTH_APPLE_ID?.trim() || '',
  appleWebSecret: process.env.AUTH_APPLE_SECRET?.trim() || '',
};

export function assertAdminConfigured() {
  const weak = ['', 'change-moi'];
  return !weak.includes(getAdminPassword()) && config.adminSecret.length >= 16;
}

/** Mot de passe admin lu dynamiquement (Netlify.env ou process.env). */
export function getAdminPassword(): string {
  const nf = (globalThis as { Netlify?: { env?: { get(k: string): string | undefined } } }).Netlify;
  const fromNetlify = nf?.env?.get('ADMIN_PASSWORD');
  if (typeof fromNetlify === 'string' && fromNetlify.length > 0) return fromNetlify;
  return process.env.ADMIN_PASSWORD ?? config.adminPassword ?? '';
}

/** Jeton dédié lecture seule pour l'API et le serveur MCP marketing (jamais dans le code ni côté client). */
export function getMarketingReadToken(): string {
  const nf = (globalThis as { Netlify?: { env?: { get(k: string): string | undefined } } }).Netlify;
  const fromNetlify = nf?.env?.get('MARKETING_READ_TOKEN')?.trim();
  if (fromNetlify) return fromNetlify;
  return process.env.MARKETING_READ_TOKEN?.trim() || '';
}

function readDynamicEnv(name: string): string {
  const nf = (globalThis as { Netlify?: { env?: { get(k: string): string | undefined } } }).Netlify;
  const fromNetlify = nf?.env?.get(name)?.trim();
  if (fromNetlify) return fromNetlify;
  return process.env[name]?.trim() || '';
}

/** Jeton dédié et isolé pour le serveur MCP Google Tasks (`https://www.golfissa.com/mcp-tasks`). */
export function getTasksMcpToken(): string {
  return readDynamicEnv('TASKS_MCP_TOKEN');
}

/** Identifiants OAuth Google dédiés au serveur MCP Google Tasks (projet Google Cloud personnel recommandé). */
export function getGoogleTasksOAuthConfig(): { clientId: string; clientSecret: string } | null {
  const clientId = readDynamicEnv('GOOGLE_TASKS_CLIENT_ID');
  const clientSecret = readDynamicEnv('GOOGLE_TASKS_CLIENT_SECRET');
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

/** Nom exact de l'unique liste Google Tasks autorisée (par défaut « GolFissa »). */
export function getGoogleTasksListTitle(): string {
  return readDynamicEnv('GOOGLE_TASKS_LIST_TITLE') || 'GolFissa';
}

/** Identifiant fixe facultatif de la liste Google Tasks « GolFissa » (verrouillage supplémentaire côté serveur). */
export function getGoogleTasksListId(): string {
  return readDynamicEnv('GOOGLE_TASKS_LIST_ID');
}

/** Refresh token Google Tasks facultatif en variable d'environnement (sinon stocké chiffré en base après connexion 1-clic). */
export function getGoogleTasksRefreshTokenEnv(): string {
  return readDynamicEnv('GOOGLE_TASKS_REFRESH_TOKEN');
}
