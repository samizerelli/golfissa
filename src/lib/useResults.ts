import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { isLiveBookingUrl, realBookingUrl } from '../../shared/engines';
import type { Availability, GolfSummary, TravelInfo } from '../../shared/types';
import { useSearch, type Criteria } from '../state/search';
import { trackSearch } from './analytics';
import { bookingChoices } from './booking';
import { matchGolf, passes, pricePerPerson, type GolfMatch } from './criteria';
import { api } from './api';
import { useFavorites } from './favorites';
import { haversineKm } from './geo';
import { useHoursLib } from './hours';
import { useSettings } from './settings';

/** Un club est réservable en ligne s'il dispose d'un moteur de réservation ou d'au moins une plateforme partenaire. */
export function hasOnlineBooking(g: GolfSummary) {
  if (g.access === 'members') return false;
  return Boolean(realBookingUrl(g.bookingUrl, g.website) || g.offers?.some((o) => o.platform !== 'club_online' && o.ref));
}

/**
 * Statut d'un golf dans la liste :
 * - primary  : réservable en ligne (ou départs libres) avec un tarif affiché
 * - noPrice  : réservable en ligne mais sans tarif communiqué
 * - full     : public, complet sur ce créneau (autre horaire ou autre jour possible)
 * - noOnline : pas de réservation en ligne, réservation par téléphone ou e-mail auprès du club
 * - members  : club privé réservé aux membres (indiqué par le site officiel du club)
 * - unknown  : aucune information de réservation ni de contact (ni site, ni téléphone, ni e-mail)
 */
export type GolfStatus = 'primary' | 'noPrice' | 'full' | 'noOnline' | 'unknown' | 'members';
export function golfStatus(g: GolfSummary, criteria: Criteria, avail?: Availability): GolfStatus {
  if (g.access === 'members') return 'members';
  if (avail?.status === 'full') return 'full';
  const online = avail?.status === 'available' || hasOnlineBooking(g);
  if (!online) return g.phone || g.email || g.website ? 'noOnline' : 'unknown';
  return hasDisplayPrice(g, criteria, avail) ? 'primary' : 'noPrice';
}
/**
 * Ordre d'affichage : réservables avec tarif d'abord, puis grisés, du plus au moins réservable :
 * complets (réservables en ligne à un autre créneau), réservables en ligne sans tarif, réservation par
 * téléphone / e-mail, sans aucune information, clubs privés.
 */
const STATUS_ORDER: Record<GolfStatus, number> = { primary: 0, full: 1, noPrice: 2, noOnline: 3, unknown: 4, members: 5 };

/**
 * En tête de liste (non grisé) : tout golf qui affiche un tarif, réservable en ligne ou par téléphone / e-mail.
 * Complets et clubs privés restent en fin de liste.
 */
export function isListedFirst(g: GolfSummary, criteria: Criteria, avail?: Availability): boolean {
  const s = golfStatus(g, criteria, avail);
  return s === 'primary' || (s === 'noOnline' && hasDisplayPrice(g, criteria, avail));
}

/** Un club affiche un tarif clair (temps réel, grille club, plateforme ou prix payé récent par un golfeur). */
export function hasDisplayPrice(g: GolfSummary, criteria: Criteria, avail?: Availability): boolean {
  if (avail?.status === 'available' && avail.minPrice != null) return true;
  if (pricePerPerson(g, criteria) != null) return true;
  if (bookingChoices(g, criteria, avail).some((c) => c.amount != null)) return true;
  if (g.communityPrice && (criteria.holes === 'any' || String(g.communityPrice.holes) === criteria.holes)) return true;
  return false;
}

const snapCoord = (v: number) => Math.round(v * 50) / 50; // ~2 km pour maximiser les hits de cache lors d'un déplacement carte

