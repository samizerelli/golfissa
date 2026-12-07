/**
 * Notifications push vers les apps mobiles :
 * - iOS : Apple Push Notification service (APNs HTTP/2, clé .p8 : APNS_KEY_ID, APPLE_TEAM_ID, APNS_PRIVATE_KEY).
 * - Android : Firebase Cloud Messaging (API HTTP v1, compte de service JSON : FCM_SERVICE_ACCOUNT).
 *
 * - Sans clé configurée pour une plateforme, rien n'est envoyé sur celle-ci : les notifications restent dans l'app.
 * - Envoyées pour les parties (invitation, réponse, annulation, rappel la veille) et les amis (demande, acceptation).
 * - Texte dans la langue de l'appareil ; contenu limité au nécessaire (pas d'e-mail, pas de message libre).
 * - Un appareil refusé définitivement par Apple (410/BadDeviceToken) ou Firebase (UNREGISTERED) est retiré de la base.
 */
import crypto from 'node:crypto';
import http2 from 'node:http2';
import { config, type FcmConfig } from '../config.ts';
import { db } from '../db/index.ts';

export const PUSH_TYPES = ['outing_invite', 'outing_response', 'outing_cancelled', 'outing_reminder', 'friend_request', 'friend_accepted', 'friend_joined'] as const;
type PushType = (typeof PUSH_TYPES)[number];
/** Types réservés aux comptes administrateurs (jamais envoyables via `pushToUser`). */
export const ADMIN_PUSH_TYPES = ['admin_new_install'] as const;
export type AdminPushType = (typeof ADMIN_PUSH_TYPES)[number];
type Lang = 'fr' | 'en' | 'es' | 'de' | 'nl';
const normLang = (lang: string): Lang =>
  lang === 'en' || lang === 'es' || lang === 'de' || lang === 'nl' ? lang : 'fr';

export const ANDROID_PUSH_CHANNEL_ID = 'golfissa_default';

export const apnsEnabled = () => !!(config.apns.keyId && config.apns.teamId && config.apns.privateKey);
export const fcmEnabled = () => !!(config.fcm?.projectId && config.fcm?.clientEmail && config.fcm?.privateKey);
export const pushEnabled = () => apnsEnabled() || fcmEnabled();

// ───────── Textes ─────────

const TEXTS: Record<Lang, Record<PushType, string> & { yes: string; maybe: string; no: string }> = {
  fr: {
    outing_invite: '{from} vous invite au {golf} le {date}',
    outing_response: '{from} a répondu « {response} » pour le {golf}',
    outing_cancelled: '{from} a annulé la partie au {golf}',
    outing_reminder: 'Demain : votre partie au {golf} à {time}',
    friend_request: '{name} vous demande en ami',
    friend_accepted: '{name} a accepté votre demande d’ami',
    friend_joined: '{name} a rejoint GolFissa grâce à votre invitation',
    yes: 'Partant',
    maybe: 'Peut-être',
    no: 'Absent',
  },
  en: {
    outing_invite: '{from} invites you to {golf} on {date}',
    outing_response: '{from} answered “{response}” for {golf}',
    outing_cancelled: '{from} cancelled the round at {golf}',
    outing_reminder: 'Tomorrow: your round at {golf} at {time}',
    friend_request: '{name} wants to be your friend',
    friend_accepted: '{name} accepted your friend request',
    friend_joined: '{name} joined GolFissa from your invitation',
    yes: 'I’m in',
    maybe: 'Maybe',
    no: 'Can’t make it',
  },
  es: {
    outing_invite: '{from} te invita a {golf} el {date}',
    outing_response: '{from} ha respondido «{response}» para {golf}',
    outing_cancelled: '{from} ha cancelado la partida en {golf}',
    outing_reminder: 'Mañana: tu partida en {golf} a las {time}',
    friend_request: '{name} quiere ser tu amigo',
    friend_accepted: '{name} ha aceptado tu solicitud de amistad',
    friend_joined: '{name} se ha unido a GolFissa gracias a tu invitación',
    yes: 'Me apunto',
    maybe: 'Quizás',
    no: 'No viene',
  },
  de: {
    outing_invite: '{from} lädt Sie am {date} nach {golf} ein',
    outing_response: '{from} hat mit „{response}“ für {golf} geantwortet',
    outing_cancelled: '{from} hat die Runde im {golf} abgesagt',
    outing_reminder: 'Morgen: Ihre Runde im {golf} um {time}',
    friend_request: '{name} möchte mit Ihnen befreundet sein',
    friend_accepted: '{name} hat Ihre Freundschaftsanfrage angenommen',
    friend_joined: '{name} ist GolFissa über Ihre Einladung beigetreten',
    yes: 'Bin dabei',
    maybe: 'Vielleicht',
    no: 'Kann nicht',
  },
  nl: {
    outing_invite: '{from} nodigt je uit voor {golf} op {date}',
    outing_response: '{from} antwoordde “{response}” voor {golf}',
    outing_cancelled: '{from} heeft de ronde op {golf} geannuleerd',
    outing_reminder: 'Morgen: jouw ronde op {golf} om {time}',
    friend_request: '{name} wil vrienden met je worden',
    friend_accepted: '{name} heeft je vriendschapsverzoek geaccepteerd',
    friend_joined: '{name} is lid geworden van GolFissa via jouw uitnodiging',
    yes: 'Ik doe mee',
    maybe: 'Misschien',
    no: 'Kan niet',
  },
};

