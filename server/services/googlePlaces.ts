/**
 * Enrichissement mondial via Google Places API (New) — places:searchNearby.
 *
 * - 1 seul appel renvoie jusqu'à 20 parcours de golf (note /5, nb d'avis, site officiel, téléphone, adresse, horaires, nom latin).
 * - Mis en cache 30 jours en base (api_cache) par maille géographique (~18 km) → coût quasi nul.
 * - Plafond mensuel de sécurité intégré (900 appels/mois par défaut, sous les 1 000 gratuits Google) pour éviter tout dépassement.
 * - Sans clé GOOGLE_PLACES_API_KEY, ce service ne fait rien (retourne []).
 */
import { config } from '../config.ts';
import { cacheGet, cacheSet, cached } from '../lib/cache.ts';
import { haversineKm, round } from '../lib/geo.ts';

export interface GoogleGolfPlace {
  placeId: string;
  name: string;
  lat: number;
  lon: number;
  rating: number | null;
  ratingCount: number;
  website: string | null;
  phone: string | null;
  address: string | null;
  openingHours: string | null;
}

interface RawPeriodPoint {
  day?: number;
  hour?: number;
  minute?: number;
}

interface RawPlace {
  id?: string;
  displayName?: { text?: string };
  location?: { latitude?: number; longitude?: number };
  formattedAddress?: string;
  rating?: number;
  userRatingCount?: number;
  websiteUri?: string;
  internationalPhoneNumber?: string;
  regularOpeningHours?: { periods?: { open?: RawPeriodPoint; close?: RawPeriodPoint }[] };
}

const TTL_30_DAYS = 30 * 24 * 3600_000;
const TTL_40_DAYS = 40 * 24 * 3600_000;
const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.location',
  'places.formattedAddress',
  'places.rating',
  'places.userRatingCount',
  'places.websiteUri',
  'places.internationalPhoneNumber',
  'places.regularOpeningHours',
].join(',');

const OSM_DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const pad2 = (n = 0) => String(n).padStart(2, '0');

/** Convertit regularOpeningHours.periods (Google) au format OSM opening_hours (« Mo-Su 07:00-19:00 »). */
function toOsmOpeningHours(periods?: { open?: RawPeriodPoint; close?: RawPeriodPoint }[]): string | null {
  if (!periods?.length) return null;
  const byDay = new Map<number, string[]>();
  for (const p of periods) {
    if (p.open?.day == null) continue;
    if (!p.close) return '24/7';
    const slot = `${pad2(p.open.hour)}:${pad2(p.open.minute)}-${pad2(p.close.hour)}:${pad2(p.close.minute)}`;
    const list = byDay.get(p.open.day) ?? [];
    list.push(slot);
    byDay.set(p.open.day, list);
  }
  if (!byDay.size) return null;
  // Si tous les jours ont les mêmes horaires, forme compacte « Mo-Su HH:MM-HH:MM »
  const vals = [...byDay.values()].map((l) => l.join(','));
  if (byDay.size === 7 && new Set(vals).size === 1) return `Mo-Su ${vals[0]}`;
  const order = [1, 2, 3, 4, 5, 6, 0];
  const parts: string[] = [];
  for (const d of order) {
    const slots = byDay.get(d);
    if (slots?.length) parts.push(`${OSM_DAYS[d]} ${slots.join(',')}`);
  }
  return parts.length ? parts.join('; ') : null;
}

function monthKey() {
  const d = new Date();
  return `gplaces:quota:${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

async function consumeMonthlyQuota(): Promise<boolean> {
  const limit = config.googlePlacesMonthlyLimit;
  if (limit <= 0) return false;
  const key = monthKey();
  const hit = await cacheGet<number>(key);
  const used = hit?.fresh ? hit.value : 0;
  if (used >= limit) return false;
  await cacheSet(key, used + 1, TTL_40_DAYS);
  return true;
}

/** Renvoie jusqu'à 20 parcours Google Places autour de (lat, lon), mis en cache 30 jours. */
export async function googleGolfsAround(lat: number, lon: number, radiusKm: number): Promise<GoogleGolfPlace[]> {
  if (!config.googlePlacesKey || config.databasePath === ':memory:') return [];
  // Maille grossière (~18 km) et rayon plafonné à 50 km (limite Google searchNearby) pour maximiser le cache
  const cellLat = Math.round(lat * 6) / 6;
  const cellLon = Math.round(lon * 6) / 6;
  const radiusM = Math.min(50_000, Math.max(15_000, Math.round(radiusKm / 25) * 25_000 || 25_000));
  const key = `gplaces:v1:${cellLat.toFixed(2)},${cellLon.toFixed(2)}:${radiusM}`;

  try {
    const { value } = await cached<GoogleGolfPlace[]>(
      key,
      async () => {
        if (!(await consumeMonthlyQuota())) return [];
        const res = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': config.googlePlacesKey!,
            'X-Goog-FieldMask': FIELD_MASK,
          },
          body: JSON.stringify({
            includedPrimaryTypes: ['golf_course'],
            maxResultCount: 20,
            languageCode: 'en',
            locationRestriction: {
              circle: {
                center: { latitude: cellLat, longitude: cellLon },
                radius: radiusM,
              },
            },
          }),
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) throw new Error(`Google Places HTTP ${res.status}`);
        const data = (await res.json()) as { places?: RawPlace[] };
        return (data.places ?? [])
          .filter((p): p is RawPlace & { id: string; displayName: { text: string }; location: { latitude: number; longitude: number } } =>
            Boolean(p.id && p.displayName?.text && p.location?.latitude != null && p.location?.longitude != null),
          )
          .map((p) => ({
            placeId: p.id,
            name: p.displayName.text.trim(),
            lat: p.location.latitude,
            lon: p.location.longitude,
            rating: typeof p.rating === 'number' ? round(p.rating, 1) : null,
            ratingCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : 0,
            website: p.websiteUri?.trim() || null,
            phone: p.internationalPhoneNumber?.trim() || null,
            address: p.formattedAddress?.trim() || null,
            openingHours: toOsmOpeningHours(p.regularOpeningHours?.periods),
          }));
      },
      TTL_30_DAYS,
    );
    return value;
  } catch {
    return [];
  }
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(golf|club|course|country|resort|links|de|del|la|el|the|real|campo)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const hasLatin = (s: string) => /[A-Za-z]/.test(s);

/** Associe un parcours OSM à son équivalent Google Places (proximité + similarité de nom). */
export function matchGooglePlace(golf: { name: string; lat: number; lon: number }, places: GoogleGolfPlace[]): GoogleGolfPlace | null {
  if (!places.length) return null;
  const gWords = new Set(norm(golf.name).split(' ').filter((w) => w.length >= 3));
  let best: { p: GoogleGolfPlace; score: number } | null = null;
  for (const p of places) {
    const d = haversineKm(golf.lat, golf.lon, p.lat, p.lon);
    if (d > 1.8) continue;
    const pWords = norm(p.name).split(' ').filter((w) => w.length >= 3);
    const shared = pWords.filter((w) => gWords.has(w)).length;
    // Match par nom + proximité (< 1,8 km), ou proximité quasi exacte (< 0,45 km) pour les noms en alphabet non latin
    if (shared > 0 || (d < 0.45 && (!hasLatin(golf.name) || d < 0.25))) {
      const score = shared * 10 - d * 3;
      if (!best || score > best.score) best = { p, score };
    }
  }
  return best?.p ?? null;
}

export { hasLatin };
