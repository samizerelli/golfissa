/**
 * Service Google Tasks API v1 strictement verrouillé sur l'unique liste « GolFissa ».
 *
 * Garanties de sécurité & d'intégrité :
 * - Périmètre strict : aucune autre liste personnelle n'est listée, exposée ni interrogée.
 *   La liste cible est vérifiée par titre exact (« GolFissa ») et épinglée par identifiant.
 * - Conservation des identifiants et de l'historique : toutes les modifications et clôtures
 *   utilisent exclusivement `PATCH` sur l'ID existant ; aucune suppression (`DELETE`) ni `clear`
 *   n'est exposée.
 * - Anti-doublon : la création compare les titres normalisés et la similarité lexicale avec les
 *   tâches existantes de « GolFissa » et bloque par défaut les doublons en renvoyant la tâche existante.
 * - Sauvegarde & simulation obligatoires avant modification en masse : `simulateBulkGolFissaChanges`
 *   calcule le diff complet sans écrire et émet un jeton `planToken` à usage unique (30 min) ;
 *   `applyBulkGolFissaChanges` crée automatiquement une sauvegarde complète en Postgres avant la
 *   première écriture Google Tasks.
 * - Zéro secret en clair en base : le refresh_token Google est chiffré en AES-256-GCM avec une clé
 *   dérivée de `TASKS_MCP_TOKEN`.
 */
import crypto from 'node:crypto';
import {
  config,
  getGoogleTasksListId,
  getGoogleTasksListTitle,
  getGoogleTasksOAuthConfig,
  getGoogleTasksRefreshTokenEnv,
  getTasksMcpToken,
} from '../config.ts';
import { db } from '../db/index.ts';

const GOOGLE_TASKS_API_PROD = 'https://tasks.googleapis.com/tasks/v1';
const GOOGLE_OAUTH_TOKEN_PROD = 'https://oauth2.googleapis.com/token';

const CONNECTION_CACHE_KEY = 'gtasks:connection:v1';
const ACCESS_TOKEN_CACHE_KEY = 'gtasks:access_token:v1';
const LIST_VERIFIED_CACHE_KEY = 'gtasks:list_verified:v1';
const CONNECTION_TTL_MS = 10 * 365 * 24 * 3600_000;
const LIST_VERIFIED_TTL_MS = 10 * 60_000;
const BULK_PLAN_TTL_MS = 30 * 60_000;
const MAX_BULK_OPERATIONS = 100;

function googleTasksApiBase(): string {
  if (!config.isProd && process.env.GOOGLE_TASKS_API_BASE?.trim()) {
    return process.env.GOOGLE_TASKS_API_BASE.trim().replace(/\/+$/, '');
  }
  return GOOGLE_TASKS_API_PROD;
}

function googleOAuthTokenUrl(): string {
  if (!config.isProd && process.env.GOOGLE_OAUTH_TOKEN_URL?.trim()) {
    return process.env.GOOGLE_OAUTH_TOKEN_URL.trim();
  }
  return GOOGLE_OAUTH_TOKEN_PROD;
}

export class GoogleTasksError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'GoogleTasksError';
    this.code = code;
    this.status = status;
  }
}

export interface RawGoogleTask {
  id: string;
  etag?: string;
  title?: string;
  updated?: string;
  selfLink?: string;
  parent?: string;
  position?: string;
  notes?: string;
  status?: 'needsAction' | 'completed';
  due?: string;
  completed?: string;
  deleted?: boolean;
  hidden?: boolean;
  webViewLink?: string;
}

export interface GolFissaTask {
  id: string;
  title: string;
  notes: string;
  due: string | null;
  dueRfc3339: string | null;
  responsible: string | null;
  status: 'needsAction' | 'completed';
  completed: string | null;
  updated: string | null;
  parent: string | null;
  position: string | null;
  hidden: boolean;
  webViewLink: string | null;
}

interface StoredGoogleConnection {
  encryptedRefreshToken: string;
  listId: string;
  listTitle: string;
  connectedAt: string;
}

