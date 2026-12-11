import { PLATFORM_NAMES, platformUrl, prefilledBookingUrl, type BookingPrefill, type PrefilledLink } from '../../shared/bookingUrl';
import { realBookingUrl } from '../../shared/engines';
import { sortBookingChoices } from '../../shared/ranking';
import type { Availability, BookingOffer, CommunityPrice, Currency, GolfSummary } from '../../shared/types';
import type { Criteria } from '../state/search';
import { pricePerPerson } from './criteria';
import { extractObservedCourseLabel, translatePriceNote } from './priceNote';
import { cheapestGreenFee, formatCheckedTime, formatMonthDay, inDateRange, isOutsideDatedPrices, nearestDatedPrice, seasonFor, visitorClosureOn } from './prices';

export { PLATFORM_NAMES, platformUrl, prefilledBookingUrl, type BookingPrefill, type PrefilledLink };

// ───────────── Comparatif des canaux de réservation ─────────────


export interface BookingChoice {
  key: string;
  kind: 'club' | 'club_online' | 'platform';
  /** Nom affiché (club, plateforme) */
  name: string;
  url: string;
  amount: number | null;
  currency: Currency;
  /**
   * - `date` : tarif temps réel OU grille/offre dont la période de validité couvre la date choisie ;
   * - `observed` : prix indicatif non vérifié pour ce créneau (relevé à une autre date ou sans période de validité) ;
   * - `none` : prix à consulter sur le site.
   */
  basis: 'date' | 'observed' | 'none';
  /** True uniquement quand le prix vient d'une lecture temps réel du moteur de réservation du club */
  live: boolean;
  /** Horodatage ISO de la vérification en direct sur le moteur du club */
  checkedAt?: string | null;
  /** True quand la grille tarifaire a été confirmée directement par le club */
  verified?: boolean;
  /** True quand le montant provient de la grille officielle du club mais hors période ou hors créneau horaire choisi */
  clubOutOfPeriod?: boolean;
  observedFor: string | null;
  /** Période de validité connue (MM-JJ) sur la ligne de tarif ou l'offre */
  fromDate?: string | null;
  toDate?: string | null;
  note: string | null;
  /** Date, joueurs… repris par la page ouverte */
  prefilled: boolean;
  cheapest: boolean;
}

/** Une offre (plateforme ou club_online) est valable pour la date choisie uniquement si sa période de validité la couvre. */
export function offerCoversDate(o: Pick<BookingOffer, 'amount' | 'fromDate' | 'toDate' | 'indicative'>, date: Date): boolean {
  if (o.amount == null || o.indicative) return false;
  if (o.fromDate || o.toDate) return inDateRange({ fromDate: o.fromDate, toDate: o.toDate }, date);
  return false;
}

/**
 * Tous les moyens de réserver ce golf, triés de façon strictement neutre :
 * 1. Tarifs valables pour la date choisie (temps réel, grille club couvrant la date, ou offre avec période valide),
 *    du moins cher au plus cher (le badge « Le moins cher » n'est attribué qu'entre ces prix valables) ;
 * 2. Tarifs indicatifs non vérifiés pour ce créneau ;
 * 3. Canaux sans tarif connu.
 */
/** Ramène un montant à une même unité pour comparer des devises différentes (l'affichage garde la devise d'origine) */
export type ToBase = (amount: number, currency: Currency) => number | null;

