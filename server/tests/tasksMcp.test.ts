import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
process.env.ADMIN_PASSWORD ??= 'AdminPass2026!';
process.env.ADMIN_SESSION_SECRET ??= 'admin-session-secret-0123456789';

const MKT_TOKEN = 'mkt_iso_test_token_0123456789abcdef0123456789abcdef';
const TASKS_TOKEN = 'tasks_mcp_test_token_fedcba9876543210fedcba9876543210';

process.env.MARKETING_READ_TOKEN = MKT_TOKEN;
process.env.TASKS_MCP_TOKEN = TASKS_TOKEN;
process.env.GOOGLE_TASKS_CLIENT_ID = 'mock-gtasks-client.apps.googleusercontent.com';
process.env.GOOGLE_TASKS_CLIENT_SECRET = 'mock-gtasks-secret-0123456789';

interface MockTask {
  id: string;
  title: string;
  notes?: string;
  due?: string;
  status: 'needsAction' | 'completed';
  completed?: string;
  updated: string;
  parent?: string;
  position: string;
  hidden?: boolean;
}

const mockLists = new Map<string, { id: string; title: string }>([
  ['list-personal', { id: 'list-personal', title: 'Personnel' }],
  ['list-golfissa', { id: 'list-golfissa', title: 'GolFissa' }],
  ['list-groceries', { id: 'list-groceries', title: 'Courses' }],
]);

const mockTasksByList = new Map<string, MockTask[]>();
const mockRequests: Array<{ method: string; path: string }> = [];
let mockCreatedSeq = 0;

function seedMockLists() {
  mockTasksByList.set('list-personal', [
    {
      id: 'pers-1',
      title: 'Rendez-vous médecin privé',
      notes: 'Donnée personnelle strictement privée',
      status: 'needsAction',
      updated: '2026-12-01T10:00:00.000Z',
      position: '00001',
    },
  ]);
  mockTasksByList.set('list-groceries', [
    {
      id: 'groc-1',
      title: 'Acheter du café',
      status: 'needsAction',
      updated: '2026-12-01T10:00:00.000Z',
      position: '00001',
    },
  ]);

  // 91 tâches existantes dans la liste GolFissa (76 ouvertes + 15 clôturées/masquées) réparties sur 2 pages
  const gf: MockTask[] = [];
  for (let i = 1; i <= 91; i++) {
    const isCompleted = i > 76;
    const owner = i % 3 === 0 ? 'Claude' : i % 3 === 1 ? 'Sami' : 'Antigravity';
    const due = i <= 10 ? '2026-12-01T00:00:00.000Z' : '2026-12-20T00:00:00.000Z';
    gf.push({
      id: `gf-task-${String(i).padStart(3, '0')}`,
      title: i === 1 ? 'Valider fiche Google Play Store' : i === 2 ? 'Publier iOS 1.0.6 sur App Store' : `Tâche GolFissa #${i}`,
      notes: `Responsable : ${owner}\nHistorique initial de la tâche #${i}`,
      due,
      status: isCompleted ? 'completed' : 'needsAction',
      completed: isCompleted ? '2026-12-05T14:00:00.000Z' : undefined,
      hidden: i > 85 ? true : false,
      updated: '2026-12-07T09:00:00.000Z',
      parent: i === 3 ? 'gf-task-001' : undefined,
      position: String(i).padStart(5, '0'),
    });
  }
  mockTasksByList.set('list-golfissa', gf);
}

function createMockGoogleServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    mockRequests.push({ method: req.method ?? 'GET', path: url.pathname });

    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const rawBody = Buffer.concat(chunks).toString('utf8');

    const sendJson = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    // OAuth token endpoint mock
    if (req.method === 'POST' && url.pathname === '/oauth/token') {
      const form = new URLSearchParams(rawBody);
      const grantType = form.get('grant_type');
      if (grantType === 'authorization_code' && form.get('code') === 'mock_google_auth_code') {
        return sendJson(200, {
          access_token: 'ya29.mock_access_token_valid',
          refresh_token: '1//mock_refresh_token_secret_xyz',
          expires_in: 3600,
          token_type: 'Bearer',
        });
      }
      if (grantType === 'refresh_token' && form.get('refresh_token') === '1//mock_refresh_token_secret_xyz') {
        return sendJson(200, {
          access_token: 'ya29.mock_access_token_valid',
          expires_in: 3600,
          token_type: 'Bearer',
        });
      }
      return sendJson(400, { error: 'invalid_grant' });
    }

    // Require valid Bearer on Tasks API
    if (req.headers.authorization !== 'Bearer ya29.mock_access_token_valid') {
      return sendJson(401, { error: { message: 'Invalid Credentials' } });
    }

    // GET /tasks/v1/users/@me/lists
    if (req.method === 'GET' && url.pathname === '/tasks/v1/users/@me/lists') {
      return sendJson(200, { items: Array.from(mockLists.values()) });
    }

    // GET /tasks/v1/users/@me/lists/:id
    const listMatch = url.pathname.match(/^\/tasks\/v1\/users\/@me\/lists\/([^/]+)$/);
    if (req.method === 'GET' && listMatch) {
      const found = mockLists.get(decodeURIComponent(listMatch[1]));
      return found ? sendJson(200, found) : sendJson(404, { error: { message: 'List not found' } });
    }

    // GET/POST /tasks/v1/lists/:id/tasks
    const tasksColMatch = url.pathname.match(/^\/tasks\/v1\/lists\/([^/]+)\/tasks$/);
    if (tasksColMatch) {
      const listId = decodeURIComponent(tasksColMatch[1]);
      const items = mockTasksByList.get(listId);
      if (!items) return sendJson(404, { error: { message: 'List not found' } });

      if (req.method === 'GET') {
        const showCompleted = url.searchParams.get('showCompleted') !== 'false';
        const showHidden = url.searchParams.get('showHidden') === 'true';
        const filtered = items.filter((t) => {
          if (!showCompleted && t.status === 'completed') return false;
          if (!showHidden && t.hidden) return false;
          return true;
        });
        // Pagination forcée à 50 par page pour tester nextPageToken sur les 91 tâches
        const pageSize = 50;
        const offset = Number(url.searchParams.get('pageToken') ?? 0);
        const slice = filtered.slice(offset, offset + pageSize);
        const nextPageToken = offset + pageSize < filtered.length ? String(offset + pageSize) : undefined;
        return sendJson(200, { items: slice, ...(nextPageToken ? { nextPageToken } : {}) });
      }

      if (req.method === 'POST') {
        const body = JSON.parse(rawBody || '{}') as Partial<MockTask>;
        mockCreatedSeq += 1;
        const created: MockTask = {
          id: `gf-new-${mockCreatedSeq}`,
          title: body.title ?? '',
          notes: body.notes,
          due: body.due,
          status: 'needsAction',
          updated: new Date().toISOString(),
          parent: url.searchParams.get('parent') ?? undefined,
          position: String(1000 + mockCreatedSeq),
        };
        items.push(created);
        return sendJson(200, created);
      }
    }

    // GET/PATCH /tasks/v1/lists/:id/tasks/:taskId
    const taskItemMatch = url.pathname.match(/^\/tasks\/v1\/lists\/([^/]+)\/tasks\/([^/]+)$/);
    if (taskItemMatch) {
      const listId = decodeURIComponent(taskItemMatch[1]);
      const taskId = decodeURIComponent(taskItemMatch[2]);
      const items = mockTasksByList.get(listId);
      const task = items?.find((t) => t.id === taskId);
      if (!task) return sendJson(404, { error: { message: 'Task not found' } });

      if (req.method === 'GET') return sendJson(200, task);

      if (req.method === 'PATCH') {
        const patch = JSON.parse(rawBody || '{}') as Record<string, unknown>;
        if (typeof patch.title === 'string') task.title = patch.title;
        if (typeof patch.notes === 'string') task.notes = patch.notes;
        if (patch.due === null) delete task.due;
        else if (typeof patch.due === 'string') task.due = patch.due;
        if (patch.status === 'completed') {
          task.status = 'completed';
          task.completed = new Date().toISOString();
        } else if (patch.status === 'needsAction') {
          task.status = 'needsAction';
          delete task.completed;
        }
        task.updated = new Date().toISOString();
        return sendJson(200, task);
      }
    }

    return sendJson(404, { error: { message: `Unhandled mock path: ${req.method} ${url.pathname}` } });
  });
}

