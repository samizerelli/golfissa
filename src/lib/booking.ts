import { PLATFORM_NAMES, platformUrl, prefilledBookingUrl, type BookingPrefill, type PrefilledLink } from '../../shared/bookingUrl';
import { realBookingUrl } from '../../shared/engines';
import { sortBookingChoices } from '../../shared/ranking';
import type { Availability, Currency, GolfSummary } from '../../shared/types';
import type { Criteria } from '../state/search';
import { pricePerPerson } from './criteria';
import { cheapestGreenFee, isOutsideDatedPrices } from './prices';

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
  /** date = tarif officiel calculé pour la date choisie ; observed = prix relevé pour une autre date ; none = à consulter */
  basis: 'date' | 'observed' | 'none';
  /** True uniquement quand le prix vient d'une lecture temps réel du moteur de réservation du club */
  live: boolean;
  /** True quand la grille tarifaire a été confirmée directement par le club */
  verified?: boolean;
  observedFor: string | null;
  note: string | null;
  /** Date, joueurs… repris par la page ouverte */
  prefilled: boolean;
  cheapest: boolean;
}

/**
 * Tous les moyens de réserver ce golf, du moins cher au plus cher : tarif temps réel (si disponible),
 * tarif officiel du club pour la date choisie (ou dernier tarif publié indicatif), et offres plateformes vérifiées.
 * Aucun tarif connu n'est masqué derrière « Voir le prix » : chaque montant relevé s'affiche d'emblée comme indicatif.
 */
/** Ramène un montant à une même unité pour comparer des devises différentes (l'affichage garde la devise d'origine) */
export type ToBase = (amount: number, currency: Currency) => number | null;

export function bookingChoices(golf: GolfSummary, c: Criteria, liveAvail?: Availability, toBase?: ToBase): BookingChoice[] {
  const prefill = { date: c.date, timeFrom: c.timeFrom, timeTo: c.timeTo, players: c.players };
  const bookingHref = realBookingUrl(golf.bookingUrl, golf.website);
  const club = bookingHref ? prefilledBookingUrl(bookingHref, prefill) : golf.website ? { url: golf.website, filled: { date: false, players: false, halfDay: false } } : null;
  const list: BookingChoice[] = [];
  // Rakuten GORA : prix d'une plateforme, jamais présenté comme le prix du club (ligne séparée, lien GORA uniquement)
  const gora = liveAvail?.status === 'available' && liveAvail.source === 'gora' ? liveAvail : null;
  const clubLive = gora ? undefined : liveAvail;
  const liveMin = clubLive?.status === 'available' && clubLive.minPrice != null ? clubLive.minPrice : null;
  const liveCurrency: Currency = clubLive?.status === 'available' && clubLive.currency ? clubLive.currency : 'EUR';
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
    const outsideDated = isOutsideDatedPrices(golf.prices, new Date(`${c.date}T12:00:00`));
    const p = pricePerPerson(golf, c);
    const fallback = !p && liveMin == null && !outsideDated ? cheapestGreenFee(golf, (a) => a) : null;
    const amount = liveMin ?? p?.amount ?? fallback?.amount ?? null;
    const currency: Currency = liveMin != null ? liveCurrency : (p?.currency ?? fallback?.currency ?? 'EUR');
    const basis: BookingChoice['basis'] = liveMin != null || p ? 'date' : fallback ? 'observed' : 'none';
    // Ligne « Voir le prix » seulement quand elle apporte quelque chose : jamais à côté d'un prix relevé sur le
    // moteur du club (doublon), ni pour un simple site vitrine sans tarif (le bouton « Site web » de la fiche suffit)
    const clubOnlinePriced = (golf.offers ?? []).some((o) => o.platform === 'club_online' && o.amount != null);
    if (amount != null || (bookingHref && !clubOnlinePriced)) list.push({
      key: 'club',
      kind: 'club',
      name: golf.name,
      url: club.url,
      amount,
      currency,
      basis,
      live: liveMin != null,
      verified: liveMin == null && golf.priceReliability === 'verified',
      observedFor: liveMin != null ? null : (golf.priceUpdatedAt ?? null),
      note: p?.note ?? fallback?.note ?? null,
      prefilled: club.filled.date,
      cheapest: false,
    });
  }
  for (const [i, o] of (golf.offers ?? []).entries()) {
    const hasPrice = o.amount != null;
    if (o.platform === 'club_online') {
      if (!club || !hasPrice || liveMin != null) continue;
      list.push({
        key: `club_online-${i}`,
        kind: 'club_online',
        name: golf.name,
        url: club.url,
        amount: o.amount,
        currency: o.currency,
        basis: 'observed',
        live: false,
        observedFor: o.observedFor ?? null,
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
      basis: hasPrice ? 'observed' : 'none',
      live: false,
      observedFor: hasPrice ? (o.observedFor ?? null) : null,
      note: hasPrice ? (o.note ?? null) : null,
      prefilled: true,
      cheapest: false,
    });
  }
  // Tri neutre : prix connus croissants (comparés dans une même unité si les devises diffèrent), puis canaux à consulter
  return sortBookingChoices(list, toBase);
}

