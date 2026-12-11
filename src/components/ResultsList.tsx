import { CalendarClock, Car, ChevronRight, CircleHelp, Compass, Heart, Loader2, Lock, Mail, MapPin, MessageCircle, Phone, PhoneCall, Search, ShieldCheck, Star, X } from 'lucide-react';
import { Fragment, forwardRef, useRef, useState, type CSSProperties, type MouseEvent, type MutableRefObject } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isNative } from '../lib/platform';
import { computeDimReasons, resolveRatingAttribution, type DimReasonCode } from '../../shared/golfDisplay';
import { RADII_KM, type Availability, type Currency, type GolfSummary, type RadiusKm, type TravelInfo } from '../../shared/types';
import { useI18n } from '../i18n';
import type { ApiError } from '../lib/api';
import { bookingChoices, cheaperElsewhere, resolveDisplayPrice } from '../lib/booking';
import { pricePerPerson, type GolfMatch } from '../lib/criteria';
import { formatCheckedTime, formatMonthDay, formatShortObservedDate, isOutsideDatedPrices, visitorClosureOn } from '../lib/prices';
import { formatIntervals, intervalsOn, parseHours, useHoursLib } from '../lib/hours';
import { telHref, whatsappMobile } from '../lib/links';
import { useSettings } from '../lib/settings';
import { trackEvent } from '../lib/analytics';
import { golfStatus, hasDisplayPrice, useResults, type GolfStatus } from '../lib/useResults';
import { DEFAULT_CRITERIA, useSearch, type Criteria, type SortKey } from '../state/search';
import { BookingButton } from './BookingButton';
import { FavoriteButton } from './GolfBits';
import { Badge, Button, cx, haptic, Notice, Stars } from './ui';

/** Pastille compacte « ★ 4,1 » affichée devant le nom du parcours (avis GolFissa ou note web vérifiée). */
export function RatingBadge({ golf }: { golf: GolfSummary }) {
  const { locale } = useI18n();
  if (!golf.rating) return null;
  const label = golf.rating.source
    ? `${golf.rating.average.toLocaleString(locale)} / 5 (${golf.rating.source})`
    : `${golf.rating.average.toLocaleString(locale)} / 5`;
  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-500/25 tabular-nums"
    >
      <Star className="size-3 fill-amber-400 text-amber-500" aria-hidden />
      {golf.rating.average.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
    </span>
  );
}

/** Note sur 5 avec sa source et le nombre d'avis, ou « Pas encore noté » (masquable sur les cartes de liste). */
export function RatingLine({ golf, size = 'sm', hideEmpty = false }: { golf: GolfSummary; size?: 'sm' | 'md'; hideEmpty?: boolean }) {
  const { t, tp, locale } = useI18n();
  if (!golf.rating) return hideEmpty ? null : <span className="text-xs text-muted">{t('s2.notRated')}</span>;
  const attr = resolveRatingAttribution(golf.rating);
  const label =
    attr.kind === 'externalCount'
      ? tp('s2.reviewsSource', attr.count, { source: attr.source })
      : attr.kind === 'golfissa'
        ? tp('s2.reviews', attr.count)
        : attr.source;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-muted">
      <Stars value={golf.rating.average} size={size} />
      <span className={cx('font-semibold text-ink tabular-nums', size === 'md' && 'text-lg')}>
        {golf.rating.average.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
      </span>
      <span className="text-[11px] text-muted">/ 5</span>
      <span>· {label}</span>
    </span>
  );
}


/** Tarif le plus bas disponible toutes sources confondues (temps réel, grille club, offres en ligne). */
/** Le club publie des tarifs (grille ou plateforme), même si aucun ne correspond aux filtres choisis */
function hasAnyPrice(golf: GolfSummary): boolean {
  return golf.prices.some((p) => p.amount > 0) || golf.offers.some((o) => o.amount != null);
}

/**
 * Mention à la place du prix quand aucun tarif ne correspond : « Pas de tarif publié pour cette date » si toutes
 * les lignes de prix du club sont datées et hors période, sinon « Complet », « Contacter le club » ou « Infos à vérifier ».
 */
function NoPriceLabel({ golf, criteria, compact = false }: { golf: GolfSummary; criteria: Criteria; compact?: boolean }) {
  const { t } = useI18n();
  if (visitorClosureOn(golf.visitorClosed, new Date(`${criteria.date}T12:00:00`))) {
    return (
      <span className={cx('ml-auto shrink-0 text-right text-muted', compact ? 'max-w-[140px] text-[10.5px] leading-tight' : 'max-w-[180px] text-xs leading-tight')}>
        {t('price.visitorClosedShort')}
      </span>
    );
  }
  if (isOutsideDatedPrices(golf.prices, new Date(`${criteria.date}T12:00:00`))) {
    return (
      <span className={cx('ml-auto shrink-0 text-right text-muted', compact ? 'max-w-[140px] text-[10.5px] leading-tight' : 'max-w-[180px] text-xs leading-tight')}>
        {t('price.noneForDate')}
      </span>
    );
  }
  const hasSite = Boolean(golf.bookingUrl || golf.website || golf.offers?.length);
  const isNA = !hasAnyPrice(golf) && hasSite;
  return (
    <span
      className={cx(
        'ml-auto shrink-0 text-right whitespace-nowrap text-muted',
        compact ? 'text-[11px] leading-none' : 'text-xs leading-tight',
        isNA && 'font-semibold',
      )}
      title={isNA ? t('price.notPublishedByClub') : undefined}
      aria-label={isNA ? t('price.notPublishedByClub') : undefined}
    >
      {hasAnyPrice(golf) ? t('status.full') : hasSite ? t('price.onSite') : golf.phone || golf.email ? t('price.contactClub') : t('price.noInfo')}
    </span>
  );
}

