import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.AUTH_GOOGLE_ID ??= 'test-google-client-id.apps.googleusercontent.com';
process.env.AUTH_GOOGLE_SECRET ??= 'GOCSPX-test-secret';
process.env.APPLE_TEAM_ID ??= 'TESTTEAM01';
delete process.env.AUTH_APPLE_WEB_BUTTON;

const { createApp } = await import('../app.ts');
const { authConfig, authProviders } = await import('../auth/config.ts');
const { db } = await import('../db/index.ts');

let root = '';
let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

before(async () => {
  await db.get('SELECT 1');
  server = createApp().listen(0);
  server.keepAliveTimeout = 60_000;
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base = `${root}/api`;
});

after(() => server.close());

const json = { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' };

test('P0 Google OAuth : scopes strictement limités à openid email profile, rattachement e-mail actif, Apple web masqué', () => {
  const providers = authProviders();
  assert.equal(providers.google, true);
  assert.equal(providers.apple, false, 'bouton Apple web masqué tant que AUTH_APPLE_WEB_BUTTON !== 1');

  const googleProvider = authConfig.providers.find(
    (p) => typeof p === 'object' && p !== null && 'id' in p && p.id === 'google',
  ) as
    | {
        id: string;
        allowDangerousEmailAccountLinking?: boolean;
        options?: {
          allowDangerousEmailAccountLinking?: boolean;
          authorization?: { params?: { scope?: string } };
        };
        authorization?: { params?: { scope?: string } };
      }
    | undefined;
  assert.ok(googleProvider, 'provider Google configuré');

  const linking =
    googleProvider.allowDangerousEmailAccountLinking ?? googleProvider.options?.allowDangerousEmailAccountLinking;
  assert.equal(linking, true, 'rattachement automatique au compte e-mail vérifié existant');

  const scope =
    googleProvider.authorization?.params?.scope ?? googleProvider.options?.authorization?.params?.scope ?? '';
  assert.deepEqual(scope.split(/\s+/).filter(Boolean).sort(), ['email', 'openid', 'profile']);
});

test('P0 Universal Links iOS (AASA) : inclut /connexion?mobile_done et ?mobile_magic sans intercepter ?mobile_google', async () => {
  const res = await fetch(`${root}/.well-known/apple-app-site-association`);
  assert.equal(res.status, 200);
  const aasa = (await res.json()) as {
    applinks: { details: { components: Record<string, unknown>[] }[] };
  };
  const comps = aasa.applinks.details[0]?.components ?? [];
  assert.ok(
    comps.some((c) => c['/'] === '/connexion' && (c['?'] as Record<string, string> | undefined)?.mobile_done === '?*'),
    'mobile_done intercepté par Universal Link',
  );
  assert.ok(
    comps.some((c) => c['/'] === '/connexion' && (c['?'] as Record<string, string> | undefined)?.mobile_magic === '?*'),
    'mobile_magic intercepté par Universal Link',
  );
  assert.ok(
    !comps.some((c) => c['/'] === '/connexion' && !c['?']),
    '/connexion nu ne doit pas intercepter ?mobile_google qui doit rester dans Safari',
  );
});

test('P0 lien de connexion par e-mail mobile (iOS & Android) : envoi, lien HTTPS golfissa.com, rattachement compte existant et usage unique', async () => {
  await db.run('DELETE FROM dev_outbox');

  // 1. Compte existant créé par e-mail + mot de passe
  const existingEmail = 'mobile-magic-existing@example.com';
  const reg = await fetch(`${base}/account/register`, {
    method: 'POST',
    headers: { ...json, Origin: 'capacitor://localhost' },
    body: JSON.stringify({ email: existingEmail, password: 'Birdie2026', name: 'Camille', lang: 'fr', terms: true }),
  });
  assert.equal(reg.status, 201);
  const userBefore = await db.get<{ id: string }>('SELECT id FROM users WHERE lower(email) = ?', existingEmail);
  assert.ok(userBefore?.id);

  // 2. Demande de lien magique depuis l'app iOS (avec next = password pour mot de passe oublié)
  const sendRes = await fetch(`${base}/mobile/magic-link`, {
    method: 'POST',
    headers: { ...json, Origin: 'capacitor://localhost' },
    body: JSON.stringify({ email: existingEmail, lang: 'fr', next: 'password' }),
  });
  assert.equal(sendRes.status, 200);

  const mail = await db.get<{ to_email: string; url: string }>(
    'SELECT to_email, url FROM dev_outbox WHERE lower(to_email) = ? ORDER BY id DESC LIMIT 1',
    existingEmail,
  );
  assert.ok(mail?.url, 'e-mail lien magique émis');
  assert.ok(mail.url.startsWith('http'), 'URL publique HTTP(S)');
  assert.ok(!mail.url.includes('capacitor://'), 'jamais de schéma capacitor:// dans l’e-mail');
  const parsed = new URL(mail.url);
  assert.equal(parsed.pathname, '/connexion');
  const rawToken = parsed.searchParams.get('mobile_magic');
  assert.ok(rawToken && rawToken.length >= 24, 'jeton mobile_magic présent');

  // 3. Vérification dans l'app → jeton Bearer valide rattaché au même compte existant + redirection /profil?motdepasse=1
  const verRes = await fetch(`${base}/mobile/magic-link/verify`, {
    method: 'POST',
    headers: { ...json, Origin: 'capacitor://localhost' },
    body: JSON.stringify({ token: rawToken }),
  });
  assert.equal(verRes.status, 200);
  const verified = (await verRes.json()) as { token: string; next: string };
  assert.equal(verified.next, '/profil?motdepasse=1');

  const meRes = await fetch(`${base}/me`, {
    headers: { Origin: 'capacitor://localhost', Authorization: `Bearer ${verified.token}` },
  });
  const me = (await meRes.json()) as { user: { id: string; email: string; emailVerified: boolean } | null };
  assert.equal(me.user?.id, userBefore.id, 'rattaché au compte existant sans doublon');
  assert.equal(me.user?.emailVerified, true, 'e-mail marqué vérifié');

  // 4. Rejeu strictement refusé (410 Verification)
  const replayRes = await fetch(`${base}/mobile/magic-link/verify`, {
    method: 'POST',
    headers: { ...json, Origin: 'https://localhost' },
    body: JSON.stringify({ token: rawToken }),
  });
  assert.equal(replayRes.status, 410);

  // 5. Nouvel utilisateur via lien magique Android : crée automatiquement le compte et renvoie /profil
  const freshEmail = 'mobile-magic-new@example.com';
  const sendNew = await fetch(`${base}/mobile/magic-link`, {
    method: 'POST',
    headers: { ...json, Origin: 'https://localhost' },
    body: JSON.stringify({ email: freshEmail, lang: 'en', next: 'profil' }),
  });
  assert.equal(sendNew.status, 200);
  const mailNew = await db.get<{ url: string }>(
    'SELECT url FROM dev_outbox WHERE lower(to_email) = ? ORDER BY id DESC LIMIT 1',
    freshEmail,
  );
  const newToken = new URL(mailNew!.url).searchParams.get('mobile_magic')!;
  const verNew = await fetch(`${base}/mobile/magic-link/verify`, {
    method: 'POST',
    headers: { ...json, Origin: 'https://localhost' },
    body: JSON.stringify({ token: newToken }),
  });
  assert.equal(verNew.status, 200);
  const newData = (await verNew.json()) as { token: string; next: string };
  assert.equal(newData.next, '/profil');
  const meNew = (await (
    await fetch(`${base}/me`, { headers: { Origin: 'https://localhost', Authorization: `Bearer ${newData.token}` } })
  ).json()) as { user: { email: string; lang: string } | null };
  assert.equal(meNew.user?.email, freshEmail);
  assert.equal(meNew.user?.lang, 'en');
});

test('Mot de passe oublié mobile ouvert dans le navigateur (Safari/Gmail) : réinitialisation directe, mot de passe faible non destructif et usage unique', async () => {
  await db.run('DELETE FROM dev_outbox');
  const email = 'forgot-browser-fallback@example.com';
  const reg = await fetch(`${base}/account/register`, {
    method: 'POST',
    headers: { ...json, Origin: 'capacitor://localhost' },
    body: JSON.stringify({ email, password: 'OldPassword1', name: 'Sami', lang: 'fr', terms: true }),
  });
  assert.equal(reg.status, 201);

  const sendRes = await fetch(`${base}/mobile/magic-link`, {
    method: 'POST',
    headers: { ...json, Origin: 'capacitor://localhost' },
    body: JSON.stringify({ email, lang: 'fr', next: 'password' }),
  });
  assert.equal(sendRes.status, 200);
  const mail = await db.get<{ url: string }>('SELECT url FROM dev_outbox WHERE lower(to_email) = ? ORDER BY id DESC LIMIT 1', email);
  const token = new URL(mail!.url).searchParams.get('mobile_magic')!;

  // 1. Mot de passe trop court → 400 sans consommer le jeton
  const weakRes = await fetch(`${base}/mobile/magic-link/reset-password`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ token, password: 'short' }),
  });
  assert.equal(weakRes.status, 400);
  assert.equal(((await weakRes.json()) as { error: string }).error, 'password_too_short');

  // 2. Mot de passe valide → 200, ancien mot de passe refusé, nouveau mot de passe accepté
  const okRes = await fetch(`${base}/mobile/magic-link/reset-password`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ token, password: 'NewEagle2026' }),
  });
  assert.equal(okRes.status, 200);

  const oldLogin = await fetch(`${base}/mobile/login`, {
    method: 'POST',
    headers: { ...json, Origin: 'capacitor://localhost' },
    body: JSON.stringify({ email, password: 'OldPassword1' }),
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await fetch(`${base}/mobile/login`, {
    method: 'POST',
    headers: { ...json, Origin: 'capacitor://localhost' },
    body: JSON.stringify({ email, password: 'NewEagle2026' }),
  });
  assert.equal(newLogin.status, 200);

  // 3. Rejeu strictement refusé (410 Verification)
  const replay = await fetch(`${base}/mobile/magic-link/reset-password`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ token, password: 'AnotherPass99' }),
  });
  assert.equal(replay.status, 410);
});

