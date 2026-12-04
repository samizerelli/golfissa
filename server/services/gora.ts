/**
 * Rakuten GORA (Japon) : plans et disponibilités du jour via l'API officielle Rakuten Web Service (version 2017-06-23).
 *
 * Inactif tant que RAKUTEN_APP_ID n'est pas défini côté serveur (jamais dans l'app).
 * Règles des conditions Rakuten Web Service respectées :
 * - données interrogées en direct à chaque recherche, jamais copiées dans le répertoire public (art. 10 (9)) ;
 * - seule la correspondance « golf GolFissa → identifiant GORA » est gardée en base serveur, pour construire le lien ;
 * - le lien de réservation pointe vers la page GORA (lien d'affiliation Rakuten si RAKUTEN_AFFILIATE_ID est défini, art. 3 et 10 (4)) ;
 * - la source « Rakuten GORA » et le crédit Rakuten sont affichés à côté du prix (FAQ Rakuten, art. 13).
 * Prix en yens tels que publiés par GORA (total TTC), jamais convertis.
 */
import type { Availability } from '../../shared/types.ts';
import { config } from '../config.ts';
import { cacheGet, cacheSet } from '../lib/cache.ts';
import { haversineKm } from '../lib/geo.ts';
import { fetchJson } from '../lib/http.ts';

const BASE = 'https://app.rakuten.co.jp/services/api/Gora';
const VERSION = '20170623';
const MAP_TTL_MS = 30 * 24 * 3600_000;
const MATCH_KM = 1.5;

export const goraEnabled = () => !!config.rakutenAppId;

// ───── Système géodésique : GORA renvoie et attend des coordonnées en « Tokyo Datum » (日本測地系) ─────
// Formules de conversion approchées (précision ~1 m au Japon), suffisantes pour rapprocher deux golfs.
export function wgsToTokyo(lat: number, lon: number) {
  return { lat: lat + lat * 0.00010696 - lon * 0.000017467 - 0.004602, lon: lon + lat * 0.000046047 + lon * 0.000083049 - 0.010041 };
}
export function tokyoToWgs(lat: number, lon: number) {
  return { lat: lat - lat * 0.00010695 + lon * 0.000017464 + 0.0046017, lon: lon - lat * 0.000046038 - lon * 0.000083043 + 0.01004 };
}

// ───── Appels espacés : la limite d'appels de l'API est faible (erreur 429 au-delà) ─────
let lastCall = 0;
async function call<T>(api: string, params: Record<string, string | number>): Promise<T> {
  const wait = lastCall + 1100 - Date.now();
  lastCall = Math.max(Date.now(), lastCall + 1100);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const qs = new URLSearchParams({ format: 'json', formatVersion: '2', applicationId: config.rakutenAppId!, ...(config.rakutenAffiliateId ? { affiliateId: config.rakutenAffiliateId } : {}) });
  for (const [k, v] of Object.entries(params)) qs.set(k, String(v));
  return fetchJson<T>(`${BASE}/${api}/${VERSION}?${qs}`, { timeoutMs: 6000 });
}

/** Réponses version 1 (Items[].Item) et version 2 (Items[]) acceptées */
const items = (data: unknown): Record<string, unknown>[] => {
  const d = data as { Items?: unknown[]; items?: unknown[] };
  return (d.Items ?? d.items ?? []).map((x) => ((x as { Item?: unknown }).Item ?? x) as Record<string, unknown>);
};
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : v ? [v] : []).map((x) => ((x as { plan?: unknown; Plan?: unknown }).plan ?? (x as { Plan?: unknown }).Plan ?? x) as Record<string, unknown>);

export interface GoraCourse {
  goraId: number;
  name: string;
  lat: number;
  lon: number;
}

/** Rapprochement : plus proche voisin mutuel à moins de 1,5 km (coordonnées converties en WGS84) */
export function matchCourses(golfs: { id: string; lat: number; lon: number }[], courses: GoraCourse[]): Map<string, number> {
  const out = new Map<string, number>();
  const nearest = <A extends { lat: number; lon: number }, B extends { lat: number; lon: number }>(a: A, bs: B[]) => {
    let best: B | null = null;
    let bd = Infinity;
    for (const b of bs) {
      const d = haversineKm(a.lat, a.lon, b.lat, b.lon);
      if (d < bd) [best, bd] = [b, d];
    }
    return { best, d: bd };
  };
  for (const g of golfs) {
    const { best: c, d } = nearest(g, courses);
    if (!c || d > MATCH_KM) continue;
    const back = nearest(c, golfs);
    if (back.best?.id === g.id) out.set(g.id, c.goraId);
  }
  return out;
}

