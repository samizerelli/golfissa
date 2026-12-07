import type { PriceRow } from '../../shared/types.ts';
import { config } from '../config.ts';
import { cached, cacheGet, cacheSet } from '../lib/cache.ts';
import { fetchJson, UpstreamError } from '../lib/http.ts';
import { round } from '../lib/geo.ts';
import { nominatimQueue } from '../lib/throttle.ts';

export interface OsmGolf {
  id: string;
  name: string | null;
  lat: number;
  lon: number;
  holes: number | null;
  par: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  bookingUrl?: string | null;
  pricingUrl?: string | null;
  priceUpdatedAt?: string | null;
  prices?: PriceRow[];
  address: string | null;
  openingHours: string | null;
  photo: string | null;
  description: string | null;
  osmUrl: string;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const TYPE_PREFIX = { node: 'n', way: 'w', relation: 'r' } as const;
const PREFIX_TYPE = { n: 'node', w: 'way', r: 'relation' } as const;

export function parseOsmId(id: string): { type: 'node' | 'way' | 'relation'; num: number } | null {
  const m = /^osm-([nwr])(\d+)$/.exec(id);
  if (!m) return null;
  return { type: PREFIX_TYPE[m[1] as 'n' | 'w' | 'r'], num: Number(m[2]) };
}

function int(v?: string) {
  if (!v) return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 && n < 200 ? n : null;
}

function url(v?: string) {
  if (!v) return null;
  const s = v.split(';')[0].trim();
  if (!s) return null;
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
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
    if (/^https:\/\/.+\.(jpe?g|png|webp)(\?.*)?$/i.test(img)) return img;
  }
  const wc = t.wikimedia_commons?.trim();
  if (wc && /^File:/i.test(wc)) return commonsUrl(wc);
  return null;
}

const NON_GOLF_SPORT = /\b(footgolf|foot_golf|disc_golf|discgolf|swingolf|miniature_golf|minigolf)\b/i;
const NON_GOLF_NAME =
  /\b(foot[- ]?golf|mini[- ]?golf|disc[- ]?golf|swin[- ]?golf|indoor\s+golf|screen\s+golf|golf\s+simulator|simulateur|driving\s+range|range\s+golf|golf\s+lessons|golf\s+academy|pitch\s*&\s*putt|pitch\s+and\s+putt|practice|golfers24|topgolf|x-golf|five\s+iron\s+golf|trackman|yeonseubjang|seukeuringolpeu)\b|^\s*driving\b|インドアゴルフ|パークゴルフ|グラウンドゴルフ|ターゲットバードゴルフ|マレットゴルフ|練習場|打ちっぱなし|スクリーンゴルフ|스크린골프|연습장/i;

/** Nom écrit en caractères latins (lisible partout dans le monde) : lettres latines et aucune lettre d'un autre alphabet. */
export const isLatin = (s: string | null | undefined): s is string =>
  !!s && /\p{Script=Latin}/u.test(s) && !/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(s);

/**
 * Nom du parcours en caractères latins : le nom local s'il est déjà latin, sinon le nom anglais (name:en),
 * international (int_name) ou dans une autre langue à alphabet latin. À défaut, le nom local.
 */
export function latinName(t: Record<string, string>): string | null {
  const local = t.name?.trim() || null;
  if (isLatin(local)) return local;
  const preferred = [
    'name:en',
    'int_name',
    'official_name:en',
    'short_name:en',
    'name:ja-Latn',
    'name:ja_rm',
    'name:ko-Latn',
    'name:zh-Latn',
    'name:th-Latn',
    'name:fr',
    'name:es',
    'name:de',
    'name:it',
    'name:pt',
    'name:nl',
    'alt_name:en',
  ];
  for (const k of preferred) if (isLatin(t[k]?.trim())) return t[k].trim();
  for (const [k, v] of Object.entries(t)) if (/^name:[a-z]{2,3}(?:[-_](?:Latn|rm))?$/i.test(k) && isLatin(v?.trim())) return v.trim();
  return local;
}

