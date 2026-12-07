import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.AUTH_GOOGLE_ID ??= 'test-google-client-id';
process.env.AUTH_GOOGLE_SECRET ??= 'test-google-client-secret';

const { createApp } = await import('../app.ts');
const { config, parseFcmServiceAccount } = await import('../config.ts');
const { db } = await import('../db/index.ts');
const { _resetFcmTokenCache, fcmEnabled, pushTest, pushToUser } = await import('../services/push.ts');

let root = '';
let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base = `${root}/api`;
});
after(() => server.close());

const ANDROID_ORIGIN = 'https://localhost';
const json = { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' };

test('Android CORS & CSRF : https://localhost autorisé en production, site tiers refusé', async () => {
  const pre = await fetch(`${base}/mobile/login`, {
    method: 'OPTIONS',
    headers: { Origin: ANDROID_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ANDROID_ORIGIN);

  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const reg = await fetch(`${base}/account/register`, {
      method: 'POST',
      headers: { ...json, Origin: ANDROID_ORIGIN },
      body: JSON.stringify({ email: 'android-cors@example.com', password: 'Birdie2026', name: 'Alex', lang: 'fr', terms: true }),
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.headers.get('access-control-allow-origin'), ANDROID_ORIGIN);

    const login = await fetch(`${base}/mobile/login`, {
      method: 'POST',
      headers: { ...json, Origin: ANDROID_ORIGIN },
      body: JSON.stringify({ email: 'android-cors@example.com', password: 'Birdie2026' }),
    });
    assert.equal(login.status, 200);

    const evil = await fetch(`${base}/account/register`, {
      method: 'POST',
      headers: { ...json, Origin: 'https://evil.example' },
      body: JSON.stringify({ email: 'evil-android@example.com', password: 'Birdie2026', name: 'Bad', lang: 'fr', terms: true }),
    });
    assert.equal(evil.status, 403);
  } finally {
    process.env.NODE_ENV = env;
  }
});

test('push Android : validation du jeton FCM sensible à la casse, enregistrement et suppression', async () => {
  await fetch(`${base}/account/register`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email: 'fcm-user@example.com', password: 'Birdie2026', name: 'Nora', lang: 'en', terms: true }),
  });
  const { token } = (await (
    await fetch(`${base}/mobile/login`, {
      method: 'POST',
      headers: { ...json, Origin: ANDROID_ORIGIN },
      body: JSON.stringify({ email: 'fcm-user@example.com', password: 'Birdie2026' }),
    })
  ).json()) as { token: string };
  const auth = { ...json, Origin: ANDROID_ORIGIN, Authorization: `Bearer ${token}` };

  const fcmToken = 'cX9AbC_123-Def:APA91bF0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-9876543210';

  // Un jeton FCM (non hexadécimal) doit être refusé sur iOS
  const wrongPlat = await fetch(`${base}/push/devices`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ token: fcmToken, platform: 'ios', lang: 'en' }),
  });
  assert.equal(wrongPlat.status, 400);

  // Jeton trop court refusé sur Android
  const shortTok = await fetch(`${base}/push/devices`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ token: 'short:token', platform: 'android', lang: 'en' }),
  });
  assert.equal(shortTok.status, 400);

  // Enregistrement valide sur Android : la casse exacte et la plateforme sont conservées
  const ok = await fetch(`${base}/push/devices`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ token: fcmToken, platform: 'android', lang: 'en' }),
  });
  assert.equal(ok.status, 201);
  const row = await db.get<{ token: string; platform: string; lang: string }>('SELECT token, platform, lang FROM push_devices WHERE token = ?', fcmToken);
  assert.deepEqual(row, { token: fcmToken, platform: 'android', lang: 'en' });

  // Suppression par URL encodée (le jeton contient « : »)
  const del = await fetch(`${base}/push/devices/${encodeURIComponent(fcmToken)}`, { method: 'DELETE', headers: auth });
  assert.equal(del.status, 200);
  assert.equal(await db.get('SELECT 1 FROM push_devices WHERE token = ?', fcmToken), undefined);
});

test('FCM service account : parsing JSON brut, base64 et entrées invalides', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const rawJson = JSON.stringify({
    project_id: 'golfissa-android',
    client_email: 'fcm@golfissa-android.iam.gserviceaccount.com',
    private_key: pem,
  });

  const parsedRaw = parseFcmServiceAccount(rawJson);
  assert.equal(parsedRaw?.projectId, 'golfissa-android');
  assert.equal(parsedRaw?.clientEmail, 'fcm@golfissa-android.iam.gserviceaccount.com');
  assert.equal(parsedRaw?.tokenUri, 'https://oauth2.googleapis.com/token');
  assert.ok(parsedRaw?.privateKey.includes('BEGIN PRIVATE KEY'));

  const parsedB64 = parseFcmServiceAccount(Buffer.from(rawJson, 'utf8').toString('base64'));
  assert.equal(parsedB64?.projectId, 'golfissa-android');

  assert.equal(parseFcmServiceAccount(''), null);
  assert.equal(parseFcmServiceAccount('{invalid'), null);
  assert.equal(parseFcmServiceAccount(JSON.stringify({ project_id: 'only-id' })), null);
});

