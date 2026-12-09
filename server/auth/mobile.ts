/**
 * Connexion de l'app iOS (Capacitor) par jeton.
 *
 * Dans l'app, la page est servie depuis capacitor://localhost et l'API depuis https://www.golfissa.com : iOS bloque
 * les cookies intersites, la session par cookie du site ne peut donc pas servir. L'app reçoit à la connexion
 * un jeton signé (HS256, clé dérivée de AUTH_SECRET), conservé dans le trousseau iOS (Keychain), et l'envoie
 * dans l'en-tête « Authorization: Bearer … ». Le site web garde sa session par cookie.
 *
 * Le jeton porte la version de session du compte : changer de mot de passe ou « se déconnecter partout »
 * l'invalide, comme les sessions du site.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { getSession } from '@auth/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { jwtVerify, SignJWT } from 'jose';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { dbRateLimit } from '../lib/rateLimit.ts';
import { clean } from '../lib/moderation.ts';
import { parse } from '../lib/http-helpers.ts';
import { exchangeAppleCode, verifyAppleIdentity } from './apple.ts';
import { authConfig, checkCredentials } from './config.ts';
import { hashPassword, passwordProblem } from './password.ts';
import { magicLinkEmail } from './emails.ts';
import { sendMail } from './mailer.ts';

// ⚠️ Identifiant technique hérité de l'ancien nom GolfUs : NE PAS renommer (sinon tous les membres de l'app iOS seraient déconnectés).
const AUDIENCE = 'golfus-ios';
const TTL_DAYS = 30;

function key() {
  if (!config.authSecret) throw new Error('AUTH_SECRET manquant');
  // Clé distincte de celle des cookies Auth.js
  return createHash('sha256').update(`golfus-mobile:${config.authSecret}`).digest();
}

export interface MobileClaims {
  uid: string;
  sv: number;
  method: string;
  authAt: number;
}

export async function signMobileToken(c: MobileClaims) {
  return new SignJWT({ sv: c.sv, method: c.method, authAt: c.authAt })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(c.uid)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${TTL_DAYS}d`)
    .sign(key());
}

/** Jeton valide et non révoqué → infos de session ; sinon null. */
export async function verifyMobileToken(token: string): Promise<MobileClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { audience: AUDIENCE, algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string') return null;
    const row = await db.get<{ session_version: number }>('SELECT session_version FROM users WHERE id = ?', payload.sub);
    if (!row || row.session_version !== payload.sv) return null;
    return { uid: payload.sub, sv: Number(payload.sv), method: String(payload.method ?? 'credentials'), authAt: Number(payload.authAt ?? 0) };
  } catch {
    return null;
  }
}

export const bearer = (authorization: string | undefined) => (authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : null);

export const mobileRouter = Router();

/** Connexion e-mail + mot de passe depuis l'app : renvoie un jeton (aucun cookie). */
mobileRouter.post('/mobile/login', dbRateLimit('mobile_login', 20, 15 * 60_000), async (req, res) => {
  const u = await checkCredentials(req.body?.email, req.body?.password);
  if (!u) return res.status(401).json({ error: 'invalid_credentials' });
  await issue(res, u.id, 'credentials');
});

async function issue(res: import('express').Response, uid: string, method: string) {
  const row = await db.get<{ session_version: number }>('UPDATE users SET last_login_at = now() WHERE id = ? RETURNING session_version', uid);
  const token = await signMobileToken({ uid, sv: row?.session_version ?? 0, method, authAt: Date.now() });
  res.set('Cache-Control', 'no-store').json({ token, expiresInDays: TTL_DAYS });
}

const AppleBody = z.object({
  identityToken: z.string().min(20).max(5000),
  nonce: z.string().min(16).max(128),
  authorizationCode: z.string().max(500).optional(),
  // Apple ne transmet le prénom qu'à la toute première connexion
  givenName: z.string().trim().max(60).refine(clean, { message: 'inappropriate' }).optional(),
  lang: z.enum(['fr', 'en', 'es', 'de', 'nl']).default('fr'),
});

