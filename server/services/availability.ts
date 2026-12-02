/**
 * Disponibilité réelle des départs (jour, créneau, nombre de joueurs) quand le moteur de réservation du golf
 * la publie sans connexion.
 *
 * - Golfmanager (*.golfmanager.com) : la page publique de réservation charge /ebookings/searchAvailability.api
 *   (départs libres et places restantes). Pas de robots.txt ; interrogé seulement lors d'une recherche,
 *   mis en cache 10 minutes par golf et par jour, avec un User-Agent identifiable.
 * - Les autres moteurs (TeeOne, iMaster…) n'ouvrent pas cet accès : statut « unknown », le golf reste proposé.
 *
 * Règle : seul un golf dont l'indisponibilité est connue est écarté des résultats.
 */
import type { Availability } from '../../shared/types.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { cached } from '../lib/cache.ts';
import { AUTO_KEY_PREFIX } from './golfs.ts';
import { SPECIAL_RATE } from './siteExtract.ts';

type GmType = NonNullable<GmSlot['types']>[number];

interface GmSlot {
  date: string;
  slots: number;
  types?: { name?: string; tags?: string[]; price?: number; onlyMembers?: boolean; onlyPackage?: boolean; min?: number; max?: number }[];
}

const TTL = 10 * 60_000;
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