export function bookingChoices(golf: GolfSummary, c: Criteria, liveAvail?: Availability, toBase?: ToBase): BookingChoice[] {
  const searchDate = new Date(`${c.date}T12:00:00`);
  const prefill = { date: c.date, timeFrom: c.timeFrom, timeTo: c.timeTo, players: c.players };
  const bookingHref = realBookingUrl(golf.bookingUrl, golf.website);
  const club = bookingHref ? prefilledBookingUrl(bookingHref, prefill) : golf.website ? { url: golf.website, filled: { date: false, players: false, halfDay: false } } : null;
  const list: BookingChoice[] = [];
  // Rakuten GORA : prix d'une plateforme, jamais présenté comme le prix du club (ligne séparée, lien GORA uniquement)
  const gora = liveAvail?.status === 'available' && liveAvail.source === 'gora' ? liveAvail : null;
  const clubLive = gora ? undefined : liveAvail;
  const liveMin = clubLive?.status === 'available' && clubLive.minPrice != null ? clubLive.minPrice : null;
  const liveCurrency: Currency = clubLive?.status === 'available' && clubLive.currency ? clubLive.currency : 'EUR';
  const liveCheckedAt = clubLive?.status === 'available' ? (clubLive.checkedAt ?? null) : null;
  let clubHasDatePrice = false;
  let clubAmount: number | null = null;
  if (gora?.bookUrl && gora.minPrice != null)
    list.push({
      key: 'gora',
      kind: 'platform',
      name: 'Rakuten GORA',
      url: gora.bookUrl,
      amount: gora.minPrice,
      currency: gora.currency ?? 'JPY',
      basis: 'date',
      live: true,
      observedFor: null,
      note: null,
      prefilled: true,
      cheapest: false,
    });
  if (club) {
    const closure = visitorClosureOn(golf.visitorClosed, searchDate);
    const outsideDated = isOutsideDatedPrices(golf.prices, searchDate);
    const p = closure ? null : pricePerPerson(golf, c);
    // Si le club publie une grille officielle mais hors date ou hors créneau horaire choisi (et pas fermé aux visiteurs),
    // on affiche quand même son tarif en gris (« ≈ X € · tarif du club hors période »), jamais comme prix du créneau.
    const nearest =
      !p && liveMin == null && !closure && outsideDated
        ? nearestDatedPrice(golf.prices, searchDate, c.holes, c.timeFrom, c.timeTo)
        : null;
    const fallback =
      !p && !nearest && liveMin == null && !closure
        ? cheapestGreenFee(golf, (a) => a)
        : null;
    const amount = liveMin ?? p?.amount ?? nearest?.min ?? fallback?.amount ?? null;
    const currency: Currency = liveMin != null ? liveCurrency : (p?.currency ?? nearest?.currency ?? fallback?.currency ?? 'EUR');
    // Un tarif statique du club est « pour votre date » s'il couvre la date choisie (période datée, saison connue ou tarif annuel).
    // Si la ligne est saisonnière mais que les mois de haute saison ne sont pas renseignés, elle reste indicative (`observed`).
    const clubRowCoversDate =
      p != null &&
      (Boolean(p.fromDate || p.toDate) ||
        p.season === 'all' ||
        seasonFor(golf.highSeasonMonths, searchDate) === p.season);
    const basis: BookingChoice['basis'] = liveMin != null || clubRowCoversDate ? 'date' : amount != null ? 'observed' : 'none';
    const clubOutOfPeriod = liveMin == null && basis === 'observed' && amount != null;
    // Ligne « Voir le prix » seulement quand elle apporte quelque chose : jamais à côté d'un prix relevé sur le
    // moteur du club (doublon), ni pour un simple site vitrine sans tarif (le bouton « Site web » de la fiche suffit)
    const clubOnlinePriced = (golf.offers ?? []).some((o) => o.platform === 'club_online' && o.amount != null);
    if (basis === 'date' && amount != null) {
      clubHasDatePrice = true;
      clubAmount = amount;
    }
    if (amount != null || (bookingHref && !clubOnlinePriced)) list.push({
      key: 'club',
      kind: 'club',
      name: golf.name,
      url: club.url,
      amount,
      currency,
      basis,
      live: liveMin != null,
      checkedAt: liveMin != null ? liveCheckedAt : null,
      verified: liveMin == null && basis === 'date' && golf.priceReliability === 'verified',
      clubOutOfPeriod,
      observedFor: liveMin != null ? null : (golf.priceUpdatedAt ?? null),
      fromDate: liveMin != null ? null : (p?.fromDate ?? nearest?.fromDate ?? fallback?.fromDate ?? null),
      toDate: liveMin != null ? null : (p?.toDate ?? nearest?.toDate ?? fallback?.toDate ?? null),
      note: p?.note ?? fallback?.note ?? null,
      prefilled: club.filled.date,
      cheapest: false,
    });
  }
  for (const [i, o] of (golf.offers ?? []).entries()) {
    const hasPrice = o.amount != null;
    const coversDate = offerCoversDate(o, searchDate);
    if (o.platform === 'club_online') {
      // Évite une 2e ligne « Site du club » redondante ou périmée (ex. Santana 95 € / 95 €, Los Arqueros relevé avant la grille 2026)
      // quand la grille officielle couvre déjà la date ou qu'un tarif temps réel est disponible.
      const redundantOrStale =
        clubHasDatePrice &&
        !coversDate &&
        (o.amount === clubAmount || Boolean(golf.priceUpdatedAt && o.observedFor && o.observedFor < golf.priceUpdatedAt));
      if (!club || !hasPrice || liveMin != null || redundantOrStale) continue;
      list.push({
        key: `club_online-${i}`,
        kind: 'club_online',
        name: golf.name,
        url: club.url,
        amount: o.amount,
        currency: o.currency,
        basis: coversDate ? 'date' : 'observed',
        live: false,
        observedFor: o.observedFor ?? null,
        fromDate: o.fromDate ?? null,
        toDate: o.toDate ?? null,
        note: o.note ?? null,
        prefilled: club.filled.date,
        cheapest: false,
      });
      continue;
    }
    const url = platformUrl(o, c.date);
    if (!url) continue;
    list.push({
      key: `${o.platform}-${i}`,
      kind: 'platform',
      name: PLATFORM_NAMES[o.platform] ?? o.platform,
      url,
      amount: hasPrice ? o.amount : null,
      currency: o.currency,
      basis: hasPrice ? (coversDate ? 'date' : 'observed') : 'none',
      live: false,
      observedFor: hasPrice ? (o.observedFor ?? null) : null,
      fromDate: hasPrice ? (o.fromDate ?? null) : null,
      toDate: hasPrice ? (o.toDate ?? null) : null,
      note: hasPrice ? (o.note ?? null) : null,
      prefilled: true,
      cheapest: false,
    });
  }
  // Tri neutre : prix valables pour la date croissants, puis indicatifs, puis canaux à consulter
  return sortBookingChoices(list, toBase);
}