function shortDayMonth(isoDate: string, locale: string): string {
  return formatShortObservedDate(isoDate, locale);
}

/** Sous-ligne grise pour un tarif indicatif hors créneau / plateforme (« indicatif · relevé le JJ/MM » ou période). */
function indicativeMetaLabel(
  observedFor: string | null | undefined,
  fromDate: string | null | undefined,
  toDate: string | null | undefined,
  locale: string,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (observedFor) return t('price.indicativeChecked', { d: formatShortObservedDate(observedFor, locale) });
  if (fromDate && toDate) return `${t('price.indicativeTag')} · ${formatMonthDay(fromDate, locale)}–${formatMonthDay(toDate, locale)}`;
  return t('price.indicativeTag');
}

/** Prix par personne pour la date et le créneau choisis (règle unique : créneau normal, sinon indicatif gris, sinon Prix sur le site). */
export function PricePerPerson({ golf, criteria, avail, large = false, inCard = false }: { golf: GolfSummary; criteria: Criteria; avail?: Availability; large?: boolean; inCard?: boolean }) {
  const { t, locale } = useI18n();
  const { money, convert } = useSettings();
  if (inCard) {
    const best = resolveDisplayPrice(golf, criteria, avail, convert);
    if (!best) {
      return <NoPriceLabel golf={golf} criteria={criteria} />;
    }
    const v = money(best.amount, best.currency);
    if (best.kind === 'community' && best.community) {
      const dateStr = shortDayMonth(best.community.playedOn, locale);
      return (
        <span className="ml-auto shrink-0 text-right leading-tight whitespace-nowrap" title={t('paid.cardTitle', { date: dateStr, holes: best.community.holes })}>
          <span className="text-lg font-semibold tracking-tight tabular-nums">{v.text}</span>
          <span className="block text-[10px] font-medium text-muted">{t('paid.cardTag', { date: dateStr })}</span>
        </span>
      );
    }
    // Règle (2) : prix « dès » de plateforme ou hors période → toujours gris, jamais présenté comme le prix du créneau
    if (best.kind === 'indicative') {
      const sub = best.clubOutOfPeriod
        ? t('price.clubOutOfPeriod')
        : indicativeMetaLabel(best.observedFor, best.fromDate, best.toDate, locale, t);
      return (
        <span
          className="ml-auto shrink-0 text-right leading-tight whitespace-nowrap text-muted"
          title={t('price.unverifiedSlot')}
        >
          <span className="block text-[15px] font-medium tracking-tight tabular-nums" title={v.converted ? v.original : undefined}>
            {best.clubOutOfPeriod ? `≈ ${v.text}` : t('price.approxFrom', { p: v.text })}
          </span>
          <span className="mt-0.5 block text-[10px] font-normal text-muted">{sub}</span>
        </span>
      );
    }
    // Règle (1) : tarif temps réel OU tarif officiel du club couvrant la date et la plage horaire
    const verifiedClub = !best.live && best.verified;
    const liveTime = best.live ? formatCheckedTime(best.checkedAt, locale) : null;
    const liveFullTitle = liveTime ? t('price.liveCheckedAt', { t: liveTime }) : undefined;
    return (
      <span
        className="ml-auto shrink-0 text-right leading-tight whitespace-nowrap"
        title={best.live ? liveFullTitle : verifiedClub ? t('price.verifiedClubTitle') : t('price.indicativeForDateTitle')}
      >
        <span className="text-xs text-muted">{t('s2.from')} </span>
        <span className="text-lg font-semibold tracking-tight tabular-nums" title={v.converted ? v.original : undefined}>
          {v.text}
        </span>
        <span className="text-xs text-muted"> {t('s2.perPerson')}</span>
        <span className={cx('mt-0.5 block text-[11px] font-semibold', best.live || verifiedClub ? 'text-fairway-700 dark:text-fairway-300' : 'text-ink/70 dark:text-white/75')}>
          {best.live ? (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-1.5 rounded-full bg-emerald-500" aria-hidden />
              {liveTime ? t('price.liveCheckedAt', { t: liveTime }) : t('price.liveShort')}
            </span>
          ) : verifiedClub ? (
            <span className="inline-flex items-center gap-0.5">
              <ShieldCheck className="size-3" aria-hidden />
              {t('price.verifiedClubShort')}
            </span>
          ) : (
            <span className="inline-block rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[10.5px] leading-none dark:bg-white/10">
              {t('price.officialClubShort')}
            </span>
          )}
        </span>
      </span>
    );
  }
  const liveMin = avail?.status === 'available' && avail.source !== 'gora' && avail.minPrice != null ? avail.minPrice : null;
  const liveCurrency: Currency = avail?.status === 'available' && avail.currency ? avail.currency : 'EUR';
  const p = pricePerPerson(golf, criteria);
  const clubFallback = !liveMin && !p ? bookingChoices(golf, criteria, avail, convert).find((x) => x.amount != null) ?? null : null;
  const primary = liveMin != null ? { amount: liveMin, currency: liveCurrency, varies: false, fromTime: null, toTime: null, category: 'green_fee_18' as const } : p;
  const alt = cheaperElsewhere(golf, criteria, avail, convert);
  const altLine = alt && alt.amount != null && (
    <span className="block text-[11px] font-semibold text-fairway-700 tabular-nums">
      {t(primary ? 's2.orElsewhere' : 's2.elsewhere', { p: money(alt.amount, alt.currency).text, where: alt.kind === 'platform' ? alt.name : t('s2.onlineClub') })}
    </span>
  );
  if (!primary && clubFallback && clubFallback.amount != null)
    return (
      <span className="ml-auto text-right">
        <span className="text-xs text-muted">{t('s2.from')} </span>
        <span className={cx('font-semibold tracking-tight tabular-nums', large ? 'text-3xl' : 'text-xl')}>{money(clubFallback.amount, clubFallback.currency).text}</span>
        <span className="text-xs text-muted"> {t('s2.perPerson')}</span>
        {clubFallback.kind === 'platform' && <span className="block text-[11px] text-muted">{clubFallback.name}</span>}
      </span>
    );
  if (!primary) {
    const outsideDated = isOutsideDatedPrices(golf.prices, new Date(`${criteria.date}T12:00:00`));
    return (
      <span className="flex flex-col items-end gap-1 text-right">
        <span className={cx('font-semibold', large ? 'text-lg' : 'text-sm')}>
          {outsideDated ? t('price.noneForDate') : t('s2.priceToConfirm')}
        </span>
        {golf.phone && (
          <a href={telHref(golf.phone)} onClick={(e) => e.stopPropagation()} className="inline-flex h-9 items-center gap-1 rounded-full px-2 text-xs font-semibold text-link hover:underline">
            <Phone className="size-3.5" aria-hidden /> {t('action.call')}
          </a>
        )}
      </span>
    );
  }
  const v = money(primary.amount, primary.currency);
  const window = primary.category === 'twilight' && primary.fromTime ? t('s2.twilightFrom', { t: primary.fromTime }) : primary.fromTime || primary.toTime ? t('s2.window', { a: primary.fromTime ?? '', b: primary.toTime ?? '' }) : null;
  return (
    <span className="ml-auto text-right">
      {primary.varies && <span className="text-xs text-muted">{t('s2.from')} </span>}
      <span className={cx('font-semibold tracking-tight tabular-nums', large ? 'text-3xl' : 'text-xl')} title={v.converted ? v.original : undefined}>
        {v.text}
      </span>
      <span className="text-xs text-muted"> {t('s2.perPerson')}</span>
      {window && <span className="block text-[11px] text-muted tabular-nums">{window}</span>}
      {altLine}
    </span>
  );
}