let googleServer: http.Server;
let appServer: ReturnType<Awaited<ReturnType<typeof importApp>>['listen']>;
let baseUrl = '';
let oauthAccessToken = '';

async function importApp() {
  const { createApp } = await import('../app.ts');
  return createApp();
}

before(async () => {
  seedMockLists();
  googleServer = createMockGoogleServer();
  await new Promise<void>((r) => googleServer.listen(0, '127.0.0.1', () => r()));
  const gPort = (googleServer.address() as AddressInfo).port;
  process.env.GOOGLE_TASKS_API_BASE = `http://127.0.0.1:${gPort}/tasks/v1`;
  process.env.GOOGLE_OAUTH_TOKEN_URL = `http://127.0.0.1:${gPort}/oauth/token`;

  const app = await importApp();
  appServer = app.listen(0);
  appServer.keepAliveTimeout = 60_000;
  googleServer.keepAliveTimeout = 60_000;
  await new Promise<void>((r) => appServer.once('listening', () => r()));
  baseUrl = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
});

after(() => {
  delete process.env.MARKETING_READ_TOKEN;
  delete process.env.TASKS_MCP_TOKEN;
  delete process.env.GOOGLE_TASKS_CLIENT_ID;
  delete process.env.GOOGLE_TASKS_CLIENT_SECRET;
  delete process.env.GOOGLE_TASKS_API_BASE;
  delete process.env.GOOGLE_OAUTH_TOKEN_URL;
  delete process.env.GOOGLE_TASKS_LIST_ID;
  appServer.close();
  googleServer.close();
});