/**
 * Règle unique de tarif affiché (partagée entre Liste, Carte, Fiche, Modale Réserver et Tri « Prix ») :
 * 1. `slot` (prix normal) : uniquement si tarif temps réel du moteur OU tarif officiel du club dont la période
 *    couvre la date ET la plage horaire correspond (ou offre avec période explicite couvrant la date).
 *    Seul `slot` est utilisé par le tri « Prix » et par le badge « Le moins cher ».
 * 2. `indicative` (gris, « ≈ dès X € · indicatif · relevé le JJ/MM ») : tout prix « dès » de plateforme ou
 *    tarif hors période, jamais présenté comme le prix du créneau.
 * 3. `community` : prix payé partagé par un golfeur (repli sans tarif officiel ni plateforme).
 * 4. `null` : aucun prix → « Prix sur le site ».
 */
export interface DisplayPrice {
  kind: 'slot' | 'indicative' | 'community';
  amount: number;
  currency: Currency;
  live: boolean;
  checkedAt?: string | null;
  verified: boolean;
  clubOutOfPeriod?: boolean;
  observedFor: string | null;
  fromDate?: string | null;
  toDate?: string | null;
  community?: CommunityPrice;
}

export function resolveDisplayPrice(
  golf: GolfSummary,
  c: Criteria,
  avail?: Availability,
  toBase?: ToBase,
): DisplayPrice | null {
  const searchDate = new Date(`${c.date}T12:00:00`);
  const closure = visitorClosureOn(golf.visitorClosed, searchDate);
  if (closure && !(avail?.status === 'available' && avail.minPrice != null)) return null;
  const val = (amount: number, currency: Currency) => toBase?.(amount, currency) ?? amount;
  const slotCandidates: DisplayPrice[] = [];
  const indicativeCandidates: DisplayPrice[] = [];

  // 1. Tarif temps réel du moteur du club (hors GORA qui passe par bookingChoices)
  if (avail?.status === 'available' && avail.source !== 'gora' && avail.minPrice != null) {
    slotCandidates.push({
      kind: 'slot',
      amount: avail.minPrice,
      currency: avail.currency ?? 'EUR',
      live: true,
      checkedAt: avail.checkedAt ?? null,
      verified: false,
      observedFor: null,
    });
  }

  // 2. Tarif officiel du club pour la date et la plage horaire choisies
  const p = pricePerPerson(golf, c);
  if (p) {
    const coversDate =
      Boolean(p.fromDate || p.toDate) ||
      p.season === 'all' ||
      seasonFor(golf.highSeasonMonths, searchDate) === p.season;
    const entry: DisplayPrice = {
      kind: coversDate ? 'slot' : 'indicative',
      amount: p.amount,
      currency: p.currency,
      live: false,
      verified: coversDate && golf.priceReliability === 'verified',
      clubOutOfPeriod: !coversDate,
      observedFor: golf.priceUpdatedAt ?? null,
      fromDate: p.fromDate ?? null,
      toDate: p.toDate ?? null,
    };
    (coversDate ? slotCandidates : indicativeCandidates).push(entry);
  }

  // 3. Toutes les options du comparateur (moteur club, GORA temps réel, offres plateformes)
  for (const ch of bookingChoices(golf, c, avail, toBase)) {
    if (ch.amount == null) continue;
    const isSlot = ch.basis === 'date';
    const entry: DisplayPrice = {
      kind: isSlot ? 'slot' : 'indicative',
      amount: ch.amount,
      currency: ch.currency,
      live: ch.live,
      checkedAt: ch.checkedAt ?? null,
      verified: Boolean(isSlot && ch.verified),
      clubOutOfPeriod: Boolean(!isSlot && ch.clubOutOfPeriod),
      observedFor: ch.observedFor ?? golf.priceUpdatedAt ?? null,
      fromDate: ch.fromDate ?? null,
      toDate: ch.toDate ?? null,
    };
    (isSlot ? slotCandidates : indicativeCandidates).push(entry);
  }

  const pickBest = (list: DisplayPrice[]): DisplayPrice | null => {
    if (!list.length) return null;
    let best = list[0];
    let bestVal = val(best.amount, best.currency);
    for (let i = 1; i < list.length; i++) {
      const curVal = val(list[i].amount, list[i].currency);
      if (curVal < bestVal || (curVal === bestVal && list[i].live && !best.live)) {
        best = list[i];
        bestVal = curVal;
      }
    }
    return best;
  };

  const bestSlot = pickBest(slotCandidates);
  if (bestSlot) return bestSlot;

  // 4. Repli hors période publiée (même sans site web/bookingUrl) : tarif du club le plus proche, en gris hors période
  if (!indicativeCandidates.length && isOutsideDatedPrices(golf.prices, searchDate)) {
    const near = nearestDatedPrice(golf.prices, searchDate, c.holes, c.timeFrom, c.timeTo);
    if (near) {
      indicativeCandidates.push({
        kind: 'indicative',
        amount: near.min,
        currency: near.currency,
        live: false,
        verified: false,
        clubOutOfPeriod: true,
        observedFor: golf.priceUpdatedAt ?? null,
        fromDate: near.fromDate,
        toDate: near.toDate,
      });
    }
  }

  const bestIndicative = pickBest(indicativeCandidates);
  if (bestIndicative) return bestIndicative;

  // 5. Repli communautaire (prix payé partagé par un golfeur)
  if (golf.communityPrice && (c.holes === 'any' || String(golf.communityPrice.holes) === c.holes)) {
    return {
      kind: 'community',
      amount: golf.communityPrice.amount,
      currency: golf.communityPrice.currency,
      live: false,
      verified: false,
      observedFor: golf.communityPrice.playedOn,
      community: golf.communityPrice,
    };
  }

  return null;
}

