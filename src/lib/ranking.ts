/**
 * Fonctions pures de statut et de classement des golfs (partagées entre l'UI React et les tests de neutralité).
 * Invariant absolu : le tri repose uniquement sur des critères publics objectifs (statut de disponibilité,
 * distance, prix public croissant ou note des joueurs) — jamais sur une rémunération, commission, CPC/CPA
 * ou volume de clics sortants.
 */
import { realBookingUrl } from '../../shared/engines';
import { RANKING_STATUS_ORDER, sortCoursesByCriteria, type RankingStatus } from '../../shared/ranking';
import type { Availability, Currency, GolfSummary } from '../../shared/types';
import type { Criteria, SortKey } from '../state/search';
import { resolveDisplayPrice } from './booking';

export type GolfStatus = RankingStatus;

/** Un club est réservable en ligne s'il dispose d'un moteur de réservation ou d'au moins une plateforme partenaire. */
export function hasOnlineBooking(g: GolfSummary) {
  if (g.access === 'members') return false;
  return Boolean(realBookingUrl(g.bookingUrl, g.website) || g.offers?.some((o) => o.platform !== 'club_online' && o.ref));
}

/** Un club affiche un tarif (créneau vérifié, indicatif relevé ou prix payé récent par un golfeur). */
export function hasDisplayPrice(g: GolfSummary, criteria: Criteria, avail?: Availability): boolean {
  return resolveDisplayPrice(g, criteria, avail) !== null;
}

export function golfStatus(g: GolfSummary, criteria: Criteria, avail?: Availability): GolfStatus {
  if (g.access === 'members') return 'members';
  if (avail?.status === 'full') return 'full';
  const online = avail?.status === 'available' || hasOnlineBooking(g);
  if (!online) return g.phone || g.email || g.website ? 'noOnline' : 'unknown';
  return hasDisplayPrice(g, criteria, avail) ? 'primary' : 'noPrice';
}

export function isListedFirst(g: GolfSummary, criteria: Criteria, avail?: Availability): boolean {
  const s = golfStatus(g, criteria, avail);
  return s === 'primary' || (s === 'noOnline' && hasDisplayPrice(g, criteria, avail));
}

/**
 * Tri neutre des résultats visibles : uniquement par disponibilité/statut public, puis distance, prix public
 * croissant ou note des joueurs — jamais par rémunération, partenariat ou nombre de clics sortants.
 */
export function sortVisibleGolfs(
  golfs: GolfSummary[],
  criteria: Criteria,
  sort: SortKey,
  avail: Record<string, Availability> | undefined,
  convert: (amount: number, from: Currency) => number | null,
): GolfSummary[] {
  const section = (g: GolfSummary) => (isListedFirst(g, criteria, avail?.[g.id]) ? 0 : RANKING_STATUS_ORDER[golfStatus(g, criteria, avail?.[g.id])]);
  // Règle unique : le tri « Prix » n'utilise QUE les tarifs valables pour la date et le créneau (`kind === 'slot'`).
  // Les prix « dès » de plateforme ou hors période (`indicative`) ne passent jamais devant un vrai tarif du créneau.
  const minPriceEur = (g: GolfSummary): number => {
    const dp = resolveDisplayPrice(g, criteria, avail?.[g.id], convert);
    if (!dp || dp.kind !== 'slot') return Infinity;
    return convert(dp.amount, dp.currency) ?? dp.amount;
  };
  return sortCoursesByCriteria(golfs, sort, section, minPriceEur);
}
