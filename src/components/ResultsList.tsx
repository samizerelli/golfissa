import { CalendarCheck, CalendarClock, Car, ChevronRight, CircleHelp, Compass, Globe, MapPin, MessageCircle, Phone, Search, Star, X } from 'lucide-react';
import { Fragment, forwardRef, useRef, useState, type CSSProperties, type MouseEvent, type MutableRefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { RADII_KM, type Availability, type GolfSummary, type RadiusKm, type TravelInfo } from '../../shared/types';
import { useI18n } from '../i18n';
import type { ApiError } from '../lib/api';
import { bookingChoices, cheaperElsewhere } from '../lib/booking';
import { pricePerPerson, type GolfMatch } from '../lib/criteria';
import { formatIntervals, intervalsOn, parseHours, useHoursLib } from '../lib/hours';
import { telHref, whatsappMobile } from '../lib/links';
import { useSettings } from '../lib/settings';
import { hasOnlineBooking, useResults } from '../lib/useResults';
import { DEFAULT_CRITERIA, useSearch, type Criteria } from '../state/search';
import { BookingButton } from './BookingButton';
import { GolfPhoto } from './GolfBits';
import { vtName } from '../lib/golf';
import { Badge, Button, cx, haptic, Notice, Stars } from './ui';

const QUICK_DESTINATIONS = [
  { label: 'Genève', lat: 46.2044, lon: 6.1432 },
  { label: 'Lausanne', lat: 46.5197, lon: 6.6323 },
  { label: 'Zurich', lat: 47.3769, lon: 8.5417 },
  { label: 'Crans-Montana', lat: 46.3072, lon: 7.4816 },
  { label: 'Évian', lat: 46.4006, lon: 6.59 },
  { label: 'Marbella', lat: 36.5101, lon: -4.8824 },
] as const;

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
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-muted">
      <Stars value={golf.rating.average} size={size} />
      <span className={cx('font-semibold text-ink tabular-nums', size === 'md' && 'text-lg')}>
        {golf.rating.average.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
      </span>
      <span className="text-[11px] text-muted">/ 5</span>
      <span>· {golf.rating.count > 0 ? tp('s2.reviews', golf.rating.count) : (golf.rating.source ?? 'Web')}</span>
    </span>
  );
}