async function callTasksMcp(token: string, body: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/mcp-tasks`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function callTasksTool(name: string, args: Record<string, unknown> = {}) {
  const { status, json } = await callTasksMcp(oauthAccessToken, {
    jsonrpc: '2.0',
    id: crypto.randomInt(1, 999999),
    method: 'tools/call',
    params: { name, arguments: args },
  });
  assert.equal(status, 200);
  const text = json.result?.content?.[0]?.text ?? '{}';
  return { isError: Boolean(json.result?.isError), data: JSON.parse(text) };
}

test('Tasks MCP OAuth 2.1 : découverte dédiée, PKCE S256 sans cookie, isolation cryptographique totale vs MCP Marketing', async () => {
  // 1. 401 sans Bearer → WWW-Authenticate pointe vers la ressource dédiée /mcp-tasks
  const unauth = await fetch(`${baseUrl}/mcp-tasks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(unauth.status, 401);
  const wwwAuth = unauth.headers.get('www-authenticate') ?? '';
  assert.match(wwwAuth, /\/\.well-known\/oauth-protected-resource\/mcp-tasks/);
  assert.match(wwwAuth, /scope="golfissa:tasks"/);

  // 2. GET /mcp-tasks → 405
  const getRes = await fetch(`${baseUrl}/mcp-tasks`);
  assert.equal(getRes.status, 405);

  // 3. Métadonnées RFC 9728 dédiées + les 4 chemins RFC 8414 / OIDC pour l'issuer avec chemin
  const prm = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp-tasks`)).json();
  assert.equal(prm.resource, `${baseUrl}/mcp-tasks`);
  assert.deepEqual(prm.authorization_servers, [`${baseUrl}/api/tasks-mcp/oauth`]);
  assert.deepEqual(prm.scopes_supported, ['golfissa:tasks']);

  for (const p of [
    '/.well-known/oauth-authorization-server/api/tasks-mcp/oauth',
    '/.well-known/openid-configuration/api/tasks-mcp/oauth',
    '/api/tasks-mcp/oauth/.well-known/oauth-authorization-server',
    '/api/tasks-mcp/oauth/.well-known/openid-configuration',
  ]) {
    const asm = await (await fetch(`${baseUrl}${p}`)).json();
    assert.equal(asm.issuer, `${baseUrl}/api/tasks-mcp/oauth`);
    assert.equal(asm.authorization_endpoint, `${baseUrl}/api/tasks-mcp/oauth/authorize`);
    assert.equal(asm.token_endpoint, `${baseUrl}/api/tasks-mcp/oauth/token`);
    assert.equal(asm.registration_endpoint, `${baseUrl}/api/tasks-mcp/oauth/register`);
  }

  // 4. Vérification que la découverte du MCP Marketing existant est 100 % intacte
  const mktPrm = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource`)).json();
  assert.equal(mktPrm.resource, `${baseUrl}/mcp`);
  assert.deepEqual(mktPrm.scopes_supported, ['marketing:read']);
  const mktAsm = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server`)).json();
  assert.equal(mktAsm.issuer, baseUrl);
  assert.equal(mktAsm.authorization_endpoint, `${baseUrl}/api/mcp/oauth/authorize`);

  // 5. DCR ChatGPT
  const regRes = await fetch(`${baseUrl}/api/tasks-mcp/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'ChatGPT Tasks Test',
      redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    }),
  });
  assert.equal(regRes.status, 201);
  const reg = await regRes.json();
  assert.match(reg.client_id, /^gft_cli_/);

  // 6. Authorize GET + POST sans cookie (multi-instances Netlify) + PKCE S256
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const authQs = new URLSearchParams({
    response_type: 'code',
    client_id: reg.client_id,
    redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state: 'st_tasks_123',
  });
  const authHtml = await (await fetch(`${baseUrl}/api/tasks-mcp/oauth/authorize?${authQs}`)).text();
  const txMatch = authHtml.match(/name="tx"\s+value="([^"]+)"/);
  assert.ok(txMatch?.[1], 'jeton tx présent dans le formulaire de consentement');

  const approveRes = await fetch(`${baseUrl}/api/tasks-mcp/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl },
    body: new URLSearchParams({
      tx: txMatch[1],
      decision: 'allow',
      secret: process.env.ADMIN_PASSWORD!,
    }).toString(),
  });
  assert.equal(approveRes.status, 302);
  const loc = new URL(approveRes.headers.get('location')!);
  assert.equal(loc.origin, 'https://chatgpt.com');
  assert.equal(loc.searchParams.get('state'), 'st_tasks_123');
  assert.equal(loc.searchParams.get('iss'), `${baseUrl}/api/tasks-mcp/oauth`);
  const code = loc.searchParams.get('code')!;
  assert.match(code, /^gft_code_/);

  // 7. Token exchange + refresh token
  const tokRes = await fetch(`${baseUrl}/api/tasks-mcp/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: reg.client_id,
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      code,
      code_verifier: codeVerifier,
    }).toString(),
  });
  assert.equal(tokRes.status, 200);
  const tok = await tokRes.json();
  assert.match(tok.access_token, /^gft_at_/);
  assert.match(tok.refresh_token, /^gft_rt_/);
  oauthAccessToken = tok.access_token;

  const refRes = await fetch(`${baseUrl}/api/tasks-mcp/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: reg.client_id,
      refresh_token: tok.refresh_token,
    }).toString(),
  });
  assert.equal(refRes.status, 200);

  // 8. Isolation cryptographique stricte entre MCP Marketing et MCP Tasks
  const mktOnTasks = await fetch(`${baseUrl}/mcp-tasks`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${MKT_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(mktOnTasks.status, 401, 'un jeton Marketing est refusé sur /mcp-tasks');

  const tasksOnMkt = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${oauthAccessToken}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(tasksOnMkt.status, 401, 'un jeton Tasks OAuth est refusé sur /mcp');

  const staticTasksOnMkt = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TASKS_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(staticTasksOnMkt.status, 401, 'TASKS_MCP_TOKEN est refusé sur /mcp');
});

test('Connexion Google Tasks 1-clic : chiffrement AES-256-GCM en base et verrouillage strict sur « GolFissa »', async () => {
  const { db } = await import('../db/index.ts');

  // 1. POST /connect avec mauvais secret → 401
  const bad = await fetch(`${baseUrl}/api/tasks-mcp/google/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl },
    body: new URLSearchParams({ secret: 'mauvais-mot-de-passe' }).toString(),
  });
  assert.equal(bad.status, 401);

  // 2. POST /connect avec mot de passe admin → redirection Google avec scope tasks + access_type=offline + prompt=consent
  const ok = await fetch(`${baseUrl}/api/tasks-mcp/google/connect`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl },
    body: new URLSearchParams({ secret: process.env.ADMIN_PASSWORD! }).toString(),
  });
  assert.equal(ok.status, 302);
  const gUrl = new URL(ok.headers.get('location')!);
  assert.equal(gUrl.origin, 'https://accounts.google.com');
  assert.equal(gUrl.searchParams.get('scope'), 'https://www.googleapis.com/auth/tasks');
  assert.equal(gUrl.searchParams.get('access_type'), 'offline');
  assert.equal(gUrl.searchParams.get('prompt'), 'consent');
  assert.equal(gUrl.searchParams.get('include_granted_scopes'), 'false');
  const state = gUrl.searchParams.get('state')!;

  // 3. Callback Google → échange code, verrouille « GolFissa », compte les 91 tâches, chiffre le refresh_token
  const cb = await fetch(`${baseUrl}/api/tasks-mcp/google/callback?code=mock_google_auth_code&state=${encodeURIComponent(state)}`);
  assert.equal(cb.status, 200);
  const cbHtml = await cb.text();
  assert.match(cbHtml, /GolFissa/);
  assert.match(cbHtml, /91 tâches détectées/);
  assert.doesNotMatch(cbHtml, /Personnel|Courses/, 'aucune autre liste personnelle mentionnée');

  // 4. Vérifie que le refresh_token n'est JAMAIS stocké en clair en base
  const rawConn = await db.get<{ value: string }>('SELECT value FROM api_cache WHERE key = ?', 'gtasks:connection:v1');
  assert.ok(rawConn?.value);
  assert.ok(!rawConn.value.includes('mock_refresh_token_secret_xyz'), 'refresh_token chiffré en AES-256-GCM');
});

