/**
 * Extraction mondiale OpenStreetMap de tous les parcours de golf (198 pays, ~35 000 à 40 000 parcours).
 *
 * - Partitionne l'intégralité du globe [-90, 90] × [-180, 180] en 40 tuiles sans trou ni recouvrement.
 * - Filtre les non-golfs (minigolf, footgolf, disc-golf, practice seul, simulateur) via isNonGolfVenue().
 * - Résout le nom en alphabet latin (latinName + toLatinName) et dédoublonne à 1,5 km en conservant la fiche la plus riche.
 * - Attribue le code pays ISO 3166-1 alpha-2 exact hors ligne via Natural Earth (50m) + micro-États/îles.
 * - Sauvegarde un cache par tuile (reprise automatique en cas de coupure) et produit data/world-golfs.ndjson.gz.
 *
 * Usage : npx tsx scripts/fetch-world-osm.mts [--out server/data/world-golfs.ndjson.gz]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { config } from '../server/config.ts';
import { haversineKm, round } from '../server/lib/geo.ts';
import { toLatinName } from '../server/lib/latin.ts';
import { isNonGolfVenue, latinName } from '../server/services/osm.ts';

interface OverpassEl {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export interface WorldGolfRecord {
  id: string;
  name: string;
  lat: number;
  lon: number;
  country: string | null;
  holes: number | null;
  par: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  openingHours: string | null;
  photo: string | null;
}

interface Tile {
  id: string;
  s: number;
  n: number;
  w: number;
  e: number;
}

// Partition mathématique exacte de toute la Terre [-90, 90] × [-180, 180] (zéro trou)
const TILES: Tile[] = [
  // Band 1: lon -180..-100
  { id: 'amw_1', s: -90, n: 25, w: -180, e: -100 },
  { id: 'amw_2', s: 25, n: 36, w: -180, e: -100 },
  { id: 'amw_3', s: 36, n: 43, w: -180, e: -100 },
  { id: 'amw_4', s: 43, n: 50, w: -180, e: -100 },
  { id: 'amw_5', s: 50, n: 90, w: -180, e: -100 },
  // Band 2: lon -100..-84
  { id: 'amc_1', s: -90, n: 25, w: -100, e: -84 },
  { id: 'amc_2', s: 25, n: 35, w: -100, e: -84 },
  { id: 'amc_3', s: 35, n: 41, w: -100, e: -84 },
  { id: 'amc_4', s: 41, n: 45, w: -100, e: -84 },
  { id: 'amc_5', s: 45, n: 90, w: -100, e: -84 },
  // Band 3: lon -84..-30
  { id: 'ame_1', s: -90, n: 10, w: -84, e: -30 },
  { id: 'ame_2', s: 10, n: 25, w: -84, e: -30 },
  { id: 'ame_3', s: 25, n: 32, w: -84, e: -30 },
  { id: 'ame_4', s: 32, n: 37, w: -84, e: -30 },
  { id: 'ame_5', s: 37, n: 41, w: -84, e: -30 },
  { id: 'ame_6', s: 41, n: 44, w: -84, e: -30 },
  { id: 'ame_7', s: 44, n: 48, w: -84, e: -30 },
  { id: 'ame_8', s: 48, n: 90, w: -84, e: -30 },
  // Band 4: lon -30..2
  { id: 'euw_1', s: -90, n: 35, w: -30, e: 2 },
  { id: 'euw_2', s: 35, n: 44, w: -30, e: 2 },
  { id: 'euw_3', s: 44, n: 50, w: -30, e: 2 },
  { id: 'euw_4', s: 50, n: 53, w: -30, e: 2 },
  { id: 'euw_5', s: 53, n: 55.5, w: -30, e: 2 },
  { id: 'euw_6', s: 55.5, n: 90, w: -30, e: 2 },
  // Band 5: lon 2..15
  { id: 'euc_1', s: -90, n: 35, w: 2, e: 15 },
  { id: 'euc_2', s: 35, n: 47, w: 2, e: 15 },
  { id: 'euc_3', s: 47, n: 51, w: 2, e: 15 },
  { id: 'euc_4', s: 51, n: 54.5, w: 2, e: 15 },
  { id: 'euc_5', s: 54.5, n: 90, w: 2, e: 15 },
  // Band 6: lon 15..65
  { id: 'eue_1', s: -90, n: 0, w: 15, e: 65 },
  { id: 'eue_2', s: 0, n: 35, w: 15, e: 65 },
  { id: 'eue_3', s: 35, n: 55, w: 15, e: 65 },
  { id: 'eue_4', s: 55, n: 90, w: 15, e: 65 },
  // Band 7: lon 65..132
  { id: 'asw_1', s: -90, n: 25, w: 65, e: 132 },
  { id: 'asw_2', s: 25, n: 42, w: 65, e: 132 },
  { id: 'asw_3', s: 42, n: 90, w: 65, e: 132 },
  // Band 8: lon 132..180
  { id: 'ase_1', s: -90, n: -35, w: 132, e: 180 },
  { id: 'ase_2', s: -35, n: 0, w: 132, e: 180 },
  { id: 'ase_3', s: 0, n: 35.5, w: 132, e: 180 },
  { id: 'ase_4', s: 35.5, n: 90, w: 132, e: 180 },
];

const CACHE_DIR = process.env.WORLD_OSM_CACHE_DIR || path.resolve('./data/world-osm-cache');
const OUT_ARG_IDX = process.argv.indexOf('--out');
const OUT_PATH = path.resolve(OUT_ARG_IDX > 0 && process.argv[OUT_ARG_IDX + 1] ? process.argv[OUT_ARG_IDX + 1] : './server/data/world-golfs.ndjson.gz');
const NE_CACHE = path.join(CACHE_DIR, 'ne_50m_admin_0_countries.geojson');
const NE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';

const TYPE_PREFIX = { node: 'n', way: 'w', relation: 'r' } as const;

function parseIntOpt(v?: string) {
  if (!v) return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 && n < 200 ? n : null;
}

function cleanUrl(v?: string) {
  if (!v) return null;
  const s = v.split(';')[0].trim();
  if (!s) return null;
  const u = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const parsed = new URL(u);
    if (!parsed.hostname.includes('.')) return null;
    return parsed.href.slice(0, 300);
  } catch {
    return null;
  }
}

function commonsUrl(file: string) {
  const name = file.replace(/^File:/i, '').trim();
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=800`;
}

function photoFromTags(t: Record<string, string>) {
  const img = t.image?.trim();
  if (img) {
    const m = /commons\.wikimedia\.org\/wiki\/(File:[^?#]+)/i.exec(img);
    if (m) return commonsUrl(decodeURIComponent(m[1]));
    if (/^File:/i.test(img)) return commonsUrl(img);
    if (/^https:\/\/.+\.(jpe?g|png|webp)(\?.*)?$/i.test(img)) return img.slice(0, 300);
  }
  const wc = t.wikimedia_commons?.trim();
  if (wc && /^File:/i.test(wc)) return commonsUrl(wc);
  return null;
}

// ───────── Résolution hors ligne des 198+ pays (Natural Earth 50m + micro-États) ─────────

interface Poly {
  code: string;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  rings: number[][][]; // [outer, ...holes], each point = [lon, lat]
}

const MICRO_CENTERS: [string, number, number, number][] = [
  ['MC', 43.738, 7.424, 5],
  ['GI', 36.14, -5.353, 8],
  ['SM', 43.942, 12.458, 12],
  ['LI', 47.166, 9.555, 18],
  ['AD', 42.546, 1.601, 22],
  ['SG', 1.352, 103.82, 28],
  ['HK', 22.319, 114.169, 32],
  ['MO', 22.198, 113.543, 12],
  ['MT', 35.937, 14.375, 35],
  ['BH', 26.066, 50.557, 35],
  ['BM', 32.307, -64.75, 25],
  ['KY', 19.313, -81.254, 45],
  ['AW', 12.521, -69.968, 25],
  ['CW', 12.169, -68.99, 35],
  ['SX', 18.042, -63.054, 18],
  ['BB', 13.193, -59.543, 30],
  ['AG', 17.06, -61.796, 40],
  ['LC', 13.909, -60.978, 35],
  ['GD', 12.116, -61.679, 35],
  ['KN', 17.357, -62.782, 35],
  ['VC', 13.252, -61.197, 45],
  ['TC', 21.694, -71.797, 75],
  ['VG', 18.42, -64.639, 35],
  ['VI', 18.335, -64.896, 45],
  ['MQ', 14.641, -61.024, 45],
  ['GP', 16.265, -61.551, 55],
  ['RE', -21.115, 55.536, 50],
  ['MU', -20.348, 57.552, 55],
  ['SC', -4.679, 55.492, 65],
  ['MV', 3.202, 73.22, 350],
  ['JE', 49.214, -2.131, 18],
  ['GG', 49.465, -2.585, 22],
  ['IM', 54.236, -4.548, 35],
  ['FO', 61.892, -6.911, 75],
  ['GU', 13.444, 144.793, 35],
  ['MP', 15.097, 145.673, 55],
  ['AS', -14.271, -170.132, 45],
  ['CK', -21.236, -159.777, 300],
  ['AU', -31.555, 159.082, 40], // Lord Howe Island
  ['NF', -29.04, 167.954, 30], // Norfolk Island
  ['SH', -15.965, -5.708, 30], // Sainte-Hélène
  ['PF', -17.679, -149.406, 200],
  ['WS', -13.759, -172.104, 70],
  ['TO', -21.179, -175.198, 50],
];

const validIso2 = (s: unknown): string | null => (typeof s === 'string' && /^[A-Z]{2}$/.test(s) && s !== 'XX' ? s : null);

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPoly(lon: number, lat: number, poly: Poly): boolean {
  if (lat < poly.minLat || lat > poly.maxLat || lon < poly.minLon || lon > poly.maxLon) return false;
  if (!pointInRing(lon, lat, poly.rings[0])) return false;
  for (let i = 1; i < poly.rings.length; i++) {
    if (pointInRing(lon, lat, poly.rings[i])) return false;
  }
  return true;
}

async function loadCountryPolys(): Promise<Poly[]> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (!fs.existsSync(NE_CACHE)) {
    console.log('🌍 Téléchargement Natural Earth 50m (198+ pays)…');
    const r = await fetch(NE_URL, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`Natural Earth HTTP ${r.status}`);
    fs.writeFileSync(NE_CACHE, await r.text(), 'utf8');
  }
  const gj = JSON.parse(fs.readFileSync(NE_CACHE, 'utf8')) as {
    features: { properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } | null }[];
  };
  const polys: Poly[] = [];
  for (const f of gj.features) {
    if (!f.geometry) continue;
    const p = f.properties;
    const code = validIso2(p.ISO_A2) ?? validIso2(p.ISO_A2_EH) ?? validIso2(p.WB_A2) ?? validIso2(p.POSTAL);
    if (!code) continue;
    const add = (rings: number[][][]) => {
      let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
      for (const pt of rings[0]) {
        if (pt[1] < minLat) minLat = pt[1];
        if (pt[1] > maxLat) maxLat = pt[1];
        if (pt[0] < minLon) minLon = pt[0];
        if (pt[0] > maxLon) maxLon = pt[0];
      }
      polys.push({ code, minLat, maxLat, minLon, maxLon, rings });
    };
    if (f.geometry.type === 'Polygon') add(f.geometry.coordinates as number[][][]);
    else if (f.geometry.type === 'MultiPolygon') {
      for (const poly of f.geometry.coordinates as number[][][][]) add(poly);
    }
  }
  console.log(`🗺️  ${polys.length} polygones pays chargés (${new Set(polys.map((p) => p.code)).size} codes ISO)`);
  return polys;
}

function resolveCountry(lat: number, lon: number, osmAddrCountry: string | undefined, polys: Poly[]): string | null {
  const fromTag = validIso2(osmAddrCountry?.trim().toUpperCase());
  if (fromTag) return fromTag;
  for (const poly of polys) {
    if (pointInPoly(lon, lat, poly)) return poly.code;
  }
  // Micro-États / petites îles
  for (const [code, cLat, cLon, maxKm] of MICRO_CENTERS) {
    if (haversineKm(lat, lon, cLat, cLon) <= maxKm) return code;
  }
  // Parcours côtiers / îles barrières légèrement hors du polygone 50m (recherche du sommet le plus proche ≤ 150 km)
  let bestCode: string | null = null;
  let bestDist = 150;
  for (const poly of polys) {
    if (lat < poly.minLat - 1.5 || lat > poly.maxLat + 1.5 || lon < poly.minLon - 2.0 || lon > poly.maxLon + 2.0) continue;
    const outer = poly.rings[0];
    for (let i = 0; i < outer.length; i++) {
      const d = haversineKm(lat, lon, outer[i][1], outer[i][0]);
      if (d < bestDist) {
        bestDist = d;
        bestCode = poly.code;
      }
    }
  }
  return bestCode;
}

// ───────── Interrogation Overpass par tuile avec reprise sur cache ─────────

async function fetchTile(tile: Tile, mirrorOffset: number): Promise<{ elements: OverpassEl[]; fromCache: boolean }> {
  const cacheFile = path.join(CACHE_DIR, `tile_${tile.id}.json.gz`);
  if (fs.existsSync(cacheFile)) {
    return { elements: JSON.parse(zlib.gunzipSync(fs.readFileSync(cacheFile)).toString('utf8')) as OverpassEl[], fromCache: true };
  }
  const q = `[out:json][timeout:180];nwr["leisure"="golf_course"](${tile.s},${tile.w},${tile.n},${tile.e});out center tags;`;
  const mirrors = config.overpassUrls;
  let lastErr = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = mirrors[(mirrorOffset + attempt) % mirrors.length];
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': config.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: q }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = (await r.json()) as { elements?: OverpassEl[]; remark?: string };
      if (!Array.isArray(data.elements)) throw new Error(data.remark ?? 'invalid overpass response');
      fs.writeFileSync(cacheFile, zlib.gzipSync(JSON.stringify(data.elements)));
      return { elements: data.elements, fromCache: false };
    } catch (e) {
      lastErr = `${new URL(url).hostname}: ${(e as Error).message}`;
      await new Promise((r) => setTimeout(r, 3000 + attempt * 3000));
    }
  }
  throw new Error(`Tuile ${tile.id} échouée : ${lastErr}`);
}

const norm = (n: string) =>
  n
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const sameGolf = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 8 && (a.startsWith(b) || b.startsWith(a)));

async function main() {
  const polys = await loadCountryPolys();
  const byId = new Map<string, OverpassEl>();

  // 2 tuiles en parallèle sur des miroirs distincts (rapide et respectueux d'Overpass)
  let done = 0;
  const queue = [...TILES];
  const worker = async (workerIdx: number) => {
    while (queue.length) {
      const tile = queue.shift()!;
      const { elements: els, fromCache } = await fetchTile(tile, workerIdx);
      for (const el of els) {
        const key = `${el.type}:${el.id}`;
        if (!byId.has(key)) byId.set(key, el);
      }
      done++;
      if (!fromCache || done % 10 === 0 || done === TILES.length) {
        console.log(`  [${done}/${TILES.length}] ${tile.id}: ${els.length} éléments (total unique brut: ${byId.size})`);
      }
      if (!fromCache) await new Promise((r) => setTimeout(r, 1200));
    }
  };
  await Promise.all([worker(0), worker(1)]);

  console.log(`\n🧹 Nettoyage, noms latins, pays ISO et dédoublonnage de ${byId.size} objets OSM…`);

  // 1. Filtrage et normalisation
  interface RawRec extends WorldGolfRecord {
    richness: number;
    normName: string;
  }
  const raw: RawRec[] = [];
  for (const el of byId.values()) {
    const lat = el.center?.lat ?? el.lat;
    const lon = el.center?.lon ?? el.lon;
    if (lat == null || lon == null) continue;
    const t = el.tags ?? {};
    if (isNonGolfVenue(t)) continue;
    const wikiEn = t.wikipedia?.match(/^en:(.+)$/i)?.[1]?.replace(/_/g, ' ').trim();
    const rawBase = latinName(t) || t.official_name?.trim() || t.alt_name?.trim() || wikiEn || null;
    // Corrige un éventuel vandalisme OSM évident quand Wikipedia donne le vrai nom du parcours (ex. Pebble Beach Golf Links)
    const rawName = rawBase && wikiEn && /^(us open|test|asdf|xxx)$/i.test(rawBase) ? wikiEn : rawBase;
    const name = rawName ? toLatinName(rawName).trim() : '';
    if (!name || name.length < 2) continue;
    if (isNonGolfVenue(t, name)) continue;
    // Exclut les noms purement génériques (« Golf », « Golf Course »)
    if (/^(golf(\s+course)?|campo de golf|terrain de golf|parcours de golf)$/i.test(name)) continue;

    const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
    const city = [t['addr:postcode'], t['addr:city']].filter(Boolean).join(' ');
    const address = [street, city].filter(Boolean).join(', ') || null;
    const website = cleanUrl(t.website ?? t['contact:website'] ?? t.url);
    const phone = (t.phone ?? t['contact:phone'])?.split(';')[0].trim().slice(0, 50) || null;
    const email = (t.email ?? t['contact:email'])?.split(';')[0].trim().slice(0, 120) || null;
    const holes = parseIntOpt(t.holes ?? t['golf:holes']);
    const par = parseIntOpt(t.par ?? t['golf:par']);
    const openingHours = t.opening_hours?.trim().slice(0, 160) || null;
    const photo = photoFromTags(t);
    const country = resolveCountry(lat, lon, t['addr:country'], polys);
    const richness =
      (website ? 3 : 0) + (phone ? 2 : 0) + (holes ? 2 : 0) + (par ? 1 : 0) + (address ? 1 : 0) + (openingHours ? 1 : 0) + (photo ? 1 : 0) + (el.type === 'way' ? 1 : 0);

    raw.push({
      id: `osm-${TYPE_PREFIX[el.type]}${el.id}`,
      name: name.slice(0, 160),
      lat: round(lat, 5),
      lon: round(lon, 5),
      country,
      holes,
      par,
      phone,
      email,
      website,
      address: address ? address.slice(0, 180) : null,
      openingHours,
      photo,
      richness,
      normName: norm(name),
    });
  }

  // 2. Dédoublonnage spatial ultra-rapide via grille 0,05° (~5 km) : même nom à < 1,5 km → garde la fiche la plus riche
  raw.sort((a, b) => b.richness - a.richness);
  const grid = new Map<string, RawRec[]>();
  const cellKey = (cx: number, cy: number) => `${cx}:${cy}`;
  const kept: RawRec[] = [];

  for (const g of raw) {
    const cx = Math.floor(g.lat / 0.05);
    const cy = Math.floor(g.lon / 0.05);
    let dup = false;
    for (let dx = -1; dx <= 1 && !dup; dx++) {
      for (let dy = -1; dy <= 1 && !dup; dy++) {
        const list = grid.get(cellKey(cx + dx, cy + dy));
        if (!list) continue;
        for (const k of list) {
          if (sameGolf(k.normName, g.normName) && haversineKm(k.lat, k.lon, g.lat, g.lon) < 1.5) {
            // Fusionne les attributs manquants dans la fiche conservée
            k.website ??= g.website;
            k.phone ??= g.phone;
            k.email ??= g.email;
            k.holes ??= g.holes;
            k.par ??= g.par;
            k.address ??= g.address;
            k.openingHours ??= g.openingHours;
            k.photo ??= g.photo;
            k.country ??= g.country;
            dup = true;
            break;
          }
        }
      }
    }
    if (dup) continue;
    kept.push(g);
    const ck = cellKey(cx, cy);
    const bucket = grid.get(ck);
    if (bucket) bucket.push(g);
    else grid.set(ck, [g]);
  }

  // 3. Export NDJSON compressé gzip
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const lines = kept.map(({ richness: _r, normName: _n, ...rec }) => JSON.stringify(rec));
  const gz = zlib.gzipSync(Buffer.from(lines.join('\n') + '\n', 'utf8'), { level: 9 });
  fs.writeFileSync(OUT_PATH, gz);

  // 4. Bilan par pays
  const byCountry = new Map<string, number>();
  let withSite = 0;
  for (const g of kept) {
    const c = g.country ?? '??';
    byCountry.set(c, (byCountry.get(c) ?? 0) + 1);
    if (g.website) withSite++;
  }
  const top = [...byCountry.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`\n✅ Export terminé : ${OUT_PATH} (${(gz.length / 1024 / 1024).toFixed(2)} Mo)`);
  console.log(`⛳ ${kept.length.toLocaleString('fr-FR')} parcours mondiaux répertoriés dans ${byCountry.size - (byCountry.has('??') ? 1 : 0)} pays/territoires (${withSite.toLocaleString('fr-FR')} avec site web officiel)`);
  console.log('Top 25 pays :', top.slice(0, 25).map(([c, n]) => `${c}:${n}`).join(' · '));
  console.log('Sans pays (??) :', byCountry.get('??') ?? 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