const ADMIN_TEXTS: Record<Lang, Record<AdminPushType, string>> = {
  fr: {
    admin_new_install: '📲 Nouvelle installation · {device} · {location} · {time}',
  },
  en: {
    admin_new_install: '📲 New install · {device} · {location} · {time}',
  },
  es: {
    admin_new_install: '📲 Nueva instalación · {device} · {location} · {time}',
  },
  de: {
    admin_new_install: '📲 Neue Installation · {device} · {location} · {time}',
  },
  nl: {
    admin_new_install: '📲 Nieuwe installatie · {device} · {location} · {time}',
  },
};

export function adminPushText(type: AdminPushType, lang: string, p: Record<string, unknown>) {
  const l = normLang(lang);
  const locByLang = p[`location_${l}`];
  const vars: Record<string, string> = {
    device: String(p.device ?? 'App'),
    location: String(locByLang ?? p.location ?? ''),
    time: String(p.time ?? ''),
  };
  return ADMIN_TEXTS[l][type].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
}

const LOCALES: Record<Lang, string> = { fr: 'fr-FR', en: 'en-GB', es: 'es-ES', de: 'de-DE', nl: 'nl-NL' };

export function pushText(type: PushType, lang: string, p: Record<string, unknown>) {
  const l = normLang(lang);
  const T = TEXTS[l];
  const date =
    typeof p.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(p.date)
      ? new Date(`${p.date}T12:00:00Z`).toLocaleDateString(LOCALES[l], { day: 'numeric', month: 'long', timeZone: 'UTC' })
      : '';
  const response = p.response === 'yes' || p.response === 'maybe' || p.response === 'no' ? T[p.response] : '';
  const vars: Record<string, string> = { from: String(p.from ?? '—'), golf: String(p.golf ?? ''), date, response, time: String(p.timeFrom ?? ''), name: String(p.name ?? '—') };
  return T[type].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
}

// ───────── Envoi APNs (iOS) ─────────

let jwtCache: { token: string; at: number } | null = null;