/** Identifiants GORA des golfs japonais (cache serveur 30 j, y compris « aucun ») */
async function goraIdsFor(golfs: { id: string; lat: number; lon: number }[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  const missing: typeof golfs = [];
  for (const g of golfs) {
    const hit = await cacheGet<{ goraId: number | null }>(`gora:map:${g.id}`);
    if (hit?.fresh) {
      if (hit.value.goraId != null) ids.set(g.id, hit.value.goraId);
    } else missing.push(g);
  }
  if (!missing.length) return ids;
  // Une recherche autour du centre des golfs à rapprocher, rayon couvrant le groupe (10 à 300 km), 4 pages au plus
  const c = { lat: missing.reduce((s, g) => s + g.lat, 0) / missing.length, lon: missing.reduce((s, g) => s + g.lon, 0) / missing.length };
  const radius = Math.min(300, Math.max(10, Math.ceil(Math.max(...missing.map((g) => haversineKm(c.lat, c.lon, g.lat, g.lon))) + 3)));
  const t = wgsToTokyo(c.lat, c.lon);
  const courses: GoraCourse[] = [];
  for (let page = 1; page <= 4; page++) {
    const data = await call<{ pageCount?: number }>('GoraGolfCourseSearch', { latitude: t.lat.toFixed(6), longitude: t.lon.toFixed(6), searchRadius: radius, hits: 30, page, reservation: 1 });
    for (const it of items(data)) {
      const lat = Number(it.latitude);
      const lon = Number(it.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || it.golfCourseId == null) continue;
      const w = tokyoToWgs(lat, lon);
      courses.push({ goraId: Number(it.golfCourseId), name: String(it.golfCourseName ?? ''), lat: w.lat, lon: w.lon });
    }
    if (!data.pageCount || page >= data.pageCount) break;
  }
  const found = matchCourses(missing, courses);
  for (const g of missing) {
    const goraId = found.get(g.id) ?? null;
    if (goraId != null) ids.set(g.id, goraId);
    await cacheSet(`gora:map:${g.id}`, { goraId }, MAP_TTL_MS);
  }
  return ids;
}

/** « 7時台 » → 7 */
const hourOf = (v: unknown) => {
  const m = /(\d{1,2})\s*時/.exec(String(v ?? ''));
  return m ? Number(m[1]) : null;
};
const AVAILABLE = new Set([1, 2, 3, 4]); // 空き有り / 在庫有り (5 = demande seulement, 6 = liste d'attente : exclus)

export interface GoraQuery {
  date: string;
  from: string;
  to: string;
  players: number;
  holes?: 9 | 18;
}

/** Disponibilités GORA du jour pour les golfs japonais donnés (golfs non rapprochés : absents du résultat) */
export async function goraAvailability(golfs: { id: string; lat: number; lon: number }[], q: GoraQuery): Promise<Record<string, Availability>> {
  const out: Record<string, Availability> = {};
  if (!goraEnabled() || !golfs.length) return out;
  const map = await goraIdsFor(golfs);
  const byGora = new Map<number, string>();
  for (const [id, g] of map) byGora.set(g, id);
  const goraIds = [...byGora.keys()];
  const fromH = Number(q.from.slice(0, 2));
  const toH = Number(q.to.slice(0, 2));
  const perTee = Math.min(4, q.players);
  const wantRound = (q.holes ?? 18) === 9 ? 0.5 : 1;
  for (let i = 0; i < goraIds.length; i += 30) {
    const data = await call('GoraPlanSearch', { golfCourseId: goraIds.slice(i, i + 30).join(','), playDate: q.date, hits: 30 });
    for (const it of items(data)) {
      const id = byGora.get(Number(it.golfCourseId));
      if (!id) continue;
      let best: { price: number; hour: number | null; url: string | null; stock: number } | null = null;
      let firstHour: number | null = null;
      let slots = 0;
      for (const p of list(it.planInfo)) {
        const price = Number(p.price);
        const round = Number(p.round ?? 1);
        if (!Number.isFinite(price) || price <= 0) continue;
        if (Number.isFinite(round) && round !== wantRound) continue;
        if (Number(p.playerNumMin ?? 1) > perTee || Number(p.playerNumMax ?? 4) < perTee) continue;
        // Plans compétition, leçon ou séjour : pas un green-fee visiteur
        if (Number(p.lesson) === 1 || Number(p.stay) === 1 || Number(p.planOpenCompe) === 1) continue;
        const h = hourOf(p.startTimeZone);
        if (h != null && (h < fromH || h >= toH)) continue;
        const cal = list(p.callInfo ?? p.calInfo).find((c) => String(c.playDate ?? '') === q.date) ?? list(p.callInfo ?? p.calInfo)[0];
        if (!cal || !AVAILABLE.has(Number(cal.stockStatus))) continue;
        const stock = Number(cal.stockCount ?? 1) || 1;
        slots = Math.max(slots, stock);
        if (h != null && (firstHour == null || h < firstHour)) firstHour = h;
        const url = String(cal.reservePageUrlPC ?? it.reserveCalUrlPC ?? '') || null;
        if (!best || price < best.price) best = { price, hour: h, url, stock };
      }
      // Aucun plan GORA ce jour-là ne veut pas dire que le golf est complet : rien n'est affiché
      if (best)
        out[id] = {
            status: 'available',
            source: 'gora',
            count: slots,
            first: firstHour != null ? `${String(firstHour).padStart(2, '0')}:00` : q.from,
            firstApprox: true,
            minPrice: best.price,
            currency: 'JPY',
            ...(best.url ? { bookUrl: best.url } : {}),
          };
    }
  }
  return out;
}
