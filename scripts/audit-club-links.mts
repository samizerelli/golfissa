/**
 * Script mensuel de contrôle des liens « site du club » (strictement en lecture seule).
 *
 * Détecte : 404/410 (+ test page d'accueil), DNS mort, certificat SSL invalide, domaine à vendre/parqué/détourné,
 * et redirection vers un autre domaine (y compris cloaking navigateur ≠ robot).
 * Ne modifie AUCUNE donnée : produit un rapport Markdown + JSON pour Claude.
 *
 * Usage :
 *   npx tsx scripts/audit-club-links.mts [--scope=priced|curated|all] [--concurrency=16] [--limit=N]
 *                                        [--out-md=chemin.md] [--out-json=chemin.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CURATED_GOLFS } from '../server/db/curatedData.ts';
import {
  auditSingleClubLink,
  renderAuditMarkdownReport,
  summarizeAuditResults,
  type ClubLinkAuditResult,
  type ClubLinkTarget,
} from '../server/lib/clubLinkAudit.ts';

const WORLD_FILE = 'server/data/world-golfs.ndjson.gz';

function parseArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const hit = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const rawScope = parseArg('scope', 'curated');
const scope: 'priced' | 'curated' | 'all' =
  rawScope === 'priced' || rawScope === 'all' ? rawScope : 'curated';
const concurrency = Math.max(1, Math.min(48, Number(parseArg('concurrency', '16')) || 16));
const limit = Math.max(0, Number(parseArg('limit', '0')) || 0);
const monthTag = new Date().toISOString().slice(0, 7);
const outMd = parseArg('out-md', `docs/coordination/rapports/liens-clubs-${monthTag}.md`);
const outJson = parseArg('out-json', `docs/coordination/rapports/liens-clubs-${monthTag}.json`);

function collectTargets(): ClubLinkTarget[] {
  const byId = new Map<string, ClubLinkTarget>();
  const worldCountryById = new Map<string, string | null>();

  if (fs.existsSync(WORLD_FILE)) {
    const lines = zlib.gunzipSync(fs.readFileSync(WORLD_FILE)).toString('utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      const row = JSON.parse(line) as {
        id: string;
        name: string;
        country?: string | null;
        website?: string | null;
        prices?: unknown[];
      };
      worldCountryById.set(row.id, row.country ?? null);
      if (scope === 'all' && row.website) {
        byId.set(row.id, {
          id: row.id,
          name: row.name,
          country: row.country ?? null,
          website: row.website,
          curated: false,
          hasPrice: Array.isArray(row.prices) && row.prices.length > 0,
        });
      }
    }
  }

  for (const g of CURATED_GOLFS) {
    if (!g.website) continue;
    const hasPrice =
      (Array.isArray(g.prices) && g.prices.some((p) => typeof p.amount === 'number' && p.amount > 0)) ||
      (Array.isArray(g.offers) && g.offers.some((o) => typeof o.amount === 'number' && o.amount > 0));
    if (scope === 'priced' && !hasPrice) continue;
    byId.set(g.id, {
      id: g.id,
      name: g.name,
      country: worldCountryById.get(g.id) ?? null,
      website: g.website,
      curated: true,
      hasPrice,
    });
  }

  // Fiches avec prix en priorité
  const list = [...byId.values()].sort((a, b) => {
    if (a.curated !== b.curated) return a.curated ? -1 : 1;
    if (a.hasPrice !== b.hasPrice) return a.hasPrice ? -1 : 1;
    return a.name.localeCompare(b.name, 'fr');
  });

  return limit > 0 ? list.slice(0, limit) : list;
}

async function main() {
  const targets = collectTargets();
  const t0 = Date.now();
  const results: ClubLinkAuditResult[] = new Array(targets.length);
  let cursor = 0;
  let done = 0;

  console.log(`🔎 Audit liens « site du club » (scope=${scope}, ${targets.length} liens, parallélisme=${concurrency})…`);

  const worker = async () => {
    while (cursor < targets.length) {
      const idx = cursor++;
      results[idx] = await auditSingleClubLink(targets[idx]);
      done++;
      if (done % 100 === 0 || done === targets.length) {
        const issuesSoFar = results.filter((r) => r && r.verdict !== 'ok').length;
        console.log(`… ${done}/${targets.length} contrôlés · ${issuesSoFar} anomalie(s) · ${Math.round((Date.now() - t0) / 1000)} s`);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, targets.length)) }, worker));

  const durationSec = Math.max(1, Math.round((Date.now() - t0) / 1000));
  const report = summarizeAuditResults(results, { scope, durationSec });
  const md = renderAuditMarkdownReport(report);

  fs.mkdirSync(path.dirname(outMd), { recursive: true });
  fs.mkdirSync(path.dirname(outJson), { recursive: true });
  fs.writeFileSync(outMd, md, 'utf8');
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(
    `✓ Terminé (${report.checkedCount} liens, ${report.okCount} OK, ${report.issueCount} anomalie(s) en ${durationSec} s) → ${outMd}`,
  );
  console.log(`  Détail : ${JSON.stringify(report.countsByKind)}`);
}

await main();