/**
 * Golf « à confirmer avec le club » : appeler ou écrire sur WhatsApp en un geste, message prérempli
 * (golf, nombre de joueurs, jour, heure). WhatsApp seulement pour un numéro mobile : un fixe n'y est presque jamais.
 */
function ContactClub({ golf, compact = false }: { golf: GolfSummary; compact?: boolean }) {
  const { t, locale } = useI18n();
  const { criteria } = useSearch();
  if (!golf.phone && !golf.email) return null;
  // En liste compacte (mobile) : un seul bouton pour garder le nom lisible
  const wa = golf.phone && !compact ? whatsappMobile(golf.phone) : null;
  const date = new Date(`${criteria.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const body = t('book.body', { players: criteria.players, date, time: criteria.timeFrom, golf: golf.name });
  const chip = cx('inline-flex items-center gap-1 rounded-full bg-card-2 px-2.5 text-xs font-semibold text-link', compact ? 'h-7' : 'h-8');
  const stop = (e: MouseEvent) => e.stopPropagation();
  return (
    <span className="flex shrink-0 items-center gap-1">
      {golf.phone && (
        <a href={telHref(golf.phone)} onClick={stop} className={chip} aria-label={`${t('action.call')} ${golf.name}`}>
          <Phone className="size-3.5" aria-hidden /> {t('action.call')}
        </a>
      )}
      {golf.email && !wa && !(compact && golf.phone) && (
        <a
          href={`mailto:${golf.email}?subject=${encodeURIComponent(golf.name)}&body=${encodeURIComponent(body)}`}
          onClick={stop}
          className={chip}
          aria-label={`${t('action.email')} ${golf.name}`}
        >
          <Mail className="size-3.5" aria-hidden /> {t('action.email')}
        </a>
      )}
      {wa && (
        <a href={`https://wa.me/${wa}?text=${encodeURIComponent(body)}`} target="_blank" rel="noopener noreferrer" onClick={stop} className={chip} aria-label={`WhatsApp ${golf.name}`}>
          <MessageCircle className="size-3.5" aria-hidden /> WhatsApp
        </a>
      )}
    </span>
  );
}

/** Horaires du jour choisi + statut sur le créneau. */
export function SlotStatus({ golf, match, date, hideUnknown = false }: { golf: GolfSummary; match?: GolfMatch; date: string; hideUnknown?: boolean }) {
  const { t, locale } = useI18n();
  const ready = useHoursLib();
  const oh = parseHours(golf.openingHours, golf.lat, golf.lon);
  if (!golf.openingHours || (ready && !oh))
    return hideUnknown ? null : (
      <span className="inline-flex items-center gap-1 text-xs text-muted">
        <CircleHelp className="size-3.5" aria-hidden /> {t('s2.hoursUnknown')}
      </span>
    );
  if (!ready) return <span className="skeleton inline-block h-5 w-32" aria-hidden />;
  const day = intervalsOn(oh, new Date(`${date}T00:00:00`)) ?? [];
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-muted">
      {match?.openInSlot === true && <Badge tone="green">{t('s2.openSlot')}</Badge>}
      {match?.openInSlot === false && <Badge tone="red">{t('s2.closedSlot')}</Badge>}
      <span className="tabular-nums">{day.length ? formatIntervals(day, locale) : t('hours.closedAllDay')}</span>
    </span>
  );
}