/** Jeton du fournisseur (ES256), renouvelé toutes les 50 minutes comme le demande Apple (entre 20 et 60 min). */
function providerToken() {
  if (jwtCache && Date.now() - jwtCache.at < 50 * 60_000) return jwtCache.token;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'ES256', kid: config.apns.keyId })}.${b64({ iss: config.apns.teamId, iat })}`;
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key: config.apns.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  jwtCache = { token: `${unsigned}.${sig}`, at: Date.now() };
  return jwtCache.token;
}

interface ApnsResult {
  status: number;
  reason?: string;
}

function sendOneApns(session: http2.ClientHttp2Session, deviceToken: string, body: string): Promise<ApnsResult> {
  return new Promise((resolve) => {
    const req = session.request({
      ':method': 'POST',
      ':path': `/3/device/${deviceToken}`,
      authorization: `bearer ${providerToken()}`,
      'apns-topic': config.apns.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
    });
    let status = 0;
    let data = '';
    req.setTimeout(5000, () => req.close(http2.constants.NGHTTP2_CANCEL));
    req.on('response', (h) => (status = Number(h[':status'])));
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      let reason: string | undefined;
      try {
        reason = data ? (JSON.parse(data) as { reason?: string }).reason : undefined;
      } catch {
        /* réponse vide */
      }
      resolve({ status, reason });
    });
    req.on('error', () => resolve({ status: 0, reason: 'network' }));
    req.end(body);
  });
}

// ───────── Envoi FCM HTTP v1 (Android) ─────────

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
let fcmTokenCache: { key: string; token: string; expMs: number } | null = null;

export function _resetFcmTokenCache() {
  fcmTokenCache = null;
}

/** Assertion JWT RS256 signée avec la clé privée du compte de service Google → jeton OAuth2 mis en cache ~55 min. */
export async function getFcmAccessToken(fcm: FcmConfig): Promise<string> {
  const cacheKey = `${fcm.projectId}:${fcm.clientEmail}`;
  if (fcmTokenCache && fcmTokenCache.key === cacheKey && Date.now() < fcmTokenCache.expMs) {
    return fcmTokenCache.token;
  }
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: fcm.clientEmail,
    scope: FCM_SCOPE,
    aud: fcm.tokenUri,
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), fcm.privateKey).toString('base64url');
  const assertion = `${unsigned}.${sig}`;

  const res = await fetch(fcm.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    const txt = (await res.text().catch(() => '')).slice(0, 160);
    throw new Error(`FCM OAuth ${res.status} ${txt}`.trim());
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error('FCM OAuth: access_token manquant');
  const ttlSec = Math.max(60, Number(data.expires_in ?? 3600) - 300);
  fcmTokenCache = { key: cacheKey, token: data.access_token, expMs: Date.now() + ttlSec * 1000 };
  return data.access_token;
}

interface PushMessage {
  title: string;
  body: string;
  panel?: string;
}

interface FcmResult {
  ok: boolean;
  status: number;
  reason?: string;
  permanent: boolean;
}

async function sendOneFcm(fcm: FcmConfig, accessToken: string, deviceToken: string, msg: PushMessage): Promise<FcmResult> {
  try {
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcm.projectId)}/messages:send`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token: deviceToken,
          notification: { title: msg.title, body: msg.body },
          data: msg.panel ? { panel: msg.panel } : {},
          android: {
            priority: 'high',
            notification: {
              channel_id: ANDROID_PUSH_CHANNEL_ID,
              sound: 'default',
            },
          },
        },
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) return { ok: true, status: res.status, permanent: false };

    let errCode = '';
    let errMessage = '';
    try {
      const parsed = (await res.json()) as {
        error?: { status?: string; message?: string; details?: { errorCode?: string }[] };
      };
      errMessage = parsed.error?.message ?? '';
      const fcmDetail = parsed.error?.details?.find((d) => typeof d.errorCode === 'string')?.errorCode;
      errCode = fcmDetail || parsed.error?.status || '';
    } catch {
      /* réponse non JSON */
    }
    const permanent =
      res.status === 404 ||
      errCode === 'UNREGISTERED' ||
      errCode === 'SENDER_ID_MISMATCH' ||
      (res.status === 400 && /registration token|not a valid fcm/i.test(errMessage));
    return { ok: false, status: res.status, reason: errCode || errMessage.slice(0, 80) || undefined, permanent };
  } catch {
    return { ok: false, status: 0, reason: 'network', permanent: false };
  }
}

// ───────── Envoi multi-plateformes ─────────

export interface PushReport {
  devices: number;
  sent: number;
  errors: string[];
}

/** Envoi à tous les appareils (iOS APNs + Android FCM) d'un utilisateur ; les jetons morts sont oubliés. */
async function sendToUser(userId: string, messageFor: (lang: string) => PushMessage): Promise<PushReport> {
  const devices = await db.all<{ token: string; platform: string; lang: string }>('SELECT token, platform, lang FROM push_devices WHERE user_id = ?', userId);
  const report: PushReport = { devices: devices.length, sent: 0, errors: [] };
  if (!devices.length) return report;

  const iosDevices = devices.filter((d) => d.platform !== 'android');
  const androidDevices = devices.filter((d) => d.platform === 'android');

  if (iosDevices.length) {
    if (!apnsEnabled()) {
      report.errors.push('APNs non configuré');
    } else {
      const host = config.apns.production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
      const session = http2.connect(host);
      session.on('error', () => undefined);
      try {
        await Promise.all(
          iosDevices.map(async (d) => {
            const m = messageFor(d.lang);
            const payload = JSON.stringify({
              aps: { alert: { title: m.title, body: m.body }, sound: 'default' },
              ...(m.panel ? { panel: m.panel } : {}),
            });
            const r = await sendOneApns(session, d.token, payload);
            if (r.status === 200) report.sent++;
            else report.errors.push(`APNs ${r.status} ${r.reason ?? ''}`.trim());
            if (r.status === 410 || (r.status === 400 && (r.reason === 'BadDeviceToken' || r.reason === 'DeviceTokenNotForTopic'))) {
              await db.run('DELETE FROM push_devices WHERE token = ?', d.token);
            }
          }),
        );
      } finally {
        session.close();
      }
    }
  }

  if (androidDevices.length) {
    const fcm = config.fcm;
    if (!fcm || !fcmEnabled()) {
      report.errors.push('FCM non configuré');
    } else {
      try {
        const accessToken = await getFcmAccessToken(fcm);
        await Promise.all(
          androidDevices.map(async (d) => {
            const r = await sendOneFcm(fcm, accessToken, d.token, messageFor(d.lang));
            if (r.ok) report.sent++;
            else report.errors.push(`FCM ${r.status} ${r.reason ?? ''}`.trim());
            if (r.permanent) {
              await db.run('DELETE FROM push_devices WHERE token = ?', d.token);
            }
          }),
        );
      } catch (e) {
        report.errors.push((e as Error).message);
      }
    }
  }

  return report;
}