test('FCM HTTP v1 : signature RS256 vérifiée, cache OAuth2, envoi et nettoyage des jetons UNREGISTERED', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const userId = 'u-fcm-delivery';
  await db.run('INSERT INTO users (id, email, name) VALUES (?, ?, ?)', userId, 'fcm-deliv@example.com', 'Sam');
  const goodToken = 'GoodFcmToken_001:APA91bF0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const deadToken = 'DeadFcmToken_002:APA91bF0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  await db.run('INSERT INTO push_devices (token, user_id, platform, lang) VALUES (?, ?, ?, ?)', goodToken, userId, 'android', 'en');
  await db.run('INSERT INTO push_devices (token, user_id, platform, lang) VALUES (?, ?, ?, ?)', deadToken, userId, 'android', 'fr');

  const prevFcm = config.fcm;
  const origFetch = globalThis.fetch;
  let oauthCalls = 0;
  const sentPayloads: { token: string; body: string; panel?: string; channelId?: string }[] = [];

  config.fcm = {
    projectId: 'golfissa-test',
    clientEmail: 'fcm-bot@golfissa-test.iam.gserviceaccount.com',
    privateKey: pem,
    tokenUri: 'https://oauth2.googleapis.com/token',
  };
  _resetFcmTokenCache();

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      oauthCalls++;
      const params = new URLSearchParams(String(init?.body ?? ''));
      assert.equal(params.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      const assertion = params.get('assertion') ?? '';
      const [h, p, sig] = assertion.split('.');
      assert.ok(h && p && sig, 'JWT complet attendu');
      const verified = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(sig, 'base64url'));
      assert.equal(verified, true, 'signature RS256 valide');
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as { iss: string; scope: string; aud: string };
      assert.equal(claims.iss, 'fcm-bot@golfissa-test.iam.gserviceaccount.com');
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
      return new Response(JSON.stringify({ access_token: 'mock-fcm-access-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === 'https://fcm.googleapis.com/v1/projects/golfissa-test/messages:send') {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('authorization'), 'Bearer mock-fcm-access-token');
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        message: {
          token: string;
          notification: { title: string; body: string };
          data?: { panel?: string };
          android?: { notification?: { channel_id?: string } };
        };
      };
      sentPayloads.push({
        token: parsed.message.token,
        body: parsed.message.notification.body,
        panel: parsed.message.data?.panel,
        channelId: parsed.message.android?.notification?.channel_id,
      });
      if (parsed.message.token === deadToken) {
        return new Response(
          JSON.stringify({
            error: {
              code: 404,
              status: 'NOT_FOUND',
              message: 'Requested entity was not found.',
              details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }],
            },
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ name: 'projects/golfissa-test/messages/msg-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    assert.equal(fcmEnabled(), true);
    await pushToUser(userId, 'outing_invite', { from: 'Léa', golf: 'La Cala', date: '2026-10-23' });

    assert.equal(oauthCalls, 1);
    assert.equal(sentPayloads.length, 2);
    const enMsg = sentPayloads.find((p) => p.token === goodToken);
    assert.equal(enMsg?.body, 'Léa invites you to La Cala on 23 October');
    assert.equal(enMsg?.panel, 'outings');
    assert.equal(enMsg?.channelId, 'golfissa_default');

    // Le jeton UNREGISTERED a été automatiquement retiré de la base, le bon reste présent
    assert.ok(await db.get('SELECT 1 FROM push_devices WHERE token = ?', goodToken));
    assert.equal(await db.get('SELECT 1 FROM push_devices WHERE token = ?', deadToken), undefined);

    // Un second envoi (pushTest) réutilise le jeton OAuth2 mis en cache (toujours 1 seul appel OAuth)
    const report = await pushTest(userId);
    assert.equal(oauthCalls, 1, 'jeton OAuth2 mis en cache');
    assert.equal(report.configured, true);
    assert.equal(report.fcm, true);
    assert.equal(report.devices, 1);
    assert.equal(report.sent, 1);
    assert.deepEqual(report.errors, []);
  } finally {
    globalThis.fetch = origFetch;
    config.fcm = prevFcm;
    _resetFcmTokenCache();
  }
});

test('Migration 25 : bookings et analytics acceptent la plateforme android', async () => {
  const bk = await fetch(`${base}/bookings/attempt`, {
    method: 'POST',
    headers: { ...json, Origin: ANDROID_ORIGIN },
    body: JSON.stringify({
      golfId: 'demo-test-1',
      golfName: 'Golf Android Test',
      channel: 'club_online',
      platform: 'android',
      sessionId: 'android-session-01',
    }),
  });
  assert.equal(bk.status, 201);

  const an = await fetch(`${base}/t`, {
    method: 'POST',
    headers: { ...json, Origin: ANDROID_ORIGIN },
    body: JSON.stringify({
      installId: 'android-inst-001',
      sessionId: 'android-sess-001',
      platform: 'android',
      appVersion: '1.0.0',
      events: [{ type: 'session_start', path: '/' }],
    }),
  });
  assert.equal(an.status, 204);
  const inst = await db.get<{ platform: string }>('SELECT platform FROM analytics_installs WHERE install_id = ?', 'android-inst-001');
  assert.equal(inst?.platform, 'android');
});

test('OAuth Google mobile : ticket court, cookie anti-CSRF, échange unique et secret obligatoire', async () => {
  const userId = 'u-android-google';
  await db.run('INSERT INTO users (id, email, name) VALUES (?, ?, ?)', userId, 'android-google@example.com', 'Léo');

  const startRes = await fetch(`${base}/mobile/oauth/start`, {
    method: 'POST',
    headers: { ...json, Origin: ANDROID_ORIGIN },
    body: JSON.stringify({ provider: 'google', lang: 'fr' }),
  });
  assert.equal(startRes.status, 201);
  const { ticketId, pollSecret, startUrl } = (await startRes.json()) as {
    ticketId: string;
    pollSecret: string;
    startUrl: string;
  };
  assert.ok(startUrl.includes(`/connexion?mobile_google=${encodeURIComponent(ticketId)}`));

  // Tant que Google n'est pas terminé : 202 pending
  const pend = await fetch(`${base}/mobile/oauth/exchange`, {
    method: 'POST',
    headers: { ...json, Origin: ANDROID_ORIGIN },
    body: JSON.stringify({ ticketId, pollSecret }),
  });
  assert.equal(pend.status, 202);

  // Mauvais secret : 404
  const wrongSecret = await fetch(`${base}/mobile/oauth/exchange`, {
    method: 'POST',
    headers: { ...json, Origin: ANDROID_ORIGIN },
    body: JSON.stringify({ ticketId, pollSecret: 'wrong-secret-0123456789abcdef' }),
  });
  assert.equal(wrongSecret.status, 404);

  // Prepare sans X-GF-CSRF : 403 ; avec X-GF-CSRF : 200 + cookie HttpOnly
  const noCsrf = await fetch(`${base}/mobile/oauth/prepare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticketId }),
  });
  assert.equal(noCsrf.status, 403);
  const prep = await fetch(`${base}/mobile/oauth/prepare`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ ticketId }),
  });
  assert.equal(prep.status, 200);
  const setCookie = prep.headers.get('set-cookie') ?? '';
  assert.ok(setCookie.includes(`gf_mob_oauth=${ticketId}`) && setCookie.includes('HttpOnly'));

  // Complete sans cookie / session Google valide : redirige vers mobile_done=error
  const badComplete = await fetch(`${base}/mobile/oauth/complete?ticket=${encodeURIComponent(ticketId)}`, { redirect: 'manual' });
  assert.equal(badComplete.status, 302);
  assert.ok((badComplete.headers.get('location') ?? '').includes('mobile_done=error'));

  // Une fois complété par le retour Google : l'échange délivre un jeton mobile valide, une seule fois
  await db.run("UPDATE mobile_oauth_tickets SET status = 'completed', user_id = ? WHERE ticket_id = ?", userId, ticketId);
  const ex = await fetch(`${base}/mobile/oauth/exchange`, {
    method: 'POST',
    headers: { ...json, Origin: ANDROID_ORIGIN },
    body: JSON.stringify({ ticketId, pollSecret }),
  });
  assert.equal(ex.status, 200);
  const { token } = (await ex.json()) as { token: string };
  assert.ok(token.length > 30);

  // Jeton utilisable sur /api/me
  const me = (await (
    await fetch(`${base}/me`, { headers: { Origin: ANDROID_ORIGIN, Authorization: `Bearer ${token}` } })
  ).json()) as { user: { email: string } | null };
  assert.equal(me.user?.email, 'android-google@example.com');

  // Rejeu impossible : 410 ticket_used
  const replay = await fetch(`${base}/mobile/oauth/exchange`, {
    method: 'POST',
    headers: { ...json, Origin: ANDROID_ORIGIN },
    body: JSON.stringify({ ticketId, pollSecret }),
  });
  assert.equal(replay.status, 410);
});
