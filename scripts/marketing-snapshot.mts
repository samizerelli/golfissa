/**
 * Télécharge le résumé marketing agrégé et anonyme (`GET /api/admin/marketing-snapshot`)
 * et l'écrit dans `docs/marketing/donnees/snapshot.json` (lisible par ChatGPT/Codex).
 *
 * Emplacements acceptés pour le jeton (par ordre de priorité, tous hors git) :
 * 1. Variable d'environnement `MARKETING_READ_TOKEN`
 * 2. `~/.claude/golfissa-private/marketing-token` (recommandé : hors dépôt, invisible à Codex)
 * 3. `.marketing-token` à la racine du dépôt (ignoré par git)
 *
 * Options :
 * - `MARKETING_API_URL` (défaut : `https://www.golfissa.com`)
 * - `--days=90` (7, 30, 90, 180, 365 ou all ; défaut : 90)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertNoPiiInSnapshot } from '../server/services/marketingSnapshot.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_FILE = path.join(ROOT, 'docs', 'marketing', 'donnees', 'snapshot.json');
const PRIVATE_TOKEN_FILE = path.join(os.homedir(), '.claude', 'golfissa-private', 'marketing-token');
const LOCAL_TOKEN_FILE = path.join(ROOT, '.marketing-token');

function readTokenFile(file: string): string {
  if (!fs.existsSync(file)) return '';
  const raw = fs.readFileSync(file, 'utf8').trim();
  // Accepte soit le jeton brut, soit une ligne MARKETING_READ_TOKEN=...
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0 && trimmed.slice(0, eq).trim() === 'MARKETING_READ_TOKEN') {
      return trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    }
    return trimmed;
  }
  return '';
}

function resolveToken(): string {
  const fromEnv = process.env.MARKETING_READ_TOKEN?.trim() || '';
  if (fromEnv) return fromEnv;
  const fromPrivate = readTokenFile(PRIVATE_TOKEN_FILE);
  if (fromPrivate) return fromPrivate;
  return readTokenFile(LOCAL_TOKEN_FILE);
}

const daysArg = process.argv.find((a) => a.startsWith('--days='))?.slice('--days='.length) ?? '90';
const origin = (process.env.MARKETING_API_URL?.trim() || 'https://www.golfissa.com').replace(/\/+$/, '');
const token = resolveToken();

if (!token) {
  console.error(
    [
      '✗ Jeton MARKETING_READ_TOKEN introuvable.',
      `  Placez-le dans ${PRIVATE_TOKEN_FILE} (recommandé, chmod 600, hors dépôt)`,
      `  ou dans ${LOCAL_TOKEN_FILE} (ignoré par git), ou via MARKETING_READ_TOKEN=...`,
    ].join('\n'),
  );
  process.exit(1);
}

const url = `${origin}/api/admin/marketing-snapshot?days=${encodeURIComponent(daysArg)}`;
const res = await fetch(url, {
  method: 'GET',
  headers: {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'User-Agent': 'GolFissa/1.0 (+marketing-snapshot)',
  },
  signal: AbortSignal.timeout(20_000),
});

if (!res.ok) {
  const detail = (await res.text().catch(() => '')).slice(0, 200);
  console.error(`✗ Échec ${res.status} sur ${url}${detail ? ` : ${detail}` : ''}`);
  process.exit(1);
}

const data = (await res.json()) as Record<string, unknown>;
if (!data || typeof data !== 'object' || data.schemaVersion !== 1 || typeof data.generatedAt !== 'string') {
  console.error('✗ Format de snapshot inattendu.');
  process.exit(1);
}

// Double garde-fou anti-PII côté client avant écriture sur disque
assertNoPiiInSnapshot(data);

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
const tmp = `${OUT_FILE}.tmp`;
fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
fs.renameSync(tmp, OUT_FILE);

const golfs = (data.golfs as { totals?: { worldGolfs?: number; countries?: number } })?.totals;
const installs = (data.installs as { totals?: { total?: number; ios?: number; android?: number } })?.totals;
const accounts = (data.accounts as { totalAccounts?: number })?.totalAccounts;
console.log(
  `✓ Snapshot marketing écrit : ${path.relative(ROOT, OUT_FILE)} (${golfs?.worldGolfs ?? 0} golfs / ${golfs?.countries ?? 0} pays, ${installs?.total ?? 0} installations [iOS ${installs?.ios ?? 0}, Android ${installs?.android ?? 0}], ${accounts ?? 0} comptes)`,
);
