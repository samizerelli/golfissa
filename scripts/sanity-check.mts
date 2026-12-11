/**
 * Contrôle de cohérence (sanity checks) des données GolFissa + rapport quotidien d'activité.
 * Lecture seule : ne modifie aucune donnée. Écrit un rapport Markdown dans docs/rapports/ (ignoré par git).
 *
 * Usage : npx tsx scripts/sanity-check.mts [--live] [--snapshot docs/marketing/donnees/snapshot.json]
 *   --live : ajoute des contrôles du site en ligne (santé API, page d'accueil, fiche témoin).
 * Le rapport d'activité utilise le snapshot marketing (npm run marketing:snapshot) s'il existe.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { CURATED_GOLFS } from '../server/db/curatedData.ts';

const args = process.argv.slice(2);
const LIVE = args.includes('--live');
const snapIdx = args.indexOf('--snapshot');
const SNAPSHOT = snapIdx >= 0 ? args[snapIdx + 1] : 'docs/marketing/donnees/snapshot.json';
const today = new Date().toISOString().slice(0, 10);
const OUT_DIR = 'docs/rapports';
const UA = 'GolFissa/1.0';

type Issue = { level: 'CRITIQUE' | 'ALERTE' | 'INFO'; check: string; id: string; name: string; detail: string };
const issues: Issue[] = [];
const add = (level: Issue['level'], check: string, g: { id: string; name?: string | null }, detail: string) =>
  issues.push({ level, check, id: g.id, name: g.name ?? '', detail });

// ── Données ──────────────────────────────────────────────────────────────
const world: any[] = gunzipSync(readFileSync('server/data/world-golfs.ndjson.gz'))
  .toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const worldById = new Map(world.map((g) => [g.id, g]));
const curated = CURATED_GOLFS as any[];

// Devise attendue par pays (prix toujours dans la devise du club)
const CUR: Record<string, string> = {
  ES: 'EUR', FR: 'EUR', PT: 'EUR', IT: 'EUR', DE: 'EUR', NL: 'EUR', BE: 'EUR', IE: 'EUR', AT: 'EUR', GR: 'EUR', FI: 'EUR', MT: 'EUR', CY: 'EUR', LU: 'EUR', SI: 'EUR', SK: 'EUR', EE: 'EUR', LV: 'EUR', LT: 'EUR', HR: 'EUR',
  GB: 'GBP', CH: 'CHF', US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD', ZA: 'ZAR', AE: 'AED', MA: 'MAD', TR: 'EUR', SE: 'SEK', NO: 'NOK', DK: 'DKK', JP: 'JPY', TH: 'THB', MX: 'MXN',
};
// Bornes larges par devise pour un green fee 18 trous (au-delà : à vérifier, pas forcément faux)
const MAX18: Record<string, number> = { EUR: 600, GBP: 600, CHF: 600, USD: 1200, CAD: 800, AUD: 800, NZD: 800, ZAR: 6000, AED: 2500, MAD: 5000, SEK: 6000, NOK: 6000, DKK: 4500, JPY: 80000, THB: 15000, MXN: 15000 };
const BAD_HOSTS = ['golfsim.co', 'imaster.golf', 'hugedomains.com', 'dan.com', 'sedo.com', 'afternic.com', 'parkingcrew.net', 'bodis.com'];
const hostOf = (u?: string | null) => { try { return u ? new URL(u).hostname.toLowerCase() : ''; } catch { return 'URL_INVALIDE'; } };
const MD = /^\d{2}-\d{2}$/;
const daysAgo = (iso: string) => (Date.now() - new Date(iso).getTime()) / 86400000;

// 1. Fiches vérifiées (curated)
const seenIds = new Set<string>();
for (const g of curated) {
  const w = worldById.get(g.id);
  const country = w?.country as string | undefined;
  if (seenIds.has(g.id)) add('CRITIQUE', 'id en double', g, 'même id deux fois dans les fiches vérifiées');
  seenIds.add(g.id);
  if (typeof g.lat !== 'number' || typeof g.lon !== 'number' || Math.abs(g.lat) > 90 || Math.abs(g.lon) > 180) add('CRITIQUE', 'coordonnées', g, `lat=${g.lat} lon=${g.lon}`);
  if (w && Math.hypot(g.lat - w.lat, (g.lon - w.lon) * Math.cos((g.lat * Math.PI) / 180)) * 111 > 5) add('ALERTE', 'position', g, `à plus de 5 km du point du répertoire mondial`);
  if (g.holes != null && ![6, 9, 12, 18, 27, 36, 45, 54, 63, 72].includes(g.holes)) add('ALERTE', 'trous', g, `holes=${g.holes}`);
  if (g.holes == null && !(w?.holes)) add('INFO', 'trous inconnus', g, 'nombre de trous non renseigné');
  for (const [field, url] of [['website', g.website], ['bookingUrl', g.bookingUrl], ['pricingUrl', g.pricingUrl]] as const) {
    const h = hostOf(url);
    if (h === 'URL_INVALIDE') add('CRITIQUE', 'URL invalide', g, `${field}=${url}`);
    else if (h && BAD_HOSTS.some((b) => h === b || h.endsWith('.' + b))) add('CRITIQUE', 'domaine détourné', g, `${field} → ${h}`);
  }
  const expected = country ? CUR[country] : undefined;
  for (const p of g.prices ?? []) {
    const cur = p.currency ?? expected;
    if (typeof p.amount !== 'number' || !(p.amount > 0)) add('CRITIQUE', 'prix nul ou négatif', g, `${p.category} = ${p.amount}`);
    if (p.currency && expected && p.currency !== expected) add('ALERTE', 'devise', g, `${p.category} en ${p.currency}, pays ${country} (${expected} attendu) — vérifier`);
    if (p.category === 'green_fee_18' && cur && MAX18[cur] && p.amount > MAX18[cur]) add('ALERTE', 'prix très élevé', g, `${p.amount} ${cur} (18 trous)`);
    if (p.category === 'green_fee_18' && cur === 'EUR' && p.amount < 10) add('ALERTE', 'prix très bas', g, `${p.amount} EUR (18 trous)`);
    if ((p.fromDate && !MD.test(p.fromDate)) || (p.toDate && !MD.test(p.toDate))) add('CRITIQUE', 'période invalide', g, `${p.fromDate}→${p.toDate}`);
  }
  // Grille saisonnière : chaque jour de l'année couvert au plus une fois par (catégorie, type de jour)
  const groups = new Map<string, any[]>();
  for (const p of g.prices ?? []) if (p.fromDate && p.toDate) {
    const k = `${p.category}|${p.dayType ?? ''}|${p.fromTime ?? ''}|${p.note ?? ''}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  for (const [k, ps] of groups) {
    const cover = new Map<string, number>();
    for (const p of ps) {
      const md = (x: string) => (x === "02-29" ? "02-28" : x);
      const d = new Date(`2026-${md(p.fromDate)}T00:00:00Z`), end = new Date(`2026-${md(p.toDate)}T00:00:00Z`);
      if (end < d) end.setUTCFullYear(2027);
      for (; d <= end; d.setUTCDate(d.getUTCDate() + 1)) { const key = d.toISOString().slice(5, 10); cover.set(key, (cover.get(key) ?? 0) + 1); }
    }
    const dup = [...cover].filter(([, n]) => n > 1).map(([d]) => d);
    if (dup.length) add('ALERTE', 'périodes qui se chevauchent', g, `${k.split('|')[0]} : ${dup.length} jour(s), ex. ${dup[0]}`);
  }
  for (const o of g.offers ?? []) {
    if (!(o.amount > 0)) add('INFO', 'lien plateforme sans prix', g, `${o.platform}`);
    if (o.observedFor && daysAgo(o.observedFor) > 120) add('INFO', 'offre ancienne', g, `${o.platform} relevé le ${o.observedFor}`);
  }
  if (g.priceUpdatedAt && daysAgo(g.priceUpdatedAt) > 180) add('INFO', 'tarifs anciens', g, `relevés le ${g.priceUpdatedAt}`);
}

// 2. Répertoire mondial
let worldNoCoord = 0;
for (const w of world) {
  if (typeof w.lat !== 'number' || typeof w.lon !== 'number') { worldNoCoord++; continue; }
  for (const [field, url] of [['website', w.website], ['bookingUrl', w.bookingUrl]] as const) {
    const h = hostOf(url);
    if (h && h !== 'URL_INVALIDE' && BAD_HOSTS.some((b) => h === b || h.endsWith('.' + b))) add('CRITIQUE', 'domaine détourné', w, `${field} → ${h}`);
  }
}
if (worldNoCoord) issues.push({ level: 'CRITIQUE', check: 'coordonnées', id: '-', name: 'répertoire mondial', detail: `${worldNoCoord} fiche(s) sans coordonnées` });

// ── Site en ligne ─────────────────────────────────────────────────────────
const live: string[] = [];
if (LIVE) {
  const probe = async (label: string, url: string, test: (r: Response, body: string) => string | null) => {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      const body = await r.text();
      const err = test(r, body);
      live.push(`${err ? '❌' : '✅'} ${label} — ${r.status}, ${Date.now() - t0} ms${err ? ' — ' + err : ''}`);
      if (err) issues.push({ level: 'CRITIQUE', check: 'site en ligne', id: '-', name: label, detail: err });
    } catch (e) {
      live.push(`❌ ${label} — ${(e as Error).message}`);
      issues.push({ level: 'CRITIQUE', check: 'site en ligne', id: '-', name: label, detail: (e as Error).message });
    }
  };
  await probe('API santé', 'https://www.golfissa.com/api/health', (r, b) => (r.ok && b.includes('true') ? null : 'réponse inattendue'));
  await probe("Page d'accueil", 'https://www.golfissa.com/', (r, b) => (r.ok && b.includes('GolFissa') ? null : 'page vide ou erreur'));
  await probe('Recherche Marbella', 'https://www.golfissa.com/api/golfs?lat=36.5101&lon=-4.8825&radius=25', (r, b) => {
    if (!r.ok) return 'erreur API';
    const d = JSON.parse(b); const list = Array.isArray(d) ? d : d.golfs ?? d.results ?? [];
    return list.length >= 15 ? null : `seulement ${list.length} golfs autour de Marbella`;
  });
  await probe('Fiche témoin Los Naranjos', 'https://www.golfissa.com/api/golfs/osm-r3299800', (r, b) => (r.ok && b.includes('Naranjos') ? null : 'fiche introuvable'));
}

// ── Activité (snapshot marketing) ────────────────────────────────────────
const act: string[] = [];
if (existsSync(SNAPSHOT)) {
  const s = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  mkdirSync(`${OUT_DIR}/snapshots`, { recursive: true });
  const prevFile = readdirSync(`${OUT_DIR}/snapshots`).filter((f) => f < `${today}.json`).sort().pop();
  copyFileSync(SNAPSHOT, `${OUT_DIR}/snapshots/${today}.json`);
  const prev = prevFile ? JSON.parse(readFileSync(`${OUT_DIR}/snapshots/${prevFile}`, 'utf8')) : null;
  const delta = (path: string) => {
    const get = (o: any) => path.split('.').reduce((a, k) => a?.[k], o);
    const v = get(s); const p = prev ? get(prev) : undefined;
    return p === undefined || v === undefined ? `${v ?? '—'}` : `${v} (${v - p >= 0 ? '+' : ''}${v - p})`;
  };
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const day = (list: any[] | undefined, d: string) => (list ?? []).find((x) => x.day === d) ?? {};
  const ia = day(s.installs?.byDay, yesterday), aa = day(s.activity?.byDay, yesterday), oa = day(s.outboundClicks?.byDay, yesterday);
  act.push(`Snapshot du ${s.generatedAt}${prev ? `, comparé au ${prevFile!.slice(0, 10)}` : ' (premier relevé : pas encore de comparaison)'}.`, '');
  act.push(`**Hier (${yesterday})** : ${ia.total ?? 0} nouvelles installations (iOS ${ia.ios ?? 0}, Android ${ia.android ?? 0}, web ${ia.web ?? 0}) · ${aa.sessions ?? 0} sessions · ${aa.searches ?? 0} recherches · ${aa.golfViews ?? 0} fiches vues · ${oa.validClicks ?? 0} clics valides vers la réservation (${oa.uniqueGolfers ?? 0} golfeurs uniques) · ${aa.bookingConfirmed ?? 0} réservation(s) confirmée(s)`, '');
  act.push('| Indicateur (cumul) | Valeur (écart vs relevé précédent) |', '|---|---|');
  for (const [label, path] of [
    ['Installations (total)', 'installs.totals.total'], ['— iOS', 'installs.totals.ios'], ['— Android', 'installs.totals.android'], ['— web', 'installs.totals.web'],
    ['Utilisateurs actifs 7 j', 'activeUsers.last7Days'], ['Utilisateurs actifs 30 j', 'activeUsers.last30Days'],
    ['Comptes créés', 'accounts.totalAccounts'], ['Comptes e-mail vérifié', 'accounts.verifiedEmailAccounts'],
    ['Clics valides vers réservation', 'outboundClicks.totals.validClicks'], ['Golfeurs uniques ayant cliqué', 'outboundClicks.totals.uniqueGolfers'],
    ['Tentatives de réservation', 'bookings.totals.attempts'], ['Réservations confirmées', 'bookings.totals.confirmed'],
    ['Recherches sans résultat', 'audience.zeroResultSearches'], ['Golfs avec prix', 'golfs.totals.withPrice'], ['Golfs avec dispo en direct', 'golfs.totals.withLiveAvailability'],
  ] as const) act.push(`| ${label} | ${delta(path)} |`);
} else act.push('Snapshot marketing absent : lancer `npm run marketing:snapshot` avant ce script.');

// ── Rapport ──────────────────────────────────────────────────────────────
const count = (l: Issue['level']) => issues.filter((i) => i.level === l).length;
const byCheck = new Map<string, Issue[]>();
for (const i of issues) byCheck.set(`${i.level}|${i.check}`, [...(byCheck.get(`${i.level}|${i.check}`) ?? []), i]);
const order = { CRITIQUE: 0, ALERTE: 1, INFO: 2 } as const;
const lines = [
  `# GolFissa — contrôle quotidien du ${today}`, '',
  `**Données** : ${world.length} golfs dans le répertoire mondial, ${curated.length} fiches vérifiées. **Anomalies** : ${count('CRITIQUE')} critiques · ${count('ALERTE')} alertes · ${count('INFO')} infos.`, '',
  '## Activité', ...act, '',
  ...(LIVE ? ['## Site en ligne', ...live, ''] : []),
  '## Anomalies des données',
  ...[...byCheck.entries()].sort(([a], [b]) => order[a.split('|')[0] as Issue['level']] - order[b.split('|')[0] as Issue['level']]).flatMap(([k, list]) => {
    const [level, check] = k.split('|');
    return [`### ${level} — ${check} (${list.length})`, ...list.slice(0, 15).map((i) => `- \`${i.id}\` ${i.name} : ${i.detail}`), ...(list.length > 15 ? [`- … et ${list.length - 15} autres`] : []), ''];
  }),
];
mkdirSync(OUT_DIR, { recursive: true });
const file = `${OUT_DIR}/controle-${today}.md`;
writeFileSync(file, lines.join('\n'));
console.log(`✓ ${file} — ${count('CRITIQUE')} critiques, ${count('ALERTE')} alertes, ${count('INFO')} infos`);
process.exitCode = count('CRITIQUE') ? 2 : 0;
