/**
 * Construit les liens de redirection serveur `GET /go/:offer` pour tous les liens sortants
 * (club, moteur de réservation, plateformes tierces, site officiel, grille tarifaire, recherche web),
 * sur le site web comme dans les apps mobiles iOS et Android.
 */
import { encodeOutboundOffer, type OutboundChannel } from '../../shared/bookingUrl';
import type { Currency } from '../../shared/types';
import { getAnalyticsAuthenticated, getAnalyticsSessionId, getInstallId } from './analytics';
import type { BookingChoice } from './booking';
import { nativePlatform } from './platform';

const API_ORIGIN = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');

export interface OutboundLinkParams {
  golfId: string;
  channel: OutboundChannel;
  offerIndex?: number | null;
  date?: string | null;
  timeFrom?: string | null;
  timeTo?: string | null;
  players?: number | null;
  displayedPrice?: number | null;
  currency?: Currency | null;
  searchSuffix?: string | null;
  goraUrl?: string | null;
}

/** Renvoie l'URL `/go/<offer>?…` (ou `https://www.golfissa.com/go/<offer>?…` dans les apps natives iOS/Android). */
export function buildOutboundHref(params: OutboundLinkParams): string {
  const offer = encodeOutboundOffer(params.golfId, params.channel, params.offerIndex);
  const qs = new URLSearchParams();
  qs.set('pl', nativePlatform());
  qs.set('sid', getAnalyticsSessionId());
  qs.set('iid', getInstallId());
  const auth = getAnalyticsAuthenticated();
  if (auth !== null) qs.set('a', auth ? '1' : '0');
  if (params.date) qs.set('d', params.date);
  if (params.timeFrom) qs.set('tf', params.timeFrom);
  if (params.timeTo) qs.set('tt', params.timeTo);
  if (params.players != null && params.players > 0) qs.set('p', String(params.players));
  if (params.displayedPrice != null && Number.isFinite(params.displayedPrice)) {
    qs.set('pr', String(params.displayedPrice));
  }
  if (params.currency) qs.set('cur', params.currency);
  if (params.channel === 'search' && params.searchSuffix) {
    qs.set('q', params.searchSuffix.slice(0, 80));
  }
  if (params.channel === 'gora' && params.goraUrl) {
    qs.set('g', params.goraUrl);
  }
  return `${API_ORIGIN}/go/${encodeURIComponent(offer)}?${qs.toString()}`;
}

/** Déduit le canal et l'index d'offre d'un `BookingChoice` et génère le lien `/go/:offer` correspondant. */
export function buildChoiceOutboundHref(
  golfId: string,
  choice: BookingChoice,
  criteria: { date: string; timeFrom: string; timeTo: string; players: number },
): string {
  let channel: OutboundChannel = 'club_online';
  let offerIndex: number | null = null;
  let goraUrl: string | null = null;

  if (choice.kind === 'platform') {
    const [plat, idxStr] = choice.key.split('-');
    if (plat === 'gora') {
      channel = 'gora';
      goraUrl = choice.url;
    } else if (plat === 'greenfee365' || plat === 'leadingcourses' || plat === 'golfscape' || plat === 'golfnow') {
      channel = plat;
      if (idxStr && /^\d+$/.test(idxStr)) offerIndex = Number(idxStr);
    }
  } else if (choice.kind === 'club' && choice.key === 'club') {
    channel = 'club_online';
  }

  return buildOutboundHref({
    golfId,
    channel,
    offerIndex,
    date: criteria.date,
    timeFrom: criteria.timeFrom,
    timeTo: criteria.timeTo,
    players: criteria.players,
    displayedPrice: choice.amount,
    currency: choice.currency,
    goraUrl,
  });
}
