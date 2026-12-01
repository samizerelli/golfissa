import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
const { createApp } = await import('../app.ts');
const { db } = await import('../db/index.ts');

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

const json = { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' };

test('inscription : e-mail de confirmation envoyé, le lien confirme l’adresse une seule fois', async () => {
  const email = 'nouveau.membre@example.com';
  const r = await fetch(`${base}/account/register`, { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Birdie2026', name: 'Léa', lang: 'fr', terms: true }) });
  assert.equal(r.status, 201);
  const u = await db.get<{ email_verified: string | null }>('SELECT email_verified FROM users WHERE email = ?', email);
  assert.equal(u?.email_verified, null);

  const mail = await db.get<{ subject: string; url: string }>('SELECT subject, url FROM dev_outbox WHERE to_email = ? ORDER BY id DESC LIMIT 1', email);
  assert.match(mail!.subject, /Confirmez votre adresse e-mail/);
  const link = new URL(mail!.url);
  const ok = await fetch(`${base}/account/verify-email${link.search}`, { redirect: 'manual' });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('location'), '/profil?email=confirme');
  const v = await db.get<{ email_verified: string | null }>('SELECT email_verified FROM users WHERE email = ?', email);
  assert.ok(v?.email_verified);

  // Jeton à usage unique ; un faux jeton est refusé
  const again = await fetch(`${base}/account/verify-email${link.search}`, { redirect: 'manual' });
  assert.equal(again.headers.get('location'), '/profil?email=expire');
  const bad = await fetch(`${base}/account/verify-email?token=faux`, { redirect: 'manual' });
  assert.equal(bad.headers.get('location'), '/profil?email=expire');
});
