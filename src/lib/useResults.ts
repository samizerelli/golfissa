import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import type { GolfSummary, TravelInfo } from '../../shared/types';
import { useSearch } from '../state/search';
import { trackSearch } from './analytics';
import { matchGolf, passes, type GolfMatch } from './criteria';
import { api } from './api';
import { useFavorites } from './favorites';
import { haversineKm } from './geo';
import { useHoursLib } from './hours';

/** Un club est réservable en ligne s'il dispose d'un moteur de réservation ou d'au moins une plateforme partenaire. */
export function hasOnlineBooking(g: GolfSummary) {
  return Boolean(g.bookingUrl || g.offers?.some((o) => o.platform !== 'club_online' && o.ref));
}

const snapCoord = (v: number) => Math.round(v * 50) / 50; // ~2 km pour maximiser les hits de cache lors d'un déplacement carte

export function useResults() {
  const { origin, radius, viewport, criteria, draft } = useSearch();
  const { isFavorite, favorites } = useFavorites();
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
    () => all.filter((g) => g.curated || Boolean(g.bookingUrl && /\.golfmanager\.com\b/i.test(g.bookingUrl))).map((g) => g.id).slice(0, 60),
    [all],
  );
  const availQ = useQuery({
    queryKey: ['availability', ids.join(','), criteria.date, criteria.timeFrom, criteria.timeTo, criteria.players],
    queryFn: ({ signal }) => api.availability(ids, criteria.date, criteria.timeFrom, criteria.timeTo, criteria.players, signal),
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
    // Tout golf identifié (nommé ou joignable) reste visible : ne pas masquer des parcours réels d'OSM dont
    // le téléphone ou le site web n'a pas encore été renseigné (ex. Torrequebrada, Estepona, Sotogrande…).
    const reachable = (g: (typeof all)[number]) => !!(g.name?.trim() || g.phone || g.website || g.bookingUrl || g.offers?.length);
    const full = (id: string) => avail?.[id]?.status === 'full';
    // 2 sections claires, chacune triée strictement du plus proche au plus éloigné :
    // 0 = réservables en ligne (départs vérifiés en direct Golfmanager, TeeOne, greenfee365…)
    // 1 = à confirmer directement avec le club (téléphone / WhatsApp)
    const section = (g: GolfSummary) => (avail?.[g.id]?.status === 'available' || hasOnlineBooking(g) ? 0 : 1);
    const visible = all
      .filter((g) => reachable(g) && !full(g.id) && passes(matches.get(g.id)!, criteria) && (!criteria.onlyFavorites || isFavorite(g.id)))
      .sort((a, b) => section(a) - section(b) || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
    return { visible, matches };
    // hoursReady : on recalcule quand la bibliothèque d'horaires est chargée
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, criteria, hoursReady, avail, favorites]);

  // Clubs retirés car complets : nommés sous le compteur (rien n'est masqué sans le dire)
  const hiddenFull = avail ? all.filter((g) => avail[g.id]?.status === 'full').map((g) => g.name) : [];
  // Disponibilité connue : réponse reçue, ou aucun golf dont on peut consulter les départs
  const availKnown = !!avail || ids.length === 0;
  // Réservables en ligne : départs vérifiés en direct OU lien/plateforme de réservation en ligne
  const confirmed = (g: GolfSummary) => avail?.[g.id]?.status === 'available' || hasOnlineBooking(g);
  const confirmedCount = visible.filter(confirmed).length;
  // Rafraîchissement en cours (nouveau rayon, filtres pas encore appliqués, disponibilités) : résultats conservés, état léger
  const refreshing = (golfsQ.isFetching && !!golfsQ.data) || availQ.isFetching || draft !== criteria;
  return { golfsQ, all, visible, matches, travel, travelLoading, avail, availLoading: availQ.isFetching, availKnown, confirmed, confirmedCount, hiddenFull, refreshing };
}
