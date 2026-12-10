import { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { firstMorningSlotMin, twilightSlotMin } from '../../shared/sun';
import type { RadiusKm } from '../../shared/types';

export interface Origin {
  lat: number;
  lon: number;
  label: string | null;
  /** gps = position de l'appareil ; ip = approximative (ville) ; search = lieu saisi */
  source: 'gps' | 'ip' | 'search';
}

export interface MapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface MapViewport {
  bounds: MapBounds;
  center: { lat: number; lon: number };
  radiusKm: RadiusKm;
}

export type SortKey = 'distance' | 'price' | 'rating';
export type HolesFilter = 'any' | '9' | '18';
export type RatingFilter = 0 | 3.5 | 4 | 4.5;

/** Critères de l'écran 1 (filtrent réellement les résultats de l'écran 2) */
export interface Criteria {
  /** Date de jeu AAAA-MM-JJ */
  date: string;
  /** Plage horaire de départ souhaitée */
  timeFrom: string;
  timeTo: string;
  holes: HolesFilter;
  /** Note minimale sur 5 (0 = toutes les notes) */
  minRating: RatingFilter;
  players: number;
  /** Afficher uniquement les parcours enregistrés en favoris */
  onlyFavorites?: boolean;
  /** Afficher uniquement les parcours réservables en ligne */
  onlineBookingOnly?: boolean;
  /** Créneau Twilight (fin d'après-midi adapté automatiquement au coucher du soleil du lieu et de la date) */
  twilight?: boolean;
  /** Masquer les golfs dont une information filtrée (horaires, trous) est inconnue */
  hideUnknown: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const todayStr = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const toMin = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const SLOT_MIN = 6 * 60;
const SLOT_MAX = 21 * 60;
const SLOT_LEN = 3 * 60;

/** Prochaine demi-heure >= heure actuelle (ne propose jamais un horaire passé : 07:09 → 07:30, 13:00 → 13:00). */
export const nextHalfHourMin = (now = new Date()) => Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30;

/** Borne minimale du curseur : aujourd'hui = max(après lever du soleil, heure actuelle) ; jours futurs = 06:00 (parcours éclairés). */
export function minSlotForDate(date: string, coords?: { lat: number; lon: number } | null, now = new Date()): number {
  if (date !== todayStr(now)) return SLOT_MIN;
  return Math.min(SLOT_MAX - 30, Math.max(firstMorningSlotMin(date, coords, undefined, SLOT_MIN), nextHalfHourMin(now)));
}

/**
 * Créneau par défaut = prochaine demi-heure >= heure actuelle (jamais dans le passé) ET >= premier horaire
 * après le lever du soleil, sur 3 heures, plafonné à 16:00 par défaut (le curseur reste glissable jusqu'à 21:00).
 * À partir de 16:00 : propose directement le lendemain après le lever du jour.
 */
const NEXT_DAY_CUTOFF = 16 * 60;
export function defaultSlot(
  now = new Date(),
  coords?: { lat: number; lon: number } | null,
  tzOffsetMin?: number,
): Pick<Criteria, 'date' | 'timeFrom' | 'timeTo'> {
  const nextMin = nextHalfHourMin(now);
  if (now.getHours() >= 16 || nextMin >= NEXT_DAY_CUTOFF) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    const date = todayStr(d);
    const morning = firstMorningSlotMin(date, coords, tzOffsetMin, SLOT_MIN);
    return { date, timeFrom: hhmm(morning), timeTo: hhmm(Math.min(NEXT_DAY_CUTOFF, morning + SLOT_LEN)) };
  }
  const date = todayStr(now);
  const morning = firstMorningSlotMin(date, coords, tzOffsetMin, SLOT_MIN);
  const from = Math.max(morning, nextMin);
  if (from >= NEXT_DAY_CUTOFF) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    const nextDate = todayStr(d);
    const nextMorning = firstMorningSlotMin(nextDate, coords, tzOffsetMin, SLOT_MIN);
    return { date: nextDate, timeFrom: hhmm(nextMorning), timeTo: hhmm(Math.min(NEXT_DAY_CUTOFF, nextMorning + SLOT_LEN)) };
  }
  return { date, timeFrom: hhmm(from), timeTo: hhmm(Math.min(NEXT_DAY_CUTOFF, from + SLOT_LEN)) };
}

/**
 * Créneau Twilight adapté automatiquement à la date et au lieu (3 h avant le coucher du soleil).
 * Si l'heure actuelle dépasse déjà le coucher du soleil aujourd'hui, bascule automatiquement sur demain.
 */