/**
 * « Se connecter avec Apple » : compte retrouvé par l'identifiant Apple, sinon par l'e-mail vérifié par Apple,
 * sinon créé (les conditions sont acceptées sur l'écran de connexion, comme pour l'inscription).
 */
mobileRouter.post('/mobile/apple', dbRateLimit('mobile_apple', 20, 15 * 60_000), async (req, res) => {
  const b = parse(AppleBody, req.body, res);
  if (!b) return;
  const id = await verifyAppleIdentity(b.identityToken, b.nonce);
  if (!id) return res.status(401).json({ error: 'invalid_apple_token' });

  let uid = (await db.get<{ user_id: string }>("SELECT user_id FROM accounts WHERE provider = 'apple' AND provider_account_id = ?", id.sub))?.user_id;
  let existingEmailOwner: { id: string } | undefined;
  if (!uid && id.email) {
    existingEmailOwner = await db.get<{ id: string }>('SELECT id FROM users WHERE lower(email) = ?', id.email);
    if (existingEmailOwner && id.emailVerified) uid = existingEmailOwner.id;
  }
  if (!uid) {
    uid = randomUUID();
    // Si l'adresse e-mail existe déjà sans être vérifiée par Apple, on évite un crash UNIQUE en laissant email NULL
    const safeEmail = existingEmailOwner ? null : id.email;
    await db.run(
      'INSERT INTO users (id, email, email_verified, name, lang, terms_accepted_at) VALUES (?, ?, ?, ?, ?, now())',
      uid,
      safeEmail,
      safeEmail && id.emailVerified ? new Date().toISOString() : null,
      b.givenName || null,
      b.lang,
    );
    // Invité par un membre ? Il est prévenu, et la demande d'ami attend le nouveau membre
    await (await import('../routes/social.ts')).linkInvitesForNewMember(uid, safeEmail, b.givenName || null);
  }
  const refresh = b.authorizationCode ? await exchangeAppleCode(b.authorizationCode) : null;
  await db.run(
    `INSERT INTO accounts (user_id, type, provider, provider_account_id, refresh_token) VALUES (?, 'oidc', 'apple', ?, ?)
     ON CONFLICT (provider, provider_account_id) DO UPDATE SET refresh_token = COALESCE(excluded.refresh_token, accounts.refresh_token)`,
    uid,
    id.sub,
    refresh,
  );
  await issue(res, uid, 'apple');
});

// ───────── Connexion Google mobile (Chrome Custom Tabs / navigateur système) ─────────
// Google bloque les WebViews : l'app ouvre le navigateur système sur /connexion?mobile_google=<ticketId>,
// qui passe par Auth.js (même callback /api/auth/callback/google), lie le ticket en base après vérification
// du cookie anti-CSRF et de la fraîcheur de session, puis l'app échange { ticketId, pollSecret } contre un jeton mobile.

const OAUTH_COOKIE = 'gf_mob_oauth';
const OAUTH_TTL_MS = 5 * 60_000;
const TICKET_RE = /^[A-Za-z0-9_-]{12,80}$/;

const sha256Hex = (v: string) => createHash('sha256').update(v).digest('hex');

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

