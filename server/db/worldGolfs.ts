/**
 * Répertoire mondial des parcours de golf (~38 000 parcours dans 198 pays, source OpenStreetMap ODbL).
 *
 * Stocké dans la table dédiée `world_golfs` (hors bundle serveur) :
 * - Recherche géographique instantanée (< 5 ms) par boîte englobante, sans dépendre d'Overpass à chaque requête.
 * - Recherche instantanée par nom dans l'autocomplétion mondiale.
 * - Comptage mondial par pays dans /admin/couverture.
 * - Les fiches vérifiées (`golfs`) et données utilisateurs priment toujours et ne sont jamais écrasées.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { PlaceSuggestion, PriceRow } from '../../shared/types.ts';
import { parseOsmId, type OsmGolf } from '../services/osm.ts';
import { db } from './index.ts';

/** Incrémenter à chaque mise à jour majeure de `server/data/world-golfs.ndjson.gz` pour déclencher la resynchro auto en production. */
export const WORLD_DATA_VERSION = 'world-2026-12-06-v20';

export interface WorldGolfRecord {
  id: string;
  name: string;
  /** Nom officiel en écriture locale (ex. 神戸ゴルフ倶楽部) conservé pour la recherche par nom */
  localName?: string | null;
  lat: number;
  lon: number;
  country: string | null;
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
}

interface WorldGolfRow {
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
  booking_url: string | null;
  pricing_url: string | null;
  price_updated_at: string | null;
  prices: string | null;
  address: string | null;
  opening_hours: string | null;
  photo: string | null;
}

const OSM_URL_TYPE = { node: 'node', way: 'way', relation: 'relation' } as const;

function parsePricesJson(raw: string | null | undefined): PriceRow[] {
  if (!raw || raw === '[]') return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as PriceRow[]) : [];
  } catch {
    return [];
  }
}

function rowToOsmGolf(r: WorldGolfRow): OsmGolf {
  const parsed = parseOsmId(r.id);
  const osmUrl = parsed ? `https://www.openstreetmap.org/${OSM_URL_TYPE[parsed.type]}/${parsed.num}` : 'https://www.openstreetmap.org/';
  return {
    id: r.id,
    name: r.name,
    lat: Number(r.lat),
    lon: Number(r.lon),
    holes: r.holes,
    par: r.par,
    phone: r.phone,
    email: r.email,
    website: r.website,
    bookingUrl: r.booking_url ?? null,
    pricingUrl: r.pricing_url ?? null,
    priceUpdatedAt: r.price_updated_at ?? null,
    prices: parsePricesJson(r.prices),
    address: r.address,
    openingHours: r.opening_hours,
    photo: r.photo,
    description: null,
    osmUrl,
  };
}

let cachedPopulated: { value: boolean; at: number } | null = null;
const POPULATED_TTL_MS = 60_000;

export function invalidateWorldCache() {
  cachedPopulated = null;
}

/** Vrai si le répertoire mondial `world_golfs` contient des parcours (résultat mis en cache 60 s hors tests mémoire). */
export async function hasWorldGolfs(): Promise<boolean> {
  const isMem = process.env.DATABASE_PATH === ':memory:';
  if (!isMem && cachedPopulated && Date.now() - cachedPopulated.at < POPULATED_TTL_MS) {
    return cachedPopulated.value;
  }
  const r = await db.get<{ ok: number }>('SELECT 1 AS ok FROM world_golfs LIMIT 1');
  const val = !!r;
  if (!isMem) cachedPopulated = { value: val, at: Date.now() };
  return val;
}

const WORLD_COLS = 'id, name, lat, lon, country, holes, par, phone, email, website, booking_url, pricing_url, price_updated_at, prices, address, opening_hours, photo';

/** Tous les parcours du répertoire mondial dans une boîte géographique (index `world_golfs_geo`). */
export async function worldGolfsInBox(minLat: number, maxLat: number, minLon: number, maxLon: number): Promise<OsmGolf[]> {
  // Gère aussi le passage de l'antiméridien (ex. Fidji / Pacifique)
  const rows =
    minLon >= -180 && maxLon <= 180
      ? await db.all<WorldGolfRow>(
          `SELECT ${WORLD_COLS} FROM world_golfs WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 600`,
          minLat,
          maxLat,
          minLon,
          maxLon,
        )
      : await db.all<WorldGolfRow>(
          `SELECT ${WORLD_COLS} FROM world_golfs WHERE lat BETWEEN ? AND ? AND (lon >= ? OR lon <= ?) LIMIT 600`,
          minLat,
          maxLat,
          minLon < -180 ? minLon + 360 : minLon,
          maxLon > 180 ? maxLon - 360 : maxLon,
        );
  return rows.map(rowToOsmGolf);
}