async function golfmanagerDay(host: string, date: string, resourceType = 1): Promise<GmSlot[]> {
  const { value } = await cached(
    `avail:gm4:${host}:${resourceType}:${date}`,
    async () => {
      const res = await fetch(`https://${host}/ebookings/searchAvailability.api?idResourceType=${resourceType}&start=${date}`, {
        headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { availability?: GmSlot[] | { nextDate?: string }; error?: string };
      // « Parcours non disponible » ou réservations pas encore ouvertes ce jour-là : on ne sait pas, le golf reste proposé
      if (data.error || !Array.isArray(data.availability)) throw new Error(data.error ?? 'pas de créneaux publiés');
      return data.availability.map((s) => ({ date: s.date, slots: s.slots, types: (s.types ?? []).map((t) => ({ name: t.name, tags: t.tags, price: t.price, onlyMembers: t.onlyMembers, onlyPackage: t.onlyPackage, min: t.min, max: t.max })) }));
    },
    TTL,
  );
  return value;
}

/**
 * Moteurs Golfmanager interrogeables : sous-domaine propre au club (ex. benamor.golfmanager.com).
 * eu.golfmanager.com (clubs hébergés sous un chemin, ex. /quintadolago) interdit tout accès aux robots (robots.txt).
 */
export function isLiveGolfmanagerHost(host: string | null | undefined): host is string {
  return !!host && host.endsWith('.golfmanager.com') && host !== 'eu.golfmanager.com' && host !== 'www.golfmanager.com';
}

/**
 * Parcours d'un club à plusieurs parcours sur le même moteur Golfmanager (ex. Arabella : Son Vida, Son Muntaner,
 * Son Quint) : indiqué dans le lien de réservation par « #rt=N » (fragment ignoré par le site, jamais envoyé au moteur).
 */
export function golfmanagerResourceType(url: string | null | undefined): number {
  const m = /[#&]rt=(\d{1,3})\b/.exec(url ?? '');
  return m ? Number(m[1]) : 1;
}

/** Fuseau du golf pour les moteurs qui donnent l'heure en UTC (« …T08:00:00Z », ex. clubs portugais) */
export function timeZoneAt(lat: number, lon: number): string | null {
  if (lat > 27 && lat < 29.6 && lon > -18.5 && lon < -13) return 'Atlantic/Canary';
  if (lat > 36.8 && lat < 42.2 && lon > -9.6 && lon < -6.19) return 'Europe/Lisbon';
  if (lat > 35.9 && lat < 43.9 && lon >= -9.4 && lon < 4.4) return 'Europe/Madrid';
  return null;
}

/** Heure locale « HH:MM » d'un départ : l'heure écrite si elle porte son décalage, sinon convertie depuis l'UTC */
export function localTime(iso: string, zone: string | null): string {
  if (!/Z$/.test(iso) || !zone) return iso.slice(11, 16);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16);
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

export interface AvailabilityQuery {
  ids: string[];
  date: string;
  from: string;
  to: string;
  players: number;
  /** 9 ou 18 trous (facultatif) : un départ ne compte que si un tarif correspond, et seul ce tarif sert de prix affiché */
  holes?: 9 | 18 | null;
}

export async function availability(q: AvailabilityQuery): Promise<Record<string, Availability>> {
  const out: Record<string, Availability> = {};
  if (!q.ids.length) return out;
  const placeholders = q.ids.map(() => '?').join(',');
  const [rows, autoRows] = await Promise.all([
    db.all<{ id: string; booking_url: string | null; lat: number | null; lon: number | null }>(`SELECT id, booking_url, lat, lon FROM golfs WHERE id IN (${placeholders})`, ...q.ids),
    db.all<{ key: string; value: string }>(
      `SELECT key, value FROM api_cache WHERE key IN (${placeholders}) AND expires_at > ?`,
      ...q.ids.map((id) => `${AUTO_KEY_PREFIX}${id}`),
      Date.now(),
    ),
  ]);
  const urls = new Map<string, string | null>();
  for (const r of autoRows) {
    try {
      const parsed = JSON.parse(r.value) as { bookingUrl?: string | null };
      if (parsed.bookingUrl) urls.set(r.key.slice(AUTO_KEY_PREFIX.length), parsed.bookingUrl);
    } catch {
      /* ignore corrupt cache */
    }
  }
  const zones = new Map<string, string | null>();
  for (const r of rows) {
    if (r.booking_url) urls.set(r.id, r.booking_url);
    zones.set(r.id, r.lat != null && r.lon != null ? timeZoneAt(r.lat, r.lon) : null);
  }
  // Un départ accueille 4 joueurs : au-delà, il faut plusieurs départs libres dans le créneau
  const perTee = Math.min(4, q.players);
  const teesNeeded = Math.ceil(q.players / 4);
  // Un tarif n'est réservable que pour un nombre de joueurs compris entre son min et son max (hors packs multi-parcours)
  // Tarif public pour un adulte : jamais junior, étudiant, senior, membre, pack… (ex. « Green Fee 9H Junior » à 30 €)
  const fitsGroup = (x: GmType) =>
    !x.onlyMembers && !x.onlyPackage && !SPECIAL_RATE.test((x.name ?? '').toLowerCase()) && (x.min ?? 1) <= perTee && (x.max ?? 4) >= perTee;
  // Nombre de trous écrit dans le nom du tarif ou ses étiquettes : « GF 18 Holes », « GF18 Junior », « 18H », « GF 09 Internet », « 9 hoyos »…
  const holesNamed = (x: GmType): 9 | 18 | null => {
    const n = (x.name ?? '').toLowerCase();
    if (/(^|[^\d])18(?![\d:])/.test(n)) return 18;
    if (/(^|[^\d])0?9(?![\d:])/.test(n)) return 9;
    if (x.tags?.includes('9holes')) return 9;
    if (x.tags?.includes('18holes')) return 18;
    return null;
  };
  // Pour le prix, un tarif « twilight » sans nombre de trous compte comme un 9 trous (jamais le prix « dès » d'un 18 trous)
  const holesOf = (x: GmType): 9 | 18 | null => holesNamed(x) ?? (/twilight|crepuscul/.test((x.name ?? '').toLowerCase()) ? 9 : null);
  // Un départ ne compte que si un tarif correspond au parcours demandé : un golf qui ne vend que du 9 trous à cette heure
  // (ex. El Higueral) n'est pas disponible pour une partie de 18 trous, et inversement. Tarif sans nombre de trous = accepté.
  const holesOk = (x: GmType) => !q.holes || (holesNamed(x) ?? q.holes) === q.holes;
  // Prix affiché : celui du parcours demandé, sinon le 18 trous s'il existe (le prix « dès » d'un 18 trous n'est pas un 9 trous)
  const priceFor = (types: GmType[]) => {
    const wanted = q.holes ?? 18;
    const same = types.filter((x) => holesOf(x) === wanted || holesOf(x) === null);
    return (same.length ? same : types).map((x) => x.price!);
  };
  const a = minutes(q.from);
  const b = minutes(q.to);

  await Promise.all(
    q.ids.map(async (id) => {
      const raw = urls.get(id);
      let host: string | null = null;
      try {
        host = raw ? new URL(raw).hostname : null;
      } catch {
        host = null;
      }
      if (!isLiveGolfmanagerHost(host)) {
        out[id] = { status: 'unknown', source: null };
        return;
      }
      try {
        const day = await golfmanagerDay(host, q.date, golfmanagerResourceType(raw));
        const nowMs = Date.now();
        const fits = day.filter((s) => {
          // Ne jamais proposer un départ déjà passé
          const ts = Date.parse(s.date);
          if (Number.isFinite(ts) && ts < nowMs) return false;
          // Heure locale du golf : « 2026-10-23T08:00:00+02:00 » → 08:00
          const local = localTime(s.date, zones.get(id) ?? null);
          const m = /^\d\d:\d\d$/.test(local) ? minutes(local) : -1;
          return m >= a && m < b && s.slots >= perTee && (s.types ?? []).some((x) => fitsGroup(x) && holesOk(x));
        });
        const prices = priceFor(fits.flatMap((s) => (s.types ?? []).filter((x) => fitsGroup(x) && holesOk(x) && typeof x.price === 'number')));
        out[id] =
          fits.length >= teesNeeded
            ? { status: 'available', source: 'golfmanager', count: fits.length, first: localTime(fits[0].date, zones.get(id) ?? null), minPrice: prices.length ? Math.min(...prices) : null }
            : { status: 'full', source: 'golfmanager', count: fits.length };
      } catch {
        // Moteur injoignable : on ne sait pas, le golf reste proposé
        out[id] = { status: 'unknown', source: null };
      }
    }),
  );
  return out;
}