interface ResolvedList {
  id: string;
  title: string;
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function encryptionKey(): Buffer {
  const secret = getTasksMcpToken();
  if (secret.length < 24) {
    throw new GoogleTasksError('tasks_mcp_not_configured', 'Variable TASKS_MCP_TOKEN manquante ou trop courte (≥ 24 caractères).', 503);
  }
  return crypto.createHash('sha256').update(`golfissa-gtasks-enc-v1:${secret}`).digest();
}

export function encryptSecret(plaintext: string): string {
  const key = encryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptSecret(encoded: string): string | null {
  const parts = encoded.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const key = encryptionKey();
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const data = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

async function cacheGet<T>(key: string): Promise<T | null> {
  const row = await db.get<{ value: string; expires_at: number }>('SELECT value, expires_at FROM api_cache WHERE key = ?', key);
  if (!row || Number(row.expires_at) <= Date.now()) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

async function cacheSet(key: string, value: unknown, ttlMs: number): Promise<void> {
  await db.run(
    `INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`,
    key,
    JSON.stringify(value),
    Date.now() + ttlMs,
  );
}

async function cacheDel(key: string): Promise<void> {
  await db.run('DELETE FROM api_cache WHERE key = ?', key);
}

/** Normalise un titre de liste pour comparaison stricte (insensible à la casse et aux espaces de bord). */
function normListTitle(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Enregistre la connexion Google Tasks chiffrée en base après autorisation OAuth 1-clic. */
export async function saveGoogleTasksConnection(params: {
  refreshToken: string;
  listId: string;
  listTitle: string;
}): Promise<void> {
  const expectedTitle = getGoogleTasksListTitle();
  if (normListTitle(params.listTitle) !== normListTitle(expectedTitle)) {
    throw new GoogleTasksError(
      'list_title_mismatch',
      `Seule la liste « ${expectedTitle} » peut être enregistrée.`,
      403,
    );
  }
  const stored: StoredGoogleConnection = {
    encryptedRefreshToken: encryptSecret(params.refreshToken),
    listId: params.listId,
    listTitle: params.listTitle,
    connectedAt: new Date().toISOString(),
  };
  await cacheSet(CONNECTION_CACHE_KEY, stored, CONNECTION_TTL_MS);
  await cacheDel(ACCESS_TOKEN_CACHE_KEY);
  await cacheDel(LIST_VERIFIED_CACHE_KEY);
}

export async function getGoogleTasksConnectionStatus(): Promise<{
  connected: boolean;
  source: 'db' | 'env' | 'none';
  listId: string | null;
  listTitle: string;
  connectedAt: string | null;
}> {
  const expectedTitle = getGoogleTasksListTitle();
  const envRefresh = getGoogleTasksRefreshTokenEnv();
  if (envRefresh) {
    return {
      connected: true,
      source: 'env',
      listId: getGoogleTasksListId() || null,
      listTitle: expectedTitle,
      connectedAt: null,
    };
  }
  const stored = await cacheGet<StoredGoogleConnection>(CONNECTION_CACHE_KEY);
  if (stored?.encryptedRefreshToken && decryptSecret(stored.encryptedRefreshToken)) {
    return {
      connected: true,
      source: 'db',
      listId: getGoogleTasksListId() || stored.listId,
      listTitle: stored.listTitle || expectedTitle,
      connectedAt: stored.connectedAt,
    };
  }
  return {
    connected: false,
    source: 'none',
    listId: getGoogleTasksListId() || null,
    listTitle: expectedTitle,
    connectedAt: null,
  };
}

/** Déconnecte et efface immédiatement le jeton Google Tasks stocké en base. */
export async function disconnectGoogleTasks(): Promise<void> {
  await cacheDel(CONNECTION_CACHE_KEY);
  await cacheDel(ACCESS_TOKEN_CACHE_KEY);
  await cacheDel(LIST_VERIFIED_CACHE_KEY);
}

async function getRefreshTokenAndPinnedListId(): Promise<{ refreshToken: string; pinnedListId: string | null }> {
  const envRefresh = getGoogleTasksRefreshTokenEnv();
  const envListId = getGoogleTasksListId() || null;
  if (envRefresh) {
    return { refreshToken: envRefresh, pinnedListId: envListId };
  }
  const stored = await cacheGet<StoredGoogleConnection>(CONNECTION_CACHE_KEY);
  if (!stored?.encryptedRefreshToken) {
    throw new GoogleTasksError(
      'google_tasks_not_connected',
      'Google Tasks n’est pas encore connecté. Ouvrez /api/tasks-mcp/google/connect pour autoriser la liste GolFissa.',
      503,
    );
  }
  const decrypted = decryptSecret(stored.encryptedRefreshToken);
  if (!decrypted) {
    throw new GoogleTasksError(
      'google_tasks_token_invalid',
      'Le jeton Google Tasks stocké ne peut plus être déchiffré (TASKS_MCP_TOKEN modifié ?). Reconnectez /api/tasks-mcp/google/connect.',
      503,
    );
  }
  return {
    refreshToken: decrypted,
    pinnedListId: envListId || stored.listId || null,
  };
}

/** Obtient un access_token Google valide (en cache chiffré ~50 min ou rafraîchi via refresh_token). */
export async function getGoogleAccessToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const cached = await cacheGet<{ enc: string }>(ACCESS_TOKEN_CACHE_KEY);
    if (cached?.enc) {
      const dec = decryptSecret(cached.enc);
      if (dec) return dec;
    }
  }

  const oauth = getGoogleTasksOAuthConfig();
  if (!oauth) {
    throw new GoogleTasksError(
      'google_oauth_not_configured',
      'Variables GOOGLE_TASKS_CLIENT_ID et GOOGLE_TASKS_CLIENT_SECRET manquantes.',
      503,
    );
  }
  const { refreshToken } = await getRefreshTokenAndPinnedListId();
  const body = new URLSearchParams({
    client_id: oauth.clientId,
    client_secret: oauth.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch(googleOAuthTokenUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    const errCode = data.error === 'invalid_grant' ? 'google_refresh_token_revoked' : 'google_token_exchange_failed';
    throw new GoogleTasksError(
      errCode,
      `Impossible d’obtenir un jeton Google Tasks (${data.error || res.status}).`,
      502,
    );
  }

  const expiresInSec = Math.max(180, Number(data.expires_in ?? 3600));
  await cacheSet(ACCESS_TOKEN_CACHE_KEY, { enc: encryptSecret(data.access_token) }, (expiresInSec - 120) * 1000);
  return data.access_token;
}

async function googleApiFetch<T>(
  path: string,
  init: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown; accessToken?: string } = {},
): Promise<T> {
  const run = async (token: string) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    const reqInit: RequestInit = {
      method: init.method ?? 'GET',
      headers,
      signal: AbortSignal.timeout(12_000),
    };
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      reqInit.body = JSON.stringify(init.body);
    }
    return fetch(`${googleTasksApiBase()}${path}`, reqInit);
  };

  let token = init.accessToken ?? (await getGoogleAccessToken(false));
  let res = await run(token);
  if (res.status === 401 && !init.accessToken) {
    token = await getGoogleAccessToken(true);
    res = await run(token);
  }

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text.slice(0, 300) };
    }
  }

  if (!res.ok) {
    const errMsg =
      (parsed as { error?: { message?: string } })?.error?.message || `Google Tasks API HTTP ${res.status}`;
    const code = res.status === 404 ? 'task_not_found' : 'google_tasks_api_error';
    throw new GoogleTasksError(code, errMsg, res.status === 404 ? 404 : 502);
  }
  return parsed as T;
}

/**
 * Résout et vérifie strictement l'unique liste « GolFissa » avec un jeton donné
 * (utilisé à la fois au callback de connexion 1-clic et à l'exécution MCP).
 * Ne divulgue ni ne retourne JAMAIS aucune autre liste personnelle.
 */
