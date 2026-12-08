import { Router } from 'express';
import { z } from 'zod';
import { requireUser } from '../auth/session.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { parse, userRateLimit } from '../lib/http-helpers.ts';

/**
 * Appareils mobiles (iOS APNs & Android FCM) qui reçoivent les notifications push.
 * L'app enregistre son jeton après autorisation, et le retire à la déconnexion.
 * Un jeton n'appartient qu'à un seul compte.
 */
export const pushRouter = Router();

const APNS_TOKEN_RE = /^[0-9a-f]{64,200}$/i;
// Jeton FCM Android : sensible à la casse, contient souvent « : », « - », « _ » (~140 à 250 caractères)
const FCM_TOKEN_RE = /^[A-Za-z0-9:._-]{64,4096}$/;

const Device = z
  .object({
    token: z.string().min(64).max(4096),
    platform: z.enum(['ios', 'android']).default('ios'),
    lang: z.enum(['fr', 'en', 'es', 'de', 'nl']).default('fr'),
  })
  .superRefine((val, ctx) => {
    const ok = val.platform === 'android' ? FCM_TOKEN_RE.test(val.token) : APNS_TOKEN_RE.test(val.token);
    if (!ok) {
      ctx.addIssue({ code: 'custom', path: ['token'], message: `invalid_${val.platform}_token` });
    }
  });

pushRouter.post('/push/devices', requireUser, userRateLimit('push-register', 20, 3600_000), async (req, res) => {
  const b = parse(Device, req.body, res);
  if (!b) {
    console.warn('[push] enregistrement refusé : jeton invalide', typeof req.body?.token, String(req.body?.token ?? '').length, req.body?.platform ?? 'ios');
    return;
  }
  const normalizedToken = b.platform === 'ios' ? b.token.toLowerCase() : b.token;
  console.log('[push] appareil enregistré', b.platform, req.user!.id.slice(0, 8), normalizedToken.length);
  await db.run(
    `INSERT INTO push_devices (token, user_id, platform, lang) VALUES (?, ?, ?, ?)
     ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform, lang = excluded.lang, updated_at = now()`,
    normalizedToken,
    req.user!.id,
    b.platform,
    b.lang,
  );
  res.status(201).json({ ok: true });
});

// Compte rendu de l'app quand l'enregistrement échoue sur l'appareil (visible dans les journaux du serveur)
const Diag = z.object({ stage: z.string().max(40), detail: z.string().max(300).default('') });
pushRouter.post('/push/diag', requireUser, userRateLimit('push-diag', 30, 3600_000), (req, res) => {
  const b = parse(Diag, req.body, res);
  if (!b) return;
  console.log('[push] app :', req.user!.id.slice(0, 8), b.stage, b.detail);
  res.json({ ok: true });
});

pushRouter.delete('/push/devices/:token', requireUser, async (req, res) => {
  const raw = String(req.params.token ?? '');
  await db.run('DELETE FROM push_devices WHERE (token = ? OR token = ?) AND user_id = ?', raw, raw.toLowerCase(), req.user!.id);
  res.json({ ok: true });
});

/**
 * Universal Links : les liens https://www.golfissa.com/invitation/… et /golf/… ouvrent l'app si elle est installée.
 * Fichier publié seulement quand APPLE_TEAM_ID est configuré.
 */
export function appleAppSiteAssociation(_req: import('express').Request, res: import('express').Response) {
  if (!config.apns.teamId) return res.status(404).json({ error: 'not_found' });
  res.set('Cache-Control', 'public, max-age=3600').type('application/json').json({
    applinks: {
      details: [
        {
          appIDs: [`${config.apns.teamId}.${config.apns.bundleId}`],
          components: [
            { '/': '/invitation/*' },
            { '/': '/golf/*' },
            { '/': '/golfs/*' },
            { '/': '/rejoindre/*' },
            // Retour OAuth Google et lien de connexion e-mail dans l'app iOS (sans intercepter /connexion?mobile_google=…)
            { '/': '/connexion', '?': { mobile_done: '?*' } },
            { '/': '/connexion', '?': { mobile_magic: '?*' } },
          ],
        },
      ],
    },
  });
}