/** Offre valable pour la date choisie d'une plateforme (ou du club en ligne) qui bat le tarif officiel du jour. */
export function cheaperElsewhere(golf: GolfSummary, c: Criteria, liveAvail?: Availability, toBase?: ToBase) {
  const choices = bookingChoices(golf, c, liveAvail, toBase);
  const club = choices.find((x) => x.kind === 'club' && x.amount != null && x.basis === 'date');
  const best = choices.find((x) => x.kind !== 'club' && x.amount != null && x.basis === 'date');
  if (!best || best.amount == null) return null;
  const v = (x: BookingChoice) => toBase?.(x.amount!, x.currency) ?? x.amount!;
  if (club && v(best) >= v(club)) return null;
  return best;
}

export type ChoiceNoteKey =
  | 'price.observed'
  | 'price.indicative'
  | 'price.liveShort'
  | 'price.liveCheckedAt'
  | 'price.verified'
  | 'price.verifiedOn'
  | 'price.officialClubShort'
  | 'price.officialClubObserved'
  | 'price.unverifiedSlot'
  | 'price.nearestPeriod'
  | 'price.forDatePeriod';

/**
 * Ligne affichée sous une option du comparatif :
 * - « vérifié à HH:MM sur le site du club » (ou « En direct ») quand le prix provient du moteur temps réel ;
 * - « Prix indicatif, non vérifié pour ce créneau — voir le prix exact sur le site » (précédé de sa période si
 *   connue) dès qu'un prix ne couvre pas la date choisie (`basis === 'observed'`) ;
 * - Note traduite + période / date de relevé (« Tarif officiel du club » ou « Tarif vérifié le … ») pour un prix valable pour la date choisie.
 */