/** Prix de la version compacte : règle unique (créneau normal, indicatif gris ou « Prix sur le site »). */
function CompactPrice({ golf, criteria, avail }: { golf: GolfSummary; criteria: Criteria; avail?: Availability }) {
  const { t, locale } = useI18n();
  const { money, convert } = useSettings();
  const shown = resolveDisplayPrice(golf, criteria, avail, convert);
  if (!shown) {
    // Aucun tarif publié : « Prix sur le site » ou contact club (jamais de faux prix ni de « €--.-- »)
    return <NoPriceLabel golf={golf} criteria={criteria} compact />;
  }
  const v = money(shown.amount, shown.currency);
  if (shown.kind === 'community' && shown.community) {
    const dateStr = shortDayMonth(shown.community.playedOn, locale);
    return (
      <span className="ml-auto shrink-0 text-right leading-tight whitespace-nowrap" title={t('paid.cardTitle', { date: dateStr, holes: shown.community.holes })}>
        <span className="text-[15px] font-semibold tracking-tight tabular-nums">{v.text}</span>
        <span className="block text-[9px] font-medium text-muted">{t('paid.cardTag', { date: dateStr })}</span>
      </span>
    );
  }
  if (shown.kind === 'indicative') {
    const sub = shown.clubOutOfPeriod
      ? t('price.clubOutOfPeriod')
      : indicativeMetaLabel(shown.observedFor, shown.fromDate, shown.toDate, locale, t);
    return (
      <span
        className="ml-auto shrink-0 text-right leading-tight whitespace-nowrap text-muted"
        title={t('price.unverifiedSlot')}
      >
        <span className="block text-[13.5px] font-medium tracking-tight tabular-nums">
          {shown.clubOutOfPeriod ? `≈ ${v.text}` : t('price.approxFrom', { p: v.text })}
        </span>
        <span className="mt-0.5 block text-[9.5px] font-normal text-muted">{sub}</span>
      </span>
    );
  }
  const verifiedClub = !shown.live && shown.verified;
  const liveTime = shown.live ? formatCheckedTime(shown.checkedAt, locale) : null;
  const liveFullTitle = liveTime ? t('price.liveCheckedAt', { t: liveTime }) : undefined;
  return (
    <span
      className="ml-auto shrink-0 text-right leading-tight whitespace-nowrap"
      title={shown.live ? liveFullTitle : verifiedClub ? t('price.verifiedClubTitle') : t('price.indicativeForDateTitle')}
    >
      <span className="text-[10px] text-muted">{t('s2.from')} </span>
      <span className="text-[15px] font-semibold tracking-tight tabular-nums">{v.text}</span>
      <span className="text-[10px] text-muted"> {t('s2.perPerson')}</span>
      <span className={cx('mt-0.5 block text-[10px] font-semibold', shown.live || verifiedClub ? 'text-fairway-700 dark:text-fairway-300' : 'text-ink/70 dark:text-white/75')}>
        {shown.live ? (
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-1.5 rounded-full bg-emerald-500" aria-hidden />
            {liveTime ? t('price.liveShortAt', { t: liveTime }) : t('price.liveShort')}
          </span>
        ) : verifiedClub ? (
          <span className="inline-flex items-center gap-0.5">
            <ShieldCheck className="size-2.5" aria-hidden />
            {t('price.verifiedClubShort')}
          </span>
        ) : (
          <span className="inline-block rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[9.5px] leading-none dark:bg-white/10">
            {t('price.officialClubShort')}
          </span>
        )}
      </span>
    </span>
  );
}

/** Statut des parcours grisés : complet (autre créneau possible), pas de réservation en ligne, ou club privé. */
export function StatusBadge({ status, compact = false, extra }: { status: GolfStatus; compact?: boolean; extra?: string }) {
  const { t } = useI18n();
  const conf = {
    full: { Icon: CalendarClock, label: t('status.full'), hint: t('status.fullDetail') },
    noOnline: { Icon: PhoneCall, label: t('status.noOnline'), hint: t('status.noOnlineDetail') },
    members: { Icon: Lock, label: t('status.members'), hint: t('status.membersDetail') },
  } as const;
  if (status !== 'full' && status !== 'noOnline' && status !== 'members') return null;
  const { Icon, label, hint } = conf[status];
  return (
    <span
      title={hint}
      className={cx(
        'inline-flex shrink-0 items-center gap-1 rounded-full bg-[rgba(15,26,36,0.08)] font-semibold whitespace-nowrap tabular-nums text-[rgba(15,26,36,0.75)] dark:bg-white/10 dark:text-white/80',
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
      )}
    >
      <Icon className={compact ? 'size-3' : 'size-3.5'} aria-hidden />
      {extra ? `${label} · ${extra}` : label}
    </span>
  );
}

