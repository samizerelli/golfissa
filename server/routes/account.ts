import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { authProviders } from '../auth/config.ts';
import { hashPassword, passwordProblem, verifyPassword } from '../auth/password.ts';
import { requireUser } from '../auth/session.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { decodeImageDataUrl } from '../lib/files.ts';
import { parse, userRateLimit } from '../lib/http-helpers.ts';
import { dbRateLimit } from '../lib/rateLimit.ts';
import { clean } from '../lib/moderation.ts';
import { revokeAppleFor } from '../auth/apple.ts';
import { signExportToken, verifyExportToken } from '../auth/mobile.ts';
import { verifyEmailMessage } from '../auth/emails.ts';
import { sendMail } from '../auth/mailer.ts';

const VERIFY_TTL_MS = 48 * 3600_000;
const tokenHash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

/** Envoie l'e-mail « Confirmez votre adresse » (jeton à usage unique, seule son empreinte est enregistrée). */
async function sendVerification(userId: string) {
  const u = await db.get<{ email: string; name: string | null; lang: string; email_verified: string | null }>(
    'SELECT email, name, lang, email_verified FROM users WHERE id = ?',
    userId,
  );
  if (!u || u.email_verified) return;
  const token = crypto.randomBytes(32).toString('base64url');
  await db.run('DELETE FROM email_verifications WHERE user_id = ?', userId);
  await db.run('INSERT INTO email_verifications (token_hash, user_id, expires_at) VALUES (?, ?, ?)', tokenHash(token), userId, new Date(Date.now() + VERIFY_TTL_MS).toISOString());
  const url = `${config.appUrl}/api/account/verify-email?token=${encodeURIComponent(token)}`;
  const m = verifyEmailMessage(u.lang, u.name ?? '', url);
  await sendMail(u.email, m.subject, m.text, m.html, url);
}

const LANGS = ['fr', 'en', 'es', 'de', 'nl'] as const;
export const accountRouter = Router();

accountRouter.get('/auth-providers', (_req, res) => res.json(authProviders()));

/**
 * Parcours unifié « Continuer » (façon Airbnb / ChatGPT) : indique si l'adresse e-mail correspond déjà
 * à un compte GolFissa, s'il dispose d'un mot de passe et quels fournisseurs (Google/Apple) y sont liés.
 * Limité en débit pour empêcher l'énumération massive d'adresses.
 */
accountRouter.post('/account/check-email', dbRateLimit('check_email', 25, 15 * 60_000), async (req, res) => {
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email().max(200) }), req.body, res);
  if (!b) return;
  res.set('Cache-Control', 'no-store');
  const u = await db.get<{ id: string; password_hash: string | null }>('SELECT id, password_hash FROM users WHERE lower(email) = ?', b.email);
  if (!u) return res.json({ exists: false, hasPassword: false, providers: [] });
  const rows = await db.all<{ provider: string }>('SELECT provider FROM accounts WHERE user_id = ?', u.id);
  const providers = Array.from(new Set(rows.map((r) => r.provider).filter((p) => p === 'google' || p === 'apple')));
  res.json({ exists: true, hasPassword: !!u.password_hash, providers });
});

/** Inscription e-mail + mot de passe (la connexion elle-même passe par Auth.js). */
accountRouter.post('/account/register', dbRateLimit('register', 10, 3600_000), async (req, res) => {
  const b = parse(
    z.object({
      email: z.string().trim().toLowerCase().email().max(200),
      password: z.string().max(200),
      name: z.string().trim().min(1).max(60).refine(clean, { message: 'inappropriate' }),
      lang: z.enum(LANGS).default('fr'),
      terms: z.literal(true),
    }),
    req.body,
    res,
  );
  if (!b) return;
  const problem = passwordProblem(b.password);
  if (problem) return res.status(400).json({ error: problem });
  const exists = await db.get('SELECT 1 FROM users WHERE email = ?', b.email);
  if (exists) return res.status(409).json({ error: 'email_taken' });
  const id = crypto.randomUUID();
  await db.run(
    'INSERT INTO users (id, email, name, password_hash, lang, terms_accepted_at) VALUES (?, ?, ?, ?, ?, now())',
    id,
    b.email,
    b.name,
    await hashPassword(b.password),
    b.lang,
  );
  // Invité par un membre ? Il est prévenu, et la demande d'ami attend le nouveau membre
  await (await import('./social.ts')).linkInvitesForNewMember(id, b.email, b.name);
  // E-mail de confirmation : un échec d'envoi n'empêche pas l'inscription (renvoi possible depuis le profil)
  await sendVerification(id).catch((e) => console.error('[verify-email]', (e as Error).message));
  res.status(201).json({ ok: true });
});

