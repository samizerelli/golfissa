import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
const { createApp } = await import('../app.ts');

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

const APP = 'capacitor://localhost';
const json = { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' };

async function member(email: string, name: string) {
  const reg = await fetch(`${base}/account/register`, { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Birdie2026', name, lang: 'fr', terms: true }) });
  assert.equal(reg.status, 201);
  const r = await fetch(`${base}/mobile/login`, { method: 'POST', headers: { ...json, Origin: APP }, body: JSON.stringify({ email, password: 'Birdie2026' }) });
  const { token } = (await r.json()) as { token: string };
  const call = async <T>(path: string, init: RequestInit = {}) => {
    const res = await fetch(`${base}${path}`, { ...init, headers: { ...json, Origin: APP, Authorization: `Bearer ${token}` } });
    assert.ok(res.ok, `${path} → ${res.status}`);
    return (await res.json()) as T;
  };
  return call;
}

type Friends = { friends: { id: string; name: string }[]; incoming: { id: string; name: string }[]; outgoing: { id: string }[] };
type Notifs = { unread: number; items: { type: string; payload: { name?: string } }[] };

test('amis : demande → notification chez l’invitée, acceptation → notification et liste à jour chez l’invitant', async () => {
  const sami = await member('sami.flux@example.com', 'Sami');
  const hayet = await member('hayet.flux@example.com', 'Hayet');
  const [h] = await sami<{ id: string }[]>('/users/search?q=hayet.flux@example.com');
  await sami('/friends/request', { method: 'POST', body: JSON.stringify({ userId: h.id }) });

  // Côté Hayet : la demande est dans ses notifications et dans « Demandes reçues »
  const hn = await hayet<Notifs>('/notifications');
  assert.equal(hn.items[0].type, 'friend_request');
  assert.equal(hn.items[0].payload.name, 'Sami');
  const hf = await hayet<Friends>('/friends');
  assert.equal(hf.incoming[0].name, 'Sami');

  // Elle accepte : Sami reçoit « Hayet a accepté » et la voit dans ses amis
  await hayet(`/friends/${hf.incoming[0].id}/accept`, { method: 'POST' });
  const sn = await sami<Notifs>('/notifications');
  assert.equal(sn.items[0].type, 'friend_accepted');
  assert.equal(sn.items[0].payload.name, 'Hayet');
  const sf = await sami<Friends>('/friends');
  assert.deepEqual(sf.friends.map((f) => f.name), ['Hayet']);
  assert.equal(sf.outgoing.length, 0);
});

test('contact invité par e-mail : à son inscription, l’invitant est prévenu et la demande d’ami l’attend', async () => {
  const sami = await member('sami.parrain@example.com', 'Sami');
  const r = await sami<{ member: boolean }>('/friends/invite-email', { method: 'POST', body: JSON.stringify({ email: 'Nouveau.Membre@Example.com' }) });
  assert.equal(r.member, false);

  const nouveau = await member('nouveau.membre@example.com', 'Karim');
  const sn = await sami<Notifs>('/notifications');
  assert.equal(sn.items[0].type, 'friend_joined');
  assert.equal(sn.items[0].payload.name, 'Karim');
  const nf = await nouveau<Friends>('/friends');
  assert.deepEqual(nf.incoming.map((f) => f.name), ['Sami']);
  const nn = await nouveau<Notifs>('/notifications');
  assert.equal(nn.items[0].type, 'friend_request');

  // Déjà membre : rien n'est enregistré, on le signale
  const again = await sami<{ member: boolean }>('/friends/invite-email', { method: 'POST', body: JSON.stringify({ email: 'nouveau.membre@example.com' }) });
  assert.equal(again.member, true);
});

test('lien d’invitation personnel : page publique avec le prénom, inscription → amis et invitant prévenu', async () => {
  const sami = await member('sami.lien@example.com', 'Sami Zerelli');
  const { code } = await sami<{ code: string }>('/me/invite-code');
  assert.ok(code && code.length >= 6);
  assert.equal((await sami<{ code: string }>('/me/invite-code')).code, code, 'le code reste le même');

  const info = await fetch(`${base}/invites/${code}`);
  assert.deepEqual(await info.json(), { name: 'Sami' });
  assert.equal((await fetch(`${base}/invites/inconnu123`)).status, 404);

  const hayet = await member('hayet.lien@example.com', 'Hayet');
  const r = await hayet<{ status: string; name: string }>('/friends/join', { method: 'POST', body: JSON.stringify({ code }) });
  assert.equal(r.status, 'joined');
  const sf = await sami<Friends>('/friends');
  assert.deepEqual(sf.friends.map((f) => f.name), ['Hayet']);
  const sn = await sami<Notifs>('/notifications');
  assert.equal(sn.items[0].type, 'friend_joined');
  assert.equal(sn.items[0].payload.name, 'Hayet');
  // Deuxième passage : rien de neuf
  assert.equal((await hayet<{ status: string }>('/friends/join', { method: 'POST', body: JSON.stringify({ code }) })).status, 'already');
});
