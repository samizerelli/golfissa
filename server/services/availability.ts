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

async function golfmanagerDay(host: string, date: string): Promise<GmSlot[]> {
  const { value } = await cached(
    `avail:gm4:${host}:${date}`,
    async () => {
      const res = await fetch(`https://${host}/ebookings/searchAvailability.api?idResourceType=1&start=${date}`, {
        headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { availability?: GmSlot[] };
      return (data.availability ?? []).map((s) => ({ date: s.date, slots: s.slots, types: (s.types ?? []).map((t) => ({ name: t.name, tags: t.tags, price: t.price, onlyMembers: t.onlyMembers, onlyPackage: t.onlyPackage, min: t.min, max: t.max })) }));
    },
    TTL,
  );
  return value;
}

export interface AvailabilityQuery {
  ids: string[];
  date: string;
  from: string;
  to: string;
  players: number;
  /** 9 ou 18 trous (facultatif) : seul le tarif correspondant sert de prix affiché */
  holes?: 9 | 18 | null;
}

export async function availability(q: AvailabilityQuery): Promise<Record<string, Availability>> {
  const out: Record<string, Availability> = {};
  if (!q.ids.length) return out;
  const placeholders = q.ids.map(() => '?').join(',');
  const [rows, autoRows] = await Promise.all([
    db.all<{ id: string; booking_url: string | null }>(`SELECT id, booking_url FROM golfs WHERE id IN (${placeholders})`, ...q.ids),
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
  for (const r of rows) {
    if (r.booking_url) urls.set(r.id, r.booking_url);
  }
  // Un départ accueille 4 joueurs : au-delà, il faut plusieurs départs libres dans le créneau
  const perTee = Math.min(4, q.players);
  const teesNeeded = Math.ceil(q.players / 4);
  // Un tarif n'est réservable que pour un nombre de joueurs compris entre son min et son max (hors packs multi-parcours)
  // Tarif public pour un adulte : jamais junior, étudiant, senior, membre, pack… (ex. « Green Fee 9H Junior » à 30 €)
  const fitsGroup = (x: GmType) =>
    !x.onlyMembers && !x.onlyPackage && !SPECIAL_RATE.test((x.name ?? '').toLowerCase()) && (x.min ?? 1) <= perTee && (x.max ?? 4) >= perTee;
  const holesOf = (x: GmType): 9 | 18 | null => {
    const n = (x.name ?? '').toLowerCase();
    if (/\b9\s?(h|hoyos|holes|trous)\b/.test(n) || /twilight|crepuscul/.test(n)) return 9;
    if (/\b18\s?(h|hoyos|holes|trous)\b/.test(n)) return 18;
    if (x.tags?.includes('9holes')) return 9;
    if (x.tags?.includes('18holes')) return 18;
    return null;
  };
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
      if (!host?.endsWith('.golfmanager.com')) {
        out[id] = { status: 'unknown', source: null };
        return;
      }
      try {
        const day = await golfmanagerDay(host, q.date);
        const nowMs = Date.now();
        const fits = day.filter((s) => {
          // Ne jamais proposer un départ déjà passé
          const ts = Date.parse(s.date);
          if (Number.isFinite(ts) && ts < nowMs) return false;
          // Heure locale du golf : « 2026-10-23T08:00:00+02:00 » → 08:00
          const local = s.date.slice(11, 16);
          const m = /^\d\d:\d\d$/.test(local) ? minutes(local) : -1;
          return m >= a && m < b && s.slots >= perTee && (s.types ?? []).some(fitsGroup);
        });
        const prices = priceFor(fits.flatMap((s) => (s.types ?? []).filter((x) => fitsGroup(x) && typeof x.price === 'number')));
        out[id] =
          fits.length >= teesNeeded
            ? { status: 'available', source: 'golfmanager', count: fits.length, first: fits[0].date.slice(11, 16), minPrice: prices.length ? Math.min(...prices) : null }
            : { status: 'full', source: 'golfmanager', count: fits.length };
      } catch {
        // Moteur injoignable : on ne sait pas, le golf reste proposé
        out[id] = { status: 'unknown', source: null };
      }
    }),
  );
  return out;
}