/** Prix par personne pour la date et le créneau choisis (temps réel prioritaire, puis grille club / offres), ou « Tarif à confirmer ». */
/** inCard : version courte pour les cartes de la liste (le bouton Appeler est alors en bas de la carte). */
export function PricePerPerson({ golf, criteria, avail, large = false, inCard = false }: { golf: GolfSummary; criteria: Criteria; avail?: Availability; large?: boolean; inCard?: boolean }) {
  const { t } = useI18n();
  const { money } = useSettings();
  const liveMin = avail?.status === 'available' && avail.minPrice != null ? avail.minPrice : null;
  const p = pricePerPerson(golf, criteria);
  const clubFallback = !liveMin && !p ? bookingChoices(golf, criteria, avail).find((x) => x.amount != null) ?? null : null;
  const primary = liveMin != null ? { amount: liveMin, currency: 'EUR' as const, varies: false, fromTime: null, toTime: null, category: 'green_fee_18' as const } : p;
  // Moins cher ailleurs (plateforme ou réservation en ligne du club), ou seul prix connu
  const alt = cheaperElsewhere(golf, criteria, avail);
  const altLine = alt && alt.amount != null && (
    <span className="block text-[11px] font-semibold text-fairway-700 tabular-nums">
      {t(primary ? 's2.orElsewhere' : 's2.elsewhere', { p: money(alt.amount, alt.currency).text, where: alt.kind === 'platform' ? alt.name : t('s2.onlineClub') })}
    </span>
  );
  if (!primary && clubFallback && clubFallback.amount != null)
    return (
      <span className={cx('text-right', inCard && 'shrink-0')}>
        <span className="text-xs text-muted">{t('s2.from')} </span>
        <span className={cx('font-semibold tracking-tight tabular-nums', large ? 'text-3xl' : 'text-xl')}>{money(clubFallback.amount, clubFallback.currency).text}</span>
        {clubFallback.kind === 'platform' && <span className="block text-[11px] text-muted">{clubFallback.name}</span>}
        <span className="block text-[11px] font-medium text-gold-ink">{t('s2.indicative')}</span>
      </span>
    );
  if (!primary && inCard) return <span className="shrink-0 pt-0.5 text-xs font-medium whitespace-nowrap text-muted">{t('s2.priceToConfirm')}</span>;
  if (!primary)
    return (
      <span className="flex flex-col items-end gap-1 text-right">
        <span className={cx('font-semibold', large ? 'text-lg' : 'text-sm')}>{t('s2.priceToConfirm')}</span>
        {golf.phone && (
          <a href={telHref(golf.phone)} onClick={(e) => e.stopPropagation()} className="inline-flex h-9 items-center gap-1 rounded-full px-2 text-xs font-semibold text-link hover:underline">
            <Phone className="size-3.5" aria-hidden /> {t('action.call')}
          </a>
        )}
      </span>
    );
  const v = money(primary.amount, primary.currency);
  // Tranche horaire du tarif retenu (twilight dès 14:00, départs 08:00–08:50…)
  const window = primary.category === 'twilight' && primary.fromTime ? t('s2.twilightFrom', { t: primary.fromTime }) : primary.fromTime || primary.toTime ? t('s2.window', { a: primary.fromTime ?? '', b: primary.toTime ?? '' }) : null;
  return (
    <span className="text-right">
      {primary.varies && <span className="text-xs text-muted">{t('s2.from')} </span>}
      <span className={cx('font-semibold tracking-tight tabular-nums', large ? 'text-3xl' : 'text-xl')} title={v.converted ? v.original : undefined}>
        {v.text}
      </span>
      <span className="text-xs text-muted"> {t('s2.perPerson')}</span>
      {window && <span className="block text-[11px] text-muted tabular-nums">{window}</span>}
      {altLine}
      <span className="block text-[11px] font-medium text-gold-ink">{t('s2.indicative')}</span>
    </span>
  );
}