export function twilightSlot(
  date: string,
  coords?: { lat: number; lon: number } | null,
  now = new Date(),
  tzOffsetMin?: number,
): Pick<Criteria, 'date' | 'timeFrom' | 'timeTo'> {
  const { from, to } = twilightSlotMin(date, coords, tzOffsetMin, SLOT_MAX);
  if (date === todayStr(now)) {
    const minNow = minSlotForDate(date, coords, now);
    if (minNow >= to) {
      const d = new Date(now);
      d.setDate(d.getDate() + 1);
      const nextDate = todayStr(d);
      const nextTw = twilightSlotMin(nextDate, coords, tzOffsetMin, SLOT_MAX);
      return { date: nextDate, timeFrom: hhmm(nextTw.from), timeTo: hhmm(nextTw.to) };
    }
    return { date, timeFrom: hhmm(Math.max(from, minNow)), timeTo: hhmm(to) };
  }
  return { date, timeFrom: hhmm(from), timeTo: hhmm(to) };
}

// Parcours 18 trous par défaut (modifiable dans les filtres)
/** Périmètre par défaut, au démarrage comme à chaque changement de ville */
export const DEFAULT_RADIUS_KM: RadiusKm = 25;

export const DEFAULT_CRITERIA = (now = new Date()): Criteria => ({ ...defaultSlot(now), holes: '18', minRating: 0, players: 2, onlyFavorites: false, onlineBookingOnly: false, twilight: false, hideUnknown: false });

/** Filtres repris de l'adresse (?date=&from=&to=&holes=&players=&radius=&minRating=) ; valeurs invalides ou passées ignorées. */
export function criteriaFromUrl(search: string, now = new Date()): { criteria: Criteria; radius: RadiusKm | null; hasExplicitSlot: boolean } {
  const q = new URLSearchParams(search);
  const c = DEFAULT_CRITERIA(now);
  const today = todayStr(now);
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  let hasExplicitSlot = false;
  const date = q.get('date');
  // Pour aujourd'hui, on recalcule toujours en direct (heure actuelle + lever du soleil) ; on ne reprend la date/heure de l'URL que pour un jour futur
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date > today) {
    c.date = date;
    hasExplicitSlot = true;
    const from = q.get('from');
    const to = q.get('to');
    if (from && to && time.test(from) && time.test(to) && from < to) {
      Object.assign(c, { timeFrom: from, timeTo: to });
    }
  }
  const holes = q.get('holes');
  if (holes === '9' || holes === '18' || holes === 'any') c.holes = holes;
  const minRating = Number(q.get('minRating'));
  if (minRating === 3.5 || minRating === 4 || minRating === 4.5) c.minRating = minRating;
  const players = Number(q.get('players'));
  if (Number.isInteger(players) && players >= 1 && players <= 8) c.players = players;
  if (q.get('favorites') === '1') c.onlyFavorites = true;
  if (q.get('online') === '1') c.onlineBookingOnly = true;
  if (q.get('twilight') === '1') {
    c.twilight = true;
    if (!hasExplicitSlot) {
      Object.assign(c, twilightSlot(c.date, null, now));
      hasExplicitSlot = true;
    }
  }
  const r = Number(q.get('radius'));
  return { criteria: c, radius: [10, 25, 50, 100].includes(r) ? (r as RadiusKm) : null, hasExplicitSlot };
}

interface Ctx {
  /** Critères appliqués aux résultats (en direct) */
  criteria: Criteria;
  /** Valeurs affichées dans les filtres (mises à jour immédiatement) */
  draft: Criteria;
  /** Vrai dès que l'utilisateur a modifié manuellement date ou plage horaire */
  slotTouched: boolean;
  setCriteria: (c: Partial<Criteria>) => void;
  /** Remet tous les filtres (et le rayon) à leurs valeurs de départ sans marquer le créneau comme modifié à la main */
  resetFilters: () => void;
  /** Applique immédiatement les critères en attente (ex. clic sur Appliquer) */
  flushCriteria: () => void;
  /** Si l'utilisateur a saisi une ville sans cliquer une suggestion, callback pour la résoudre au clic sur Appliquer */
  resolvePendingPlaceRef: MutableRefObject<(() => Promise<void>) | null>;
  /** Centre de carte de repli quand la position n'est pas disponible */
  mapHint: { lat: number; lon: number } | null;
  setMapHint: (p: { lat: number; lon: number } | null) => void;
  origin: Origin | null;
  setOrigin: (o: Origin | null) => void;
  radius: RadiusKm;
  setRadius: (r: RadiusKm) => void;
  /** Compteur incrémenté uniquement quand l'utilisateur choisit un lieu/rayon dans les filtres (pour recadrer la carte sans boucler sur le zoom) */
  fitTrigger: number;
  /** Zone visible de la carte après un zoom / déplacement manuel de l'utilisateur */
  viewport: MapViewport | null;
  setViewport: (v: MapViewport | null) => void;
  playAt: Date;
  isNow: boolean;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  /** Golf survolé dans la liste : simple surbrillance sur la carte, sans déplacer la carte */
  hoverId: string | null;
  setHoverId: (id: string | null) => void;
  /** Tri des résultats dans chaque section (distance, prix croissant ou meilleure note) */
  sort: SortKey;
  setSort: (s: SortKey) => void;
}

