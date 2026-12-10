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
import { bookingChoices } from './booking';
import { pricePerPerson } from './criteria';
import { seasonFor } from './prices';

export type GolfStatus = RankingStatus;

/** Un club est réservable en ligne s'il dispose d'un moteur de réservation ou d'au moins une plateforme partenaire. */
export function hasOnlineBooking(g: GolfSummary) {
  if (g.access === 'members') return false;
  return Boolean(realBookingUrl(g.bookingUrl, g.website) || g.offers?.some((o) => o.platform !== 'club_online' && o.ref));
}

/** Un club affiche un tarif clair (temps réel, grille club, plateforme ou prix payé récent par un golfeur). */
export function hasDisplayPrice(g: GolfSummary, criteria: Criteria, avail?: Availability): boolean {
  if (avail?.status === 'available' && avail.minPrice != null) return true;
  if (pricePerPerson(g, criteria) != null) return true;
  if (bookingChoices(g, criteria, avail).some((c) => c.amount != null)) return true;
  if (g.communityPrice && (criteria.holes === 'any' || String(g.communityPrice.holes) === criteria.holes)) return true;
  return false;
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
  const minPriceEur = (g: GolfSummary): number => {
    const a = avail?.[g.id];
    const searchDate = new Date(`${criteria.date}T12:00:00`);
    const validVals: number[] = [];
    const fallbackVals: number[] = [];
    if (a?.status === 'available' && a.minPrice != null) validVals.push(convert(a.minPrice, a.currency ?? 'EUR') ?? a.minPrice);
    const p = pricePerPerson(g, criteria);
    if (p) {
      const val = convert(p.amount, p.currency) ?? p.amount;
      const valid = Boolean(p.fromDate || p.toDate || p.season === 'all' || seasonFor(g.highSeasonMonths, searchDate) === p.season);
      (valid ? validVals : fallbackVals).push(val);
    }
    for (const ch of bookingChoices(g, criteria, a)) {
      if (ch.amount != null) {
        const val = convert(ch.amount, ch.currency) ?? ch.amount;
        (ch.basis === 'date' ? validVals : fallbackVals).push(val);
      }
    }
    const vals = validVals.length ? validVals : fallbackVals;
    if (!vals.length && g.communityPrice && (criteria.holes === 'any' || String(g.communityPrice.holes) === criteria.holes)) {
      vals.push(convert(g.communityPrice.amount, g.communityPrice.currency) ?? g.communityPrice.amount);
    }
    return vals.length ? Math.min(...vals) : Infinity;
  };
  return sortCoursesByCriteria(golfs, sort, section, minPriceEur);
}
