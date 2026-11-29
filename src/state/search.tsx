import { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { firstMorningSlotMin } from '../../shared/sun';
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

/** Critères de l'écran 1 (filtrent réellement les résultats de l'écran 2) */
export interface Criteria {
  /** Date de jeu AAAA-MM-JJ */
  date: string;
  /** Plage horaire de départ souhaitée */
  timeFrom: string;
  timeTo: string;
  holes: HolesFilter;
  players: number;
  /** Masquer les golfs dont une information filtrée (horaires, trous) est inconnue */
  hideUnknown: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const SLOT_MIN = 6 * 60;
const SLOT_MAX = 21 * 60;
const SLOT_LEN = 3 * 60;

/**
 * Créneau par défaut = heure actuelle de l'appareil (fuseau local), arrondie à la demi-heure la plus proche
 * (13:02 → 13:00, 13:20 → 13:30), sur 3 heures, mais jamais avant le lever du soleil arrondi à la demi-heure d'avant.
 * À partir de 16:00 : propose directement le lendemain dès le lever du soleil (arrondi d'avant).
 */
const NEXT_DAY_CUTOFF = 16 * 60;
export function defaultSlot(
  now = new Date(),
  coords?: { lat: number; lon: number } | null,
  tzOffsetMin?: number,
): Pick<Criteria, 'date' | 'timeFrom' | 'timeTo'> {
  const rounded = Math.round((now.getHours() * 60 + now.getMinutes()) / 30) * 30;
  if (now.getHours() >= 16 || rounded >= NEXT_DAY_CUTOFF) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const morning = firstMorningSlotMin(date, coords, tzOffsetMin, SLOT_MIN);
    return { date, timeFrom: hhmm(morning), timeTo: hhmm(Math.min(SLOT_MAX, morning + SLOT_LEN)) };
  }
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const morning = firstMorningSlotMin(date, coords, tzOffsetMin, SLOT_MIN);
  const from = Math.max(morning, rounded);
  return { date, timeFrom: hhmm(from), timeTo: hhmm(Math.min(SLOT_MAX, from + SLOT_LEN)) };
}

// Parcours 18 trous par défaut (modifiable dans les filtres)
export const DEFAULT_CRITERIA = (): Criteria => ({ ...defaultSlot(), holes: '18', players: 2, hideUnknown: false });

/** Filtres repris de l'adresse (?date=&from=&to=&holes=&players=&radius=) ; valeurs invalides ignorées. La position n'y figure jamais. */
export function criteriaFromUrl(search: string): { criteria: Criteria; radius: RadiusKm | null; hasExplicitSlot: boolean } {
  const q = new URLSearchParams(search);
  const c = DEFAULT_CRITERIA();
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  let hasExplicitSlot = false;
  const date = q.get('date');
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= todayStr()) {
    c.date = date;
    hasExplicitSlot = true;
  }
  const from = q.get('from');
  const to = q.get('to');
  if (from && to && time.test(from) && time.test(to) && from < to) {
    Object.assign(c, { timeFrom: from, timeTo: to });
    hasExplicitSlot = true;
  }
  const holes = q.get('holes');
  if (holes === '9' || holes === '18' || holes === 'any') c.holes = holes;
  const players = Number(q.get('players'));
  if (Number.isInteger(players) && players >= 1 && players <= 8) c.players = players;
  const r = Number(q.get('radius'));
  return { criteria: c, radius: [10, 25, 50, 100].includes(r) ? (r as RadiusKm) : null, hasExplicitSlot };
}

interface Ctx {
  /** Critères appliqués aux résultats (en direct) */
  criteria: Criteria;
  /** Valeurs affichées dans les filtres (mises à jour immédiatement) */
  draft: Criteria;
  setCriteria: (c: Partial<Criteria>) => void;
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
}

const SearchContext = createContext<Ctx | null>(null);

/**
 * État de recherche gardé uniquement en mémoire : la position n'est écrite ni dans le navigateur
 * (localStorage, URL) ni sur le serveur.
 */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [origin, setOriginState] = useState<Origin | null>(null);
  const [initial] = useState(() => criteriaFromUrl(window.location.pathname === '/' ? window.location.search : ''));
  const [radius, setRadiusState] = useState<RadiusKm>(initial.radius ?? 25);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [viewport, setViewportState] = useState<MapViewport | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Criteria>(initial.criteria);
  const [criteria, setApplied] = useState<Criteria>(initial.criteria);
  const [mapHint, setMapHint] = useState<{ lat: number; lon: number } | null>(null);
  const resolvePendingPlaceRef = useRef<(() => Promise<void>) | null>(null);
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
      setCriteria: (c) => {
        if (c.date !== undefined || c.timeFrom !== undefined || c.timeTo !== undefined) {
          userTouchedSlotRef.current = true;
        }
        const next = { ...draftRef.current, ...c };
        draftRef.current = next;
        setDraft(next);
        // Changement discret (date, trous, joueurs) : appliqué immédiatement en live
        const onlyTime = Object.keys(c).every((k) => k === 'timeFrom' || k === 'timeTo');
        if (!onlyTime) setApplied(next);
      },
      flushCriteria: () => setApplied(draftRef.current),
      resolvePendingPlaceRef,
      mapHint,
      setMapHint,
      origin,
      setOrigin: (o) => {
        setOriginState(o);
        setViewportState(null);
        setFitTrigger((n) => n + 1);
        setSelectedId(null);
        // Tant que l'utilisateur n'a pas réglé l'horaire à la main, recalibrer le matin sur le lever du soleil du lieu choisi
        if (o && !userTouchedSlotRef.current) {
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
        setViewportState(v);
        if (v) setRadiusState(v.radiusKm);
      },
      playAt,
      isNow,
      selectedId,
      setSelectedId,
      hoverId,
      setHoverId,
    };
  }, [hoverId, origin, radius, fitTrigger, viewport, selectedId, now, criteria, draft, mapHint]);

  return <SearchContext.Provider value={value}>{children}</SearchContext.Provider>;
}

export function useSearch() {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error('useSearch hors du SearchProvider');
  return ctx;
}