const SearchContext = createContext<Ctx | null>(null);

/**
 * État de recherche gardé uniquement en mémoire : la position n'est écrite ni dans le navigateur
 * (localStorage, URL) ni sur le serveur.
 */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [origin, setOriginState] = useState<Origin | null>(null);
  const [initial] = useState(() => criteriaFromUrl(window.location.pathname === '/' ? window.location.search : ''));
  const [radius, setRadiusState] = useState<RadiusKm>(initial.radius ?? DEFAULT_RADIUS_KM);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [viewport, setViewportState] = useState<MapViewport | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('distance');
  const [draft, setDraft] = useState<Criteria>(initial.criteria);
  const [criteria, setApplied] = useState<Criteria>(initial.criteria);
  const [mapHint, setMapHint] = useState<{ lat: number; lon: number } | null>(null);
  const resolvePendingPlaceRef = useRef<(() => Promise<void>) | null>(null);
  const [slotTouched, setSlotTouched] = useState(initial.hasExplicitSlot);
  const userTouchedSlotRef = useRef(initial.hasExplicitSlot);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // Curseur horaire : léger délai de 120 ms pendant le glissement ; les autres filtres sont appliqués en direct (0 ms)
  useEffect(() => {
    if (draft === criteria) return;
    const id = setTimeout(() => setApplied(draft), 120);
    return () => clearTimeout(id);
  }, [draft, criteria]);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  // Si l'onglet reste ouvert et l'heure actuelle ou le lever du soleil dépasse le début du créneau d'aujourd'hui, avancer automatiquement
  useEffect(() => {
    const cur = draftRef.current;
    if (cur.date !== todayStr(now)) return;
    const minNow = minSlotForDate(cur.date, origin, now);
    if (toMin(cur.timeFrom) < minNow) {
      const next: Criteria = {
        ...cur,
        timeFrom: hhmm(minNow),
        timeTo: toMin(cur.timeTo) <= minNow ? hhmm(Math.min(SLOT_MAX, minNow + SLOT_LEN)) : cur.timeTo,
      };
      draftRef.current = next;
      setDraft(next);
      setApplied(next);
    }
  }, [now, origin]);

  const value = useMemo<Ctx>(() => {
    // Instant de référence (statut ouvert/fermé, saison, semaine/week-end) : début de la plage choisie,
    // ou maintenant si l'on est aujourd'hui en pleine plage horaire
    const [h, m] = criteria.timeFrom.split(':').map(Number);
    const start = new Date(`${criteria.date}T00:00:00`);
    start.setHours(h, m, 0, 0);
    const [eh, em] = criteria.timeTo.split(':').map(Number);
    const end = new Date(start);
    end.setHours(eh, em, 0, 0);
    const isNow = now >= start && now <= end;
    const playAt = isNow ? now : start;
    return {
      criteria,
      draft,
      slotTouched,
      setCriteria: (c) => {
        if (c.date !== undefined || c.timeFrom !== undefined || c.timeTo !== undefined || c.twilight !== undefined) {
          userTouchedSlotRef.current = true;
          setSlotTouched(true);
        }
        const next: Criteria = { ...draftRef.current, ...c };
        if (c.twilight === true) {
          // Coche Twilight : adapte aussitôt la plage horaire au coucher du soleil du lieu et de la date
          const tw = twilightSlot(next.date, origin);
          next.date = tw.date;
          next.timeFrom = tw.timeFrom;
          next.timeTo = tw.timeTo;
          next.twilight = true;
        } else if (c.twilight === false) {
          // Décoche Twilight : rétablit un créneau standard pour la date choisie
          if (next.date === todayStr()) {
            const def = defaultSlot(new Date(), origin);
            next.date = def.date;
            next.timeFrom = def.timeFrom;
            next.timeTo = def.timeTo;
          } else {
            const morning = firstMorningSlotMin(next.date, origin, undefined, SLOT_MIN);
            next.timeFrom = hhmm(morning);
            next.timeTo = hhmm(Math.min(NEXT_DAY_CUTOFF, morning + SLOT_LEN));
          }
          next.twilight = false;
        } else if (c.date !== undefined && next.twilight) {
          // Changement de date avec Twilight coché : recalibre automatiquement sur le coucher du soleil de cette date
          const tw = twilightSlot(next.date, origin);
          next.date = tw.date;
          next.timeFrom = tw.timeFrom;
          next.timeTo = tw.timeTo;
        } else if ((c.timeFrom !== undefined || c.timeTo !== undefined) && c.twilight === undefined) {
          // Réglage manuel du curseur horaire : désactive la coche automatique Twilight
          next.twilight = false;
        }
        // Pour aujourd'hui, ne jamais proposer une heure de début avant le lever du soleil ou l'heure actuelle
        if (next.date === todayStr()) {
          const minNow = minSlotForDate(next.date, origin);
          if (toMin(next.timeFrom) < minNow) {
            next.timeFrom = hhmm(minNow);
            if (toMin(next.timeTo) <= minNow) next.timeTo = hhmm(Math.min(SLOT_MAX, minNow + SLOT_LEN));
          }
        }
        draftRef.current = next;
        setDraft(next);
        // Changement discret (date, trous, joueurs, twilight) : appliqué immédiatement en live
        const onlyTime = Object.keys(c).every((k) => k === 'timeFrom' || k === 'timeTo');
        if (!onlyTime) setApplied(next);
      },
      resetFilters: () => {
        const slot = defaultSlot(new Date(), origin ?? undefined);
        const next: Criteria = {
          ...slot,
          holes: '18',
          minRating: 0,
          players: 2,
          onlyFavorites: false,
          onlineBookingOnly: false,
          twilight: false,
          hideUnknown: false,
        };
        userTouchedSlotRef.current = false;
        setSlotTouched(false);
        draftRef.current = next;
        setDraft(next);
        setApplied(next);
        if (radius !== DEFAULT_RADIUS_KM) {
          setRadiusState(DEFAULT_RADIUS_KM);
          setViewportState(null);
          setFitTrigger((n) => n + 1);
        }
      },
      flushCriteria: () => setApplied(draftRef.current),
      resolvePendingPlaceRef,
      mapHint,
      setMapHint,
      origin,
      setOrigin: (o) => {
        setOriginState(o);
        // Nouvelle ville ou position : toujours repartir sur le périmètre par défaut
        setRadiusState(DEFAULT_RADIUS_KM);
        setViewportState(null);
        setFitTrigger((n) => n + 1);
        setSelectedId(null);
        // Si Twilight est actif, recalibrer automatiquement la plage sur le coucher du soleil du nouveau lieu ;
        // sinon, tant que l'utilisateur n'a pas réglé l'horaire à la main, recalibrer le matin sur le lever du soleil
        if (o && draftRef.current.twilight) {
          const cur = draftRef.current;
          const tw = twilightSlot(cur.date, o);
          if (tw.date !== cur.date || tw.timeFrom !== cur.timeFrom || tw.timeTo !== cur.timeTo) {
            const next = { ...cur, ...tw };
            draftRef.current = next;
            setDraft(next);
            setApplied(next);
          }
        } else if (o && !userTouchedSlotRef.current) {
          const slot = defaultSlot(new Date(), o);
          const cur = draftRef.current;
          if (slot.date !== cur.date || slot.timeFrom !== cur.timeFrom || slot.timeTo !== cur.timeTo) {
            const next = { ...cur, ...slot };
            draftRef.current = next;
            setDraft(next);
            setApplied(next);
          }
        }
      },
      radius,
      setRadius: (r) => {
        setRadiusState(r);
        setViewportState(null);
        setFitTrigger((n) => n + 1);
      },
      fitTrigger,
      viewport,
      setViewport: (v) => {
        // Le zoom manuel de la carte élargit/réduit la zone affichée sans modifier le périmètre choisi
        setViewportState(v);
      },
      playAt,
      isNow,
      selectedId,
      setSelectedId,
      hoverId,
      setHoverId,
      sort,
      setSort,
    };
  }, [hoverId, origin, radius, fitTrigger, viewport, selectedId, now, criteria, draft, slotTouched, mapHint, sort]);

  return <SearchContext.Provider value={value}>{children}</SearchContext.Provider>;
}

export function useSearch() {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error('useSearch hors du SearchProvider');
  return ctx;
}
