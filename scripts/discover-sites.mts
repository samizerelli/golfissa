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
 *
 * C. contacts : téléphone et e-mail publiés par le club lui-même sur son site officiel (page d'accueil, puis page
 *    « Contact » du même site), pour les golfs qui ont un site mais pas de téléphone ou pas d'e-mail.
 *    Seuls les liens explicites « tel: » / « mailto: » et les données structurées (schema.org) sont retenus ;
 *    un e-mail doit appartenir au domaine du club. Robots.txt respecté, User-Agent GolFissa. Au moindre doute : rien.
 *   npx tsx scripts/discover-sites.mts contacts <contacts.jsonl> [nombre=tous] [pays,…]
 *   npx tsx scripts/discover-sites.mts apply-contacts <contacts.jsonl>   (complète téléphone / e-mail vides)
 */
import dns from 'node:dns/promises';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fetchText } from '../server/lib/fetchText.ts';
import { robotsAllows } from '../server/lib/robots.ts';

const WORLD = 'server/data/world-golfs.ndjson.gz';
const [mode, a1, a2, a3, a4] = process.argv.slice(2);

interface W {
  id: string;
  name: string;
  lat: number;
  lon: number;
  country: string | null;
  phone: string | null;
  email?: string | null;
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
  CL: ['cl', 'com'], CN: ['cn', 'com.cn', 'com'], ID: ['co.id', 'id', 'com'], PH: ['com.ph', 'ph', 'com'], IN: ['in', 'co.in', 'com'], MY: ['com.my', 'my', 'com'],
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

// ───────────────── C. Téléphone et e-mail publiés sur le site du club ─────────────────
interface ContactFound {
  id: string;
  phone: string | null;
  email: string | null;
  source: string;
}

/** Domaine « de base » (golfclub.co.uk, golf-geneve.ch) pour comparer l'e-mail au site */
function baseDomain(host: string) {
  const h = host.toLowerCase().replace(/^www\./, '');
  const parts = h.split('.');
  const two = parts.slice(-2).join('.');
  return /^(co|com|org|net|ac|gov|or|ne)\.[a-z]{2}$/.test(two) && parts.length >= 3 ? parts.slice(-3).join('.') : two;
}

const BAD_EMAIL = /(example|sentry|wixpress|domain\.com|yourdomain|email\.com|test@|noreply|no-reply|donotreply|\.(png|jpe?g|gif|svg|webp)$)/i;

const ROLE_EMAIL =
  /^(info|infos|information|contact|contacts|contacto|contatti|kontakt|hello|hola|office|admin|administration|reception|recepcion|accueil|secretariat|secretary|secretaria|sekretariat|sekretariaat|segreteria|golf|golfclub|club|clubhouse|proshop|pro-shop|pro\.shop|shop|teetimes|tee-times|booking|bookings|reservations?|reservas|reservierung|prenotazioni|enquiries|enquiry|inquiries|mail|email|bureau|kantoor|kansli|manager|gm|generalmanager|golfshop|caddiemaster|events|visitors|green-?fees?)([._-]?[a-z0-9]*)?$/;

/** Indicatif et format national (préfixe 0 retiré, nombre de chiffres après le préfixe) des pays courants */
const DIAL: Record<string, { cc: string; trunk: boolean; len: number[] }> = {
  US: { cc: '1', trunk: false, len: [10] }, CA: { cc: '1', trunk: false, len: [10] }, GB: { cc: '44', trunk: true, len: [9, 10] },
  IE: { cc: '353', trunk: true, len: [8, 9] }, AU: { cc: '61', trunk: true, len: [9] }, NZ: { cc: '64', trunk: true, len: [8, 9] },
  FR: { cc: '33', trunk: true, len: [9] }, DE: { cc: '49', trunk: true, len: [6, 7, 8, 9, 10, 11] }, AT: { cc: '43', trunk: true, len: [6, 7, 8, 9, 10, 11, 12] },
  CH: { cc: '41', trunk: true, len: [9] }, NL: { cc: '31', trunk: true, len: [9] }, BE: { cc: '32', trunk: true, len: [8, 9] },
  SE: { cc: '46', trunk: true, len: [7, 8, 9] }, FI: { cc: '358', trunk: true, len: [6, 7, 8, 9, 10] }, ZA: { cc: '27', trunk: true, len: [9] },
  ES: { cc: '34', trunk: false, len: [9] }, PT: { cc: '351', trunk: false, len: [9] }, NO: { cc: '47', trunk: false, len: [8] }, DK: { cc: '45', trunk: false, len: [8] },
};

/** Numéro au format international (+…) ; null si incomplet ou pays non géré (on ne devine pas) */
export function toInternational(raw: string, country: string | null): string | null {
  let t = raw.replace(/[^\d+]/g, '');
  if (t.startsWith('00')) t = `+${t.slice(2)}`;
  if (t.startsWith('+')) {
    const d = t.slice(1);
    return /^\d{10,15}$/.test(d) && !/^(\d)\1+$/.test(d) ? t : null;
  }
  const rule = DIAL[country ?? ''];
  if (!rule) return null;
  let d = t;
  if (d.startsWith(rule.cc) && rule.len.includes(d.length - rule.cc.length)) return `+${d}`;
  if (rule.trunk) {
    if (!d.startsWith('0')) return null;
    d = d.slice(1);
  }
  return rule.len.includes(d.length) && !/^(\d)\1+$/.test(d) ? `+${rule.cc}${d}` : null;
}

export function extractContacts(html: string, siteHost: string, country: string | null = null): { phone: string | null; email: string | null } {
  const decoded = html.replace(/&#64;|&#x40;/gi, '@').replace(/%40/g, '@');
  // Téléphone : lien tel: explicite, sinon donnée structurée schema.org « telephone »
  const telRaw =
    /href=["']tel:([^"']{6,40})["']/i.exec(decoded)?.[1] ?? /"telephone"\s*:\s*"([^"]{6,40})"/i.exec(decoded)?.[1] ?? null;
  let phone: string | null = null;
  if (telRaw) {
    try {
      phone = toInternational(decodeURIComponent(telRaw), country);
    } catch {
      phone = null;
    }
  }
  // E-mail : lien mailto: ou schema.org « email », du même domaine que le site
  const base = baseDomain(siteHost);
  const mails = [
    ...[...decoded.matchAll(/href=["']mailto:([^"'?]+)/gi)].map((m) => m[1]),
    ...[...decoded.matchAll(/"email"\s*:\s*"(?:mailto:)?([^"]+)"/gi)].map((m) => m[1]),
  ]
    .map((m) => decodeURIComponent(m).trim().toLowerCase())
    .filter((m) => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(m) && !BAD_EMAIL.test(m) && baseDomain(m.split('@')[1]) === base);
  // Adresses de service uniquement (accueil, secrétariat, pro-shop…) : jamais l'adresse personnelle d'un employé
  return { phone, email: mails.find((m) => ROLE_EMAIL.test(m.split('@')[0])) ?? null };
}

async function readPage(url: string): Promise<{ body: string; finalUrl: string } | null> {
  try {
    if (!(await robotsAllows(new URL(url)))) return null;
    return await fetchText(url, { timeoutMs: 6000, maxBytes: 800_000 });
  } catch {
    return null;
  }
}

if (mode === 'contacts') {
  const n = a2 && a2 !== 'tous' ? Number(a2) : Infinity;
  const onlyCountries = a3 ? new Set(a3.split(',')) : null;
  const done = new Set(fs.existsSync(a1) ? fs.readFileSync(a1, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).id) : []);
  const pool = readWorld()
    .filter((w) => w.website && (!w.phone || !w.email) && !done.has(w.id) && (!onlyCountries || onlyCountries.has(w.country ?? '')))
    // Les golfs sans téléphone d'abord : c'est le manque le plus gênant pour réserver par appel
    .sort((x, y) => Number(!!x.phone) - Number(!!y.phone))
    .slice(0, n);
  let tried = 0;
  let phones = 0;
  let emails = 0;
  const work = [...pool];
  const worker = async () => {
    while (work.length) {
      const w = work.shift()!;
      tried++;
      let site: URL;
      try {
        site = new URL(w.website!);
      } catch {
        continue;
      }
      const home = await readPage(site.href);
      let found = { phone: null as string | null, email: null as string | null };
      let source = site.href;
      if (home) {
        const host = new URL(home.finalUrl).hostname;
        // Le site a été racheté / redirige ailleurs : on ne prend rien
        if (baseDomain(host) !== baseDomain(site.hostname)) {
          out(a1, [{ id: w.id, phone: null, email: null, source: 'redirection hors du site' } as unknown as Found]);
          continue;
        }
        found = extractContacts(home.body, host, w.country);
        if (!found.phone || !found.email) {
          // Page « Contact » du même site
          const href = /href=["']([^"'#]*(?:contact|kontakt|contacto|contatti|contato|contactez|find-us|getting-here|location)[^"'#]*)["']/i.exec(home.body)?.[1];
          if (href) {
            try {
              const cu = new URL(href, home.finalUrl);
              if (baseDomain(cu.hostname) === baseDomain(host)) {
                const page = await readPage(cu.href);
                if (page) {
                  const more = extractContacts(page.body, host, w.country);
                  if (!found.phone && more.phone) (found.phone = more.phone), (source = cu.href);
                  if (!found.email && more.email) found.email = more.email;
                }
              }
            } catch {
              /* lien illisible */
            }
          }
        }
      }
      const row: ContactFound = { id: w.id, phone: !w.phone ? found.phone : null, email: !w.email ? found.email : null, source };
      if (row.phone) phones++;
      if (row.email) emails++;
      out(a1, [row as unknown as Found]);
    }
  };
  const progress = setInterval(() => console.log(`… ${tried}/${pool.length} sites lus · ${phones} téléphones · ${emails} e-mails`), 60_000);
  await Promise.all(Array.from({ length: Number(process.env.PARALLEL ?? 16) }, worker));
  clearInterval(progress);
  console.log(`Contacts : ${tried} sites lus · ${phones} téléphones · ${emails} e-mails trouvés`);
  process.exit(0);
}

if (mode === 'apply-contacts') {
  const rows = fs
    .readFileSync(a1, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ContactFound);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const world = readWorld();
  let p = 0;
  let e = 0;
  for (const w of world) {
    const r = byId.get(w.id);
    if (!r) continue;
    if (!w.phone && r.phone) (w.phone = r.phone), p++;
    if (!w.email && r.email) (w.email = r.email), e++;
  }
  fs.writeFileSync(WORLD, zlib.gzipSync(world.map((w) => JSON.stringify(w)).join('\n') + '\n', { level: 9 }));
  console.log(`${p} téléphones et ${e} e-mails ajoutés au répertoire`);
  process.exit(0);
}