/** Traduit un code de raison de grisement en libellé court dans la langue active. */
function reasonLabel(code: DimReasonCode, criteria: Criteria, t: ReturnType<typeof useI18n>['t']): string {
  switch (code) {
    case 'wrongHoles':
      return t('s2.reason.wrongHoles', { holes: criteria.holes });
    case 'holesUnknown':
      return t('s2.reason.holesUnknown');
    case 'closedSlot':
      return t('s2.reason.closedSlot');
    case 'lowRating':
      return t('s2.reason.lowRating', { min: criteria.minRating });
    case 'members':
      return t('status.members');
    case 'full':
      return t('s2.reason.full');
    case 'visitorClosed':
      return t('price.visitorClosedShort');
    case 'outsideDated':
      return t('price.noneForDate');
    case 'noOnline':
      return t('status.noOnline');
    case 'noPriceForSlot':
      return t('s2.reason.noPriceForSlot');
    case 'noPrice':
      return t('s2.reason.noPrice');
  }
}

function golfDimReasons(golf: GolfSummary, criteria: Criteria, match: GolfMatch | undefined, avail: Availability | undefined) {
  const dateObj = new Date(`${criteria.date}T12:00:00`);
  return computeDimReasons({
    status: golfStatus(golf, criteria, avail),
    holesFilter: criteria.holes,
    minRating: criteria.minRating,
    match,
    hasDisplayPrice: hasDisplayPrice(golf, criteria, avail),
    hasAnyPrice: hasAnyPrice(golf),
    visitorClosed: Boolean(visitorClosureOn(golf.visitorClosed, dateObj)),
    outsideDated: isOutsideDatedPrices(golf.prices, dateObj),
  });
}

/** Ligne de statut sous le nom : pastille + conseil (« Essayez un autre créneau », « Réservé aux membres »…) */
function StatusLine({ status, extra, compact = false }: { status: GolfStatus; extra?: string[]; compact?: boolean }) {
  const { t } = useI18n();
  const hint = status === 'full' ? t('status.fullHint') : status === 'members' ? t('status.membersHint') : status === 'noOnline' ? t('status.noOnlineHint') : null;
  const note = extra && extra.length > 0 ? extra.join(' · ') : hint;
  if (!note) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <StatusBadge status={status} compact={compact} />
      <span className={cx('truncate text-muted', compact ? 'text-[11px]' : 'text-xs')}>{note}</span>
    </div>
  );
}

/** Explication affichée sur une carte grisée lorsqu'aucun StatusBadge dédié n'est déjà affiché. */
function DimReasonLine({ reasons, compact = false }: { reasons: string[]; compact?: boolean }) {
  if (!reasons.length) return null;
  const [first, ...rest] = reasons;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span
        className={cx(
          'inline-flex shrink-0 items-center gap-1 rounded-full bg-[rgba(15,26,36,0.08)] font-semibold whitespace-nowrap text-[rgba(15,26,36,0.75)] dark:bg-white/10 dark:text-white/80',
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
        )}
      >
        <CircleHelp className={compact ? 'size-3' : 'size-3.5'} aria-hidden />
        {first}
      </span>
      {rest.length > 0 && <span className={cx('truncate text-muted', compact ? 'text-[11px]' : 'text-xs')}>{rest.join(' · ')}</span>}
    </div>
  );
}

const ResultCard = forwardRef<
  HTMLLIElement,
  { golf: GolfSummary; match?: GolfMatch; travel?: TravelInfo; avail?: Availability; isPrimary?: boolean; selected: boolean; compact?: boolean; onHover: (on: boolean) => void; onOpen: () => void; style?: CSSProperties }
