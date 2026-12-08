/**
 * Serveur MCP distant dédié à la liste Google Tasks « GolFissa » uniquement (Streamable HTTP sans état).
 *
 * Totalement isolé du serveur MCP GolFissa Marketing (`/mcp`) :
 * - Endpoint séparé : `https://www.golfissa.com/mcp-tasks`
 * - Secret & signature séparés : `TASKS_MCP_TOKEN` (`gft_at_` / `gft_rt_`, scope `golfissa:tasks`)
 * - Un jeton du MCP Marketing est systématiquement rejeté ici, et inversement.
 *
 * Sécurité & intégrité :
 * - Verrouillage strict sur la seule liste Google Tasks « GolFissa » (aucune autre liste personnelle accessible).
 * - Aucun outil de suppression (`DELETE`) ni de vidage (`clear`) : les IDs et l'historique existants sont conservés.
 * - Anti-doublon automatique à la création.
 * - Toute modification en masse exige d'abord `simulateBulkTaskChanges` (diff + `planToken` à usage unique)
 *   puis `applyBulkTaskChanges` qui crée automatiquement une sauvegarde Postgres avant toute écriture.
 */
import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { getTasksMcpToken } from '../config.ts';
import {
  applyBulkGolFissaChanges,
  completeGolFissaTask,
  createGolFissaBackup,
  createGolFissaTask,
  getGolFissaBackup,
  getGolFissaTask,
  GoogleTasksError,
  listGolFissaBackups,
  listGolFissaTasks,
  restoreGolFissaFromBackup,
  simulateBulkGolFissaChanges,
  updateGolFissaTask,
  type BulkTaskOperation,
} from './googleTasks.ts';

export const TASKS_MCP_SCOPE = 'golfissa:tasks';
export const TASKS_MCP_PUBLIC_ORIGIN = 'https://www.golfissa.com';
export const TASKS_MCP_RESOURCE_URL = `${TASKS_MCP_PUBLIC_ORIGIN}/mcp-tasks`;

const ACCESS_TOKEN_TTL_SEC = 24 * 3600;
const REFRESH_TOKEN_TTL_SEC = 180 * 24 * 3600;

export const TASKS_MCP_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
};

const ALLOWED_REDIRECT_HOSTS = new Set([
  'chatgpt.com',
  'chat.openai.com',
  'platform.openai.com',
  'openai.com',
  'claude.ai',
]);

const ALLOWED_CIMD_HOSTS = new Set([
  'chatgpt.com',
  'openai.com',
  'platform.openai.com',
  'claude.ai',
]);

function signingKey(): Buffer | null {
  const secret = getTasksMcpToken();
  if (secret.length < 24) return null;
  return crypto.createHash('sha256').update(`golfissa-tasks-mcp-oauth-v1:${secret}`).digest();
}

function safeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function signToken(prefix: 'gft_at_' | 'gft_rt_', payload: Record<string, unknown>): string | null {
  const key = signingKey();
  if (!key) return null;
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(`${prefix}${body}`).digest('base64url');
  return `${prefix}${body}.${sig}`;
}