/** Envoie une notification à tous les appareils d'un utilisateur. Ne lève jamais d'erreur. */
export async function pushToUser(userId: string, type: string, payload: Record<string, unknown>) {
  if (!pushEnabled() || !(PUSH_TYPES as readonly string[]).includes(type)) return;
  try {
    const panel = type.startsWith('friend_') ? 'friends' : 'outings';
    const r = await sendToUser(userId, (lang) => ({
      title: 'GolFissa',
      body: pushText(type as PushType, lang, payload),
      panel,
    }));
    for (const e of r.errors) console.warn('[push]', e);
  } catch (e) {
    console.warn('[push]', (e as Error).message);
  }
}

/** Liste les identifiants des comptes ayant le rôle administrateur. */
export async function listAdminUserIds(): Promise<string[]> {
  const rows = await db.all<{ id: string }>("SELECT id FROM users WHERE role = 'admin'");
  return rows.map((r) => r.id);
}

/**
 * Envoie une notification push réservée exclusivement aux appareils des comptes administrateurs (`role = 'admin'`).
 * Ne cible jamais les utilisateurs ordinaires et ne lève jamais d'erreur.
 */
export async function pushToAdmins(
  type: AdminPushType,
  payload: Record<string, unknown>,
): Promise<PushReport & { admins: number }> {
  const total: PushReport & { admins: number } = { admins: 0, devices: 0, sent: 0, errors: [] };
  if (!(ADMIN_PUSH_TYPES as readonly string[]).includes(type)) return total;
  try {
    const adminIds = await listAdminUserIds();
    total.admins = adminIds.length;
    if (!adminIds.length || !pushEnabled()) return total;
    const reports = await Promise.all(
      adminIds.map((userId) =>
        sendToUser(userId, (lang) => ({
          title: 'GolFissa',
          body: adminPushText(type, lang, payload),
        })),
      ),
    );
    for (const r of reports) {
      total.devices += r.devices;
      total.sent += r.sent;
      total.errors.push(...r.errors);
    }
    for (const e of total.errors) console.warn('[push:admin]', e);
  } catch (e) {
    console.warn('[push:admin]', (e as Error).message);
    total.errors.push((e as Error).message);
  }
  return total;
}

/** Administration : notification de test, avec le compte rendu APNs / FCM (vérifie les clés et les appareils). */
export async function pushTest(userId: string): Promise<PushReport & { configured: boolean; apns: boolean; fcm: boolean }> {
  const apns = apnsEnabled();
  const fcm = fcmEnabled();
  if (!apns && !fcm) {
    console.warn('[push] test : aucune clé APNs ni FCM configurée');
    return { configured: false, apns, fcm, devices: 0, sent: 0, errors: [] };
  }
  try {
    const r = await sendToUser(userId, () => ({
      title: 'GolFissa',
      body: 'Notification de test ✅ Tout fonctionne.',
    }));
    console.log('[push] test', userId.slice(0, 8), JSON.stringify(r), { apns, fcm, apnsEnv: config.apns.production ? 'production' : 'sandbox' });
    return { configured: true, apns, fcm, ...r };
  } catch (e) {
    console.warn('[push] test', userId.slice(0, 8), (e as Error).message);
    return { configured: true, apns, fcm, devices: 0, sent: 0, errors: [(e as Error).message] };
  }
}