/** Écarte les lieux qui ne sont pas de vrais parcours de golf (footgolf, minigolf, disc-golf, practice seul…). */
export function isNonGolfVenue(tags: Record<string, string>, name?: string | null): boolean {
  if (tags.sport && NON_GOLF_SPORT.test(tags.sport)) return true;
  if (tags.leisure && /^(miniature_golf|disc_golf_course)$/i.test(tags.leisure)) return true;
  if (tags.golf && /^(driving_range|miniature)$/i.test(tags.golf)) return true;
  if (tags.indoor === 'yes') return true;
  // Tous les noms connus (local + latins) : un practice nommé en thaï a souvent « Driving Range » en anglais
  const labels = [name, tags.name, latinName(tags), tags['name:fr'], tags['name:en']].filter(Boolean) as string[];
  if (labels.some((l) => NON_GOLF_NAME.test(l))) return true;
  return false;
}

function normalize(el: OverpassElement): OsmGolf | null {
  const lat = el.center?.lat ?? el.lat;
  const lon = el.center?.lon ?? el.lon;
  if (lat === undefined || lon === undefined) return null;
  const tags = el.tags ?? {};
  if (isNonGolfVenue(tags)) return null;
  return fromTags(el.type, el.id, lat, lon, tags);
}

function fromTags(type: OverpassElement['type'], num: number, lat: number, lon: number, t: Record<string, string>): OsmGolf {
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  const city = [t['addr:postcode'], t['addr:city']].filter(Boolean).join(' ');
  const address = [street, city].filter(Boolean).join(', ') || null;
  return {
    id: `osm-${TYPE_PREFIX[type]}${num}`,
    name: latinName(t),
    lat,
    lon,
    holes: int(t.holes ?? t['golf:holes']),
    par: int(t.par ?? t['golf:par']),
    phone: (t.phone ?? t['contact:phone'])?.split(';')[0].trim() || null,
    email: (t.email ?? t['contact:email'])?.split(';')[0].trim() || null,
    website: url(t.website ?? t['contact:website'] ?? t.url),
    address,
    openingHours: t.opening_hours?.trim() || null,
    photo: photoFromTags(t),
    description: t.description ?? null,
    osmUrl: `https://www.openstreetmap.org/${type}/${num}`,
  };
}

// Budgets réglables : sur Netlify Functions (≈ 10 s max par requête), on interroge les miroirs Overpass en parallèle
const OVERPASS_TIMEOUT_MS = Number(process.env.OVERPASS_TIMEOUT_MS ?? 15000);
const NOMINATIM_MAX_PAGES = Number(process.env.NOMINATIM_MAX_PAGES ?? 4);

/** Interroge tous les miroirs Overpass en parallèle et renvoie la réponse la plus rapide. */
async function runOverpass(query: string): Promise<OverpassElement[]> {
  const endpoints = config.overpassUrls;
  if (!endpoints.length) throw new UpstreamError('Aucun serveur Overpass configuré');
  const ac = new AbortController();
  const body = new URLSearchParams({ data: query }).toString();
  try {
    const elements = await Promise.any(
      endpoints.map(async (endpoint) => {
        const data = await fetchJson<{ elements: OverpassElement[] }>(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
          timeoutMs: OVERPASS_TIMEOUT_MS,
          signal: ac.signal,
        });
        if (!Array.isArray(data.elements)) throw new UpstreamError('Réponse Overpass inattendue');
        return data.elements;
      }),
    );
    ac.abort();
    return elements;
  } catch (err) {
    ac.abort();
    const first = err instanceof AggregateError ? (err.errors[0] as Error | undefined) : (err as Error | undefined);
    throw new UpstreamError(`Overpass indisponible (${first?.message ?? 'erreur'})`);
  }
}

// ───────── Repli : Nominatim (mêmes données OSM, 40 résultats par page, 1 requête/s) ─────────