function verifySignedToken<T extends Record<string, unknown>>(prefix: 'gft_at_' | 'gft_rt_', raw: string): T | null {
  if (!raw.startsWith(prefix)) return null;
  const key = signingKey();
  if (!key) return null;
  const rest = raw.slice(prefix.length);
  const dot = rest.indexOf('.');
  if (dot <= 0) return null;
  const body = rest.slice(0, dot);
  const sig = rest.slice(dot + 1);
  if (!sig) return null;
  const expectedSig = crypto.createHmac('sha256', key).update(`${prefix}${body}`).digest('base64url');
  if (!safeEqualStr(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { exp?: number; scope?: string };
    if (typeof parsed.exp !== 'number' || parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    if (parsed.scope !== TASKS_MCP_SCOPE) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isAllowedTasksRedirectUri(raw: string): boolean {
  if (!raw || raw.length > 500) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  const host = u.hostname.toLowerCase();
  if ((host === 'localhost' || host === '127.0.0.1') && (u.protocol === 'http:' || u.protocol === 'https:')) {
    return true;
  }
  return u.protocol === 'https:' && ALLOWED_REDIRECT_HOSTS.has(host);
}

export function isAllowedTasksCimdClientId(raw: string): boolean {
  if (!raw || raw.length > 500) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return u.protocol === 'https:' && !u.username && !u.password && ALLOWED_CIMD_HOSTS.has(u.hostname.toLowerCase());
}

export function issueTasksMcpTokens(params: { clientId: string; resource?: string | null }) {
  const now = Math.floor(Date.now() / 1000);
  const aud = params.resource?.trim() || TASKS_MCP_RESOURCE_URL;
  const accessToken = signToken('gft_at_', {
    sub: 'golfissa-tasks-operator',
    cid: params.clientId,
    aud,
    scope: TASKS_MCP_SCOPE,
    iat: now,
    exp: now + ACCESS_TOKEN_TTL_SEC,
    jti: crypto.randomBytes(12).toString('base64url'),
  });
  const refreshToken = signToken('gft_rt_', {
    sub: 'golfissa-tasks-operator',
    cid: params.clientId,
    aud,
    scope: TASKS_MCP_SCOPE,
    iat: now,
    exp: now + REFRESH_TOKEN_TTL_SEC,
    jti: crypto.randomBytes(12).toString('base64url'),
  });
  if (!accessToken || !refreshToken) return null;
  return {
    access_token: accessToken,
    token_type: 'Bearer' as const,
    expires_in: ACCESS_TOKEN_TTL_SEC,
    refresh_token: refreshToken,
    scope: TASKS_MCP_SCOPE,
  };
}

export function verifyTasksMcpRefreshToken(raw: string): { clientId: string; resource: string } | null {
  const parsed = verifySignedToken<{ cid?: string; aud?: string }>('gft_rt_', raw);
  if (!parsed || typeof parsed.cid !== 'string' || !parsed.cid) return null;
  return { clientId: parsed.cid, resource: typeof parsed.aud === 'string' && parsed.aud ? parsed.aud : TASKS_MCP_RESOURCE_URL };
}

export function verifyTasksMcpBearer(authHeader: string | null): { ok: true; via: 'static' | 'oauth'; clientId?: string } | { ok: false; reason: 'not_configured' | 'unauthorized' } {
  const expected = getTasksMcpToken();
  if (expected.length < 24) return { ok: false, reason: 'not_configured' };
  const m = (authHeader ?? '').match(/^Bearer\s+(.+)$/i);
  if (!m) return { ok: false, reason: 'unauthorized' };
  const token = m[1].trim();
  if (!token) return { ok: false, reason: 'unauthorized' };
  if (safeEqualStr(token, expected)) return { ok: true, via: 'static' };
  const oauth = verifySignedToken<{ cid?: string }>('gft_at_', token);
  if (oauth) return { ok: true, via: 'oauth', clientId: oauth.cid };
  return { ok: false, reason: 'unauthorized' };
}

async function runTool(toolName: string, fn: () => Promise<unknown>) {
  try {
    const result = await fn();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(result) }],
    };
  } catch (e) {
    const err = e instanceof GoogleTasksError ? e : new GoogleTasksError('internal_error', (e as Error).message || 'Erreur interne', 500);
    console.error(`[tasks-mcp] ${toolName} failed:`, err.code, err.message);
    return {
      isError: true,
      content: [{ type: 'text' as const, text: JSON.stringify({ error: err.code, message: err.message }) }],
    };
  }
}

const bulkOpSchema = z.object({
  op: z
    .enum(['create', 'update', 'complete', 'reopen'])
    .describe("Type d'opération : create (nouvelle tâche anti-doublon), update (PATCH in-place), complete (clôturer en gardant l'ID), reopen (rouvrir). Aucune suppression."),
  taskId: z
    .string()
    .max(120)
    .optional()
    .describe('Identifiant Google Task existant (obligatoire pour update, complete, reopen).'),
  title: z.string().max(1024).optional().describe('Titre de la tâche (obligatoire pour create, facultatif pour update).'),
  due: z
    .string()
    .max(40)
    .nullable()
    .optional()
    .describe('Échéance au format AAAA-MM-JJ (ex. 2026-12-20), ou null pour retirer l’échéance.'),
  responsible: z
    .string()
    .max(80)
    .nullable()
    .optional()
    .describe('Responsable (ex. Sami, Claude, Antigravity, Codex), enregistré sans écraser les notes dans la ligne « Responsable : … » ; null pour retirer.'),
  notes: z
    .string()
    .max(8000)
    .optional()
    .describe('Texte complet des notes (remplace les notes existantes ; préférer appendNote pour enrichir l’historique sans rien perdre).'),
  appendNote: z
    .string()
    .max(2000)
    .optional()
    .describe('Ligne ou commentaire à ajouter à la fin des notes existantes sans jamais effacer l’historique.'),
  completionNote: z
    .string()
    .max(2000)
    .optional()
    .describe('Note facultative ajoutée lors de la clôture (op=complete) sans effacer les notes existantes.'),
  note: z
    .string()
    .max(2000)
    .optional()
    .describe('Note facultative ajoutée lors de la réouverture (op=reopen).'),
  status: z
    .enum(['needsAction', 'completed'])
    .optional()
    .describe('Statut cible pour op=update : needsAction (ouverte) ou completed (clôturée).'),
  parentTaskId: z
    .string()
    .max(120)
    .optional()
    .describe('Identifiant d’une tâche parente existante dans GolFissa (pour op=create).'),
  allowDuplicate: z
    .boolean()
    .optional()
    .describe('Laisser false (défaut) pour bloquer tout doublon lors d’une création.'),
});

function buildTasksMcpServer(): McpServer {
  const server = new McpServer({
    name: 'golfissa-google-tasks',
    version: '1.0.0',
  });

  server.registerTool(
    'listTasks',
    {
      title: 'Lister les tâches Google Tasks (GolFissa uniquement)',
      description:
        'Lit toutes les tâches de la seule liste Google Tasks « GolFissa » (pagination complète gérant toutes les tâches existantes, ex. 91+, ouvertes et terminées, avec leurs IDs, échéances, responsables et notes). Aucune autre liste personnelle n’est accessible. Retourne aussi les compteurs globaux et par responsable.',
      inputSchema: {
        status: z
          .enum(['all', 'open', 'completed'])
          .optional()
          .describe('Filtre de statut : all (défaut, toutes), open (en cours), completed (clôturées).'),
        responsible: z
          .string()
          .max(80)
          .optional()
          .describe('Filtre partiel insensible à la casse sur le responsable (ex. Sami, Claude, Antigravity, Codex).'),
        dueBefore: z.string().max(40).optional().describe('Ne garder que les tâches échues au plus tard à cette date (AAAA-MM-JJ).'),
        dueAfter: z.string().max(40).optional().describe('Ne garder que les tâches échues à partir de cette date (AAAA-MM-JJ).'),
        overdueOnly: z.boolean().optional().describe('Si true, retourne uniquement les tâches ouvertes dont l’échéance est dépassée.'),
        search: z.string().max(120).optional().describe('Recherche plein texte (insensible à la casse) dans le titre et les notes.'),
        includeHidden: z
          .boolean()
          .optional()
          .describe('Inclure les tâches terminées masquées dans l’historique Google Tasks (défaut true).'),
        includeNotes: z
          .boolean()
          .optional()
          .describe('Inclure le texte complet des notes de chaque tâche (défaut true ; mettre false pour un aperçu compact des 91 tâches).'),
        detectDuplicates: z
          .boolean()
          .optional()
          .describe('Si true, ajoute la liste des groupes de doublons potentiels détectés dans GolFissa.'),
      },
      annotations: {
        title: 'Lister les tâches GolFissa',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool('listTasks', async () => {
        console.info('[tasks-mcp] listTasks', {
          status: args.status ?? 'all',
          responsible: args.responsible ?? null,
          overdueOnly: Boolean(args.overdueOnly),
        });
        return listGolFissaTasks(args);
      }),
  );

  server.registerTool(
    'getTask',
    {
      title: 'Lire une tâche GolFissa par son ID',
      description:
        'Retourne le détail complet d’une tâche précise (titre, notes, historique, échéance, responsable, statut, sous-tâches) dans la seule liste « GolFissa ».',
      inputSchema: {
        taskId: z.string().min(1).max(120).describe('Identifiant Google Task exact dans la liste GolFissa.'),
      },
      annotations: {
        title: 'Lire une tâche GolFissa',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ taskId }) =>
      runTool('getTask', async () => {
        console.info('[tasks-mcp] getTask', { taskId });
        return getGolFissaTask(taskId);
      }),
  );

  server.registerTool(
    'createTask',
    {
      title: 'Créer une tâche dans GolFissa (anti-doublon)',
      description:
        'Crée une nouvelle tâche uniquement dans la liste « GolFissa ». Vérifie automatiquement les doublons parmi les tâches existantes et bloque la création par défaut si une tâche identique ou très proche existe déjà (afin de préserver les IDs et éviter tout doublon). Google Tasks n’ayant pas de champ natif « responsable », le responsable est enregistré proprement dans une ligne dédiée « Responsable : <nom> » des notes.',
      inputSchema: {
        title: z.string().min(1).max(1024).describe('Titre clair de la nouvelle tâche.'),
        notes: z.string().max(8000).optional().describe('Détails ou contexte de la tâche.'),
        due: z.string().max(40).nullable().optional().describe('Date d’échéance au format AAAA-MM-JJ (ex. 2026-12-20).'),
        responsible: z.string().max(80).optional().describe('Responsable (ex. Sami, Claude, Antigravity, Codex).'),
        parentTaskId: z.string().max(120).optional().describe('ID d’une tâche parente existante dans GolFissa pour créer une sous-tâche.'),
        allowDuplicate: z
          .boolean()
          .optional()
          .describe('Défaut false. Ne passer à true que si l’utilisateur a explicitement confirmé vouloir créer une tâche malgré la ressemblance.'),
      },
      annotations: {
        title: 'Créer une tâche GolFissa',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool('createTask', async () => {
        console.info('[tasks-mcp] createTask', { titleLen: args.title.length, due: args.due ?? null, responsible: args.responsible ?? null });
        return createGolFissaTask(args);
      }),
  );

  server.registerTool(
    'updateTask',
    {
      title: 'Modifier une tâche GolFissa (PATCH sans perte d’ID ni d’historique)',
      description:
        'Modifie une tâche existante de la liste « GolFissa » via PATCH in-place : conserve strictement son identifiant Google Task et tout son historique. Permet de modifier le titre, l’échéance (AAAA-MM-JJ ou null), le responsable (ligne structurée « Responsable : … » sans effacer les autres notes), d’ajouter une note via appendNote (recommandé pour préserver l’historique) ou de changer le statut. Pour modifier plusieurs tâches à la fois, utiliser OBLIGATOIREMENT simulateBulkTaskChanges puis applyBulkTaskChanges.',
      inputSchema: {
        taskId: z.string().min(1).max(120).describe('Identifiant Google Task existant à modifier.'),
        title: z.string().min(1).max(1024).optional().describe('Nouveau titre (omettre pour conserver le titre actuel).'),
        due: z
          .string()
          .max(40)
          .nullable()
          .optional()
          .describe('Nouvelle échéance AAAA-MM-JJ (ex. 2026-12-22), ou null pour retirer l’échéance.'),
        responsible: z
          .string()
          .max(80)
          .nullable()
          .optional()
          .describe('Nouveau responsable (met à jour uniquement la ligne « Responsable : … » sans perdre le reste des notes ; null pour retirer).'),
        appendNote: z
          .string()
          .max(2000)
          .optional()
          .describe('Commentaire ajouté à la suite des notes existantes sans rien effacer (recommandé).'),
        notes: z
          .string()
          .max(8000)
          .optional()
          .describe('Remplacement complet des notes (à n’utiliser que si l’utilisateur demande de réécrire les notes ; préférer appendNote).'),
        status: z
          .enum(['needsAction', 'completed'])
          .optional()
          .describe('Statut : needsAction (ouverte) ou completed (clôturée).'),
      },
      annotations: {
        title: 'Modifier une tâche GolFissa',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool('updateTask', async () => {
        console.info('[tasks-mcp] updateTask', { taskId: args.taskId, due: args.due, responsible: args.responsible, status: args.status });
        return updateGolFissaTask(args);
      }),
  );

  server.registerTool(
    'completeTask',
    {
      title: 'Clôturer une tâche GolFissa (conserve ID & historique)',
      description:
        'Marque une tâche de « GolFissa » comme terminée (`status: completed`) par PATCH in-place en conservant son identifiant, sa date de clôture et tout son historique. Ne supprime jamais la tâche.',
      inputSchema: {
        taskId: z.string().min(1).max(120).describe('Identifiant Google Task de la tâche à clôturer.'),
        completionNote: z
          .string()
          .max(2000)
          .optional()
          .describe('Note facultative ajoutée à la fin des notes existantes (ex. « Terminé le 08/12 — validé par Sami »).'),
      },
      annotations: {
        title: 'Clôturer une tâche GolFissa',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool('completeTask', async () => {
        console.info('[tasks-mcp] completeTask', { taskId: args.taskId });
        return completeGolFissaTask(args);
      }),
  );

  server.registerTool(
    'createBackup',
    {
      title: 'Créer une sauvegarde complète de la liste GolFissa',
      description:
        'Capture immédiatement un instantané JSON complet (tous les IDs, titres, notes, échéances, statuts, historique, sous-tâches) de toute la liste Google Tasks « GolFissa » et l’enregistre durablement en base Postgres. Retourne un backupId réutilisable pour vérification ou restauration.',
      inputSchema: {
        reason: z
          .string()
          .max(200)
          .optional()
          .describe('Motif de la sauvegarde (ex. « Avant revue hebdomadaire du 08/12 »).'),
      },
      annotations: {
        title: 'Sauvegarder la liste GolFissa',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ reason }) =>
      runTool('createBackup', async () => {
        console.info('[tasks-mcp] createBackup', { reason: reason ?? null });
        return createGolFissaBackup(reason ?? 'Sauvegarde manuelle via ChatGPT', 'mcp');
      }),
  );

  server.registerTool(
    'listBackups',
    {
      title: 'Lister ou inspecter les sauvegardes GolFissa',
      description:
        'Liste les sauvegardes horodatées enregistrées pour la liste « GolFissa », ou retourne le contenu d’une sauvegarde précise si backupId est fourni.',
      inputSchema: {
        backupId: z.string().max(80).optional().describe('Identifiant d’une sauvegarde précise à consulter (facultatif).'),
        limit: z.number().int().min(1).max(50).optional().describe('Nombre maximal de sauvegardes à lister (défaut 20).'),
      },
      annotations: {
        title: 'Lister les sauvegardes GolFissa',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ backupId, limit }) =>
      runTool('listBackups', async () => {
        console.info('[tasks-mcp] listBackups', { backupId: backupId ?? null });
        if (backupId) return getGolFissaBackup(backupId);
        return listGolFissaBackups(limit ?? 20);
      }),
  );

  server.registerTool(
    'simulateBulkTaskChanges',
    {
      title: 'Simuler une modification en masse (dry-run obligatoire, 0 écriture)',
      description:
        'ÉTAPE 1 OBLIGATOIRE avant toute modification en masse (≥ 2 tâches) : simule toutes les opérations (create, update, complete, reopen) sur la liste « GolFissa » sans effectuer AUCUNE écriture. Calcule le diff exact avant/après, détecte les doublons et les erreurs, et délivre un planToken à usage unique (valable 30 min). Présentez toujours le résumé de simulation à l’utilisateur avant d’appeler applyBulkTaskChanges.',
      inputSchema: {
        operations: z
          .array(bulkOpSchema)
          .min(1)
          .max(100)
          .describe('Liste ordonnée des opérations à simuler (1 à 100 opérations max).'),
      },
      annotations: {
        title: 'Simuler modifications en masse',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ operations }) =>
      runTool('simulateBulkTaskChanges', async () => {
        console.info('[tasks-mcp] simulateBulkTaskChanges', { count: operations.length });
        const normalized: BulkTaskOperation[] = operations.map((op) => {
          if (op.op === 'create') {
            return {
              op: 'create',
              title: op.title ?? '',
              notes: op.notes,
              due: op.due,
              responsible: op.responsible ?? undefined,
              parentTaskId: op.parentTaskId,
              allowDuplicate: op.allowDuplicate,
            };
          }
          if (op.op === 'complete') {
            return { op: 'complete', taskId: op.taskId ?? '', completionNote: op.completionNote ?? op.appendNote };
          }
          if (op.op === 'reopen') {
            return { op: 'reopen', taskId: op.taskId ?? '', note: op.note ?? op.appendNote };
          }
          return {
            op: 'update',
            taskId: op.taskId ?? '',
            title: op.title,
            due: op.due,
            responsible: op.responsible,
            notes: op.notes,
            appendNote: op.appendNote,
            status: op.status,
          };
        });
        return simulateBulkGolFissaChanges(normalized);
      }),
  );

  server.registerTool(
    'applyBulkTaskChanges',
    {
      title: 'Appliquer un lot simulé (sauvegarde auto + PATCH in-place)',
      description:
        'ÉTAPE 2 après simulateBulkTaskChanges et accord explicite de l’utilisateur : consomme le planToken à usage unique, crée AUTOMATIQUEMENT une sauvegarde complète de toute la liste « GolFissa » en base avant la première écriture, puis applique les opérations via PATCH / création anti-doublon. Retourne le backupId et le bilan exact.',
      inputSchema: {
        planToken: z.string().min(10).max(200).describe('Jeton planToken retourné par simulateBulkTaskChanges (usage unique, 30 min).'),
        confirm: z
          .boolean()
          .describe('Doit être true après présentation du résumé de simulation à l’utilisateur.'),
        backupReason: z
          .string()
          .max(200)
          .optional()
          .describe('Libellé facultatif de la sauvegarde automatique créée avant exécution.'),
      },
      annotations: {
        title: 'Appliquer lot simulé GolFissa',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool('applyBulkTaskChanges', async () => {
        console.info('[tasks-mcp] applyBulkTaskChanges', { confirm: args.confirm });
        return applyBulkGolFissaChanges(args);
      }),
  );

  server.registerTool(
    'restoreFromBackup',
    {
      title: 'Simuler ou restaurer GolFissa depuis une sauvegarde (PATCH sans suppression)',
      description:
        'Compare la liste « GolFissa » actuelle avec une sauvegarde (backupId) et restaure les champs modifiés (titre, notes, échéance, statut) par PATCH sur leurs IDs existants, sans jamais supprimer de tâche. Par défaut dryRun=true (simulation sans écriture) ; passer dryRun=false et confirm=true après accord utilisateur (une sauvegarde de sécurité est aussi prise avant restauration).',
      inputSchema: {
        backupId: z.string().min(5).max(80).describe('Identifiant de la sauvegarde cible (issu de createBackup, listBackups ou applyBulkTaskChanges).'),
        dryRun: z.boolean().optional().describe('Défaut true : simule les restaurations sans écrire. Mettre false pour appliquer.'),
        confirm: z.boolean().optional().describe('Obligatoire (true) lorsque dryRun=false.'),
        taskIds: z
          .array(z.string().min(1).max(120))
          .max(100)
          .optional()
          .describe('Sous-ensemble facultatif d’IDs de tâches à restaurer (omettre pour toute la sauvegarde).'),
      },
      annotations: {
        title: 'Restaurer depuis sauvegarde GolFissa',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool('restoreFromBackup', async () => {
        console.info('[tasks-mcp] restoreFromBackup', { backupId: args.backupId, dryRun: args.dryRun ?? true });
        return restoreGolFissaFromBackup(args);
      }),
  );

  return server;
}

function withCors(res: Response, extra?: Record<string, string>): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(TASKS_MCP_CORS_HEADERS)) headers.set(k, v);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** Gestionnaire Web-standard Streamable HTTP (utilisé par netlify/functions/mcp-tasks.mts et les tests). */
export async function handleTasksMcpRequest(req: Request, origin = TASKS_MCP_PUBLIC_ORIGIN): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: TASKS_MCP_CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { ...TASKS_MCP_CORS_HEADERS, 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' },
    });
  }

  const auth = verifyTasksMcpBearer(req.headers.get('authorization'));
  if (!auth.ok) {
    if (auth.reason === 'not_configured') {
      return new Response(JSON.stringify({ error: 'tasks_mcp_not_configured' }), {
        status: 503,
        headers: { ...TASKS_MCP_CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }
    const cleanOrigin = origin.replace(/\/+$/, '');
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: {
        ...TASKS_MCP_CORS_HEADERS,
        'Content-Type': 'application/json',
        'WWW-Authenticate': `Bearer realm="golfissa-tasks", resource_metadata="${cleanOrigin}/.well-known/oauth-protected-resource/mcp-tasks", scope="${TASKS_MCP_SCOPE}"`,
      },
    });
  }

  const server = buildTasksMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  const res = await transport.handleRequest(req);
  return withCors(res, { 'Cache-Control': 'no-store' });
}