test('MCP Google Tasks : lecture des 91 tâches (pagination), isolement strict, zéro outil de suppression', async () => {
  const { status, json } = await callTasksMcp(oauthAccessToken, { jsonrpc: '2.0', id: 10, method: 'tools/list' });
  assert.equal(status, 200);
  const toolNames = (json.result.tools as Array<{ name: string }>).map((t) => t.name);
  assert.ok(toolNames.includes('listTasks'));
  assert.ok(toolNames.includes('createTask'));
  assert.ok(toolNames.includes('updateTask'));
  assert.ok(toolNames.includes('completeTask'));
  assert.ok(toolNames.includes('createBackup'));
  assert.ok(toolNames.includes('simulateBulkTaskChanges'));
  assert.ok(toolNames.includes('applyBulkTaskChanges'));
  assert.ok(toolNames.includes('restoreFromBackup'));
  assert.equal(
    toolNames.some((n) => /delete|remove|clear|listTaskLists/i.test(n)),
    false,
    'aucun outil de suppression ni de listage des autres listes',
  );

  // Lecture complète des 91 tâches (2 pages dans le mock)
  const listed = await callTasksTool('listTasks', { status: 'all', includeHidden: true });
  assert.equal(listed.isError, false);
  assert.equal(listed.data.list.title, 'GolFissa');
  assert.equal(listed.data.summary.totalInList, 91);
  assert.equal(listed.data.summary.openCount, 76);
  assert.equal(listed.data.summary.completedCount, 15);
  assert.equal(listed.data.tasks.length, 91);

  // Vérifie les filtres (responsable, recherche, tâches en retard)
  const claudeOnly = await callTasksTool('listTasks', { responsible: 'Claude', status: 'open' });
  assert.equal(claudeOnly.isError, false);
  assert.ok(claudeOnly.data.tasks.length > 0);
  assert.ok(claudeOnly.data.tasks.every((t: { responsible: string; status: string }) => t.responsible === 'Claude' && t.status === 'needsAction'));

  const detail = await callTasksTool('getTask', { taskId: 'gf-task-001' });
  assert.equal(detail.isError, false);
  assert.equal(detail.data.task.id, 'gf-task-001');
  assert.equal(detail.data.subtasks.length, 1);
  assert.equal(detail.data.subtasks[0].id, 'gf-task-003');

  // Impossible d'accéder à une tâche d'une autre liste (pers-1 appartient à « Personnel »)
  const forbiddenTask = await callTasksTool('getTask', { taskId: 'pers-1' });
  assert.equal(forbiddenTask.isError, true);

  // Si GOOGLE_TASKS_LIST_ID pointe accidentellement vers « Personnel », le serveur refuse immédiatement
  process.env.GOOGLE_TASKS_LIST_ID = 'list-personal';
  const mismatch = await callTasksTool('listTasks', {});
  assert.equal(mismatch.isError, true);
  assert.equal(mismatch.data.error, 'list_title_mismatch');
  delete process.env.GOOGLE_TASKS_LIST_ID;
});