export async function resolveAndVerifyGolFissaListWithToken(
  accessToken: string,
  explicitListId?: string | null,
): Promise<ResolvedList> {
  const expectedTitle = getGoogleTasksListTitle();
  const expectedNorm = normListTitle(expectedTitle);
  const pinnedId = explicitListId?.trim() || getGoogleTasksListId() || null;

  if (pinnedId) {
    const list = await googleApiFetch<{ id?: string; title?: string }>(
      `/users/@me/lists/${encodeURIComponent(pinnedId)}?fields=id,title`,
      { accessToken },
    );
    if (!list?.id || !list?.title || normListTitle(list.title) !== expectedNorm) {
      throw new GoogleTasksError(
        'list_title_mismatch',
        `Accès refusé : la liste ciblée ne correspond pas exactement à « ${expectedTitle} ».`,
        403,
      );
    }
    return { id: list.id, title: list.title };
  }

  // Découverte strictement filtrée : ne conserve que l'unique liste dont le titre égale exactement « GolFissa »
  const matches: ResolvedList[] = [];
  let pageToken: string | undefined;
  let guard = 0;
  do {
    guard += 1;
    const qs = new URLSearchParams({ maxResults: '100', fields: 'items(id,title),nextPageToken' });
    if (pageToken) qs.set('pageToken', pageToken);
    const page = await googleApiFetch<{ items?: Array<{ id?: string; title?: string }>; nextPageToken?: string }>(
      `/users/@me/lists?${qs.toString()}`,
      { accessToken },
    );
    for (const item of page.items ?? []) {
      if (item.id && item.title && normListTitle(item.title) === expectedNorm) {
        matches.push({ id: item.id, title: item.title });
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken && guard < 10);

  if (matches.length === 0) {
    throw new GoogleTasksError(
      'list_not_found',
      `Liste Google Tasks « ${expectedTitle} » introuvable. Aucune autre liste n’est accessible.`,
      404,
    );
  }
  if (matches.length > 1) {
    throw new GoogleTasksError(
      'ambiguous_list',
      `Plusieurs listes portent le nom « ${expectedTitle} ». Définissez GOOGLE_TASKS_LIST_ID pour lever l’ambiguïté.`,
      409,
    );
  }
  return matches[0];
}

export async function resolveLockedGolFissaList(): Promise<ResolvedList> {
  const expectedTitle = getGoogleTasksListTitle();
  const envListId = getGoogleTasksListId() || null;

  const cached = await cacheGet<ResolvedList & { expectedTitle: string; envListId: string | null }>(LIST_VERIFIED_CACHE_KEY);
  if (
    cached &&
    cached.expectedTitle === expectedTitle &&
    cached.envListId === envListId &&
    normListTitle(cached.title) === normListTitle(expectedTitle)
  ) {
    return { id: cached.id, title: cached.title };
  }

  const { pinnedListId } = await getRefreshTokenAndPinnedListId();
  const accessToken = await getGoogleAccessToken(false);
  const resolved = await resolveAndVerifyGolFissaListWithToken(accessToken, envListId || pinnedListId);
  await cacheSet(
    LIST_VERIFIED_CACHE_KEY,
    { id: resolved.id, title: resolved.title, expectedTitle, envListId },
    LIST_VERIFIED_TTL_MS,
  );
  return resolved;
}

// ---------------------------------------------------------------------------
// Parsing & mise à jour non destructive : responsable, notes, échéances, anti-doublon
// ---------------------------------------------------------------------------

const RESPONSIBLE_LINE_RE = /^(?:responsable|owner|assign[ée]\s*[àa])\s*[:\-]\s*(.+)$/i;
const TITLE_TAG_PREFIX_RE = /^\[([^\]]{1,40})\]\s*/;

export function parseResponsibleFromTask(title: string, notes: string): string | null {
  for (const line of notes.split(/\r?\n/)) {
    const m = line.trim().match(RESPONSIBLE_LINE_RE);
    if (m && m[1]?.trim()) return m[1].trim();
  }
  const tm = title.trim().match(TITLE_TAG_PREFIX_RE);
  if (tm && tm[1]?.trim()) return tm[1].trim();
  return null;
}

/**
 * Met à jour uniquement la ligne `Responsable : <nom>` dans `notes`, sans jamais effacer
 * le reste des notes ni l'historique existant.
 */
export function applyResponsibleToNotes(existingNotes: string, responsible: string | null | undefined): string {
  if (responsible === undefined) return existingNotes;
  const clean = responsible === null ? '' : responsible.replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
  const lines = existingNotes ? existingNotes.split(/\r?\n/) : [];
  let replaced = false;
  const next: string[] = [];

  for (const line of lines) {
    if (RESPONSIBLE_LINE_RE.test(line.trim())) {
      if (clean && !replaced) {
        next.push(`Responsable : ${clean}`);
        replaced = true;
      }
      // Si clean est vide (suppression du responsable) ou doublon de ligne Responsable, on omet cette ligne
      continue;
    }
    next.push(line);
  }

  if (clean && !replaced) {
    next.unshift(`Responsable : ${clean}`);
  }
  return next.join('\n').trim();
}

export function applyAppendNote(existingNotes: string, appendNote: string | null | undefined): string {
  const extra = (appendNote ?? '').trim();
  if (!extra) return existingNotes;
  if (!existingNotes.trim()) return extra;
  return `${existingNotes.trimEnd()}\n${extra}`;
}

export function parseDueDateIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/** Valide et normalise une échéance en RFC 3339 (`YYYY-MM-DDT00:00:00.000Z`) ou `null` pour effacer. */
export function normalizeDueInput(due: string | null | undefined): string | null | undefined {
  if (due === undefined) return undefined;
  if (due === null || due.trim() === '') return null;
  const m = due.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  if (!m) {
    throw new GoogleTasksError('invalid_due_date', `Format d’échéance invalide (« ${due} ») : attendu AAAA-MM-JJ.`, 400);
  }
  const yyyy = Number(m[1]);
  const mm = Number(m[2]);
  const dd = Number(m[3]);
  const d = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (d.getUTCFullYear() !== yyyy || d.getUTCMonth() + 1 !== mm || d.getUTCDate() !== dd) {
    throw new GoogleTasksError('invalid_due_date', `Date d’échéance inexistante (« ${due} »).`, 400);
  }
  return `${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`;
}

export function toGolFissaTask(raw: RawGoogleTask): GolFissaTask {
  const title = (raw.title ?? '').trim();
  const notes = raw.notes ?? '';
  return {
    id: raw.id,
    title,
    notes,
    due: parseDueDateIso(raw.due),
    dueRfc3339: raw.due ?? null,
    responsible: parseResponsibleFromTask(title, notes),
    status: raw.status === 'completed' ? 'completed' : 'needsAction',
    completed: raw.completed ?? null,
    updated: raw.updated ?? null,
    parent: raw.parent ?? null,
    position: raw.position ?? null,
    hidden: Boolean(raw.hidden),
    webViewLink: raw.webViewLink ?? null,
  };
}

export function normalizeTitleForDedup(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(TITLE_TAG_PREFIX_RE, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function titleTokens(norm: string): Set<string> {
  return new Set(norm.split(' ').filter((w) => w.length >= 2));
}

export interface DuplicateMatch {
  taskId: string;
  title: string;
  status: 'needsAction' | 'completed';
  due: string | null;
  responsible: string | null;
  reason: 'exact_title' | 'high_similarity' | 'similar_title';
  similarity: number;
}

export function findDuplicateMatches(candidateTitle: string, existingTasks: GolFissaTask[]): DuplicateMatch[] {
  const normCand = normalizeTitleForDedup(candidateTitle);
  if (!normCand) return [];
  const candTokens = titleTokens(normCand);
  const matches: DuplicateMatch[] = [];

  for (const t of existingTasks) {
    const normEx = normalizeTitleForDedup(t.title);
    if (!normEx) continue;

    if (normCand === normEx) {
      matches.push({
        taskId: t.id,
        title: t.title,
        status: t.status,
        due: t.due,
        responsible: t.responsible,
        reason: 'exact_title',
        similarity: 1,
      });
      continue;
    }

    // Pour les tâches déjà clôturées, on ne bloque que sur égalité exacte (évite les faux positifs sur tâches récurrentes)
    if (t.status === 'completed') continue;

    const exTokens = titleTokens(normEx);
    if (candTokens.size >= 2 && exTokens.size >= 2) {
      let inter = 0;
      for (const tok of candTokens) if (exTokens.has(tok)) inter += 1;
      const union = candTokens.size + exTokens.size - inter;
      const jaccard = union > 0 ? inter / union : 0;
      if (jaccard >= 0.85) {
        matches.push({
          taskId: t.id,
          title: t.title,
          status: t.status,
          due: t.due,
          responsible: t.responsible,
          reason: 'high_similarity',
          similarity: Math.round(jaccard * 100) / 100,
        });
        continue;
      }
    }

    const shorter = Math.min(normCand.length, normEx.length);
    const longer = Math.max(normCand.length, normEx.length);
    if (shorter >= 16 && shorter / longer >= 0.78 && (normCand.includes(normEx) || normEx.includes(normCand))) {
      matches.push({
        taskId: t.id,
        title: t.title,
        status: t.status,
        due: t.due,
        responsible: t.responsible,
        reason: 'similar_title',
        similarity: Math.round((shorter / longer) * 100) / 100,
      });
    }
  }

  return matches.sort((a, b) => b.similarity - a.similarity);
}

export function detectDuplicateGroups(tasks: GolFissaTask[]) {
  const byNorm = new Map<string, GolFissaTask[]>();
  for (const t of tasks) {
    const key = normalizeTitleForDedup(t.title);
    if (!key) continue;
    const arr = byNorm.get(key) ?? [];
    arr.push(t);
    byNorm.set(key, arr);
  }
  return Array.from(byNorm.entries())
    .filter(([, arr]) => arr.length > 1)
    .map(([normalizedTitle, group]) => ({
      normalizedTitle,
      count: group.length,
      tasks: group.map((t) => ({ id: t.id, title: t.title, status: t.status, due: t.due, responsible: t.responsible })),
    }));
}

// ---------------------------------------------------------------------------
// Lecture paginée complète (gère 91+ tâches sans troncature)
// ---------------------------------------------------------------------------

export async function fetchAllRawGolFissaTasks(
  list: ResolvedList,
  opts: { showCompleted?: boolean; showHidden?: boolean; accessToken?: string } = {},
): Promise<RawGoogleTask[]> {
  const showCompleted = opts.showCompleted ?? true;
  const showHidden = opts.showHidden ?? true;
  const all: RawGoogleTask[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    pages += 1;
    const qs = new URLSearchParams({
      maxResults: '100',
      showCompleted: String(showCompleted),
      showHidden: String(showHidden),
      showDeleted: 'false',
    });
    if (pageToken) qs.set('pageToken', pageToken);
    const page = await googleApiFetch<{ items?: RawGoogleTask[]; nextPageToken?: string }>(
      `/lists/${encodeURIComponent(list.id)}/tasks?${qs.toString()}`,
      { accessToken: opts.accessToken },
    );
    for (const item of page.items ?? []) {
      if (item?.id && !item.deleted) all.push(item);
    }
    pageToken = page.nextPageToken;
  } while (pageToken && pages < 50);

  return all;
}

export interface ListTasksOptions {
  status?: 'all' | 'open' | 'completed';
  responsible?: string;
  dueBefore?: string;
  dueAfter?: string;
  overdueOnly?: boolean;
  search?: string;
  includeHidden?: boolean;
  includeNotes?: boolean;
  detectDuplicates?: boolean;
}

export async function listGolFissaTasks(opts: ListTasksOptions = {}) {
  const list = await resolveLockedGolFissaList();
  const rawTasks = await fetchAllRawGolFissaTasks(list, {
    showCompleted: opts.status !== 'open',
    showHidden: opts.includeHidden ?? true,
  });
  const allTasks = rawTasks.map(toGolFissaTask);
  const todayIso = new Date().toISOString().slice(0, 10);

  const byResponsible: Record<string, number> = {};
  let openCount = 0;
  let completedCount = 0;
  let overdueCount = 0;

  for (const t of allTasks) {
    if (t.status === 'completed') completedCount += 1;
    else {
      openCount += 1;
      if (t.due && t.due < todayIso) overdueCount += 1;
    }
    const respKey = t.responsible || '(non assigné)';
    byResponsible[respKey] = (byResponsible[respKey] ?? 0) + 1;
  }

  const respFilter = opts.responsible?.trim().toLowerCase() || '';
  const searchFilter = opts.search?.trim().toLowerCase() || '';
  const dueBefore = opts.dueBefore ? parseDueDateIso(opts.dueBefore) : null;
  const dueAfter = opts.dueAfter ? parseDueDateIso(opts.dueAfter) : null;

  const filtered = allTasks.filter((t) => {
    if (opts.status === 'open' && t.status !== 'needsAction') return false;
    if (opts.status === 'completed' && t.status !== 'completed') return false;
    if (opts.overdueOnly && (t.status !== 'needsAction' || !t.due || t.due >= todayIso)) return false;
    if (respFilter && !(t.responsible ?? '').toLowerCase().includes(respFilter)) return false;
    if (dueBefore && (!t.due || t.due > dueBefore)) return false;
    if (dueAfter && (!t.due || t.due < dueAfter)) return false;
    if (searchFilter) {
      const hay = `${t.title}\n${t.notes}`.toLowerCase();
      if (!hay.includes(searchFilter)) return false;
    }
    return true;
  });

  const includeNotes = opts.includeNotes ?? true;
  const tasksOut = filtered.map((t) =>
    includeNotes
      ? t
      : {
          id: t.id,
          title: t.title,
          due: t.due,
          responsible: t.responsible,
          status: t.status,
          completed: t.completed,
          updated: t.updated,
          parent: t.parent,
          position: t.position,
          hidden: t.hidden,
        },
  );

  return {
    list: { id: list.id, title: list.title, scope: 'locked_single_list' as const },
    summary: {
      totalInList: allTasks.length,
      openCount,
      completedCount,
      overdueCount,
      filteredCount: tasksOut.length,
      byResponsible,
    },
    ...(opts.detectDuplicates ? { duplicateGroups: detectDuplicateGroups(allTasks) } : {}),
    tasks: tasksOut,
  };
}

export async function getGolFissaTask(taskId: string) {
  const cleanId = taskId.trim();
  if (!cleanId) throw new GoogleTasksError('invalid_task_id', 'taskId requis.', 400);
  const list = await resolveLockedGolFissaList();
  const raw = await googleApiFetch<RawGoogleTask>(
    `/lists/${encodeURIComponent(list.id)}/tasks/${encodeURIComponent(cleanId)}`,
  );
  if (!raw?.id || raw.deleted) {
    throw new GoogleTasksError('task_not_found', `Tâche ${cleanId} introuvable dans la liste « ${list.title} ».`, 404);
  }
  const all = (await fetchAllRawGolFissaTasks(list, { showCompleted: true, showHidden: true })).map(toGolFissaTask);
  const subtasks = all.filter((t) => t.parent === raw.id);
  return {
    list: { id: list.id, title: list.title },
    task: toGolFissaTask(raw),
    subtasks,
  };
}

// ---------------------------------------------------------------------------
// Journal d'audit & sauvegardes persistantes (Postgres)
// ---------------------------------------------------------------------------

async function recordAuditLog(params: {
  action: string;
  listId: string;
  taskId?: string | null;
  backupId?: string | null;
  before?: unknown;
  after?: unknown;
}) {
  await db.run(
    `INSERT INTO google_tasks_audit_log (id, action, list_id, task_id, backup_id, before_json, after_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    `gta_${crypto.randomBytes(10).toString('hex')}`,
    params.action,
    params.listId,
    params.taskId ?? null,
    params.backupId ?? null,
    params.before !== undefined ? JSON.stringify(params.before) : null,
    params.after !== undefined ? JSON.stringify(params.after) : null,
  );
}

export async function createGolFissaBackup(reason = 'Sauvegarde manuelle', createdBy = 'mcp') {
  const list = await resolveLockedGolFissaList();
  const rawTasks = await fetchAllRawGolFissaTasks(list, { showCompleted: true, showHidden: true });
  const tasks = rawTasks.map(toGolFissaTask);
  const openCount = tasks.filter((t) => t.status === 'needsAction').length;
  const completedCount = tasks.length - openCount;
  const backupId = `gtb_${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}_${crypto.randomBytes(4).toString('hex')}`;
  const payload = {
    listId: list.id,
    listTitle: list.title,
    capturedAt: new Date().toISOString(),
    taskCount: tasks.length,
    rawTasks,
    tasks,
  };

  await db.run(
    `INSERT INTO google_tasks_backups (id, list_id, list_title, task_count, open_count, completed_count, reason, created_by, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    backupId,
    list.id,
    list.title,
    tasks.length,
    openCount,
    completedCount,
    reason.trim().slice(0, 200) || 'Sauvegarde',
    createdBy,
    JSON.stringify(payload),
  );

  return {
    backupId,
    list: { id: list.id, title: list.title },
    taskCount: tasks.length,
    openCount,
    completedCount,
    reason: reason.trim().slice(0, 200) || 'Sauvegarde',
    createdAt: payload.capturedAt,
  };
}

export async function listGolFissaBackups(limit = 20) {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const rows = await db.all<{
    id: string;
    list_id: string;
    list_title: string;
    task_count: number;
    open_count: number;
    completed_count: number;
    reason: string | null;
    created_by: string;
    created_at: string;
  }>(
    `SELECT id, list_id, list_title, task_count, open_count, completed_count, reason, created_by, created_at
     FROM google_tasks_backups ORDER BY created_at DESC LIMIT ?`,
    safeLimit,
  );
  return {
    count: rows.length,
    backups: rows.map((r) => ({
      backupId: r.id,
      listId: r.list_id,
      listTitle: r.list_title,
      taskCount: Number(r.task_count),
      openCount: Number(r.open_count),
      completedCount: Number(r.completed_count),
      reason: r.reason,
      createdBy: r.created_by,
      createdAt: r.created_at,
    })),
  };
}

export async function getGolFissaBackup(backupId: string) {
  const row = await db.get<{
    id: string;
    list_id: string;
    list_title: string;
    task_count: number;
    open_count: number;
    completed_count: number;
    reason: string | null;
    created_by: string;
    payload_json: string;
    created_at: string;
  }>('SELECT * FROM google_tasks_backups WHERE id = ?', backupId.trim());
  if (!row) {
    throw new GoogleTasksError('backup_not_found', `Sauvegarde ${backupId} introuvable.`, 404);
  }
  const parsed = JSON.parse(row.payload_json) as { tasks?: GolFissaTask[]; rawTasks?: RawGoogleTask[]; capturedAt?: string };
  return {
    backupId: row.id,
    listId: row.list_id,
    listTitle: row.list_title,
    taskCount: Number(row.task_count),
    openCount: Number(row.open_count),
    completedCount: Number(row.completed_count),
    reason: row.reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
    tasks: parsed.tasks ?? (parsed.rawTasks ?? []).map(toGolFissaTask),
  };
}

// ---------------------------------------------------------------------------
// Création, modification in-place (PATCH) et clôture
// ---------------------------------------------------------------------------

export interface CreateTaskInput {
  title: string;
  notes?: string;
  due?: string | null;
  responsible?: string;
  parentTaskId?: string;
  allowDuplicate?: boolean;
}

export async function createGolFissaTask(input: CreateTaskInput, opts: { backupId?: string | null } = {}) {
  const title = input.title.trim().slice(0, 1024);
  if (!title) throw new GoogleTasksError('invalid_title', 'Le titre de la tâche est requis.', 400);

  const list = await resolveLockedGolFissaList();
  const existing = (await fetchAllRawGolFissaTasks(list, { showCompleted: true, showHidden: true })).map(toGolFissaTask);

  if (input.parentTaskId) {
    const parentExists = existing.some((t) => t.id === input.parentTaskId!.trim());
    if (!parentExists) {
      throw new GoogleTasksError('parent_not_found', `Tâche parente ${input.parentTaskId} introuvable dans « ${list.title} ».`, 404);
    }
  }

  const duplicates = findDuplicateMatches(title, existing);
  if (duplicates.length > 0 && !input.allowDuplicate) {
    return {
      created: false as const,
      duplicateBlocked: true as const,
      list: { id: list.id, title: list.title },
      message:
        'Doublon potentiel détecté dans la liste GolFissa : création bloquée pour préserver les identifiants et l’historique. Utilisez updateTask sur la tâche existante (ou allowDuplicate=true si réellement distincte).',
      duplicates,
    };
  }

  const dueRfc3339 = normalizeDueInput(input.due);
  const notes = applyResponsibleToNotes(input.notes ?? '', input.responsible);
  const payload: Record<string, unknown> = { title };
  if (notes) payload.notes = notes;
  if (dueRfc3339) payload.due = dueRfc3339;

  const qs = input.parentTaskId ? `?parent=${encodeURIComponent(input.parentTaskId.trim())}` : '';
  const createdRaw = await googleApiFetch<RawGoogleTask>(
    `/lists/${encodeURIComponent(list.id)}/tasks${qs}`,
    { method: 'POST', body: payload },
  );
  const task = toGolFissaTask(createdRaw);
  await recordAuditLog({
    action: 'create',
    listId: list.id,
    taskId: task.id,
    backupId: opts.backupId ?? null,
    after: task,
  });

  return {
    created: true as const,
    duplicateBlocked: false as const,
    list: { id: list.id, title: list.title },
    task,
  };
}

export interface UpdateTaskInput {
  taskId: string;
  title?: string;
  due?: string | null;
  responsible?: string | null;
  notes?: string;
  appendNote?: string;
  status?: 'needsAction' | 'completed';
}

function computePatchForTask(existing: GolFissaTask, input: UpdateTaskInput) {
  const patch: Record<string, unknown> = {};

  const nextTitle = input.title !== undefined ? input.title.trim().slice(0, 1024) : existing.title;
  if (input.title !== undefined && !nextTitle) {
    throw new GoogleTasksError('invalid_title', 'Le titre ne peut pas être vide.', 400);
  }
  if (nextTitle !== existing.title) patch.title = nextTitle;

  const dueNorm = normalizeDueInput(input.due);
  let nextDue = existing.due;
  if (dueNorm !== undefined) {
    const targetIso = dueNorm ? parseDueDateIso(dueNorm) : null;
    if (targetIso !== existing.due) {
      patch.due = dueNorm; // RFC 3339 string ou null
      nextDue = targetIso;
    }
  }

  let nextNotes = input.notes !== undefined ? input.notes : existing.notes;
  if (input.responsible !== undefined) {
    nextNotes = applyResponsibleToNotes(nextNotes, input.responsible);
  }
  if (input.appendNote) {
    nextNotes = applyAppendNote(nextNotes, input.appendNote);
  }
  if (nextNotes !== existing.notes) {
    patch.notes = nextNotes;
  }

  let nextStatus = existing.status;
  if (input.status !== undefined && input.status !== existing.status) {
    patch.status = input.status;
    if (input.status === 'needsAction') {
      patch.completed = null;
    }
    nextStatus = input.status;
  }

  const nextResponsible = parseResponsibleFromTask(nextTitle, nextNotes);
  return {
    patch,
    hasChanges: Object.keys(patch).length > 0,
    previewAfter: {
      id: existing.id,
      title: nextTitle,
      due: nextDue,
      responsible: nextResponsible,
      status: nextStatus,
      notes: nextNotes,
    },
  };
}

export async function updateGolFissaTask(input: UpdateTaskInput, opts: { backupId?: string | null } = {}) {
  const cleanId = input.taskId.trim();
  if (!cleanId) throw new GoogleTasksError('invalid_task_id', 'taskId requis.', 400);
  const list = await resolveLockedGolFissaList();
  const currentRaw = await googleApiFetch<RawGoogleTask>(
    `/lists/${encodeURIComponent(list.id)}/tasks/${encodeURIComponent(cleanId)}`,
  );
  if (!currentRaw?.id || currentRaw.deleted) {
    throw new GoogleTasksError('task_not_found', `Tâche ${cleanId} introuvable dans « ${list.title} ».`, 404);
  }
  const before = toGolFissaTask(currentRaw);
  const { patch, hasChanges } = computePatchForTask(before, input);

  if (!hasChanges) {
    return {
      updated: false as const,
      noOp: true as const,
      list: { id: list.id, title: list.title },
      task: before,
    };
  }

  const patchedRaw = await googleApiFetch<RawGoogleTask>(
    `/lists/${encodeURIComponent(list.id)}/tasks/${encodeURIComponent(cleanId)}`,
    { method: 'PATCH', body: patch },
  );
  const after = toGolFissaTask(patchedRaw);
  await recordAuditLog({
    action: 'update',
    listId: list.id,
    taskId: after.id,
    backupId: opts.backupId ?? null,
    before,
    after,
  });

  return {
    updated: true as const,
    noOp: false as const,
    list: { id: list.id, title: list.title },
    before: { title: before.title, due: before.due, responsible: before.responsible, status: before.status },
    task: after,
  };
}

export async function completeGolFissaTask(
  params: { taskId: string; completionNote?: string },
  opts: { backupId?: string | null } = {},
) {
  return updateGolFissaTask(
    {
      taskId: params.taskId,
      status: 'completed',
      appendNote: params.completionNote,
    },
    opts,
  );
}

// ---------------------------------------------------------------------------
// Simulation obligatoire (`planToken`) + sauvegarde automatique + exécution en masse
// ---------------------------------------------------------------------------

export type BulkTaskOperation =
  | {
      op: 'create';
      title: string;
      notes?: string;
      due?: string | null;
      responsible?: string;
      parentTaskId?: string;
      allowDuplicate?: boolean;
    }
  | {
      op: 'update';
      taskId: string;
      title?: string;
      due?: string | null;
      responsible?: string | null;
      notes?: string;
      appendNote?: string;
      status?: 'needsAction' | 'completed';
    }
  | {
      op: 'complete';
      taskId: string;
      completionNote?: string;
    }
  | {
      op: 'reopen';
      taskId: string;
      note?: string;
    };

interface StoredBulkPlan {
  listId: string;
  listTitle: string;
  createdAt: string;
  fingerprint: string;
  operations: BulkTaskOperation[];
}

export async function simulateBulkGolFissaChanges(operations: BulkTaskOperation[]) {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new GoogleTasksError('empty_bulk_plan', 'Au moins une opération est requise pour la simulation.', 400);
  }
  if (operations.length > MAX_BULK_OPERATIONS) {
    throw new GoogleTasksError('too_many_operations', `Maximum ${MAX_BULK_OPERATIONS} opérations par lot.`, 400);
  }

  const list = await resolveLockedGolFissaList();
  const liveTasks = (await fetchAllRawGolFissaTasks(list, { showCompleted: true, showHidden: true })).map(toGolFissaTask);
  const byId = new Map(liveTasks.map((t) => [t.id, t]));
  const simulatedPool = [...liveTasks];

  const items: Array<Record<string, unknown>> = [];
  const executableOps: BulkTaskOperation[] = [];
  let willCreate = 0;
  let willUpdate = 0;
  let willComplete = 0;
  let willReopen = 0;
  let noOpCount = 0;
  let duplicateBlockedCount = 0;
  let errorCount = 0;

  for (let i = 0; i < operations.length; i++) {
    const op = operations[i];
    try {
      if (op.op === 'create') {
        const title = op.title.trim().slice(0, 1024);
        if (!title) throw new GoogleTasksError('invalid_title', 'Titre vide.', 400);
        const dueNorm = normalizeDueInput(op.due);
        if (op.parentTaskId && !byId.has(op.parentTaskId.trim())) {
          throw new GoogleTasksError('parent_not_found', `Tâche parente ${op.parentTaskId} introuvable dans GolFissa.`, 404);
        }
        const dups = findDuplicateMatches(title, simulatedPool);
        if (dups.length > 0 && !op.allowDuplicate) {
          duplicateBlockedCount += 1;
          items.push({ index: i, op: 'create', status: 'duplicate_blocked', title, duplicates: dups });
          continue;
        }
        const nextNotes = applyResponsibleToNotes(op.notes ?? '', op.responsible);
        const preview: GolFissaTask = {
          id: `(nouveau #${i})`,
          title,
          notes: nextNotes,
          due: dueNorm ? parseDueDateIso(dueNorm) : null,
          dueRfc3339: dueNorm ?? null,
          responsible: parseResponsibleFromTask(title, nextNotes),
          status: 'needsAction',
          completed: null,
          updated: null,
          parent: op.parentTaskId?.trim() || null,
          position: null,
          hidden: false,
          webViewLink: null,
        };
        simulatedPool.push(preview);
        executableOps.push(op);
        willCreate += 1;
        items.push({ index: i, op: 'create', status: 'will_apply', after: preview });
        continue;
      }

      const taskId = op.taskId.trim();
      const existing = byId.get(taskId);
      if (!existing) {
        throw new GoogleTasksError('task_not_found', `Tâche ${taskId} introuvable dans la liste « ${list.title} ».`, 404);
      }

      const updateInput: UpdateTaskInput =
        op.op === 'complete'
          ? { taskId, status: 'completed', appendNote: op.completionNote }
          : op.op === 'reopen'
            ? { taskId, status: 'needsAction', appendNote: op.note }
            : op;

      const { hasChanges, previewAfter } = computePatchForTask(existing, updateInput);
      if (!hasChanges) {
        noOpCount += 1;
        items.push({
          index: i,
          op: op.op,
          taskId,
          status: 'no_op',
          title: existing.title,
        });
        continue;
      }

      // Met à jour la vue simulée si la même tâche est touchée plusieurs fois dans le lot
      byId.set(taskId, {
        ...existing,
        title: previewAfter.title,
        due: previewAfter.due,
        responsible: previewAfter.responsible,
        status: previewAfter.status,
        notes: previewAfter.notes,
      });

      executableOps.push(op);
      if (op.op === 'complete') willComplete += 1;
      else if (op.op === 'reopen') willReopen += 1;
      else willUpdate += 1;

      items.push({
        index: i,
        op: op.op,
        taskId,
        status: 'will_apply',
        before: {
          title: existing.title,
          due: existing.due,
          responsible: existing.responsible,
          status: existing.status,
          notes: existing.notes,
        },
        after: previewAfter,
      });
    } catch (e) {
      errorCount += 1;
      items.push({
        index: i,
        op: op.op,
        taskId: 'taskId' in op ? op.taskId : undefined,
        status: 'error',
        error: (e as Error).message,
      });
    }
  }

  let planToken: string | null = null;
  if (executableOps.length > 0) {
    planToken = `gt_plan_${crypto.randomBytes(24).toString('base64url')}`;
    const stored: StoredBulkPlan = {
      listId: list.id,
      listTitle: list.title,
      createdAt: new Date().toISOString(),
      fingerprint: sha256Hex(JSON.stringify(executableOps)),
      operations: executableOps,
    };
    await cacheSet(`gtasks:plan:${sha256Hex(planToken)}`, stored, BULK_PLAN_TTL_MS);
  }

  return {
    dryRun: true as const,
    writesPerformed: 0,
    list: { id: list.id, title: list.title },
    summary: {
      requested: operations.length,
      actionable: executableOps.length,
      willCreate,
      willUpdate,
      willComplete,
      willReopen,
      noOpCount,
      duplicateBlockedCount,
      errorCount,
    },
    planToken,
    planExpiresInMinutes: planToken ? 30 : 0,
    nextStep: planToken
      ? 'Présentez ce récapitulatif avant/après à l’utilisateur, puis appelez applyBulkTaskChanges(planToken, confirm=true). Une sauvegarde complète en base sera créée automatiquement avant toute écriture.'
      : 'Aucune modification applicable : aucun jeton d’exécution émis.',
    items,
  };
}

export async function applyBulkGolFissaChanges(params: {
  planToken: string;
  confirm: boolean;
  backupReason?: string;
}) {
  if (!params.confirm) {
    throw new GoogleTasksError(
      'confirmation_required',
      'confirm=true est obligatoire pour exécuter un lot après simulation.',
      400,
    );
  }
  const token = params.planToken.trim();
  if (!token.startsWith('gt_plan_')) {
    throw new GoogleTasksError('invalid_plan_token', 'planToken invalide. Lancez d’abord simulateBulkTaskChanges.', 400);
  }

  const row = await db.get<{ value: string; expires_at: number }>(
    'DELETE FROM api_cache WHERE key = ? RETURNING value, expires_at',
    `gtasks:plan:${sha256Hex(token)}`,
  );
  if (!row || Number(row.expires_at) <= Date.now()) {
    throw new GoogleTasksError(
      'plan_token_expired',
      'planToken expiré ou déjà consommé. Relancez simulateBulkTaskChanges pour obtenir un nouveau plan.',
      409,
    );
  }

  const plan = JSON.parse(row.value) as StoredBulkPlan;
  const list = await resolveLockedGolFissaList();
  if (plan.listId !== list.id) {
    throw new GoogleTasksError('list_mismatch', 'La liste GolFissa a changé depuis la simulation. Relancez simulateBulkTaskChanges.', 409);
  }

  // SAUVEGARDE AUTOMATIQUE OBLIGATOIRE AVANT LA PREMIÈRE ÉCRITURE
  const backup = await createGolFissaBackup(
    params.backupReason?.trim() || `Sauvegarde auto avant lot (${plan.operations.length} opérations)`,
    'bulk_apply_auto',
  );

  const results: Array<Record<string, unknown>> = [];
  let applied = 0;
  let skipped = 0;
  let errors = 0;

  for (let i = 0; i < plan.operations.length; i++) {
    const op = plan.operations[i];
    try {
      if (op.op === 'create') {
        const res = await createGolFissaTask(op, { backupId: backup.backupId });
        if (res.created) {
          applied += 1;
          results.push({ index: i, op: 'create', status: 'applied', taskId: res.task.id, title: res.task.title });
        } else {
          skipped += 1;
          results.push({ index: i, op: 'create', status: 'duplicate_blocked', title: op.title, duplicates: res.duplicates });
        }
      } else if (op.op === 'complete') {
        const res = await completeGolFissaTask({ taskId: op.taskId, completionNote: op.completionNote }, { backupId: backup.backupId });
        if (res.updated) applied += 1;
        else skipped += 1;
        results.push({ index: i, op: 'complete', status: res.updated ? 'applied' : 'no_op', taskId: res.task.id });
      } else if (op.op === 'reopen') {
        const res = await updateGolFissaTask(
          { taskId: op.taskId, status: 'needsAction', appendNote: op.note },
          { backupId: backup.backupId },
        );
        if (res.updated) applied += 1;
        else skipped += 1;
        results.push({ index: i, op: 'reopen', status: res.updated ? 'applied' : 'no_op', taskId: res.task.id });
      } else {
        const res = await updateGolFissaTask(op, { backupId: backup.backupId });
        if (res.updated) applied += 1;
        else skipped += 1;
        results.push({ index: i, op: 'update', status: res.updated ? 'applied' : 'no_op', taskId: res.task.id });
      }
    } catch (e) {
      errors += 1;
      results.push({
        index: i,
        op: op.op,
        taskId: 'taskId' in op ? op.taskId : undefined,
        status: 'error',
        error: (e as Error).message,
      });
    }
  }

  return {
    list: { id: list.id, title: list.title },
    backupId: backup.backupId,
    backupTaskCount: backup.taskCount,
    summary: {
      totalPlanned: plan.operations.length,
      applied,
      skipped,
      errors,
    },
    results,
  };
}

/**
 * Simule (`dryRun: true`) ou restaure (`dryRun: false, confirm: true`) les tâches d'une sauvegarde
 * exclusivement par `PATCH` sur leurs IDs existants (zéro suppression).
 */
export async function restoreGolFissaFromBackup(params: {
  backupId: string;
  dryRun?: boolean;
  confirm?: boolean;
  taskIds?: string[];
}) {
  const dryRun = params.dryRun ?? true;
  if (!dryRun && !params.confirm) {
    throw new GoogleTasksError('confirmation_required', 'confirm=true est requis lorsque dryRun=false.', 400);
  }

  const backup = await getGolFissaBackup(params.backupId);
  const list = await resolveLockedGolFissaList();
  if (backup.listId !== list.id) {
    throw new GoogleTasksError('list_mismatch', 'Cette sauvegarde appartient à un autre identifiant de liste.', 409);
  }

  const liveTasks = (await fetchAllRawGolFissaTasks(list, { showCompleted: true, showHidden: true })).map(toGolFissaTask);
  const liveById = new Map(liveTasks.map((t) => [t.id, t]));
  const filterSet = params.taskIds?.length ? new Set(params.taskIds.map((s) => s.trim())) : null;

  const diffs: Array<{
    taskId: string;
    before: { title: string; due: string | null; status: string; notes: string };
    after: { title: string; due: string | null; status: string; notes: string };
    patch: Record<string, unknown>;
  }> = [];

  for (const snap of backup.tasks) {
    if (filterSet && !filterSet.has(snap.id)) continue;
    const live = liveById.get(snap.id);
    if (!live) continue; // Ne recrée ni ne supprime jamais
    const patch: Record<string, unknown> = {};
    if (live.title !== snap.title) patch.title = snap.title;
    if (live.notes !== snap.notes) patch.notes = snap.notes;
    if (live.due !== snap.due) patch.due = snap.due ? `${snap.due}T00:00:00.000Z` : null;
    if (live.status !== snap.status) {
      patch.status = snap.status;
      if (snap.status === 'needsAction') patch.completed = null;
    }
    if (Object.keys(patch).length > 0) {
      diffs.push({
        taskId: snap.id,
        before: { title: live.title, due: live.due, status: live.status, notes: live.notes },
        after: { title: snap.title, due: snap.due, status: snap.status, notes: snap.notes },
        patch,
      });
    }
  }

  if (dryRun) {
    return {
      dryRun: true as const,
      backupId: backup.backupId,
      list: { id: list.id, title: list.title },
      tasksToRestore: diffs.length,
      changes: diffs.map(({ taskId, before, after }) => ({ taskId, before, after })),
    };
  }

  const safetyBackup = await createGolFissaBackup(`Sauvegarde auto avant restauration de ${backup.backupId}`, 'restore_auto');
  let restored = 0;
  const errors: Array<{ taskId: string; error: string }> = [];

  for (const d of diffs) {
    try {
      const patchedRaw = await googleApiFetch<RawGoogleTask>(
        `/lists/${encodeURIComponent(list.id)}/tasks/${encodeURIComponent(d.taskId)}`,
        { method: 'PATCH', body: d.patch },
      );
      restored += 1;
      await recordAuditLog({
        action: 'restore',
        listId: list.id,
        taskId: d.taskId,
        backupId: safetyBackup.backupId,
        before: d.before,
        after: toGolFissaTask(patchedRaw),
      });
    } catch (e) {
      errors.push({ taskId: d.taskId, error: (e as Error).message });
    }
  }

  return {
    dryRun: false as const,
    restoredFromBackupId: backup.backupId,
    safetyBackupId: safetyBackup.backupId,
    list: { id: list.id, title: list.title },
    restored,
    errors,
  };
}