/** Offre la moins chère d'une plateforme (ou du club en ligne) si elle bat le tarif officiel du jour. */
export function cheaperElsewhere(golf: GolfSummary, c: Criteria, liveAvail?: Availability, toBase?: ToBase) {
  const choices = bookingChoices(golf, c, liveAvail, toBase);
  const club = choices.find((x) => x.kind === 'club' && x.amount != null);
  const best = choices.find((x) => x.kind !== 'club' && x.amount != null);
  if (!best || best.amount == null) return null;
  const v = (x: BookingChoice) => toBase?.(x.amount!, x.currency) ?? x.amount!;
  if (club && v(best) >= v(club)) return null;
  return best;
}

/**
 * Ligne affichée sous un prix du comparatif :
 * - « En direct » quand le prix provient du moteur temps réel du club ;
 * - « Tarif indicatif · relevé le JJ/MM/AAAA » (ou « Tarif indicatif — à confirmer auprès du golf ») pour tout tarif
 *   relevé sur le site officiel, un PDF ou une plateforme (traduit en FR/EN/ES).
 */
export function choiceNote(
  c: Pick<BookingChoice, 'amount' | 'live' | 'verified' | 'note' | 'observedFor'>,
  _lang: string,
  locale: string,
  t: (
    k: 'price.observed' | 'price.indicative' | 'price.liveShort' | 'price.verified' | 'price.verifiedOn',
    v?: { d?: string; date?: string },
  ) => string,
): string {
  if (c.amount == null) return '';
  if (c.live) return t('price.liveShort');
  const note = (c.note ?? '').trim();
  const m = note.match(/relevé le (\d{2}\/\d{2}\/\d{4})/);
  if (m) {
    const head = note.split(/ — |, relevé le /)[0].trim();
    const extra = head && !head.startsWith('Prix') && !head.includes('relevé') ? `${head} · ` : '';
    return c.verified ? `${extra}${t('price.verifiedOn', { date: m[1] })}` : `${extra}${t('price.observed', { d: m[1] })}`;
  }
  const cleanNote = note && !note.startsWith('Prix ') && !note.includes('relevé') ? `${note} · ` : '';
  if (c.observedFor) {
    const d = new Date(`${c.observedFor.slice(0, 10)}T12:00:00`);
    const dateStr = Number.isNaN(d.getTime()) ? c.observedFor.slice(0, 10) : d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
    return c.verified ? `${cleanNote}${t('price.verifiedOn', { date: dateStr })}` : `${cleanNote}${t('price.observed', { d: dateStr })}`;
  }
  return c.verified ? `${cleanNote}${t('price.verified')}` : `${cleanNote}${t('price.indicative')}`;
}
