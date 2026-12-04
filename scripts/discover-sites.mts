/**
 * Retrouve le site officiel des golfs du répertoire mondial qui n'en ont pas (étape 3), sans service payant.
 *
 * A. wikidata : sites officiels (P856) de Wikidata (licence CC0), rattachés à un golf GolFissa sans site
 *    de même nom à moins de 2 km.
 * B. guess    : adresses web probables construites à partir du nom (« nomduclub.com », « nomgolf.co.uk »…),
 *    puis vérification sur la page d'accueil du site lui-même (robots.txt respecté, User-Agent GolFissa) :
 *    tous les mots distinctifs du nom + « golf » dans le titre ou l'en-tête de la page, et un indice de lieu
 *    (téléphone, code postal, ville) ou un domaine national qui reprend le nom complet. Au moindre doute : rien.
 *
 * Usage :
 *   npx tsx scripts/discover-sites.mts wikidata <wikidata.json> <sortie.jsonl>
 *   npx tsx scripts/discover-sites.mts guess <sortie.jsonl> [nombre=200] [graine=1]
 *   npx tsx scripts/discover-sites.mts apply <sortie.jsonl>      (ajoute les sites au répertoire)
 */
import dns from 'node:dns/promises';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fetchText } from '../server/lib/fetchText.ts';
import { robotsAllows } from '../server/lib/robots.ts';

const WORLD = 'public/data/world-golfs.ndjson.gz';
const [mode, a1, a2, a3, a4] = process.argv.slice(2);

interface W {
  id: string;
  name: string;
  lat: number;
  lon: number;
  country: string | null;
  phone: string | null;
  address: string | null;
  website: string | null;
}
interface Found {
  id: string;
  website: string;
  method: 'wikidata' | 'guess';
  evidence: string;
}

const readWorld = (): W[] =>
  zlib
    .gunzipSync(fs.readFileSync(WORLD))
    .toString()
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const GENERIC = new Set(
  'golf club course country the de du la le les des gc cc and resort links park parc campo de del club golfclub golfbaan golfplatz golfanlage golfpark golfe golfo golfklubb golfklub golfbana gk g c at of on und e v ev s a sa spa hotel'.split(' '),
);
const distinctive = (name: string) => norm(name).split(' ').filter((t) => t.length > 1 && !GENERIC.has(t));
const km = (a: number, b: number, c: number, d: number) => 111.2 * Math.hypot(a - c, (b - d) * Math.cos((a * Math.PI) / 180));

function out(path: string, rows: Found[]) {
  fs.appendFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
}

// ───────────────── A. Wikidata ─────────────────
if (mode === 'wikidata') {
  const data = JSON.parse(fs.readFileSync(a1, 'utf8')) as { results: { bindings: Record<string, { value: string }>[] } };
  const wd = new Map<string, { lat: number; lon: number; site: string; labels: Set<string> }>();
  for (const b of data.results.bindings) {
    const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value);
    if (!m) continue;
    const e = wd.get(b.c.value) ?? { lon: Number(m[1]), lat: Number(m[2]), site: b.site.value, labels: new Set<string>() };
    if (b.label) e.labels.add(b.label.value);
    wd.set(b.c.value, e);
  }
  const noSite = readWorld().filter((w) => !w.website);
  const used = new Set<string>();
  const rows: Found[] = [];
  for (const [qid, e] of wd) {
    if (!/^https?:\/\//.test(e.site)) continue;
    const match = noSite.find(
      (w) =>
        !used.has(w.id) &&
        Math.abs(w.lat - e.lat) < 0.05 &&
        km(w.lat, w.lon, e.lat, e.lon) < 2 &&
        [...e.labels].some((l) => distinctive(l).some((t) => distinctive(w.name).includes(t))),
    );
    if (!match) continue;
    used.add(match.id);
    rows.push({ id: match.id, website: e.site, method: 'wikidata', evidence: `${qid.split('/').pop()} (${[...e.labels][0] ?? ''})` });
  }
  out(a2, rows);
  console.log(`Wikidata : ${rows.length} sites rattachés`);
  process.exit(0);
}

// ───────────────── B. Adresses probables + vérification ─────────────────
const TLDS: Record<string, string[]> = {
  US: ['com', 'org', 'net'], GB: ['co.uk', 'com', 'org.uk'], IE: ['ie', 'com'], AU: ['com.au', 'com'], NZ: ['co.nz', 'nz', 'com'], CA: ['ca', 'com'],
  FR: ['fr', 'com'], DE: ['de', 'com'], ES: ['es', 'com'], IT: ['it', 'com'], PT: ['pt', 'com'], NL: ['nl', 'com'], BE: ['be', 'com'], CH: ['ch', 'com'],
  AT: ['at', 'com'], SE: ['se', 'com'], NO: ['no', 'com'], DK: ['dk', 'com'], FI: ['fi', 'com'], CZ: ['cz', 'com'], PL: ['pl', 'com'], JP: ['jp', 'co.jp', 'com'],
  KR: ['co.kr', 'com'], ZA: ['co.za', 'com'], AR: ['com.ar', 'com'], MX: ['com.mx', 'com'], BR: ['com.br', 'com'],
};

function candidates(w: W): string[] {
  const d = distinctive(w.name);
  if (!d.length || d.join('').length < 4) return [];
  const core = d.join('');
  const full = norm(w.name).replace(/\s+/g, '');
  const stems = new Set([full, core, `${core}golf`, `${core}golfclub`, `golf${core}`, `${core}gc`, `${core}cc`, `${core}countryclub`, `golfde${core}`, `${core}golfcourse`]);
  const tlds = TLDS[w.country ?? ''] ?? ['com'];
  const outList: string[] = [];
  for (const s of stems) if (s.length >= 5 && s.length <= 40) for (const t of tlds) outList.push(`${s}.${t}`);
  return [...new Set(outList)].slice(0, 24);
}