interface NominatimPlace {
  place_id: number;
  osm_type: 'node' | 'way' | 'relation';
  osm_id: number;
  lat: string;
  lon: string;
  category?: string;
  type?: string;
  name?: string;
  extratags?: Record<string, string> | null;
  address?: Record<string, string>;
}

function fromNominatim(p: NominatimPlace): OsmGolf {
  const a = p.address ?? {};
  const tags: Record<string, string> = { ...(p.extratags ?? {}) };
  if (p.name) tags.name = p.name;
  if (a.road) tags['addr:street'] = a.road;
  if (a.house_number) tags['addr:housenumber'] = a.house_number;
  if (a.postcode) tags['addr:postcode'] = a.postcode;
  const city = a.city ?? a.town ?? a.village ?? a.municipality;
  if (city) tags['addr:city'] = city;
  return fromTags(p.osm_type, p.osm_id, Number(p.lat), Number(p.lon), tags);
}

async function nominatimArea(lat: number, lon: number, radiusKm: number): Promise<OsmGolf[]> {
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  const viewbox = [lon - dLon, lat + dLat, lon + dLon, lat - dLat].map((v) => v.toFixed(3)).join(',');
  const out: NominatimPlace[] = [];
  const exclude: number[] = [];
  for (let page = 0; page < NOMINATIM_MAX_PAGES; page++) {
    const params = new URLSearchParams({
      q: 'golf course',
      format: 'jsonv2',
      extratags: '1',
      'accept-language': 'en', // nom anglais (latin) quand il existe
      addressdetails: '1',
      limit: '40',
      bounded: '1',
      viewbox,
    });
    if (exclude.length) params.set('exclude_place_ids', exclude.join(','));
    const batch = await nominatimQueue(() =>
      fetchJson<NominatimPlace[]>(`https://nominatim.openstreetmap.org/search?${params}`, { timeoutMs: 15000 }),
    );
    const golfs = batch.filter((p) => p.category === 'leisure' && p.type === 'golf_course' && !isNonGolfVenue(p.extratags ?? {}, p.name));
    out.push(...golfs);
    exclude.push(...batch.map((p) => p.place_id));
    if (batch.length < 40) break;
  }
  return out.map(fromNominatim);
}

async function nominatimLookup(type: 'node' | 'way' | 'relation', num: number): Promise<OsmGolf | null> {
  const params = new URLSearchParams({
    osm_ids: `${type[0].toUpperCase()}${num}`,
    format: 'jsonv2',
    extratags: '1',
    'accept-language': 'en', // nom anglais (latin) quand il existe
    addressdetails: '1',
  });
  const res = await nominatimQueue(() =>
    fetchJson<NominatimPlace[]>(`https://nominatim.openstreetmap.org/lookup?${params}`, { timeoutMs: 15000 }),
  );
  const hit = res[0];
  return hit && hit.category === 'leisure' && hit.type === 'golf_course' && !isNonGolfVenue(hit.extratags ?? {}, hit.name)
    ? fromNominatim(hit)
    : null;
}

/**
 * Golfs autour d'une position. Pour la confidentialité et l'efficacité du cache, la requête
 * envoyée à Overpass porte sur le centre d'une maille d'environ 11 km (0,1°) — jamais sur la
 * position exacte — avec un rayon élargi. Le filtrage fin est fait ensuite en mémoire.
 */
const CELL = 0.1;
const CELL_MARGIN_KM = 8;
const AREA_RADII = [10, 25, 50, 100] as const;
const AREA_CACHE_PREFIX = 'osm:area:v4'; // v4 : noms en caractères latins (name:en…)
/** Cache OSM long (7 jours par défaut) : les parcours de golf changent rarement, la recherche devient instantanée. */
const OSM_AREA_TTL_MS = Number(process.env.OSM_CACHE_TTL_HOURS ?? 168) * 3600_000;
/** Un repli Nominatim (potentiellement tronqué à 40 résultats sur les grands rayons) n'est mis en cache que 5 min. */
const FALLBACK_TTL_MS = 5 * 60_000;