/** Départs libres en direct, réservation en ligne disponible, ou « à vérifier » quand le club ne publie rien. */
function AvailabilityLine({ avail, online = false }: { avail?: Availability; online?: boolean }) {
  const { t, tp } = useI18n();
  if (avail?.status === 'available')
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-fairway-700">
        <CalendarCheck className="size-3.5" aria-hidden /> {tp('s2.teeTimesFree', avail.count, { t: avail.first })}
      </span>
    );
  if (online)
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-link">
        <Globe className="size-3.5" aria-hidden /> {t('s2.onlineBooking')}
      </span>
    );
  if (!avail) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-gold-ink">
      <CalendarClock className="size-3.5" aria-hidden /> {t('s2.availUnknown')}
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
  if (!golf.phone) return null;
  const wa = whatsappMobile(golf.phone);
  const date = new Date(`${criteria.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const body = t('book.body', { players: criteria.players, date, time: criteria.timeFrom, golf: golf.name });
  const chip = cx('inline-flex items-center gap-1 rounded-full bg-card-2 px-2.5 text-xs font-semibold text-link', compact ? 'h-7' : 'h-8');
  const stop = (e: MouseEvent) => e.stopPropagation();
  return (
    <span className="flex shrink-0 items-center gap-1">
      <a href={telHref(golf.phone)} onClick={stop} className={chip} aria-label={`${t('action.call')} ${golf.name}`}>
        <Phone className="size-3.5" aria-hidden /> {t('action.call')}
      </a>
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

/** Prix de la version compacte : temps réel prioritaire, puis tarif club ou plateforme, rien d'inventé. */
function CompactPrice({ golf, criteria, avail, hideCall = false }: { golf: GolfSummary; criteria: Criteria; avail?: Availability; hideCall?: boolean }) {
  const { t } = useI18n();
  const { money } = useSettings();
  const liveMin = avail?.status === 'available' && avail.minPrice != null ? avail.minPrice : null;
  const p = pricePerPerson(golf, criteria);
  const firstChoice = liveMin == null && !p ? bookingChoices(golf, criteria, avail).find((x) => x.amount != null) ?? null : null;
  const shown =
    liveMin != null
      ? { amount: liveMin, currency: 'EUR' as const, varies: false }
      : p ?? (firstChoice?.amount != null ? { amount: firstChoice.amount, currency: firstChoice.currency, varies: true } : null);
  if (!shown) {
    return (
      <span className="shrink-0 text-right">
        <span className="block text-xs font-medium whitespace-nowrap text-muted">{t('s2.priceToConfirm')}</span>
        {golf.phone && !hideCall && (
          <a href={telHref(golf.phone)} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-xs font-semibold text-link">
            <Phone className="size-3" aria-hidden /> {t('action.call')}
          </a>
        )}
      </span>
    );
  }
  return (
    <span className="shrink-0 text-right leading-tight">
      <span className="block whitespace-nowrap">
        {shown.varies && <span className="text-[11px] text-muted">{t('s2.from')} </span>}
        <span className="text-[17px] font-semibold tracking-tight tabular-nums">{money(shown.amount, shown.currency).text}</span>
        <span className="text-[11px] text-muted"> {t('s2.perPerson')}</span>
      </span>
      <span className="block text-[11px] font-medium whitespace-nowrap text-gold-ink">{t('s2.indicative')}</span>
    </span>
  );
}

/** Disponibilité ou horaires du jour, sur une seule ligne (version compacte). */
function CompactStatus({ golf, match, avail, online = false, date }: { golf: GolfSummary; match?: GolfMatch; avail?: Availability; online?: boolean; date: string }) {
  const { t, locale } = useI18n();
  const ready = useHoursLib();
  if (avail?.status === 'available') return <AvailabilityLine avail={avail} />;
  if (online && match?.openInSlot !== false) return <span className="truncate text-xs font-semibold text-link">{t('s2.onlineBooking')}</span>;
  if (avail && match?.openInSlot !== false) return <span className="truncate text-xs font-medium text-gold-ink">{t('s2.contactClub')}</span>;
  const oh = parseHours(golf.openingHours, golf.lat, golf.lon);
  if (!golf.openingHours || (ready && !oh)) return <span className="truncate text-xs text-muted">{t('s2.hoursUnknown')}</span>;
  if (!ready) return <span className="skeleton inline-block h-4 w-28" aria-hidden />;
  const day = intervalsOn(oh, new Date(`${date}T00:00:00`)) ?? [];
  const hours = day.length ? formatIntervals(day, locale) : t('hours.closedAllDay');
  if (match?.openInSlot === false) return <span className="truncate text-xs font-semibold text-red-700 dark:text-red-300">{t('s2.closedSlot')}</span>;
  return (
    <span className="truncate text-xs text-muted tabular-nums">
      {match?.openInSlot === true && <span className="font-semibold text-fairway-700 dark:text-fairway-300">{t('s2.openShort')} · </span>}
      {hours}
    </span>
  );
}

const ResultCard = forwardRef<
  HTMLLIElement,
  { golf: GolfSummary; match?: GolfMatch; travel?: TravelInfo; avail?: Availability; dimUnconfirmed?: boolean; selected: boolean; compact?: boolean; onHover: (on: boolean) => void; onOpen: () => void; style?: CSSProperties }
>(function ResultCard({ golf, match, travel, avail, dimUnconfirmed = true, selected, compact = false, onHover, onOpen, style }, ref) {
  // Réservable en ligne (moteur direct ou plateforme) : toujours en pleine couleur avec bouton Réserver
  const online = hasOnlineBooking(golf);
  const liveAvailable = avail?.status === 'available';
  const unconfirmed = !liveAvailable && !online && !!avail;
  const dimmed = unconfirmed && dimUnconfirmed;
  const { t, locale } = useI18n();
  const { money } = useSettings();
  const { criteria } = useSearch();
  const name = golf.name || t('card.unnamed');
  if (compact) {
    const hasPrice = Boolean((avail?.status === 'available' && avail.minPrice != null) || pricePerPerson(golf, criteria));
    const alt = hasPrice ? cheaperElsewhere(golf, criteria, avail) : null;
    return (
      <li ref={ref} style={style} className="animate-rise">
        <div
          role="link"
          tabIndex={0}
          onClick={onOpen}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen())}
          aria-label={`${name} — ${t('s2.choose')}`}
          className={cx('frost glass-interactive flex cursor-pointer items-center gap-2.5 rounded-[18px] p-2', dimmed && 'opacity-70', selected && 'shadow-[0_0_0_2px_#7fb6e6]')}
        >
          <GolfPhoto src={golf.photo} alt="" seed={golf.id} className={cx('h-[64px] w-[52px] shrink-0 rounded-[12px]', dimmed && 'grayscale')} style={{ viewTransitionName: vtName(golf.id) }} />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <RatingBadge golf={golf} />
                  <h3 className="truncate text-[15px] leading-snug">{name}</h3>
                </div>
                <p className="truncate text-xs text-muted tabular-nums">
                  {[
                    golf.distanceKm !== undefined ? t('card.km', { d: golf.distanceKm.toLocaleString(locale) }) : null,
                    travel?.durationMin != null ? (travel.estimated ? t('card.driveEst', { m: travel.durationMin }) : t('card.drive', { m: travel.durationMin })) : null,
                    golf.holes ? t('card.holes', { n: golf.holes }) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <CompactPrice golf={golf} criteria={criteria} avail={avail} hideCall={Boolean(liveAvailable || online || golf.website || unconfirmed)} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0">
                <CompactStatus golf={golf} match={match} avail={avail} online={online} date={criteria.date} />
              </span>
              {liveAvailable || online || golf.website ? (
                <span className="flex shrink-0 items-center gap-1.5">
                  {alt?.amount != null && (
                    <span className="text-[11px] font-semibold text-fairway-700 tabular-nums">
                      {t('s2.orElsewhere', { p: money(alt.amount, alt.currency).text, where: alt.kind === 'platform' ? alt.name : t('s2.onlineClub') })}
                    </span>
                  )}
                  <BookingButton golf={golf} avail={avail} compact />
                </span>
              ) : golf.phone ? (
                <ContactClub golf={golf} compact />
              ) : null}
            </div>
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
          'frost glass-interactive flex cursor-pointer gap-3 rounded-[24px] p-2.5 pr-3',
          dimmed && 'opacity-70',
          selected && 'shadow-[0_0_0_2px_#7fb6e6,0_12px_32px_rgba(31,70,110,0.18)]',
        )}
      >
        <GolfPhoto src={golf.photo} alt="" seed={golf.id} className={cx('h-[92px] w-[84px] shrink-0 rounded-[18px]', dimmed && 'grayscale')} style={{ viewTransitionName: vtName(golf.id) }} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <RatingBadge golf={golf} />
              <h3 className="text-[16px] leading-snug [overflow-wrap:anywhere]">{name}</h3>
            </div>
            <PricePerPerson golf={golf} criteria={criteria} avail={avail} inCard />
          </div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted tabular-nums">
            {golf.distanceKm !== undefined && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5" aria-hidden />
                {t('card.km', { d: golf.distanceKm.toLocaleString(locale) })}
              </span>
            )}
            {travel?.durationMin != null && (
              <span className="inline-flex items-center gap-1">
                <Car className="size-3.5" aria-hidden />
                {travel.estimated ? t('card.driveEst', { m: travel.durationMin }) : t('card.drive', { m: travel.durationMin })}
              </span>
            )}
            {golf.holes && <span>{t('card.holes', { n: golf.holes })}</span>}
            {golf.isDemo && <Badge tone="demo">{t('demo.badge')}</Badge>}
          </p>
          {/* Note et disponibilité : affichées uniquement quand une info existe (pas de bruit sur les cartes) */}
          {(golf.rating || avail || online) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <RatingLine golf={golf} hideEmpty />
              <AvailabilityLine avail={avail} online={online} />
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <SlotStatus golf={golf} match={match} date={criteria.date} hideUnknown />
            <span className="ml-auto flex shrink-0 items-center gap-1">
              {liveAvailable || online || golf.website ? (
                <BookingButton golf={golf} avail={avail} compact />
              ) : (
                unconfirmed && <ContactClub golf={golf} />
              )}
              {!liveAvailable && !online && !unconfirmed && golf.phone && !pricePerPerson(golf, criteria) && (
                <a
                  href={telHref(golf.phone)}
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-card-2 px-2.5 text-xs font-semibold text-link"
                  aria-label={`${t('action.call')} ${name}`}
                >
                  <Phone className="size-3.5" aria-hidden /> {t('action.call')}
                </a>
              )}
              <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
            </span>
          </div>
        </div>
      </div>
    </li>
  );
});

/** Golfs disponibles selon les filtres, recalculés à chaque changement. */
export function ResultsList({ cardRefs, compact = false }: { cardRefs: MutableRefObject<Map<string, HTMLElement>>; compact?: boolean }) {
  const { t, tp, locale } = useI18n();
  const navigate = useNavigate();
  const { criteria: c, setCriteria, origin, setOrigin, radius, setRadius, selectedId, setSelectedId, hoverId, setHoverId } = useSearch();
  const { golfsQ, all, visible: listed, matches, travel, avail, availLoading, availKnown, confirmed, confirmedCount, hiddenFull, refreshing } = useResults();
  // Recherche d'un parcours par son nom (loupe) : parmi tous les golfs du rayon, sans les autres filtres
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const fold = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = fold(query.trim());
  const searching = q.length > 0;
  const visible = searching ? all.filter((g) => fold(g.name ?? '').includes(q)) : listed;
  // Premier golf sans réservation en ligne : un intertitre sépare les clubs réservables en ligne de ceux à contacter directement
  const firstUnconfirmed = availKnown && !searching ? visible.findIndex((g) => !confirmed(g)) : -1;
  const unconfirmedCount = firstUnconfirmed >= 0 ? visible.length - confirmedCount : 0;
  // Aucun départ vérifiable en ligne mais des golfs à contacter : ne pas laisser croire qu'ils sont complets
  const noneOnline = availKnown && !searching && confirmedCount === 0 && unconfirmedCount > 0;
  const topRef = useRef<HTMLDivElement>(null);
  const err = golfsQ.error as ApiError | null;
  const next = RADII_KM.find((r) => r > radius) as RadiusKm | undefined;

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'} ref={topRef}>
      <div className="flex items-center gap-2">
        <h2 className={cx('min-w-0 flex-1 font-semibold', compact ? 'text-[15px]' : 'text-[17px]')} aria-live="polite">
          {!origin
            ? t('s2.pickPlace')
            : !golfsQ.data
              ? t('results.loading')
              : searching
                ? tp('s2.searchCount', visible.length, { q: query.trim() })
                : !availKnown
                  ? t('s2.availChecking')
                  : noneOnline
                    ? tp('s2.count', visible.length)
                    : tp('s2.count', confirmedCount)}
        </h2>
        {origin && golfsQ.data && all.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setSearchOpen((o) => !o);
              setQuery('');
            }}
            className={cx('grid size-10 shrink-0 place-items-center rounded-full border border-line bg-white text-ink shadow-xs transition-transform active:scale-95', searchOpen && 'bg-fairway-50 border-fairway-600/30')}
            aria-label={t('s2.searchOpen')}
            aria-expanded={searchOpen}
          >
            {searchOpen ? <X className="size-4" aria-hidden /> : <Search className="size-4" aria-hidden />}
          </button>
        )}
      </div>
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
      {/* Zone non encore connectée en temps réel : message d'info neutre (jamais d'erreur rouge trompeuse) */}
      {noneOnline && (
        <p className="flex items-start gap-2 rounded-[18px] border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs font-medium text-amber-900" role="status">
          <Globe className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
          <span>{t('s2.noOnlineBody')}</span>
        </p>
      )}
      {!origin && (
        <div className="space-y-3">
          {!compact && <p className="text-sm text-muted">{t('s2.welcomePitch')}</p>}
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-muted uppercase">{t('s2.quickCities')}</p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_DESTINATIONS.map((d) => (
                <button
                  key={d.label}
                  type="button"
                  onClick={() => {
                    haptic();
                    setOrigin({ lat: d.lat, lon: d.lon, label: d.label, source: 'search' });
                  }}
                  className="frost glass-interactive inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium text-ink"
                >
                  <MapPin className="size-3.5 text-fairway-700 dark:text-fairway-300" aria-hidden />
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {origin && golfsQ.data && !searching && (!compact || availLoading || hiddenFull.length > 0) && (
        <p className="text-xs text-muted" aria-live="polite">
          {availLoading
            ? t('s2.availChecking')
            : hiddenFull.length > 0
              ? tp('s2.hiddenFull', hiddenFull.length, { names: new Intl.ListFormat(locale, { type: 'conjunction' }).format(hiddenFull) })
              : t('s2.availRule')}
        </p>
      )}

      {golfsQ.isFetching && !golfsQ.data && (
        <ul className="space-y-2" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="frost flex gap-3 rounded-[24px] p-2.5">
              <div className="skeleton h-[92px] w-[84px] rounded-[18px]" />
              <div className="flex-1 space-y-2 pt-1">
                <div className="skeleton h-4 w-3/4" />
                <div className="skeleton h-3 w-1/2" />
                <div className="skeleton h-3 w-2/3" />
              </div>
            </li>
          ))}
          <p className="text-center text-xs text-muted">{t('results.loadingSlow')}</p>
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
          <p className="text-lg font-semibold">{t('s2.emptyTitle')}</p>
          <p className="mt-1 text-sm text-muted">{t('s2.emptyBody')}</p>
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
                setCriteria({ holes: 'any', minRating: 0, hideUnknown: false, timeFrom: date === d.date ? d.timeFrom : '06:00', timeTo: '21:00', players: c.players, date });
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
        {visible.map((g, i) => (
          <Fragment key={g.id}>
          {i === firstUnconfirmed && !noneOnline && (
            <li className={cx('space-y-0.5', i > 0 && 'pt-3')}>
              <h3 className={cx('font-semibold text-gold-ink', compact ? 'text-sm' : 'text-[15px]')}>{tp('s2.toConfirmTitle', unconfirmedCount)}</h3>
              <p className="text-xs text-muted">{tp('s2.toConfirmBody', c.players)}</p>
            </li>
          )}
          <ResultCard
            ref={(el) => {
              if (el) cardRefs.current.set(g.id, el);
              else cardRefs.current.delete(g.id);
            }}
            style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}
            golf={g}
            match={matches.get(g.id)}
            travel={travel.get(g.id)}
            avail={avail ? (avail[g.id] ?? { status: 'unknown', source: null }) : undefined}
            dimUnconfirmed={!noneOnline}
            selected={g.id === selectedId || g.id === hoverId}
            compact={compact}
            onHover={(on) => setHoverId(on ? g.id : null)}
            onOpen={() => {
              setSelectedId(g.id);
              navigate(`/golf/${encodeURIComponent(g.id)}`, { viewTransition: true });
            }}
          />
          </Fragment>
        ))}
      </ul>
      <footer className="space-y-1 pt-3 pb-2 text-center text-[11px] leading-snug text-muted">
        {all.length > 0 && <p>{t('footer.osm')}</p>}
        <p className="font-medium">{t('footer.copyright')}</p>
      </footer>
    </div>
  );
}