const digits = (s: string | null) => (s ?? '').replace(/\D/g, '').slice(-8);
function localityHints(w: W): string[] {
  // Adresse OSM « 1948 Longwoods Road, N0L 2N0 Wardsville » : numéro + rue, puis code postal + ville
  const hints: string[] = [];
  const parts = (w.address ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const street = parts[0] ? norm(parts[0]).split(' ') : [];
  if (street.length >= 2 && /^\d+[a-z]?$/.test(street[0])) hints.push(`${street[0]} ${street[1]}`);
  else if (street.length >= 2) hints.push(street.join(' '));
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  const pc = /^([A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}|[A-Z]\d[A-Z] ?\d[A-Z]\d|\d{4,5})\b/i.exec(last)?.[1];
  if (pc) hints.push(norm(pc));
  const city = norm(last.replace(pc ?? '', ''));
  if (city.length > 3) hints.push(city);
  return hints;
}

async function verify(w: W, host: string): Promise<{ url: string; evidence: string } | null> {
  for (const proto of ['https', 'http']) {
    const url = `${proto}://${host}/`;
    try {
      if (!(await robotsAllows(new URL(url)))) return null;
      const { body, finalUrl } = await fetchText(url, { timeoutMs: 5000, maxBytes: 600_000 });
      const finalHost = new URL(finalUrl).hostname.replace(/^www\./, '');
      // Redirection vers un autre domaine (vente de domaine, annuaire, réseau social) : rejeté
      if (finalHost !== host.replace(/^www\./, '') && !finalHost.endsWith(host.replace(/^www\./, ''))) return null;
      if (/domain (?:is )?for sale|buy this domain|parked|godaddy|sedo|dan\.com|hugedomains|this domain|domaine à vendre/i.test(body.slice(0, 20000))) return null;
      const head = norm(
        [
          /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] ?? '',
          /<meta[^>]+property="og:(?:site_name|title)"[^>]+content="([^"]+)"/i.exec(body)?.[1] ?? '',
          /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(body)?.[1]?.replace(/<[^>]+>/g, ' ') ?? '',
        ].join(' '),
      );
      const text = norm(body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).slice(0, 200_000);
      const toks = distinctive(w.name);
      if (!toks.every((t) => head.includes(t))) return null;
      if (!/golf|ゴルフ|골프/.test(head + ' ' + text.slice(0, 50_000))) return null;
      const ph = digits(w.phone);
      const pageDigits = body.replace(/\D/g, '');
      const evid: string[] = [];
      if (ph.length >= 7 && pageDigits.includes(ph)) evid.push('téléphone');
      const loc = localityHints(w).find((h) => h.length >= 4 && text.includes(h));
      if (loc) evid.push(`lieu « ${loc} »`);
      const national = (TLDS[w.country ?? ''] ?? []).filter((t) => t !== 'com' && t !== 'org' && t !== 'net');
      if (!evid.length && national.some((t) => host.endsWith(`.${t}`)) && toks.length >= 2) evid.push(`domaine national ${host}`);
      if (!evid.length) return null;
      return { url: finalUrl, evidence: evid.join(' + ') };
    } catch {
      /* essai suivant */
    }
  }
  return null;
}

if (mode === 'guess') {
  const n = Number(a2 ?? 200);
  const seed = Number(a3 ?? 1);
  const onlyCountries = a4 ? new Set(a4.split(',')) : null;
  const done = new Set(fs.existsSync(a1) ? fs.readFileSync(a1, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).id) : []);
  let pool = readWorld().filter((w) => !w.website && !done.has(w.id) && (!onlyCountries || onlyCountries.has(w.country ?? '')));
  // Échantillon reproductible
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  pool = pool.map((w) => [rnd(), w] as const).sort((x, y) => x[0] - y[0]).map(([, w]) => w).slice(0, n);
  let tried = 0;
  let found = 0;
  let resolvable = 0;
  const work = [...pool];
  const worker = async () => {
    while (work.length) {
      const w = work.shift()!;
      tried++;
      for (const host of candidates(w)) {
        const ok = await dns.lookup(host).then(() => true, () => false);
        if (!ok) continue;
        resolvable++;
        const v = await verify(w, host);
        if (v) {
          found++;
          out(a1, [{ id: w.id, website: v.url, method: 'guess', evidence: v.evidence }]);
          break;
        }
      }
    }
  };
  const progress = setInterval(() => console.log(`… ${tried}/${pool.length} golfs · ${found} sites vérifiés`), 120_000);
  await Promise.all(Array.from({ length: Number(process.env.PARALLEL ?? 16) }, worker));
  clearInterval(progress);
  console.log(`Essai B : ${tried} golfs · ${resolvable} domaines existants testés · ${found} sites vérifiés`);
  process.exit(0);
}

if (mode === 'apply') {
  const found = new Map(
    fs
      .readFileSync(a1, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Found)
      .map((f) => [f.id, f]),
  );
  const world = readWorld();
  let n = 0;
  for (const w of world) {
    const f = found.get(w.id);
    if (f && !w.website) {
      w.website = f.website;
      n++;
    }
  }
  fs.writeFileSync(WORLD, zlib.gzipSync(world.map((w) => JSON.stringify(w)).join('\n') + '\n', { level: 9 }));
  console.log(`${n} sites ajoutés au répertoire`);
  process.exit(0);
}