export function choiceNote(
  c: Pick<BookingChoice, 'amount' | 'live' | 'verified' | 'note' | 'observedFor'> &
    Partial<Pick<BookingChoice, 'basis' | 'fromDate' | 'toDate' | 'kind' | 'checkedAt'>>,
  lang: string,
  locale: string,
  t: (k: ChoiceNoteKey, v?: { d?: string; date?: string; from?: string; to?: string; t?: string }) => string,
): string {
  if (c.amount == null) return '';
  if (c.live) {
    const hhmm = c.kind !== 'platform' ? formatCheckedTime(c.checkedAt, locale) : null;
    return hhmm ? t('price.liveCheckedAt', { t: hhmm }) : t('price.liveShort');
  }

  // Offre non vérifiée pour la date / le créneau choisi : libellé explicite, sans mélanger d'anciens montants
  if (c.basis === 'observed') {
    const parts: string[] = [];
    const courseLabel = extractObservedCourseLabel(c.note, lang);
    if (courseLabel) parts.push(courseLabel);
    if (c.fromDate && c.toDate) {
      parts.push(
        t('price.nearestPeriod', {
          from: formatMonthDay(c.fromDate, locale),
          to: formatMonthDay(c.toDate, locale),
        }),
      );
    }
    parts.push(t('price.unverifiedSlot'));
    return parts.join(' · ');
  }

  const rawNote = (c.note ?? '').trim();
  const periodPrefix =
    c.fromDate && c.toDate
      ? `${t('price.forDatePeriod', {
          from: formatMonthDay(c.fromDate, locale),
          to: formatMonthDay(c.toDate, locale),
        })} · `
      : '';
  const isOfficialClub = c.kind !== 'platform';
  const observedKey: ChoiceNoteKey = isOfficialClub ? 'price.officialClubObserved' : 'price.observed';
  const fallbackKey: ChoiceNoteKey = isOfficialClub ? 'price.officialClubShort' : 'price.indicative';
  const m = rawNote.match(/relevé le (\d{2}\/\d{2}\/\d{4})/);
  if (m) {
    const head = rawNote.split(/ — |, relevé le /)[0].trim();
    const translatedHead = head && !head.startsWith('Prix') && !head.includes('relevé') ? `${translatePriceNote(head, lang)} · ` : '';
    return c.verified
      ? `${translatedHead}${periodPrefix}${t('price.verifiedOn', { date: m[1] })}`
      : `${translatedHead}${periodPrefix}${t(observedKey, { d: m[1] })}`;
  }
  const cleanNote = rawNote && !rawNote.startsWith('Prix ') && !rawNote.includes('relevé') ? `${translatePriceNote(rawNote, lang)} · ` : '';
  if (c.observedFor) {
    const d = new Date(`${c.observedFor.slice(0, 10)}T12:00:00`);
    const dateStr = Number.isNaN(d.getTime()) ? c.observedFor.slice(0, 10) : d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
    return c.verified
      ? `${cleanNote}${periodPrefix}${t('price.verifiedOn', { date: dateStr })}`
      : `${cleanNote}${periodPrefix}${t(observedKey, { d: dateStr })}`;
  }
  return c.verified ? `${cleanNote}${periodPrefix}${t('price.verified')}` : `${cleanNote}${periodPrefix}${t(fallbackKey)}`;
}