/** Lien reçu par e-mail : confirme l'adresse puis renvoie vers le site (ou l'app via lien universel). */
accountRouter.get('/account/verify-email', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const row = token
    ? await db.get<{ user_id: string; expires_at: string }>('SELECT user_id, expires_at FROM email_verifications WHERE token_hash = ?', tokenHash(token))
    : undefined;
  if (!row || new Date(row.expires_at).getTime() < Date.now()) return res.redirect(302, '/profil?email=expire');
  await db.run('UPDATE users SET email_verified = COALESCE(email_verified, now()) WHERE id = ?', row.user_id);
  await db.run('DELETE FROM email_verifications WHERE user_id = ?', row.user_id);
  res.redirect(302, '/profil?email=confirme');
});

/** Renvoyer l'e-mail de confirmation depuis le profil (3 fois par heure au plus). */
accountRouter.post('/account/resend-verification', requireUser, userRateLimit('verify-resend', 3, 3600_000), async (req, res) => {
  await sendVerification(req.user!.id);
  res.json({ ok: true });
});

interface MeRow {
  id: string;
  email: string;
  email_verified: string | null;
  name: string | null;
  image: string | null;
  handicap_index: number | null;
  lang: string;
  role: string;
  password_hash: string | null;
  created_at: string;
}

export async function meOf(id: string) {
  const u = await db.get<MeRow>('SELECT * FROM users WHERE id = ?', id);
  if (!u) return null;
  const providers = (await db.all<{ provider: string }>('SELECT provider FROM accounts WHERE user_id = ?', id)).map((r) => r.provider);
  return {
    id: u.id,
    email: u.email,
    emailVerified: !!u.email_verified,
    name: u.name,
    image: u.image,
    handicapIndex: u.handicap_index,
    lang: u.lang,
    role: u.role,
    hasPassword: !!u.password_hash,
    providers,
    createdAt: u.created_at,
  };
}

accountRouter.get('/me', async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ user: req.user ? await meOf(req.user.id) : null });
});

accountRouter.patch('/me', requireUser, async (req, res) => {
  const b = parse(
    z.object({
      name: z.string().trim().min(1).max(60).refine(clean, { message: 'inappropriate' }).optional(),
      handicapIndex: z.number().min(-10).max(54).nullable().optional(),
      lang: z.enum(LANGS).optional(),
    }),
    req.body,
    res,
  );
  if (!b) return;
  if (b.name !== undefined) await db.run('UPDATE users SET name = ? WHERE id = ?', b.name, req.user!.id);
  if (b.handicapIndex !== undefined) await db.run('UPDATE users SET handicap_index = ? WHERE id = ?', b.handicapIndex, req.user!.id);
  if (b.lang !== undefined) await db.run('UPDATE users SET lang = ? WHERE id = ?', b.lang, req.user!.id);
  res.json({ user: await meOf(req.user!.id) });
});

/** Photo de profil : image compressée côté navigateur (≤ 200 Ko), type vérifié sur les octets. */
accountRouter.post('/me/avatar', requireUser, userRateLimit('avatar', 20, 3600_000), async (req, res) => {
  const b = parse(z.object({ dataUrl: z.string().max(300_000).nullable() }), req.body, res);
  if (!b) return;
  if (b.dataUrl === null) {
    await db.run('UPDATE users SET image = NULL WHERE id = ?', req.user!.id);
    return res.json({ user: await meOf(req.user!.id) });
  }
  const img = decodeImageDataUrl(b.dataUrl, 200_000);
  if ('error' in img) return res.status(400).json({ error: img.error });
  await db.run('UPDATE users SET image = ? WHERE id = ?', img.dataUrl, req.user!.id);
  res.json({ user: await meOf(req.user!.id) });
});

/** Changement de mot de passe : mot de passe actuel exigé, sauf juste après une connexion par lien magique. */
accountRouter.post('/me/password', requireUser, userRateLimit('password', 10, 3600_000), async (req, res) => {
  const b = parse(z.object({ current: z.string().max(200).optional(), next: z.string().max(200) }), req.body, res);
  if (!b) return;
  const problem = passwordProblem(b.next);
  if (problem) return res.status(400).json({ error: problem });
  const u = await db.get<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = ?', req.user!.id);
  const recentMagic = req.user!.method === 'email' && Date.now() - req.user!.authAt < 15 * 60_000;
  if (u?.password_hash && !recentMagic && !(await verifyPassword(b.current ?? '', u.password_hash))) return res.status(403).json({ error: 'wrong_password' });
  // Changer de mot de passe déconnecte les autres appareils
  await db.run('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?', await hashPassword(b.next), req.user!.id);
  res.json({ ok: true, reauth: true });
});