>(function ResultCard({ golf, match, travel, avail, isPrimary = true, selected, compact = false, onHover, onOpen, style }, ref) {
  const { t, locale } = useI18n();
  const { criteria } = useSearch();
  const { convert } = useSettings();
  const status = golfStatus(golf, criteria, avail);
  // Sans tarif clair, sans réservation en ligne, complet sur le créneau ou club privé : carte grisée en fin de liste
  const dimmed = !isPrimary || status === 'full' || status === 'members';
  const cardReasons = dimmed ? golfDimReasons(golf, criteria, match, avail).card.map((code) => reasonLabel(code, criteria, t)) : [];
  // Ligne de statut sous la distance : « Pas de résa en ligne » (toujours) ou raison du grisement (tarif absent, trous inconnus, hors filtre…)
  const showStatus = status === 'noOnline';
  const action =
    // Complet : le bouton Réserver reste, pour choisir un autre créneau ou un autre jour sur le moteur du club
    status === 'members' ? null : status === 'noOnline' && (golf.phone || golf.email) ? (
      <ContactClub golf={golf} compact={compact} />
    ) : (
      <BookingButton golf={golf} avail={avail} compact />
    );
  // Complet sur le créneau : pastille « Complet » (+ prochain créneau libre du jour si connu) + prix indicatif quand le club en a un
  const nextSlot = avail?.status === 'full' ? avail.nextSlot : undefined;
  const fullPrice = status === 'full' && resolveDisplayPrice(golf, criteria, avail, convert) != null;
  // Complet / club privé : pastille (cadenas, calendrier) + conseil, une seule fois, en face de la distance
  const priceSlot = (c: boolean) =>
    fullPrice ? (
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        <StatusBadge status={status} compact={c} extra={c && nextSlot ? nextSlot : undefined} />
        {!c && nextSlot && (
          <span className="whitespace-nowrap text-[11px] font-medium text-muted tabular-nums">{t('status.nextSlot', { t: nextSlot })}</span>
        )}
        {c ? <CompactPrice golf={golf} criteria={criteria} avail={avail} /> : <PricePerPerson golf={golf} criteria={criteria} avail={avail} inCard />}
      </span>
    ) : status === 'full' || status === 'members' ? (
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        <StatusBadge status={status} compact={c} />
        <span className={cx('whitespace-nowrap text-muted tabular-nums', c ? 'text-[11px]' : 'text-xs')}>
          {status === 'members' ? t('status.membersHint') : nextSlot ? t('status.nextSlot', { t: nextSlot }) : t('status.fullHint')}
        </span>
      </span>
    ) : c ? (
      <CompactPrice golf={golf} criteria={criteria} avail={avail} />
    ) : (
      <PricePerPerson golf={golf} criteria={criteria} avail={avail} inCard />
    );
  const name = golf.name || t('card.unnamed');
  if (compact) {
    return (
      <li ref={ref} style={style} className="animate-rise">
        <div
          role="link"
          tabIndex={0}
          onClick={onOpen}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen())}
          aria-label={`${name} — ${t('s2.choose')}`}
          className={cx(
            'frost glass-interactive flex cursor-pointer items-center rounded-[18px] px-3 py-2 transition-opacity',
            dimmed && 'opacity-55 grayscale-[70%]',
            selected && 'shadow-[0_0_0_2px_#7fb6e6]',
          )}
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between gap-1.5">
              <h3 className="min-w-0 flex-1 truncate text-[15px] leading-snug">{name}</h3>
              <div className="flex shrink-0 items-center gap-1">
                <FavoriteButton golf={golf} compact />
                {action}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <RatingBadge golf={golf} />
                <p className="truncate text-[11px] text-muted tabular-nums">
                  {[
                    golf.distanceKm !== undefined ? t('card.km', { d: golf.distanceKm.toLocaleString(locale) }) : null,
                    travel?.durationMin != null ? (travel.estimated ? t('card.driveEst', { m: travel.durationMin }) : t('card.drive', { m: travel.durationMin })) : null,
                    golf.holes ? t('card.holes', { n: golf.holes }) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              {priceSlot(true)}
            </div>
            {showStatus ? <StatusLine status={status} extra={cardReasons} compact /> : cardReasons.length > 0 && <DimReasonLine reasons={cardReasons} compact />}
          </div>
        </div>
      </li>
    );
  }
  return (
    <li ref={ref} style={style} className="animate-rise">
      <div
        role="link"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen())}
        onMouseEnter={() => onHover(true)}
        onMouseLeave={() => onHover(false)}
        onFocus={() => onHover(true)}
        aria-label={`${name} — ${t('s2.choose')}`}
        className={cx(
          'frost glass-interactive flex cursor-pointer gap-3 rounded-[22px] px-3.5 py-2.5 transition-opacity',
          dimmed && 'opacity-55 grayscale-[70%]',
          selected && 'shadow-[0_0_0_2px_#7fb6e6,0_12px_32px_rgba(31,70,110,0.18)]',
        )}
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {/* Grand écran : nom complet sur une seule ligne (le bouton Réserver passe sur la ligne du prix) */}
              <h3 className="min-w-0 truncate text-[16px] leading-snug" title={name}>{name}</h3>
              {golf.isDemo && <Badge tone="demo">{t('demo.badge')}</Badge>}
            </div>
            <span className="flex shrink-0 items-center gap-1">
              <FavoriteButton golf={golf} compact />
              <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <RatingBadge golf={golf} />
              <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted tabular-nums">
                {golf.distanceKm !== undefined && (
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <MapPin className="size-3.5" aria-hidden />
                    {t('card.km', { d: golf.distanceKm.toLocaleString(locale) })}
                  </span>
                )}
                {travel?.durationMin != null && (
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <Car className="size-3.5" aria-hidden />
                    {travel.estimated ? t('card.driveEst', { m: travel.durationMin }) : t('card.drive', { m: travel.durationMin })}
                  </span>
                )}
                {golf.holes && <span className="shrink-0">{t('card.holes', { n: golf.holes })}</span>}
              </p>
            </div>
            <span className="ml-auto flex shrink-0 items-center gap-2">
              {priceSlot(false)}
              {action}
            </span>
          </div>
          {showStatus ? <StatusLine status={status} extra={cardReasons} /> : cardReasons.length > 0 && <DimReasonLine reasons={cardReasons} />}
        </div>
      </div>
    </li>
  );
});