export function areaCell(lat: number, lon: number) {
  return {
    cLat: round(Math.floor(lat / CELL) * CELL + CELL / 2, 2),
    cLon: round(Math.floor(lon / CELL) * CELL + CELL / 2, 2),
  };
}

/** Boîte englobante (sud, ouest, nord, est) pour Overpass : bien plus rapide que `around:` sur les grands rayons. */
export function areaBbox(cLat: number, cLon: number, radiusKm: number) {
  const totalKm = radiusKm + CELL_MARGIN_KM;
  const dLat = totalKm / 111;
  const dLon = totalKm / (111 * Math.max(0.1, Math.cos((cLat * Math.PI) / 180)));
  return {
    south: round(cLat - dLat, 3),
    west: round(cLon - dLon, 3),
    north: round(cLat + dLat, 3),
    east: round(cLon + dLon, 3),
  };
}

const areaInflight = new Map<string, Promise<{ value: OsmGolf[]; stale: boolean }>>();

export async function golfsAround(lat: number, lon: number, radiusKm: number): Promise<{ value: OsmGolf[]; stale: boolean }> {
  const { cLat, cLon } = areaCell(lat, lon);
  const key = `${AREA_CACHE_PREFIX}:${cLat}:${cLon}:${radiusKm}`;

  // 1. Cache frais exact ou rayon plus grand de la même maille
  const exactHit = await cacheGet<OsmGolf[]>(key);
  if (exactHit?.fresh) return { value: exactHit.value, stale: false };
  for (const r of AREA_RADII) {
    if (r <= radiusKm) continue;
    const hit = await cacheGet<OsmGolf[]>(`${AREA_CACHE_PREFIX}:${cLat}:${cLon}:${r}`);
    if (hit?.fresh) return { value: hit.value, stale: false };
  }

  let pending = areaInflight.get(key);
  if (!pending) {
    const bb = areaBbox(cLat, cLon, radiusKm);
    const bbox = `${bb.south},${bb.west},${bb.north},${bb.east}`;
    // Sans filtre regex `sport!~` : Overpass utilise directement son index spatial (filtrage fin en JS via normalize)
    const query = `[out:json][timeout:12];nwr["leisure"="golf_course"](${bbox});out center tags qt;`;
    pending = (async () => {
      try {
        const els = await runOverpass(query);
        const golfs = els.map(normalize).filter((g): g is OsmGolf => g !== null);
        await cacheSet(key, golfs, OSM_AREA_TTL_MS);
        return { value: golfs, stale: false };
      } catch {
        // Si un ancien cache Overpass complet existe, il est nettement plus complet qu'un repli Nominatim tronqué
        if (exactHit) return { value: exactHit.value, stale: true };
        const fbKey = `osm:area:fb2:${cLat}:${cLon}:${radiusKm}`;
        const fbHit = await cacheGet<OsmGolf[]>(fbKey);
        if (fbHit?.fresh) return { value: fbHit.value, stale: true };
        const golfs = await nominatimArea(cLat, cLon, radiusKm + CELL_MARGIN_KM);
        await cacheSet(fbKey, golfs, FALLBACK_TTL_MS);
        return { value: golfs, stale: true };
      }
    })().finally(() => areaInflight.delete(key));
    areaInflight.set(key, pending);
  }
  return pending;
}

export async function golfById(id: string): Promise<OsmGolf | null> {
  const p = parseOsmId(id);
  if (!p) return null;
  const { value } = await cached(`osm:id:v3:${id}`, async () => {
    try {
      const els = await runOverpass(`[out:json][timeout:25];${p.type}(${p.num})["leisure"="golf_course"];out center tags;`);
      return els.map(normalize).find((g) => g !== null) ?? null;
    } catch {
      return nominatimLookup(p.type, p.num);
    }
  });
  return value;
}
