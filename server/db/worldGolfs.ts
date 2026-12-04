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
import { config } from '../config.ts';
import { parseOsmId, type OsmGolf } from '../services/osm.ts';
import { db } from './index.ts';

/** Incrémenter à chaque mise à jour majeure de `public/data/world-golfs.ndjson.gz` pour déclencher la resynchro auto en production. */
export const WORLD_DATA_VERSION = 'world-2026-12-04-v12';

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
  if (q.length < 3) return [];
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
    db.all<{ id: string; name: string; lat: number; lon: number; country: string | null; address: string | null }>(
      `SELECT id, name, lat, lon, country, address FROM world_golfs
       WHERE LOWER(name) LIKE ? ESCAPE '\\'
       ORDER BY CASE WHEN LOWER(name) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, (website IS NOT NULL) DESC, LENGTH(name) ASC
       LIMIT ?`,
      contains,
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
  for (const r of world) add(r.name, r.lat, r.lon, [r.address, regionName(r.country, lang)]);
  return out;
}

/** Importe un lot de fiches mondiales en base (upsert idempotent par tranches de 300 lignes). */
export async function importWorldBatch(records: WorldGolfRecord[]): Promise<number> {
  if (!records.length) return 0;
  const CHUNK = 300;
  const tuple = '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,now())';
  await db.tx(async () => {
    for (let i = 0; i < records.length; i += CHUNK) {
      const slice = records.slice(i, i + CHUNK);
      const params: unknown[] = [];
      for (const g of slice) {
        params.push(
          g.id,
          g.name,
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
        `INSERT INTO world_golfs (id, name, lat, lon, country, holes, par, phone, email, website, booking_url, pricing_url, price_updated_at, prices, address, opening_hours, photo, updated_at)
         VALUES ${slice.map(() => tuple).join(',')}
         ON CONFLICT (id) DO UPDATE SET
           name=excluded.name, lat=excluded.lat, lon=excluded.lon, country=excluded.country,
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

/** Charge le jeu mondial compressé depuis le disque (local) ou le CDN du site (Netlify). */
export async function loadWorldDataset(originUrl?: string): Promise<WorldGolfRecord[]> {
  if (cachedDataset && Date.now() - cachedDataset.at < 10 * 60_000) return cachedDataset.records;
  const candidates = [
    path.resolve('./public/data/world-golfs.ndjson.gz'),
    path.resolve('./dist/data/world-golfs.ndjson.gz'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const records = parseWorldNdjsonGz(fs.readFileSync(file));
      cachedDataset = { records, at: Date.now() };
      return records;
    }
  }
  const base = (originUrl || config.appUrl).replace(/\/$/, '');
  const res = await fetch(`${base}/data/world-golfs.ndjson.gz`, {
    headers: { 'User-Agent': config.userAgent },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Dataset mondial introuvable (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const records = parseWorldNdjsonGz(buf);
  cachedDataset = { records, at: Date.now() };
  return records;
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