export function useResults() {
  const { origin, radius, viewport, criteria, draft, sort } = useSearch();
  const { isFavorite, favorites } = useFavorites();
  const { convert } = useSettings();
  const hoursReady = useHoursLib();

  // Si l'utilisateur explore la carte (zoom / déplacement), on charge autour du centre visible avec le rayon couvrant l'écran
  const queryLat = viewport ? snapCoord(viewport.center.lat) : origin?.lat;
  const queryLon = viewport ? snapCoord(viewport.center.lon) : origin?.lon;
  const queryRadius = viewport ? viewport.radiusKm : radius;

  const golfsQ = useQuery({
    queryKey: ['golfs', queryLat, queryLon, queryRadius],
    queryFn: ({ signal }) => api.golfs(queryLat!, queryLon!, queryRadius, signal),
    enabled: queryLat != null && queryLon != null,
    staleTime: 2 * 60_000,
    retry: (count, err) => count < 1 && (err as { status?: number }).status !== 400,
    // En exploration carte ou rayon réduit : garder les résultats précédents pour un zoom fluide en direct
    placeholderData: (prev, prevQuery) =>
      viewport ||
      (prevQuery?.queryKey[1] === queryLat &&
        prevQuery?.queryKey[2] === queryLon &&
        Number(prevQuery?.queryKey[3] ?? 0) > queryRadius)
        ? prev
        : undefined,
  });

  // Filtrage en temps réel : soit sur la zone visible à l'écran (zoom/pan carte), soit dans le cercle du rayon choisi
  // Distance toujours recalculée exactement depuis la position choisie / GPS (origin)
  const all = useMemo(() => {
    const raw = (golfsQ.data?.golfs ?? []).map((g) =>
      origin ? { ...g, distanceKm: Math.round(haversineKm(origin.lat, origin.lon, g.lat, g.lon) * 10) / 10 } : g,
    );
    if (viewport) {
      const { south, west, north, east } = viewport.bounds;
      const padLat = (north - south) * 0.04;
      const padLon = (east - west) * 0.04;
      return raw.filter((g) => g.lat >= south - padLat && g.lat <= north + padLat && g.lon >= west - padLon && g.lon <= east + padLon);
    }
    return raw.filter((g) => g.distanceKm == null || g.distanceKm <= radius);
  }, [golfsQ.data, radius, viewport, origin]);

  useEffect(() => {
    if (!origin || !golfsQ.data || viewport) return;
    trackSearch({
      searchLabel: origin.label || null,
      searchLat: origin.lat,
      searchLon: origin.lon,
      radiusKm: radius,
      resultCount: all.length,
      holes: criteria.holes,
      players: criteria.players,
      onlyFavorites: criteria.onlyFavorites,
    });
  }, [origin, golfsQ.data, viewport, radius, all.length, criteria.holes, criteria.players, criteria.onlyFavorites]);

  const nearest = useMemo(() => all.slice(0, 40).map((g) => ({ id: g.id, lat: g.lat, lon: g.lon })), [all]);
  const travelQ = useQuery({
    queryKey: ['travel', origin?.lat, origin?.lon, nearest.map((n) => n.id).join(',')],
    queryFn: ({ signal }) => api.travel(origin!.lat, origin!.lon, nearest, signal),
    enabled: !!origin && nearest.length > 0,
    staleTime: 30 * 60_000,
  });
  const travel = useMemo(() => {
    const m = new Map<string, TravelInfo>();
    for (const t of travelQ.data ?? []) m.set(t.id, t);
    return m;
  }, [travelQ.data]);
  const travelLoading = travelQ.isLoading;

  // Départs libres (jour, créneau, joueurs) pour les golfs dont le moteur de réservation le publie
  const ids = useMemo(
    () => all.filter((g) => g.curated || isLiveBookingUrl(g.bookingUrl)).map((g) => g.id).slice(0, 60),
    [all],
  );
  const availQ = useQuery({
    queryKey: ['availability', ids.join(','), criteria.date, criteria.timeFrom, criteria.timeTo, criteria.players, criteria.holes],
    queryFn: ({ signal }) => api.availability(ids, criteria.date, criteria.timeFrom, criteria.timeTo, criteria.players, signal, criteria.holes),
    enabled: ids.length > 0,
    staleTime: 60_000,
  });
  const avail = availQ.data;

  // Critères de l'écran 1 appliqués réellement ; tri par distance
  const { visible, matches } = useMemo(() => {
    const matches = new Map<string, GolfMatch>();
    for (const g of all) matches.set(g.id, matchGolf(g, criteria));
    // Parcours disponibles : rien de connu ne les exclut (fermé sur le créneau, mauvais nombre de trous, note trop basse)
    // et on peut les joindre pour réserver (téléphone, site ou lien de réservation).
    // Ceux dont l'ouverture sur le créneau est confirmée passent en premier, puis tri par distance.
    // Seuls les golfs dont l'indisponibilité est connue sont écartés : complet sur le créneau pour ce nombre de joueurs.
    // Ceux dont le moteur ne publie pas les départs restent proposés (« disponibilité à vérifier »).
    // Par défaut (choix du propriétaire, 2026-12-06) : seuls les golfs joignables sont listés, c'est-à-dire ceux
    // qu'on peut réserver en ligne ou contacter (téléphone, e-mail ou site). Un golf connu seulement par son nom
    // n'apparaît plus. Le filtre « Réservable en ligne » restreint ensuite aux golfs réservables en ligne.
    const reachable = (g: (typeof all)[number]) => !!(g.phone || g.email || g.website || g.bookingUrl || g.offers?.length);
    // Réservables avec tarif d'abord, puis en grisé : complets, sans tarif, sans résa en ligne, sans infos, clubs privés.
    // À l'intérieur de chaque section : tri choisi (distance, prix croissant converti en EUR pour comparer, ou note).
    const section = (g: GolfSummary) => (isListedFirst(g, criteria, avail?.[g.id]) ? 0 : STATUS_ORDER[golfStatus(g, criteria, avail?.[g.id])]);
    const minPriceEur = (g: GolfSummary): number => {
      const a = avail?.[g.id];
      const vals: number[] = [];
      if (a?.status === 'available' && a.minPrice != null) vals.push(convert(a.minPrice, a.currency ?? 'EUR') ?? a.minPrice);
      const p = pricePerPerson(g, criteria);
      if (p) vals.push(convert(p.amount, p.currency) ?? p.amount);
      for (const ch of bookingChoices(g, criteria, a)) {
        if (ch.amount != null) vals.push(convert(ch.amount, ch.currency) ?? ch.amount);
      }
      if (!vals.length && g.communityPrice && (criteria.holes === 'any' || String(g.communityPrice.holes) === criteria.holes)) {
        vals.push(convert(g.communityPrice.amount, g.communityPrice.currency) ?? g.communityPrice.amount);
      }
      return vals.length ? Math.min(...vals) : Infinity;
    };
    const byDist = (a: GolfSummary, b: GolfSummary) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
    const bySort = (a: GolfSummary, b: GolfSummary) => {
      if (sort === 'price') return minPriceEur(a) - minPriceEur(b) || byDist(a, b);
      if (sort === 'rating') return (b.rating?.average ?? -1) - (a.rating?.average ?? -1) || byDist(a, b);
      return byDist(a, b);
    };
    const visible = all
      .filter(
        (g) =>
          (reachable(g) || (criteria.onlyFavorites && isFavorite(g.id))) &&
          passes(matches.get(g.id)!, criteria) &&
          (!criteria.onlyFavorites || isFavorite(g.id)) &&
          (!criteria.onlineBookingOnly || avail?.[g.id]?.status === 'available' || hasOnlineBooking(g)),
      )
      .sort((a, b) => section(a) - section(b) || bySort(a, b));
    return { visible, matches };
    // hoursReady : on recalcule quand la bibliothèque d'horaires est chargée
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, criteria, hoursReady, avail, favorites, sort, convert]);

  // Clubs complets : désormais affichés en grisé en fin de liste (plus masqués en silence)
  const hiddenFull: string[] = [];
  // Disponibilité connue : réponse reçue, ou aucun golf dont on peut consulter les départs
  const availKnown = !!avail || ids.length === 0;
  // Première liste : disponibilité claire (non complet, réservable en ligne) + tarif affiché
  const confirmed = (g: GolfSummary) => isListedFirst(g, criteria, avail?.[g.id]);
  const confirmedCount = visible.filter(confirmed).length;
  // Rafraîchissement en cours (nouveau rayon, filtres pas encore appliqués, disponibilités) : résultats conservés, état léger
  const refreshing = (golfsQ.isFetching && !!golfsQ.data) || availQ.isFetching || draft !== criteria;
  return { golfsQ, all, visible, matches, travel, travelLoading, avail, availLoading: availQ.isFetching, availKnown, confirmed, confirmedCount, hiddenFull, refreshing };
}