/** Lecture directe d'un parcours mondial par identifiant OSM (évite un appel Overpass). */
export async function worldGolfById(id: string): Promise<OsmGolf | null> {
  const row = await db.get<WorldGolfRow>(`SELECT ${WORLD_COLS} FROM world_golfs WHERE id = ?`, id);
  return row ? rowToOsmGolf(row) : null;
}

function regionName(code: string | null, lang: string): string | null {
  if (!code || !/^[A-Z]{2}$/.test(code)) return null;
  try {
    return new Intl.DisplayNames([lang], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Autocomplétion rapide par nom de parcours sur l'ensemble des fiches vérifiées + répertoire mondial. */
export async function searchGolfsByName(query: string, lang = 'fr', limit = 4): Promise<PlaceSuggestion[]> {
  const q = query.trim().toLowerCase();
  const minLen = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(q) ? 2 : 3;
  if (q.length < minLen) return [];
  const escaped = q.replace(/[%_\\]/g, '\\$&');
  const prefix = `${escaped}%`;
  const contains = `%${escaped}%`;

  const [curated, world] = await Promise.all([
    db.all<{ id: string; name: string; lat: number; lon: number; address: string | null }>(
      `SELECT id, name, lat, lon, address FROM golfs
       WHERE is_demo = 0 AND name IS NOT NULL AND lat IS NOT NULL AND lon IS NOT NULL
         AND LOWER(name) LIKE ? ESCAPE '\\'
       ORDER BY CASE WHEN LOWER(name) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, LENGTH(name) ASC
       LIMIT ?`,
      contains,
      prefix,
      limit,
    ),
    db.all<{ id: string; name: string; local_name: string | null; lat: number; lon: number; country: string | null; address: string | null }>(
      `SELECT id, name, local_name, lat, lon, country, address FROM world_golfs
       WHERE LOWER(name) LIKE ? ESCAPE '\\'
          OR (local_name IS NOT NULL AND LOWER(local_name) LIKE ? ESCAPE '\\')
       ORDER BY CASE WHEN LOWER(name) LIKE ? ESCAPE '\\' OR (local_name IS NOT NULL AND LOWER(local_name) LIKE ? ESCAPE '\\') THEN 0 ELSE 1 END,
                (website IS NOT NULL) DESC, LENGTH(name) ASC
       LIMIT ?`,
      contains,
      contains,
      prefix,
      prefix,
      limit * 2,
    ),
  ]);

  const out: PlaceSuggestion[] = [];
  const seen = new Set<string>();
  const add = (name: string, lat: number, lon: number, subParts: (string | null | undefined)[]) => {
    const key = `${name.toLowerCase()}|${Math.round(lat * 10)}|${Math.round(lon * 10)}`;
    if (seen.has(key) || out.length >= limit) return;
    seen.add(key);
    out.push({
      label: name,
      sublabel: subParts.filter(Boolean).join(', ') || 'Golf',
      lat: Number(lat),
      lon: Number(lon),
      kind: 'golf_course',
    });
  };

  for (const r of curated) add(r.name, r.lat, r.lon, [r.address]);
  for (const r of world) {
    const matchedLocal = r.local_name && !r.name.toLowerCase().includes(q) && r.local_name.toLowerCase().includes(q) ? r.local_name : null;
    add(r.name, r.lat, r.lon, [matchedLocal, r.address, regionName(r.country, lang)]);
  }
  return out;
}

export interface PruneResult {
  removed: number;
  /** Nombre de fiches en base absentes du fichier chargé */
  gone: number;
  /** Total de fiches en base avant nettoyage */
  inDb: number;
  /** Raison si le nettoyage a été annulé par un garde-fou */
  skipped: string | null;
}

/**
 * Retire de la base les fiches mondiales qui ne sont plus dans le répertoire (ex. park golf, non-golfs retirés) :
 * l'import ne fait qu'ajouter / mettre à jour. Garde-fou : rien n'est supprimé si le répertoire chargé paraît incomplet.
 */
export async function pruneWorldGolfsDetailed(records: WorldGolfRecord[]): Promise<PruneResult> {
  const rows = await db.all<{ id: string }>('SELECT id FROM world_golfs');
  const keep = new Set(records.map((r) => r.id));
  const gone = rows.map((r) => r.id).filter((id) => !keep.has(id));
  if (records.length < 20_000) {
    const skipped = `répertoire chargé incomplet (${records.length} fiches < 20 000)`;
    console.warn(`🌍 Nettoyage annulé : ${skipped}`);
    return { removed: 0, gone: gone.length, inDb: rows.length, skipped };
  }
  if (gone.length > records.length * 0.05) {
    // Plus de 5 % d'écart : on ne touche à rien (à vérifier à la main)
    const pct = ((gone.length / records.length) * 100).toFixed(1);
    const skipped = `${gone.length} fiches en base absentes du fichier (${pct} % > 5 %, base : ${rows.length} / fichier : ${records.length})`;
    console.warn(`🌍 Nettoyage annulé : ${skipped}`);
    return { removed: 0, gone: gone.length, inDb: rows.length, skipped };
  }
  const CHUNK = 300;
  for (let i = 0; i < gone.length; i += CHUNK) {
    const slice = gone.slice(i, i + CHUNK);
    await db.run(`DELETE FROM world_golfs WHERE id IN (${slice.map(() => '?').join(',')})`, ...slice);
  }
  return { removed: gone.length, gone: gone.length, inDb: rows.length, skipped: null };
}

export async function pruneWorldGolfs(records: WorldGolfRecord[]): Promise<number> {
  return (await pruneWorldGolfsDetailed(records)).removed;
}

/** Importe un lot de fiches mondiales en base (upsert idempotent par tranches de 300 lignes). */
export async function importWorldBatch(records: WorldGolfRecord[]): Promise<number> {
  if (!records.length) return 0;
  const CHUNK = 300;
  const tuple = '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,now())';
  await db.tx(async () => {
    for (let i = 0; i < records.length; i += CHUNK) {
      const slice = records.slice(i, i + CHUNK);
      const params: unknown[] = [];
      for (const g of slice) {
        params.push(
          g.id,
          g.name,
          g.localName ?? null,
          g.lat,
          g.lon,
          g.country ?? null,
          g.holes ?? null,
          g.par ?? null,
          g.phone ?? null,
          g.email ?? null,
          g.website ?? null,
          g.bookingUrl ?? null,
          g.pricingUrl ?? null,
          g.priceUpdatedAt ?? null,
          JSON.stringify(g.prices ?? []),
          g.address ?? null,
          g.openingHours ?? null,
          g.photo ?? null,
        );
      }
      await db.run(
        `INSERT INTO world_golfs (id, name, local_name, lat, lon, country, holes, par, phone, email, website, booking_url, pricing_url, price_updated_at, prices, address, opening_hours, photo, updated_at)
         VALUES ${slice.map(() => tuple).join(',')}
         ON CONFLICT (id) DO UPDATE SET
           name=excluded.name, local_name=excluded.local_name, lat=excluded.lat, lon=excluded.lon, country=excluded.country,
           holes=excluded.holes, par=excluded.par, phone=excluded.phone, email=excluded.email,
           website=excluded.website, booking_url=excluded.booking_url, pricing_url=excluded.pricing_url,
           price_updated_at=excluded.price_updated_at, prices=excluded.prices,
           address=excluded.address, opening_hours=excluded.opening_hours,
           photo=excluded.photo, updated_at=now()`,
        ...params,
      );
    }
  });
  invalidateWorldCache();
  return records.length;
}

export function parseWorldNdjsonGz(gz: Buffer): WorldGolfRecord[] {
  const text = zlib.gunzipSync(gz).toString('utf8');
  const out: WorldGolfRecord[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as WorldGolfRecord;
      if (rec.id && rec.name && Number.isFinite(rec.lat) && Number.isFinite(rec.lon)) out.push(rec);
    } catch {
      /* ignore malformed line */
    }
  }
  return out;
}

let cachedDataset: { records: WorldGolfRecord[]; at: number } | null = null;

/** Charge le jeu mondial compressé depuis le disque (local et bundle serveur Netlify `included_files`, jamais exposé publiquement). */
export async function loadWorldDataset(_originUrl?: string): Promise<WorldGolfRecord[]> {
  if (cachedDataset && Date.now() - cachedDataset.at < 10 * 60_000) return cachedDataset.records;
  const candidates = [
    path.resolve('./server/data/world-golfs.ndjson.gz'),
    path.resolve(import.meta.dirname, '../data/world-golfs.ndjson.gz'),
    path.resolve('./public/data/world-golfs.ndjson.gz'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const records = parseWorldNdjsonGz(fs.readFileSync(file));
      cachedDataset = { records, at: Date.now() };
      return records;
    }
  }
  throw new Error('Dataset mondial introuvable (server/data/world-golfs.ndjson.gz)');
}

export async function worldSummary(): Promise<{ golfs: number; countries: number; withWebsite: number; updatedAt: string | null }> {
  const r = await db.get<{ golfs: number; countries: number; withWebsite: number; updatedAt: string | null }>(
    `SELECT COUNT(*)::int AS golfs,
            COUNT(DISTINCT country) FILTER (WHERE country IS NOT NULL)::int AS countries,
            COUNT(*) FILTER (WHERE website IS NOT NULL)::int AS "withWebsite",
            MAX(updated_at)::text AS "updatedAt"
     FROM world_golfs`,
  );
  return {
    golfs: r?.golfs ?? 0,
    countries: r?.countries ?? 0,
    withWebsite: r?.withWebsite ?? 0,
    updatedAt: r?.updatedAt ?? null,
  };
}