test('Parcours unifié Option B (POST /api/account/check-email) : distingue nouveau compte, mot de passe et compte OAuth seul', async () => {
  // 1. Adresse inconnue
  const rNew = await fetch(`${base}/account/check-email`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email: 'nouveau-golfeur@example.com' }),
  });
  assert.equal(rNew.status, 200);
  assert.deepEqual(await rNew.json(), { exists: false, hasPassword: false, providers: [] });

  // 2. Compte existant avec mot de passe
  const pwdEmail = 'optionb-pwd@example.com';
  const reg = await fetch(`${base}/account/register`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email: pwdEmail, password: 'Fairway2026', name: 'Léo', lang: 'fr', terms: true }),
  });
  assert.equal(reg.status, 201);
  const rPwd = await fetch(`${base}/account/check-email`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email: '  OPTIONB-PWD@EXAMPLE.COM  ' }),
  });
  assert.equal(rPwd.status, 200);
  assert.deepEqual(await rPwd.json(), { exists: true, hasPassword: true, providers: [] });

  // 3. Compte OAuth seul (ex. Google, sans mot de passe)
  const oauthEmail = 'optionb-google@example.com';
  const uid = '00000000-0000-4000-8000-0000000000b1';
  await db.run('INSERT INTO users (id, email, email_verified, name, lang) VALUES (?, ?, now(), ?, ?)', uid, oauthEmail, 'Nina', 'fr');
  await db.run("INSERT INTO accounts (user_id, type, provider, provider_account_id) VALUES (?, 'oidc', 'google', 'google-sub-b1')", uid);
  const rOauth = await fetch(`${base}/account/check-email`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email: oauthEmail }),
  });
  assert.equal(rOauth.status, 200);
  assert.deepEqual(await rOauth.json(), { exists: true, hasPassword: false, providers: ['google'] });

  // 4. Adresse invalide → 400
  const rBad = await fetch(`${base}/account/check-email`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email: 'pas-un-email' }),
  });
  assert.equal(rBad.status, 400);
});
