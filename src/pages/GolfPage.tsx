import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarCheck, CalendarClock, Check, Copy, ExternalLink, Home, Link2, Loader2, Lock, Globe, Mail, MapPin, MessageCircle, Navigation, Pencil, Phone, Search, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { isLiveBookingUrl } from '../../shared/engines';
import { type Currency, type GolfDetail } from '../../shared/types';
import { hasAppHistory, HomeButton } from '../components/BackLink';
import { choiceChannel } from '../components/BookingButton';
import { GlassButton, GlassCard } from '../components/glass';
import { FavoriteButton, GolfPhoto, OpenPill, ShareButton } from '../components/GolfBits';
import { RatingLine, StatusBadge } from '../components/ResultsList';
import { Badge, Button, buttonClass, cx, haptic, Notice } from '../components/ui';
import { useI18n } from '../i18n';
import { api, ApiError, type BookingChannel } from '../lib/api';
import { trackEvent } from '../lib/analytics';
import { bookingChoices, choiceNote } from '../lib/booking';
import { startBookingAttempt } from '../lib/bookingTrack';
import { haversineKm } from '../lib/geo';
import { golfName, vtName } from '../lib/golf';
import { directionsUrl, internationalDigits as whatsappNumber, telHref } from '../lib/links';
import { buildChoiceOutboundHref, buildOutboundHref } from '../lib/outbound';
import { formatMonthDay, formatObservedDate, formatShortObservedDate, isOutsideDatedPrices, nearestDatedPrice, visitorClosureOn, priceRowMatchesDate } from '../lib/prices';
import { translatePriceNote } from '../lib/priceNote';
import { golfSeoCopy, localizedPath } from '../../shared/seoLocales';
import { useSeo, useSeoLocale } from '../lib/seo';
import { useSettings } from '../lib/settings';
import { SlotFiltersBar } from '../components/SlotFiltersBar';
import { useSearch } from '../state/search';