/** Déconnexion de tous les appareils : invalide toutes les sessions existantes. */
accountRouter.post('/me/logout-all', requireUser, async (req, res) => {
  await db.run('UPDATE users SET session_version = session_version + 1 WHERE id = ?', req.user!.id);
  res.json({ ok: true });
});

/** App iOS : lien d'export temporaire (5 min), ouvert dans Safari intégré pour enregistrer ou partager le fichier. */
accountRouter.post('/me/export-link', requireUser, userRateLimit('export-link', 10, 3600_000), async (req, res) => {
  const sv = (await db.get<{ session_version: number }>('SELECT session_version FROM users WHERE id = ?', req.user!.id))?.session_version ?? 0;
  const t = await signExportToken(req.user!.id, sv);
  res.set('Cache-Control', 'no-store').json({ url: `${req.protocol}://${req.get('host')}/api/me/export?t=${encodeURIComponent(t)}` });
});

/** Export RGPD : toutes les données du compte en JSON (session du site, ou lien temporaire de l'app). */
accountRouter.get('/me/export', userRateLimit('export', 5, 3600_000), async (req, res) => {
  const id = req.user?.id ?? (typeof req.query.t === 'string' ? await verifyExportToken(req.query.t) : null);
  if (!id) return res.status(401).json({ error: 'auth_required' });
  res.set('Cache-Control', 'no-store');
  const data = {
    exported_at: new Date().toISOString(),
    account: await meOf(id),
    linked_accounts: await db.all('SELECT provider, type FROM accounts WHERE user_id = ?', id),
    friendships: await db.all('SELECT * FROM friendships WHERE user_a = ? OR user_b = ?', id, id),
    outings_organized: await db.all('SELECT * FROM outings WHERE organizer_id = ?', id),
    outing_responses: await db.all('SELECT outing_id, response, updated_at FROM outing_guests WHERE user_id = ?', id),
    notifications: await db.all('SELECT type, payload, created_at, read_at FROM notifications WHERE user_id = ?', id),
    blocked_players: await db.all('SELECT blocked_id, created_at FROM user_blocks WHERE blocker_id = ?', id),
    reports_sent: await db.all('SELECT kind, target_id, reason, details, created_at FROM reports WHERE reporter_id = ?', id),
    contact_messages: await db.all('SELECT topic, message, created_at FROM contact_messages WHERE user_id = ?', id),
    favorites: await db.all('SELECT golf_id, name, added_at FROM user_favorites WHERE user_id = ? AND (removed_at IS NULL OR added_at > removed_at)', id),
    push_devices: await db.all('SELECT platform, lang, created_at FROM push_devices WHERE user_id = ?', id),
    booking_clicks: await db.all(
      'SELECT golf_name, channel, play_date, time_from, players, estimated_price, currency, status, created_at FROM booking_events WHERE user_id = ?',
      id,
    ),
  };
  res.setHeader('Content-Disposition', `attachment; filename="golfissa-export-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(data);
});

/** Suppression définitive du compte. */
accountRouter.delete('/me', requireUser, async (req, res) => {
  const b = parse(z.object({ confirmEmail: z.string().trim().toLowerCase() }), req.body, res);
  if (!b) return;
  // Confirmation : l'e-mail du compte (ou « DELETE » pour un compte Apple sans e-mail)
  const expected = req.user!.email ? req.user!.email.toLowerCase() : 'delete';
  if (b.confirmEmail !== expected) return res.status(400).json({ error: 'confirm_mismatch' });
  // Compte créé avec Apple : accès révoqué chez Apple avant suppression (si la clé est configurée)
  await revokeAppleFor(req.user!.id);
  // Messages envoyés depuis le compte (ils contiennent l'e-mail) : effacés avec lui
  await db.run('DELETE FROM contact_messages WHERE user_id = ?', req.user!.id);
  // Historique des clics « Réserver » : effacé lui aussi (la politique promet un effacement complet)
  await db.run('DELETE FROM booking_events WHERE user_id = ?', req.user!.id);
  await db.run('DELETE FROM users WHERE id = ?', req.user!.id);
  for (const name of ['authjs.session-token', '__Secure-authjs.session-token']) res.clearCookie(name, { path: '/' });
  res.json({ ok: true });
});

/** Boîte d'envoi de développement (jamais en production). */
accountRouter.get('/dev/outbox', async (_req, res) => {
  if (config.isProd) return res.status(404).json({ error: 'not_found' });
  res.json(await db.all('SELECT id, to_email AS "to", subject, url, created_at AS "createdAt" FROM dev_outbox ORDER BY id DESC LIMIT 20'));
});

// ───────────── Favoris synchronisés (app iOS + site) ─────────────

const favItem = z.object({
  id: z.string().min(1).max(80),
  name: z.string().trim().max(160),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  holes: z.number().int().min(0).max(200).nullable().default(null),
  photo: z.string().max(2000).nullable().default(null),
  isDemo: z.boolean().default(false),
  addedAt: z.string().datetime(),
});

interface FavRow {
  golf_id: string;
  name: string;
  lat: number;
  lon: number;
  holes: number | null;
  photo: string | null;
  is_demo: boolean;
  added_at: string | Date;
  removed_at: string | Date | null;
}
const ms = (d: string | Date | null | undefined) => (d == null ? -Infinity : new Date(d).getTime());

/**
 * Fusion des favoris de cet appareil avec ceux du compte : pour chaque golf, la dernière action (ajout ou retrait,
 * d'où qu'elle vienne) l'emporte. Renvoie la liste à jour, identique sur tous les appareils.
 */
accountRouter.post('/me/favorites/sync', requireUser, userRateLimit('favorites', 600, 3600_000), async (req, res) => {
  const b = parse(
    z.object({
      items: z.array(favItem).max(500).default([]),
      removed: z.array(z.object({ id: z.string().min(1).max(80), at: z.string().datetime() })).max(500).default([]),
    }),
    req.body,
    res,
  );
  if (!b) return;
  const uid = req.user!.id;
  const now = Date.now();
  // Horloge de l'appareil jamais dans le futur
  const clamp = (iso: string) => Math.min(new Date(iso).getTime(), now);
  const rows = await db.all<FavRow>('SELECT * FROM user_favorites WHERE user_id = ?', uid);
  const server = new Map(rows.map((r) => [r.golf_id, r]));
  const removedAt = new Map(b.removed.map((r) => [r.id, clamp(r.at)]));
  const local = new Map(b.items.map((i) => [i.id, i]));
  for (const id of new Set([...local.keys(), ...removedAt.keys()])) {
    const s = server.get(id);
    const l = local.get(id);
    const lastAdd = Math.max(ms(s?.added_at), l ? clamp(l.addedAt) : -Infinity);
    const lastRemove = Math.max(ms(s?.removed_at), removedAt.get(id) ?? -Infinity);
    if (!Number.isFinite(lastAdd)) continue; // retrait d'un golf jamais enregistré : rien à garder
    if (s && ms(s.added_at) === lastAdd && ms(s.removed_at) === lastRemove) continue; // inchangé
    const snap = l ?? { name: s!.name, lat: s!.lat, lon: s!.lon, holes: s!.holes, photo: s!.photo, isDemo: s!.is_demo };
    await db.run(
      `INSERT INTO user_favorites (user_id, golf_id, name, lat, lon, holes, photo, is_demo, added_at, removed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, golf_id) DO UPDATE SET name = excluded.name, lat = excluded.lat, lon = excluded.lon, holes = excluded.holes,
         photo = excluded.photo, is_demo = excluded.is_demo, added_at = excluded.added_at, removed_at = excluded.removed_at`,
      uid,
      id,
      snap.name,
      snap.lat,
      snap.lon,
      snap.holes,
      snap.photo,
      snap.isDemo,
      new Date(lastAdd).toISOString(),
      Number.isFinite(lastRemove) ? new Date(lastRemove).toISOString() : null,
    );
  }
  const active = await db.all<FavRow>(
    'SELECT * FROM user_favorites WHERE user_id = ? AND (removed_at IS NULL OR added_at > removed_at) ORDER BY added_at DESC',
    uid,
  );
  res.set('Cache-Control', 'no-store').json({
    favorites: active.map((r) => ({
      id: r.golf_id,
      name: r.name,
      lat: r.lat,
      lon: r.lon,
      holes: r.holes,
      photo: r.photo,
      isDemo: r.is_demo,
      addedAt: new Date(r.added_at).toISOString(),
    })),
  });
});