test('Anti-doublon, PATCH in-place (échéance, responsable, historique conservé) et clôture sans perte d’ID', async () => {
  // 1. Anti-doublon bloque la recréation d'une tâche existante (même avec casse/accents différents)
  const dup = await callTasksTool('createTask', {
    title: 'valider fiche google play store',
    responsible: 'Sami',
  });
  assert.equal(dup.isError, false);
  assert.equal(dup.data.created, false);
  assert.equal(dup.data.duplicateBlocked, true);
  assert.equal(dup.data.duplicates[0].taskId, 'gf-task-001');

  // 2. Création d'une tâche réellement distincte
  const created = await callTasksTool('createTask', {
    title: 'Préparer dossier partenariat Costa del Sol',
    due: '2026-12-24',
    responsible: 'Codex',
    notes: 'Premier contact clubs Marbella',
  });
  assert.equal(created.isError, false);
  assert.equal(created.data.created, true);
  assert.equal(created.data.task.due, '2026-12-24');
  assert.equal(created.data.task.responsible, 'Codex');
  assert.match(created.data.task.notes, /Responsable : Codex/);
  assert.match(created.data.task.notes, /Premier contact clubs Marbella/);

  // 3. Modification PATCH in-place : ID conservé, responsable mis à jour, historique existant intact + note ajoutée
  const updated = await callTasksTool('updateTask', {
    taskId: 'gf-task-001',
    due: '2026-12-29',
    responsible: 'Antigravity',
    appendNote: 'Visuels vérifiés le 08/12',
  });
  assert.equal(updated.isError, false);
  assert.equal(updated.data.updated, true);
  assert.equal(updated.data.task.id, 'gf-task-001');
  assert.equal(updated.data.task.due, '2026-12-29');
  assert.equal(updated.data.task.responsible, 'Antigravity');
  assert.match(updated.data.task.notes, /Responsable : Antigravity/);
  assert.match(updated.data.task.notes, /Historique initial de la tâche #1/, 'historique existant intégralement conservé');
  assert.match(updated.data.task.notes, /Visuels vérifiés le 08\/12/);

  // 4. Clôture d'une tâche existante : ID et historique conservés
  const completed = await callTasksTool('completeTask', {
    taskId: 'gf-task-002',
    completionNote: 'Build 81 livré sur TestFlight',
  });
  assert.equal(completed.isError, false);
  assert.equal(completed.data.task.id, 'gf-task-002');
  assert.equal(completed.data.task.status, 'completed');
  assert.match(completed.data.task.notes, /Historique initial de la tâche #2/);
  assert.match(completed.data.task.notes, /Build 81 livré sur TestFlight/);
});

test('Sauvegarde, simulation obligatoire avant lot, sauvegarde auto, protection anti-rejeu et restauration PATCH', async () => {
  // 1. Impossible d'appliquer un lot sans simulation valide ou confirm=true
  const badApply = await callTasksTool('applyBulkTaskChanges', { planToken: 'gt_plan_invalide', confirm: true });
  assert.equal(badApply.isError, true);

  // 2. Simulation en masse (0 écriture) : 1 update, 1 complete, 1 create valide, 1 create doublon bloqué
  const beforeWriteCount = mockRequests.filter((r) => r.method === 'POST' || r.method === 'PATCH').length;
  const sim = await callTasksTool('simulateBulkTaskChanges', {
    operations: [
      { op: 'update', taskId: 'gf-task-004', due: '2026-12-30', responsible: 'Claude', appendNote: 'Lot simulé' },
      { op: 'complete', taskId: 'gf-task-005', completionNote: 'Clôturé en lot' },
      { op: 'create', title: 'Audit mensuel clics sortants /go/', due: '2027-01-05', responsible: 'Claude' },
      { op: 'create', title: 'Valider fiche Google Play Store' }, // doublon bloqué
    ],
  });
  assert.equal(sim.isError, false);
  assert.equal(sim.data.dryRun, true);
  assert.equal(sim.data.writesPerformed, 0);
  assert.equal(sim.data.summary.actionable, 3);
  assert.equal(sim.data.summary.duplicateBlockedCount, 1);
  assert.match(sim.data.planToken, /^gt_plan_/);
  const afterSimWriteCount = mockRequests.filter((r) => r.method === 'POST' || r.method === 'PATCH').length;
  assert.equal(afterSimWriteCount, beforeWriteCount, 'simulateBulkTaskChanges ne fait aucune écriture');

  // 3. Refus si confirm=false
  const unconfirmed = await callTasksTool('applyBulkTaskChanges', { planToken: sim.data.planToken, confirm: false });
  assert.equal(unconfirmed.isError, true);

  // 4. Exécution avec confirm=true → sauvegarde automatique + application des 3 opérations
  const applied = await callTasksTool('applyBulkTaskChanges', {
    planToken: sim.data.planToken,
    confirm: true,
    backupReason: 'Test lot automatisé',
  });
  assert.equal(applied.isError, false);
  assert.match(applied.data.backupId, /^gtb_/);
  assert.equal(applied.data.summary.applied, 3);
  assert.equal(applied.data.summary.errors, 0);

  // 5. Rejeu du même planToken → bloqué
  const replay = await callTasksTool('applyBulkTaskChanges', { planToken: sim.data.planToken, confirm: true });
  assert.equal(replay.isError, true);
  assert.equal(replay.data.error, 'plan_token_expired');

  // 6. Vérification des sauvegardes + restauration en dry-run puis réelle
  const backups = await callTasksTool('listBackups', {});
  assert.equal(backups.isError, false);
  assert.ok(backups.data.backups.some((b: { backupId: string }) => b.backupId === applied.data.backupId));

  const dryRestore = await callTasksTool('restoreFromBackup', { backupId: applied.data.backupId, dryRun: true });
  assert.equal(dryRestore.isError, false);
  assert.equal(dryRestore.data.tasksToRestore, 2, 'les 2 tâches existantes modifiées (gf-task-004 et gf-task-005) sont détectées');

  const realRestore = await callTasksTool('restoreFromBackup', {
    backupId: applied.data.backupId,
    dryRun: false,
    confirm: true,
  });
  assert.equal(realRestore.isError, false);
  assert.equal(realRestore.data.restored, 2);

  // Vérification que gf-task-005 est revenue à son statut initial needsAction
  const check5 = await callTasksTool('getTask', { taskId: 'gf-task-005' });
  assert.equal(check5.data.task.status, 'needsAction');

  // 7. Invariant global : ZÉRO requête DELETE et ZÉRO accès aux tâches des autres listes personnelles
  assert.equal(
    mockRequests.some((r) => r.method === 'DELETE'),
    false,
    'aucune requête DELETE jamais envoyée à Google Tasks',
  );
  assert.equal(
    mockRequests.some((r) => /\/lists\/(?:list-personal|list-groceries)\/tasks/.test(r.path)),
    false,
    'aucune tâche des listes personnelles Personnel ou Courses jamais interrogée',
  );
});