/** Raccourcit les mentions de relevé de prix : « [précision ·] Tarif indicatif · relevé le JJ/MM/AAAA » */
/** Bloc fusionné : liste directe des options de réservation cliquables avec leurs prix (temps réel si disponible). */
function BookPricesSection({ golf }: { golf: GolfDetail }) {
  const { t, tp, locale, lang } = useI18n();
  const { money, convert } = useSettings();
  const { criteria } = useSearch();
  const hasLiveEngine = isLiveBookingUrl(golf.bookingUrl);
  const liveQ = useQuery({
    queryKey: ['availability', golf.id, criteria.date, criteria.timeFrom, criteria.timeTo, criteria.players, criteria.holes],
    queryFn: ({ signal }) => api.availability([golf.id], criteria.date, criteria.timeFrom, criteria.timeTo, criteria.players, signal, criteria.holes),
    enabled: hasLiveEngine,
    staleTime: 60_000,
  });
  const liveAvail = liveQ.data?.[golf.id];
  const choices = bookingChoices(golf, criteria, liveAvail, convert);
  const compareTrackedRef = useRef<string | null>(null);
  useEffect(() => {
    if (golf.access === 'members' || choices.length <= 1) return;
    if (compareTrackedRef.current === golf.id) return;
    compareTrackedRef.current = golf.id;
    trackEvent({
      type: 'price_compare_open',
      golfId: golf.id,
      golfName: golf.name || null,
      meta: { choices: choices.length, surface: 'detail' },
    });
  }, [golf.id, golf.name, golf.access, choices.length]);
  const outsideDated = isOutsideDatedPrices(golf.prices, new Date(`${criteria.date}T12:00:00`));
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const closure = visitorClosureOn(golf.visitorClosed, new Date(`${criteria.date}T12:00:00`));
  const nearest =
    outsideDated && !closure
      ? nearestDatedPrice(golf.prices, new Date(`${criteria.date}T12:00:00`), criteria.holes, criteria.timeFrom, criteria.timeTo)
      : null;
  // Pas de tarif pour la date : le tarif connu le plus proche s'affiche sur la ligne du club (sans prix), marqué « Indicatif »
  const nearestKey = nearest ? (choices.find((x) => x.amount == null && x.kind !== 'platform') ?? choices.find((x) => x.amount == null))?.key : undefined;
  const md = (v: string) => new Date(`2024-${v}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long' });

  const wa = whatsappNumber(golf.phone);
  const niceDate = new Date(`${criteria.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const holesLabel = criteria.holes === '9' ? t('filters.holes9') : criteria.holes === '18' ? t('filters.holes18') : null;
  const golfLabel = holesLabel ? `${golf.name} (${holesLabel})` : golf.name;
  const subject = t('book.subject', { date: niceDate, time: criteria.timeFrom });
  const body = t('book.body', { players: criteria.players, date: niceDate, time: criteria.timeFrom, golf: golfLabel });

  const track = (channel: BookingChannel, estimatedPrice?: number | null, currency?: Currency | null) => {
    startBookingAttempt({
      golfId: golf.id,
      golfName: golf.name || t('card.unnamed'),
      channel,
      playDate: criteria.date,
      timeFrom: criteria.timeFrom,
      players: criteria.players,
      estimatedPrice: estimatedPrice ?? null,
      currency: currency ?? null,
    });
  };

  if (golf.access === 'members') {
    // Club privé (indiqué par le site officiel) : pas de réservation pour le public
    return (
      <GlassCard role="region" aria-labelledby="s-book" className="space-y-2 p-4 sm:p-5">
        <h2 id="s-book" className="inline-flex items-center gap-2 text-lg font-semibold">
          <Lock className="size-5" aria-hidden /> {t('status.members')}
        </h2>
        <p className="text-sm text-muted">{t('status.membersDetail')}</p>
        {golf.accessSource && (
          <a
            href={buildOutboundHref({ golfId: golf.id, channel: 'access_source' })}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex items-center gap-1 text-xs font-medium text-link"
          >
            {t('status.membersSource')} <ExternalLink className="size-3.5" aria-hidden />
          </a>
        )}
      </GlassCard>
    );
  }

  return (
    <GlassCard role="region" aria-labelledby="s-book" className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h2 id="s-book" className="text-lg font-semibold">
          {t('action.book')}
        </h2>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted tabular-nums">
          {liveQ.isFetching && <Loader2 className="size-3.5 animate-spin text-fairway-700 dark:text-fairway-300" aria-hidden />}
          {day(criteria.date)} · {criteria.timeFrom}–{criteria.timeTo} · {tp('bar.players', criteria.players)}
        </span>
      </div>
      {liveAvail?.status === 'full' && (
        <p className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-muted">
          {/* Complet sur le créneau : en rouge pour qu'on le voie tout de suite */}
          <CalendarClock className="size-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
          <span className="text-red-600 dark:text-red-400">{t('status.fullDetail')}</span>
          {liveAvail.nextSlot && (
            <span className="rounded-full bg-fairway-500/12 px-2 py-0.5 font-semibold text-fairway-700 tabular-nums dark:text-fairway-300">
              {t('status.nextSlot', { t: liveAvail.nextSlot })}
            </span>
          )}
        </p>
      )}
      {liveAvail?.status === 'available' && (
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-fairway-700 dark:text-fairway-300">
          <CalendarCheck className="size-4" aria-hidden />
          {tp('s2.teeTimesFree', liveAvail.count, { t: liveAvail.firstApprox ? `~${liveAvail.first}` : liveAvail.first })}
        </p>
      )}
      {closure && liveAvail?.status !== 'available' && (
        // Le club n'accueille pas les visiteurs à cette période (site officiel) : on le dit au lieu d'un prix
        <div className="rounded-[16px] border border-amber-500/40 bg-amber-50 px-3.5 py-2.5 text-sm dark:bg-amber-500/10">
          <p className="inline-flex items-center gap-1.5 font-semibold">
            <Lock className="size-4 shrink-0" aria-hidden />
            {t('price.visitorClosed')}
          </p>
          <p className="text-xs text-muted">
            {t('price.visitorClosedPeriod', { from: md(closure.fromDate), to: md(closure.toDate) })}
            {closure.note ? ` · ${translatePriceNote(closure.note, lang)}` : ''}
          </p>
        </div>
      )}
      {outsideDated && !closure && !nearestKey && liveAvail?.status !== 'available' && (
        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
          <CalendarClock className="size-4 shrink-0" aria-hidden />
          {t('price.noneForDate')}
        </p>
      )}

      {choices.length > 0 && liveAvail?.status === 'full' && (
        // Complet sur le créneau : les offres ci-dessous sont des prix relevés, pas des places libres
        <p className="text-xs font-medium text-muted">{t('status.fullOffers')}</p>
      )}
      {choices.length > 0 && liveAvail?.status !== 'available' && liveAvail?.status !== 'full' && (
        <p className="text-xs text-muted">{t('book.liveSlotsHint')}</p>
      )}
      {choices.some((c) => c.amount != null && c.basis === 'date') && (
        <p className="text-xs font-semibold tracking-wide text-fairway-700 uppercase dark:text-fairway-300">
          {choices.some((c) => c.live) ? t('price.liveForDateTitle') : t('price.indicativeForDateTitle')}
        </p>
      )}
      {choices.length > 0 ? (
        <ul className="space-y-2">
          {(() => {
            // Tous les canaux sur une ligne chacun pour comparer : prix connus d'abord, puis « Voir le prix »
            const priced = choices.filter((x) => x.amount != null);
            const unpriced = choices.filter((x) => x.amount == null);
            const main = [...priced, ...unpriced];

            return (
              <>
                {main.map((c) => {
                  const isDateValid = c.amount != null && c.basis === 'date';
                  const isObserved = c.amount != null && c.basis === 'observed';
                  const v = c.amount != null ? money(c.amount, c.currency) : null;
                  const approx = c.key === nearestKey && nearest ? nearest : null;
                  const approxHolesMismatch =
                    approx &&
                    ((criteria.holes === '9' && approx.category === 'green_fee_18') ||
                      (criteria.holes === '18' && approx.category === 'green_fee_9'));
                  const observedTag = c.observedFor
                    ? t('price.indicativeChecked', { d: formatShortObservedDate(c.observedFor, locale) })
                    : t('price.indicativeTag');
                  const sub = approx
                    ? `${t('price.nearestPeriod', { from: md(approx.fromDate), to: md(approx.toDate) })}${approxHolesMismatch ? ` · ${t(approx.category === 'green_fee_9' ? 'filters.holes9' : 'filters.holes18')}` : ''} · ${t('price.unverifiedSlot')}`
                    : choiceNote(c, lang, locale, t);
                  return (
                    <li key={c.key}>
                      <a
                        href={buildChoiceOutboundHref(golf.id, c, criteria)}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        onClick={() => {
                          haptic();
                          track(choiceChannel(c), c.basis === 'date' ? c.amount : null, c.currency);
                        }}
                        className={cx(
                          'flex min-h-16 items-center justify-between gap-3 rounded-[20px] px-4 py-3 transition-transform active:scale-[0.98]',
                          c.cheapest
                            ? 'bg-fairway-50 ring-2 ring-fairway-500/60 dark:bg-fairway-900/40 dark:ring-fairway-300/50'
                            : 'frost glass-interactive',
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">
                              {c.kind === 'platform' ? c.name : t('cmp.clubShort')}
                            </span>
                            {c.cheapest && (
                              <span className="rounded-full bg-fairway-700 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-fairway-300 dark:text-fairway-950">
                                {t('cmp.cheapest')}
                              </span>
                            )}
                          </span>
                          {sub && <span className="mt-0.5 block text-xs leading-snug text-muted">{sub}</span>}
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {isDateValid && v ? (
                            <span className="text-right leading-none">
                              <span className="block text-[11px] text-muted">{t('s2.from')}</span>
                              <span className={cx('text-xl font-semibold tabular-nums', c.cheapest && 'text-fairway-700 dark:text-fairway-300')}>{v.text}</span>
                            </span>
                          ) : isObserved && v ? (
                            <span className="text-right leading-tight text-muted">
                              <span className="block text-base font-medium whitespace-nowrap tabular-nums">
                                {t('price.approxFrom', { p: v.text })}
                              </span>
                              <span className="block text-[10.5px] font-normal text-muted">{observedTag}</span>
                            </span>
                          ) : approx ? (
                            <span className="text-right leading-tight text-muted">
                              <span className="block text-base font-medium whitespace-nowrap tabular-nums">
                                {approx.min === approx.max
                                  ? t('price.approxFrom', { p: money(approx.min, approx.currency).text })
                                  : `≈ ${money(approx.min, approx.currency).text}–${money(approx.max, approx.currency).text}`}
                              </span>
                              <span className="block text-[10.5px] font-normal text-muted">
                                {golf.priceUpdatedAt
                                  ? t('price.indicativeChecked', { d: formatShortObservedDate(golf.priceUpdatedAt, locale) })
                                  : t('price.indicativeTag')}
                              </span>
                            </span>
                          ) : (
                            <span className="text-sm font-medium text-muted">{t('price.onSite')}</span>
                          )}
                          <ExternalLink className="size-4 text-muted" aria-hidden />
                        </span>
                      </a>
                    </li>
                  );
                })}
              </>
            );
          })()}
        </ul>
      ) : (
        <div className="space-y-2">
          {golf.email && (
            <a
              href={`mailto:${golf.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}
              onClick={() => {
                haptic();
                track('email');
              }}
              className="flex min-h-14 items-center gap-3 rounded-[20px] bg-fairway-700 px-4 py-3 font-semibold text-white shadow-[0_6px_20px_rgba(31,93,74,0.28)] transition-transform active:scale-[0.98] dark:bg-fairway-300 dark:text-fairway-950"
            >
              <Mail className="size-5 shrink-0" aria-hidden />
              <span className="flex-1">{t('book.email')}</span>
            </a>
          )}
          {wa && (
            <a
              href={`https://wa.me/${wa}?text=${encodeURIComponent(body)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                haptic();
                track('whatsapp');
              }}
              className="frost glass-interactive flex min-h-14 items-center gap-3 rounded-[20px] px-4 py-3 font-semibold"
            >
              <MessageCircle className="size-5 shrink-0" aria-hidden />
              <span className="flex-1">WhatsApp</span>
              <ExternalLink className="size-4 opacity-60" aria-hidden />
            </a>
          )}
          {golf.phone && (
            <a
              href={telHref(golf.phone)}
              onClick={() => {
                haptic();
                track('phone');
              }}
              className={cx(
                'flex min-h-14 items-center gap-3 rounded-[20px] px-4 py-3 font-semibold',
                !golf.email && !wa
                  ? 'bg-fairway-700 text-white shadow-[0_6px_20px_rgba(31,93,74,0.28)] dark:bg-fairway-300 dark:text-fairway-950'
                  : 'frost glass-interactive',
              )}
            >
              <Phone className="size-5 shrink-0" aria-hidden />
              <span className="flex-1">{t('action.call')} · {golf.phone}</span>
            </a>
          )}
          {!golf.email && !wa && !golf.phone && (
            <a
              href={buildOutboundHref({
                golfId: golf.id,
                channel: 'search',
                date: criteria.date,
                players: criteria.players,
                searchSuffix: t('book.searchTerms'),
              })}
              target="_blank"
              rel="noopener noreferrer nofollow"
              onClick={() => {
                haptic();
                track('search');
              }}
              className="frost glass-interactive flex min-h-14 items-center gap-3 rounded-[20px] px-4 py-3 font-semibold"
            >
              <Search className="size-5 shrink-0" aria-hidden />
              <span className="flex-1">{t('book.search')}</span>
              <ExternalLink className="size-4 opacity-60" aria-hidden />
            </a>
          )}
        </div>
      )}
    </GlassCard>
  );
}

/** Grille des tarifs publiés du club : affiche chaque ligne avec période/créneau, sa note complète et la date de relevé. */
function PublishedPricesSection({ golf }: { golf: GolfDetail }) {
  const { t, locale, lang } = useI18n();
  const { money } = useSettings();
  const { criteria } = useSearch();
  if (golf.access === 'members') return null;
  const rows = golf.prices.filter((p) => p.amount > 0);
  if (!rows.length) return null;

  const searchDate = new Date(`${criteria.date}T12:00:00`);
  const matches = rows.map((p) => priceRowMatchesDate(p, golf.highSeasonMonths, searchDate));
  const highlightMatches = rows.length > 1 && matches.some(Boolean) && !matches.every(Boolean);
  const updatedStr = golf.priceUpdatedAt ? formatObservedDate(golf.priceUpdatedAt, locale) : null;
  const updatedLabel = updatedStr
    ? golf.priceReliability === 'verified'
      ? t('price.verifiedOn', { date: updatedStr })
      : t('price.officialClubObserved', { d: updatedStr })
    : t('price.officialClubShort');

  return (
    <GlassCard role="region" aria-labelledby="s-prices" className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h2 id="s-prices" className="text-lg font-semibold">
          {t('price.byPeriodTitle')}
        </h2>
        <span
          className={cx(
            'inline-flex items-center gap-1 text-xs',
            golf.priceReliability === 'verified' ? 'font-semibold text-fairway-700 dark:text-fairway-300' : 'text-muted',
          )}
          title={golf.priceReliability === 'verified' ? t('price.verifiedClubTitle') : undefined}
        >
          {golf.priceReliability === 'verified' && <ShieldCheck className="size-3.5 shrink-0" aria-hidden />}
          {updatedLabel}
        </span>
      </div>

      <ul className="divide-y divide-[var(--line)]">
        {rows.map((p, idx) => {
          const v = money(p.amount, p.currency);
          const period =
            p.fromDate && p.toDate
              ? t('price.period', { a: formatMonthDay(p.fromDate, locale), b: formatMonthDay(p.toDate, locale) })
              : p.fromDate
                ? t('price.fromTime', { t: formatMonthDay(p.fromDate, locale) })
                : p.toDate
                  ? t('price.untilTime', { t: formatMonthDay(p.toDate, locale) })
                  : p.season !== 'all'
                    ? t(p.season === 'high' ? 'price.high' : 'price.low')
                    : null;
          const dayLabel = p.dayType !== 'all' ? t(p.dayType === 'weekday' ? 'price.weekday' : 'price.weekend') : null;
          const timeLabel =
            p.fromTime && p.toTime
              ? `${p.fromTime}–${p.toTime}`
              : p.fromTime
                ? t('price.fromTime', { t: p.fromTime })
                : p.toTime
                  ? t('price.untilTime', { t: p.toTime })
                  : null;
          const meta = [period, dayLabel, timeLabel].filter(Boolean).join(' · ');
          const active = highlightMatches && matches[idx];
          return (
            <li key={`${p.category}-${p.fromDate ?? p.season}-${p.dayType}-${p.fromTime ?? ''}-${idx}`} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-semibold text-ink">{t(`price.cat.${p.category}` as const)}</span>
                  {active && <Badge tone="green">{t('price.forDate')}</Badge>}
                </div>
                {meta && <p className="text-xs text-muted">{meta}</p>}
                {p.note?.trim() && <p className="text-xs leading-relaxed text-ink/85 dark:text-white/80">{translatePriceNote(p.note, lang)}</p>}
              </div>
              <span className="shrink-0 text-right text-base font-semibold tabular-nums text-ink" title={v.original}>
                {v.text}
              </span>
            </li>
          );
        })}
      </ul>

      {golf.pricingUrl && (
        <div className="border-t border-[var(--line)] pt-2.5">
          <a
            href={buildOutboundHref({ golfId: golf.id, channel: 'pricing' })}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
          >
            {t('price.officialSource')} <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
      )}
    </GlassCard>
  );
}

export function GolfPage() {
  const { id = '' } = useParams();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { origin } = useSearch();
  const q = useQuery({ queryKey: ['golf', id], queryFn: () => api.golf(id), retry: (n, e) => n < 1 && (e as ApiError).status !== 404 });
  const session = useQuery({ queryKey: ['admin-session'], queryFn: api.admin.session, staleTime: 60_000, retry: false });
  const [adminClubLink, setAdminClubLink] = useState<{ url: string; copied: boolean } | null>(null);
  const [adminLinkBusy, setAdminLinkBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const generateAdminClubLink = async (golfId: string) => {
    setAdminLinkBusy(true);
    try {
      const res = await api.admin.createClubPortalLink(golfId, { ttlDays: 30 });
      let copied = false;
      try {
        await navigator.clipboard?.writeText(res.url);
        copied = true;
      } catch {
        copied = false;
      }
      setAdminClubLink({ url: res.url, copied });
    } finally {
      setAdminLinkBusy(false);
    }
  };

  useEffect(() => {
    if (!q.data) return;
    trackEvent({ type: 'golf_view', golfId: q.data.id, golfName: q.data.name || null });
  }, [q.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const seoLocale = useSeoLocale();
  const seoGolf = q.data;
  const seoMinPrice = seoGolf?.prices?.filter((p) => p.amount > 0).sort((a, b) => a.amount - b.amount)[0] ?? null;
  const seoName = seoGolf ? golfName(seoGolf, t('card.unnamed')) : null;
  const seoCopy =
    seoGolf && seoName
      ? golfSeoCopy(seoLocale, {
          name: seoName,
          holes: seoGolf.holes,
          minPrice: seoMinPrice,
          rating: seoGolf.rating,
          address: seoGolf.address,
        })
      : null;
  const seoBasePath = seoGolf ? `/golf/${encodeURIComponent(seoGolf.id)}` : null;
  const seoCanonicalPath = seoBasePath ? localizedPath(seoLocale, seoBasePath) : null;
  useSeo({
    lang: seoLocale,
    title: seoCopy?.title ?? null,
    description: seoCopy?.description ?? null,
    canonicalPath: seoCanonicalPath,
    hreflangBasePath: seoBasePath,
    jsonLd:
      seoGolf && seoName && seoCanonicalPath
        ? {
            '@context': 'https://schema.org',
            '@type': 'GolfCourse',
            name: seoName,
            inLanguage: seoLocale,
            url: `https://www.golfissa.com${seoCanonicalPath}`,
            geo: { '@type': 'GeoCoordinates', latitude: seoGolf.lat, longitude: seoGolf.lon },
            ...(seoGolf.address ? { address: seoGolf.address } : {}),
            ...(seoGolf.phone ? { telephone: seoGolf.phone } : {}),
            ...(seoGolf.website ? { sameAs: seoGolf.website } : {}),
            ...(seoMinPrice ? { priceRange: `${Math.round(seoMinPrice.amount)} ${seoMinPrice.currency}` } : {}),
            ...(seoGolf.rating && seoGolf.rating.count > 0
              ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: seoGolf.rating.average, reviewCount: seoGolf.rating.count } }
              : {}),
          }
        : null,
  });

  const fromApp = hasAppHistory();
  const homePath = localizedPath(seoLocale, '/');
  const backLabel = fromApp ? t('nav.back') : t('detail.back');
  const goBack = () => (fromApp ? navigate(-1) : navigate(homePath));
  const goHome = () => navigate(homePath);
  const back = (
    <div className="flex items-center justify-between gap-2">
      <button type="button" onClick={goBack} className="glass glass-interactive inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold">
        <ArrowLeft className="size-4" aria-hidden /> {backLabel}
      </button>
      <HomeButton to={homePath} />
    </div>
  );

  if (q.isLoading) {
    return (
      <div className="mx-auto w-full max-w-2xl space-y-3 overflow-y-auto px-3 pt-[max(0.75rem,var(--gf-safe-top))]" aria-busy="true">
        {back}
        <div className="skeleton h-28 w-full rounded-[24px]" />
        <div className="skeleton h-32 w-full rounded-[24px]" />
        <div className="skeleton h-48 w-full rounded-[24px]" />
      </div>
    );
  }
  if (q.error || !q.data) {
    const notFound = (q.error as ApiError)?.status === 404;
    return (
      <div className="mx-auto w-full max-w-2xl space-y-4 p-4">
        {back}
        <Notice tone="error" action={!notFound && <Button size="sm" onClick={() => q.refetch()}>{t('results.retry')}</Button>}>
          {notFound ? t('detail.notFound') : t('detail.loadError')}
        </Notice>
      </div>
    );
  }

  const g = q.data;
  const name = golfName(g, t('card.unnamed'));
  const hasPhoto = Boolean(g.photos[0]);
  const dist = origin ? Math.round(haversineKm(origin.lat, origin.lon, g.lat, g.lon) * 10) / 10 : null;

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
      <article className="mx-auto w-full max-w-2xl space-y-3.5 px-3 pt-[max(0.75rem,var(--gf-safe-top))] pb-12 sm:px-4" aria-labelledby="golf-title">
        {/* Filtres de la partie toujours visibles : changer la date, l'horaire ou les joueurs relance les départs du club */}
        {g.access !== 'members' && <SlotFiltersBar scrollRef={scrollRef} />}
        {hasPhoto ? (
          <div className="relative">
            <GolfPhoto
              src={g.photos[0] ?? null}
              alt={t('detail.photoOf', { name })}
              seed={g.id}
              className="aspect-[16/9] w-full rounded-[26px] sm:aspect-[16/7]"
              style={{ viewTransitionName: vtName(g.id) }}
            />
            <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
              <div className="flex gap-2">
                <GlassButton round onClick={goBack} aria-label={backLabel}>
                  <ArrowLeft className="size-5" aria-hidden />
                </GlassButton>
                <GlassButton round onClick={goHome} aria-label={t('nav.home')} title={t('nav.home')}>
                  <Home className="size-5" aria-hidden />
                </GlassButton>
              </div>
              <div className="flex gap-2">
                <ShareButton golf={g} variant="icon" />
                <FavoriteButton golf={g} />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-2">
              <GlassButton round onClick={goBack} aria-label={backLabel}>
                <ArrowLeft className="size-5" aria-hidden />
              </GlassButton>
              <GlassButton round onClick={goHome} aria-label={t('nav.home')} title={t('nav.home')}>
                <Home className="size-5" aria-hidden />
              </GlassButton>
            </div>
            <div className="flex gap-2">
              <ShareButton golf={g} variant="icon" />
              <FavoriteButton golf={g} />
            </div>
          </div>
        )}

        <GlassCard strong className={cx('relative space-y-2 p-4 sm:p-5', hasPhoto && 'mx-1.5 -mt-12 sm:mx-4')}>
          <div className="flex flex-wrap gap-1.5">
            {g.access === 'members' && <StatusBadge status="members" />}
            {g.priceReliability === 'verified' && g.access !== 'members' && (
              <Badge tone="green">
                <ShieldCheck className="size-3" aria-hidden /> {t('price.verifiedClubShort')}
              </Badge>
            )}
            {g.isDemo && <Badge tone="demo">{t('demo.notice')}</Badge>}
            {g.holes ? <Badge>{t('card.holes', { n: g.holes })}</Badge> : <Badge>{t('s2.reason.holesUnknown')}</Badge>}
            {g.par && <Badge>{t('card.par', { n: g.par })}</Badge>}
          </div>
          <h1 id="golf-title" className="text-[26px] leading-[1.12] [overflow-wrap:anywhere] sm:text-3xl">
            {name}
          </h1>
          <RatingLine golf={g} hideEmpty />
          {(g.address || dist !== null) && (
            <p className="flex items-start gap-1.5 text-sm text-muted">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {g.address}
                {g.address && dist !== null && ' · '}
                {dist !== null && t('card.km', { d: dist.toLocaleString(locale) })}
              </span>
            </p>
          )}
          <OpenPill golf={g} />
          {/* Actions rapides intégrées à la carte du club */}
          <div className="!mt-4 grid grid-flow-col auto-cols-fr gap-2 border-t border-[var(--line)] pt-3">
            {g.phone && (
              <a
                href={telHref(g.phone)}
                onClick={() => trackEvent({ type: 'golf_call_click', golfId: g.id, golfName: name })}
                className="flex flex-col items-center gap-1 rounded-2xl bg-card-2 py-2.5 text-xs font-semibold text-ink transition-transform active:scale-95 hover:bg-fairway-50 dark:hover:bg-white/10"
              >
                <Phone className="size-5 text-fairway-700 dark:text-fairway-300" aria-hidden /> {t('action.call')}
              </a>
            )}
            {g.website && (
              <a
                href={buildOutboundHref({ golfId: g.id, channel: 'website' })}
                target="_blank"
                rel="noopener noreferrer nofollow"
                onClick={() => trackEvent({ type: 'golf_website_click', golfId: g.id, golfName: name })}
                className="flex flex-col items-center gap-1 rounded-2xl bg-card-2 py-2.5 text-xs font-semibold text-ink transition-transform active:scale-95 hover:bg-fairway-50 dark:hover:bg-white/10"
              >
                <Globe className="size-5 text-fairway-700 dark:text-fairway-300" aria-hidden /> {t('action.website')}
              </a>
            )}
            <a
              href={directionsUrl(g.lat, g.lon, g.name)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => trackEvent({ type: 'golf_directions_click', golfId: g.id, golfName: name })}
              className="flex flex-col items-center gap-1 rounded-2xl bg-card-2 py-2.5 text-xs font-semibold text-ink transition-transform active:scale-95 hover:bg-fairway-50 dark:hover:bg-white/10"
            >
              <Navigation className="size-5 text-fairway-700 dark:text-fairway-300" aria-hidden /> {t('action.directions')}
            </a>
          </div>
        </GlassCard>

        <BookPricesSection golf={g} />

        <PublishedPricesSection golf={g} />

        {session.data?.admin && (
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={adminLinkBusy}
                title="Accès direct 30 j sans e-mail : à remettre en main propre uniquement (par e-mail, utiliser /gerer/…)"
                onClick={() => void generateAdminClubLink(g.id)}
              >
                <Link2 className="size-4" aria-hidden />
                {adminLinkBusy ? '…' : adminClubLink?.copied ? 'Lien club copié (30 j)' : 'Lien privé club'}
              </Button>
              <Link to={`/admin/golf/${encodeURIComponent(g.id)}`} className={buttonClass('secondary', 'sm')}>
                <Pencil className="size-4" aria-hidden /> {t('detail.edit')}
              </Link>
            </div>
            {adminClubLink && (
              <div className="space-y-1.5 rounded-2xl border border-fairway-500/30 bg-fairway-50/70 p-2.5 dark:bg-fairway-900/30">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={adminClubLink.url}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Lien privé Portail Club"
                    className="h-9 min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-white px-2.5 font-mono text-xs text-ink dark:bg-white/10"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(adminClubLink.url).then(
                        () => setAdminClubLink((cur) => (cur ? { ...cur, copied: true } : cur)),
                        () => {},
                      );
                    }}
                  >
                    {adminClubLink.copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                  </Button>
                </div>
                <p className="text-[11px] text-muted">
                  ⚠️ Accès direct sans e-mail (30 j, usage unique) : à remettre en main propre uniquement ; par e-mail, utiliser{' '}
                  <code className="font-mono">/gerer/{g.id}</code>.
                </p>
              </div>
            )}
          </div>
        )}
      </article>
    </div>
  );
}