/** Golfs disponibles selon les filtres, recalculés à chaque changement. */
export function ResultsList({
  cardRefs,
  compact = false,
  locating = false,
  geoError = false,
}: {
  cardRefs: MutableRefObject<Map<string, HTMLElement>>;
  compact?: boolean;
  locating?: boolean;
  geoError?: boolean;
}) {
  const { t, tp, locale } = useI18n();
  const navigate = useNavigate();
  const { criteria: c, setCriteria, origin, radius, setRadius, viewport, selectedId, setSelectedId, hoverId, setHoverId, sort, setSort } = useSearch();
  const { golfsQ, all, visible: listed, matches, travel, avail, availLoading, availKnown, confirmed, confirmedCount, hiddenFull, refreshing } = useResults();
  // Recherche d'un parcours par son nom (loupe) : parmi tous les golfs du rayon, sans les autres filtres
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const fold = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = fold(query.trim());
  const searching = q.length > 0;
  const visible = searching ? all.filter((g) => fold(g.name ?? '').includes(q)) : listed;
  // Premier golf sans tarif ou sans dispo confirmée : intertitre avant la section grisée
  const firstUnconfirmed = !searching ? visible.findIndex((g) => !confirmed(g)) : -1;
  const unconfirmedCount = firstUnconfirmed >= 0 ? visible.length - confirmedCount : 0;
  // Aucun golf avec tarif + dispo en ligne dans la zone
  const noneOnline = !searching && confirmedCount === 0 && unconfirmedCount > 0;
  // Synthèse exacte des raisons pour lesquelles les parcours de la section « Autres parcours » sont grisés
  const unconfirmedSummary = (() => {
    if (firstUnconfirmed < 0 || unconfirmedCount <= 0) return '';
    const seen = new Set<DimReasonCode>();
    for (const g of visible.slice(firstUnconfirmed)) {
      const a = avail ? (avail[g.id] ?? { status: 'unknown', source: null }) : undefined;
      for (const code of golfDimReasons(g, c, matches.get(g.id), a).section) seen.add(code);
    }
    return [...seen].map((code) => reasonLabel(code, c, t)).join(' · ');
  })();
  const topRef = useRef<HTMLDivElement>(null);
  const err = golfsQ.error as ApiError | null;
  const next = RADII_KM.find((r) => r > radius) as RadiusKm | undefined;

  // Boutons de tri : sur la ligne du titre, à l'ordinateur comme sur mobile (tailles réglées sur la largeur de la ligne)
  const sortGroup = origin && golfsQ.data && !searching && visible.length > 1 && (
    <div role="group" aria-label={t('s2.sortLabel')} className="flex shrink-0 items-center gap-0.5">
      {(
        [
          ['distance', 's2.sortDistance'],
          ['price', 's2.sortPrice'],
          ['rating', 's2.sortRating'],
        ] as [SortKey, 's2.sortDistance' | 's2.sortPrice' | 's2.sortRating'][]
      ).map(([key, labelKey]) => {
        const active = sort === key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            onClick={() => {
              if (active) return;
              haptic();
              setSort(key);
              trackEvent({ type: 'filter_change', meta: { filter: 'sort', value: key } });
            }}
            className={cx(
              'h-7 rounded-full border px-1 text-[11px] font-semibold transition-all active:scale-95 @max-[22.5rem]:text-[10.5px] @min-[26rem]:px-2.5 @min-[26rem]:text-xs',
              active
                ? 'border-fairway-700 bg-fairway-700 text-white shadow-xs dark:border-fairway-300 dark:bg-fairway-300 dark:text-fairway-950'
                : 'border-line bg-white/75 text-muted hover:text-ink dark:bg-white/10',
            )}
          >
            {t(labelKey)}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'} ref={topRef}>
      {(origin || locating) && (
        <div className="@container flex items-center gap-1 @min-[26rem]:gap-2">
          <h2 className={cx('min-w-0 flex-1 leading-tight font-semibold', 'truncate text-[13px] whitespace-nowrap @max-[22.5rem]:text-[12px] @min-[24rem]:text-[15px] @min-[26rem]:text-[16px]')}
            aria-live="polite"
          >
            {!origin ? (
              <span className="inline-flex items-center gap-2 text-muted">
                <Loader2 className="size-4 shrink-0 animate-spin text-fairway-700 dark:text-fairway-300" aria-hidden />
                <span className="truncate">{t('search.locating')}</span>
              </span>
            ) : !golfsQ.data
              ? t('results.loading')
              : searching
                ? tp('s2.searchCount', visible.length, { q: query.trim() })
                : !availKnown
                  ? t('s2.availChecking')
                  : noneOnline
                    ? tp('s2.toConfirmTitle', visible.length)
                    : tp('s2.count', visible.length)}
          </h2>
          {sortGroup}
          {origin && golfsQ.data && all.length > 0 && (
            <div className="flex shrink-0 items-center gap-0.5 @min-[26rem]:gap-1.5">
              <button
                type="button"
                onClick={() => {
                  haptic();
                  setCriteria({ onlyFavorites: !c.onlyFavorites });
                }}
                aria-pressed={!!c.onlyFavorites}
                aria-label={t('s1.favoritesOnly')}
                title={t('s1.favoritesOnly')}
                className={cx(
                  'grid shrink-0 place-items-center rounded-full border shadow-xs transition-transform active:scale-95',
                  'size-7 @min-[26rem]:size-8',
                  c.onlyFavorites
                    ? 'border-rose-500/40 bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
                    : 'border-line bg-white text-muted hover:text-ink dark:bg-white/10',
                )}
              >
                <Heart className={cx('size-4', c.onlyFavorites && 'fill-rose-500 text-rose-500')} aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((o) => !o);
                  setQuery('');
                }}
                className={cx('grid shrink-0 place-items-center rounded-full border border-line bg-white text-ink shadow-xs transition-transform active:scale-95 dark:bg-white/10', 'size-7 @min-[26rem]:size-8', searchOpen && 'bg-fairway-50 border-fairway-600/30')}
                aria-label={t('s2.searchOpen')}
                aria-expanded={searchOpen}
              >
                {searchOpen ? <X className="size-4" aria-hidden /> : <Search className="size-4" aria-hidden />}
              </button>
            </div>
          )}
        </div>
      )}
      {viewport && origin && golfsQ.data && !searching && (
        <p className="text-xs text-muted">{t('s2.inMapArea')}</p>
      )}
      {noneOnline && unconfirmedSummary && (
        <p className="text-xs text-muted">{unconfirmedSummary}</p>
      )}
      {searchOpen && (
        <label className="frost flex h-12 items-center gap-2 rounded-full px-4">
          <Search className="size-4 shrink-0 text-muted" aria-hidden />
          <span className="sr-only">{t('s2.searchOpen')}</span>
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('s2.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-base focus:outline-none"
          />
        </label>
      )}
      {searching && visible.length === 0 && <p className="text-sm text-muted">{t('s2.searchNone', { q: query.trim() })}</p>}
      {origin && golfsQ.data && !searching && (availLoading || hiddenFull.length > 0) && (
        <p className="text-xs text-muted" aria-live="polite">
          {availLoading
            ? t('s2.availChecking')
            : tp('s2.hiddenFull', hiddenFull.length, { names: new Intl.ListFormat(locale, { type: 'conjunction' }).format(hiddenFull) })}
        </p>
      )}

      {!origin && !locating && !geoError && (
        <p className="px-1 py-2 text-sm text-muted" role="status">
          {t('s2.searchPlaceHint')}
        </p>
      )}

      {(locating || (golfsQ.isFetching && !golfsQ.data)) && (
        <ul className="space-y-2" aria-busy="true" aria-label={locating ? t('search.locating') : t('results.loading')}>
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="frost flex gap-3 rounded-[24px] px-3.5 py-3.5">
              <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-3/4" />
                <div className="skeleton h-3 w-1/2" />
                <div className="skeleton h-3 w-2/3" />
              </div>
              <div className="flex flex-col items-end justify-center gap-1.5">
                <div className="skeleton h-5 w-14" />
                <div className="skeleton h-3 w-10" />
              </div>
            </li>
          ))}
        </ul>
      )}
      {err && !golfsQ.data && (
        <Notice tone="error" action={<Button size="sm" onClick={() => golfsQ.refetch()}>{t('results.retry')}</Button>}>
          {t('results.errorBody')}
        </Notice>
      )}
      {golfsQ.data && !searching && visible.length === 0 && (
        <div className="frost flex flex-col items-center rounded-[24px] px-5 py-7 text-center" role="status">
          <Compass className="mb-3 size-8 text-glacier-700 dark:text-glacier-300" aria-hidden />
          <p className="text-lg font-semibold">{c.onlyFavorites ? t('s2.noFavoritesInArea') : t('s2.emptyTitle')}</p>
          {!c.onlyFavorites && <p className="mt-1 text-sm text-muted">{t('s2.emptyBody')}</p>}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {next && (
              <Button variant="primary" onClick={() => setRadius(next)}>
                {t('s2.widen')} ({next} km)
              </Button>
            )}
            <Button
              onClick={() => {
                const d = DEFAULT_CRITERIA();
                const date = c.date ?? d.date;
                setCriteria({ holes: 'any', minRating: 0, onlyFavorites: false, onlineBookingOnly: false, hideUnknown: false, timeFrom: date === d.date ? d.timeFrom : '06:00', timeTo: '21:00', players: c.players, date });
              }}
            >
              {t('s2.relax')}
            </Button>
          </div>
        </div>
      )}
      {/* Rafraîchissement : fine barre animée, anciens résultats conservés (légèrement estompés) */}
      <div className={cx('shimmer-bar h-0.5 rounded-full transition-opacity duration-300', refreshing ? 'opacity-100' : 'opacity-0')} aria-hidden />
      <ul className={cx('space-y-2 transition-opacity duration-300', refreshing && 'opacity-60')} aria-label={t('results.list')} aria-busy={refreshing}>
        {visible.map((g, i) => {
          const m = matches.get(g.id);
          const failsFilter = Boolean(m && (!m.ratingOk || m.holesOk === false || m.openInSlot === false));
          return (
          <Fragment key={g.id}>
          {i === firstUnconfirmed && unconfirmedCount > 0 && !noneOnline && (
            <li className={cx(i > 0 && 'pt-4', 'space-y-0.5')}>
              <h3 className={cx('font-semibold text-muted', compact ? 'text-xs uppercase tracking-wide' : 'text-[13px] uppercase tracking-wide')}>
                {tp('s2.toConfirmTitle', unconfirmedCount)}
              </h3>
              {unconfirmedSummary && <p className={cx('text-muted', compact ? 'text-[11px]' : 'text-xs')}>{unconfirmedSummary}</p>}
            </li>
          )}
          <ResultCard
            ref={(el) => {
              if (el) cardRefs.current.set(g.id, el);
              else cardRefs.current.delete(g.id);
            }}
            style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}
            golf={g}
            match={m}
            travel={travel.get(g.id)}
            avail={avail ? (avail[g.id] ?? { status: 'unknown', source: null }) : undefined}
            isPrimary={searching ? avail?.[g.id]?.status !== 'full' && !failsFilter : confirmed(g)}
            selected={g.id === selectedId || g.id === hoverId}
            compact={compact}
            onHover={(on) => setHoverId(on ? g.id : null)}
            onOpen={() => {
              setSelectedId(g.id);
              navigate(`/golf/${encodeURIComponent(g.id)}`, { viewTransition: true });
            }}
          />
          </Fragment>
          );
        })}
      </ul>
      <footer className="space-y-1 pt-3 pb-2 text-center text-[11px] leading-snug text-muted">
        {all.length > 0 && <p>{t('footer.osm')}</p>}
        <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 font-medium">
          <span>{t('footer.copyright')}</span>
          {!isNative() && (
            <>
              <span aria-hidden>·</span>
              <Link to="/golfs" className="underline-offset-2 hover:text-ink hover:underline">
                {t('s2.quickCities')}
              </Link>
            </>
          )}
        </p>
      </footer>
    </div>
  );
}