function oauthCookieHeader(req: Request, value: string, maxAge: number) {
  const secure = config.isProd || req.secure || req.get('x-forwarded-proto') === 'https';
  return `${OAUTH_COOKIE}=${encodeURIComponent(value)}; Path=/api/mobile/oauth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

const StartOAuthBody = z.object({
  provider: z.enum(['google']).default('google'),
  lang: z.enum(['fr', 'en', 'es', 'de', 'nl']).default('fr'),
});

mobileRouter.post('/mobile/oauth/start', dbRateLimit('mobile_oauth_start', 20, 15 * 60_000), async (req, res) => {
  const b = parse(StartOAuthBody, req.body ?? {}, res);
  if (!b) return;
  if (!config.google) return res.status(503).json({ error: 'google_not_configured' });

  await db.run('DELETE FROM mobile_oauth_tickets WHERE expires_at < now()').catch(() => undefined);
  const ticketId = randomBytes(18).toString('base64url');
  const pollSecret = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + OAUTH_TTL_MS).toISOString();
  await db.run(
    `INSERT INTO mobile_oauth_tickets (ticket_id, secret_hash, provider, lang, status, expires_at)
     VALUES (?, ?, ?, ?, 'pending', ?)`,
    ticketId,
    sha256Hex(pollSecret),
    b.provider,
    b.lang,
    expiresAt,
  );
  const startUrl = `${config.appUrl}/connexion?mobile_google=${encodeURIComponent(ticketId)}`;
  res.set('Cache-Control', 'no-store').status(201).json({ ticketId, pollSecret, startUrl });
});

const PrepareOAuthBody = z.object({ ticketId: z.string().regex(TICKET_RE) });

mobileRouter.post('/mobile/oauth/prepare', dbRateLimit('mobile_oauth_prepare', 30, 15 * 60_000), async (req, res) => {
  if (req.get('x-gf-csrf') !== '1') return res.status(403).json({ error: 'csrf' });
  const b = parse(PrepareOAuthBody, req.body, res);
  if (!b) return;
  const row = await db.get<{ ticket_id: string }>(
    `SELECT ticket_id FROM mobile_oauth_tickets WHERE ticket_id = ? AND status = 'pending' AND expires_at > now()`,
    b.ticketId,
  );
  if (!row) return res.status(404).json({ error: 'invalid_ticket' });
  res.set('Set-Cookie', oauthCookieHeader(req, b.ticketId, 300));
  res.set('Cache-Control', 'no-store').json({ ok: true });
});

mobileRouter.get('/mobile/oauth/complete', async (req, res) => {
  const ticket = String(req.query.ticket ?? '');
  const cookieTicket = readCookie(req, OAUTH_COOKIE);
  // Toujours nettoyer le cookie temporaire
  res.set('Set-Cookie', oauthCookieHeader(req, '', 0));
  res.set('Cache-Control', 'no-store');

  if (!TICKET_RE.test(ticket) || !cookieTicket || cookieTicket !== ticket) {
    return res.redirect(`${config.appUrl}/connexion?mobile_done=error`);
  }
  const s = (await getSession(req, authConfig).catch(() => null)) as { user?: { id?: string }; method?: string; authAt?: number } | null;
  const fresh = typeof s?.authAt === 'number' && Date.now() - s.authAt < OAUTH_TTL_MS;
  if (!s?.user?.id || s.method !== 'google' || !fresh) {
    return res.redirect(`${config.appUrl}/connexion?mobile_done=error`);
  }
  const updated = await db.get<{ ticket_id: string }>(
    `UPDATE mobile_oauth_tickets SET status = 'completed', user_id = ?
     WHERE ticket_id = ? AND status = 'pending' AND expires_at > now()
     RETURNING ticket_id`,
    s.user.id,
    ticket,
  );
  if (!updated) {
    return res.redirect(`${config.appUrl}/connexion?mobile_done=error`);
  }
  res.redirect(`${config.appUrl}/connexion?mobile_done=${encodeURIComponent(ticket)}`);
});

const ExchangeOAuthBody = z.object({
  ticketId: z.string().regex(TICKET_RE),
  pollSecret: z.string().min(20).max(128),
});

mobileRouter.post('/mobile/oauth/exchange', dbRateLimit('mobile_oauth_exchange', 120, 15 * 60_000), async (req, res) => {
  const b = parse(ExchangeOAuthBody, req.body, res);
  if (!b) return;
  res.set('Cache-Control', 'no-store');
  const row = await db.get<{ secret_hash: string; status: string; user_id: string | null; expires_at: string }>(
    'SELECT secret_hash, status, user_id, expires_at FROM mobile_oauth_tickets WHERE ticket_id = ?',
    b.ticketId,
  );
  if (!row || new Date(row.expires_at).getTime() <= Date.now() || !safeEqualHex(sha256Hex(b.pollSecret), row.secret_hash)) {
    return res.status(404).json({ error: 'invalid_ticket' });
  }
  if (row.status === 'pending') {
    return res.status(202).json({ status: 'pending' });
  }
  if (row.status !== 'completed' || !row.user_id) {
    return res.status(410).json({ error: 'ticket_used' });
  }
  const consumed = await db.get<{ user_id: string }>(
    `UPDATE mobile_oauth_tickets SET status = 'consumed'
     WHERE ticket_id = ? AND status = 'completed'
     RETURNING user_id`,
    b.ticketId,
  );
  if (!consumed) return res.status(410).json({ error: 'ticket_used' });
  await issue(res, consumed.user_id, 'google');
});

// ───────── Lien de connexion par e-mail pour les apps mobiles (iOS & Android) ─────────
// Contrairement au site web (cookie Auth.js), l'app mobile s'authentifie par jeton Bearer.
// L'e-mail contient https://www.golfissa.com/connexion?mobile_magic=<token> (intercepté par
// Universal Link iOS / App Link Android). Le jeton n'est jamais consommé sur GET (protection
// contre les scanners anti-spam des boîtes mail) : l'app appelle POST /mobile/magic-link/verify.

const MOBILE_MAGIC_TTL_MS = 30 * 60_000;
const MOBILE_MAGIC_RE = /^[A-Za-z0-9_-]{24,100}$/;

const MobileMagicSendBody = z.object({
  email: z.string().trim().email().max(254),
  lang: z.enum(['fr', 'en', 'es', 'de', 'nl']).default('fr'),
  next: z.enum(['profil', 'password']).default('profil'),
});

mobileRouter.post('/mobile/magic-link', dbRateLimit('mobile_magic_send', 8, 15 * 60_000), async (req, res) => {
  if (req.get('x-gf-csrf') !== '1') return res.status(403).json({ error: 'csrf' });
  if (!config.emailServer && config.isProd) return res.status(503).json({ error: 'email_not_configured' });
  const b = parse(MobileMagicSendBody, req.body ?? {}, res);
  if (!b) return;

  const email = b.email.toLowerCase();
  const rawToken = randomBytes(32).toString('base64url');
  const cacheKey = `mob_magic:${sha256Hex(rawToken)}`;
  const expiresAt = Date.now() + MOBILE_MAGIC_TTL_MS;

  await db.run(
    'INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
    cacheKey,
    JSON.stringify({ email, lang: b.lang, next: b.next }),
    expiresAt,
  );

  const u = await db.get<{ lang: string }>('SELECT lang FROM users WHERE lower(email) = ?', email);
  const url = `${config.appUrl}/connexion?mobile_magic=${encodeURIComponent(rawToken)}`;
  const msg = magicLinkEmail(u?.lang ?? b.lang, url);
  await sendMail(email, msg.subject, msg.text, msg.html, url);
  res.set('Cache-Control', 'no-store').json({ ok: true });
});

const MobileMagicVerifyBody = z.object({
  token: z.string().regex(MOBILE_MAGIC_RE),
});

mobileRouter.post('/mobile/magic-link/verify', dbRateLimit('mobile_magic_verify', 20, 15 * 60_000), async (req, res) => {
  if (req.get('x-gf-csrf') !== '1') return res.status(403).json({ error: 'csrf' });
  const b = parse(MobileMagicVerifyBody, req.body ?? {}, res);
  if (!b) return;
  res.set('Cache-Control', 'no-store');

  const cacheKey = `mob_magic:${sha256Hex(b.token)}`;
  const consumed = await db.get<{ value: string }>(
    'DELETE FROM api_cache WHERE key = ? AND expires_at > ? RETURNING value',
    cacheKey,
    Date.now(),
  );
  if (!consumed) return res.status(410).json({ error: 'Verification' });

  let payload: { email?: string; lang?: string; next?: string };
  try {
    payload = JSON.parse(consumed.value) as { email?: string; lang?: string; next?: string };
  } catch {
    return res.status(410).json({ error: 'Verification' });
  }
  const email = (payload.email ?? '').trim().toLowerCase();
  if (!email) return res.status(410).json({ error: 'Verification' });

  let uid = (await db.get<{ id: string }>('SELECT id FROM users WHERE lower(email) = ?', email))?.id;
  if (!uid) {
    uid = randomUUID();
    const userLang = ['fr', 'en', 'es', 'de', 'nl'].includes(payload.lang ?? '') ? payload.lang! : 'fr';
    await db.run(
      'INSERT INTO users (id, email, email_verified, lang, terms_accepted_at) VALUES (?, ?, now(), ?, now())',
      uid,
      email,
      userLang,
    );
    await (await import('../routes/social.ts')).linkInvitesForNewMember(uid, email, null);
  } else {
    await db.run('UPDATE users SET email_verified = COALESCE(email_verified, now()) WHERE id = ?', uid);
  }

  const row = await db.get<{ session_version: number }>('UPDATE users SET last_login_at = now() WHERE id = ? RETURNING session_version', uid);
  const token = await signMobileToken({ uid, sv: row?.session_version ?? 0, method: 'email', authAt: Date.now() });
  const next = payload.next === 'password' ? '/profil?motdepasse=1' : '/profil';
  res.json({ token, next });
});

const MobileMagicResetBody = z.object({
  token: z.string().regex(MOBILE_MAGIC_RE),
  password: z.string().max(200),
});

/**
 * Repli navigateur (Safari / Gmail / ordinateur) pour un lien « Mot de passe oublié » demandé depuis l'app mobile :
 * permet de définir directement le nouveau mot de passe via POST (jamais consommé sur GET) sans boucle d'ouverture d'app.
 */
mobileRouter.post('/mobile/magic-link/reset-password', dbRateLimit('mobile_magic_reset', 12, 15 * 60_000), async (req, res) => {
  if (req.get('x-gf-csrf') !== '1') return res.status(403).json({ error: 'csrf' });
  const b = parse(MobileMagicResetBody, req.body ?? {}, res);
  if (!b) return;
  res.set('Cache-Control', 'no-store');

  // Valider la robustesse AVANT de consommer le jeton (l'utilisateur peut corriger sans redemander un e-mail)
  const problem = passwordProblem(b.password);
  if (problem) return res.status(400).json({ error: problem });

  const cacheKey = `mob_magic:${sha256Hex(b.token)}`;
  const consumed = await db.get<{ value: string }>(
    'DELETE FROM api_cache WHERE key = ? AND expires_at > ? RETURNING value',
    cacheKey,
    Date.now(),
  );
  if (!consumed) return res.status(410).json({ error: 'Verification' });

  let payload: { email?: string; lang?: string };
  try {
    payload = JSON.parse(consumed.value) as { email?: string; lang?: string };
  } catch {
    return res.status(410).json({ error: 'Verification' });
  }
  const email = (payload.email ?? '').trim().toLowerCase();
  if (!email) return res.status(410).json({ error: 'Verification' });

  const pwdHash = await hashPassword(b.password);
  const existing = await db.get<{ id: string }>('SELECT id FROM users WHERE lower(email) = ?', email);
  if (existing) {
    await db.run(
      'UPDATE users SET password_hash = ?, email_verified = COALESCE(email_verified, now()), session_version = session_version + 1 WHERE id = ?',
      pwdHash,
      existing.id,
    );
  } else {
    const uid = randomUUID();
    const userLang = ['fr', 'en', 'es', 'de', 'nl'].includes(payload.lang ?? '') ? payload.lang! : 'fr';
    await db.run(
      'INSERT INTO users (id, email, email_verified, password_hash, lang, terms_accepted_at) VALUES (?, ?, now(), ?, ?, now())',
      uid,
      email,
      pwdHash,
      userLang,
    );
    await (await import('../routes/social.ts')).linkInvitesForNewMember(uid, email, null);
  }

  res.json({ ok: true });
});

// ───────── Export des données depuis l'app ─────────

const EXPORT_AUDIENCE = 'golfus-export';

/** Lien d'export valable 5 minutes : l'app l'ouvre dans Safari intégré, qui n'a pas le jeton de l'app. */
export async function signExportToken(uid: string, sv: number) {
  return new SignJWT({ sv }).setProtectedHeader({ alg: 'HS256' }).setSubject(uid).setAudience(EXPORT_AUDIENCE).setIssuedAt().setExpirationTime('5m').sign(key());
}

export async function verifyExportToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { audience: EXPORT_AUDIENCE, algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string') return null;
    const row = await db.get<{ session_version: number }>('SELECT session_version FROM users WHERE id = ?', payload.sub);
    return row && row.session_version === payload.sv ? payload.sub : null;
  } catch {
    return null;
  }
}
