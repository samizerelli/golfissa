/**
 * Moteur pur de classement neutre (partagé client + serveur + tests automatisés).
 *
 * Invariant absolu : le tri des parcours et des offres de réservation ne lit JAMAIS aucune donnée
 * de rémunération, partenariat ou clics sortants ; il classe exclusivement selon les critères publics
 * objectifs du golfeur (statut de disponibilité, distance, prix public croissant ou note).
 */
import type { Currency } from './types.ts';

export type RankingStatus = 'primary' | 'noPrice' | 'full' | 'noOnline' | 'unknown' | 'members';
export type RankingSortKey = 'distance' | 'price' | 'rating';

export const RANKING_STATUS_ORDER: Record<RankingStatus, number> = {
  primary: 0,
  full: 1,
  noPrice: 2,
  noOnline: 3,
  unknown: 4,
  members: 5,
};

export interface RankableOffer {
  amount: number | null;
  currency: Currency;
  cheapest: boolean;
  /** date = valable pour la date choisie ; observed = indicatif / autre date ; none = sans prix */
  basis?: 'date' | 'observed' | 'none';
}

/**
 * Trie les offres d'un parcours de façon strictement neutre :
 * 1. Offres avec un prix valable pour la date choisie (`basis === 'date'`, ou omis), par prix public croissant ;
 * 2. Offres indicatives non vérifiées pour ce créneau (`basis === 'observed'`), par montant relevé croissant ;
 * 3. Canaux sans tarif affiché.
 *
 * Le badge `cheapest = true` n'est décerné qu'entre au moins deux offres valables pour la date choisie
 * (et uniquement si la première est strictement moins chère que la suivante) — jamais à un prix indicatif
 * relevé à une autre date.
 */
export function sortBookingChoices<T extends RankableOffer>(
  list: T[],
  toBase?: (amount: number, currency: Currency) => number | null,
): T[] {
  const out = list.map((item) => ({ ...item, cheapest: false }));
  const isDateValid = (x: T) => x.amount != null && (x.basis == null || x.basis === 'date');
  const tier = (x: T) => (isDateValid(x) ? 0 : x.amount != null && x.basis === 'observed' ? 1 : 2);
  const priceKey = (x: T) => (x.amount == null ? Infinity : (toBase?.(x.amount, x.currency) ?? x.amount));
  out.sort((a, b) => tier(a) - tier(b) || priceKey(a) - priceKey(b));
  const validForDate = out.filter(isDateValid);
  if (validForDate.length > 1 && priceKey(validForDate[0]) < priceKey(validForDate[1])) {
    validForDate[0].cheapest = true;
  }
  return out;
}

export interface RankableCourse {
  id: string;
  distanceKm?: number | null;
  rating?: { average: number } | null;
}

/**
 * Trie une liste de parcours par section de disponibilité puis selon le critère choisi par le joueur
 * (`distance`, `price`, `rating`). Les critères de tri reçoivent uniquement des fonctions objectives.
 */
export function sortCoursesByCriteria<T extends RankableCourse>(
  courses: readonly T[],
  sort: RankingSortKey,
  getSection: (g: T) => number,
  getMinPriceEur: (g: T) => number,
): T[] {
  const byDist = (a: T, b: T) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
  const bySort = (a: T, b: T) => {
    if (sort === 'price') return getMinPriceEur(a) - getMinPriceEur(b) || byDist(a, b);
    if (sort === 'rating') return (b.rating?.average ?? -1) - (a.rating?.average ?? -1) || byDist(a, b);
    return byDist(a, b);
  };
  return [...courses].sort((a, b) => getSection(a) - getSection(b) || bySort(a, b));
}
