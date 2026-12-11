import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Globe, Mail, MessageCircle, Minus, Phone, Plus, Search, Ticket } from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { realBookingUrl } from '../../shared/engines';
import type { Availability, Currency, GolfSummary } from '../../shared/types';
import { useI18n } from '../i18n';
import { trackEvent } from '../lib/analytics';
import { api, type BookingChannel } from '../lib/api';
import { bookingChoices, choiceNote, prefilledBookingUrl, type BookingChoice } from '../lib/booking';
import { startBookingAttempt } from '../lib/bookingTrack';
import { cheaperLater } from '../lib/criteria';
import { internationalDigits as whatsappNumber, telHref } from '../lib/links';
import { buildChoiceOutboundHref, buildOutboundHref } from '../lib/outbound';
import { formatShortObservedDate } from '../lib/prices';
import { useSearch } from '../state/search';
import { useSettings } from '../lib/settings';
import { Badge, buttonClass, cx, Dialog, haptic } from './ui';

const pad = (n: number) => String(n).padStart(2, '0');
const toDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTime = (d: Date) => `${pad(d.getHours())}:${pad(Math.floor(d.getMinutes() / 15) * 15)}`;

export function choiceChannel(c: BookingChoice): BookingChannel {
  if (c.kind === 'platform') {
    const p = c.key.split('-')[0];
    if (p === 'gora' || p === 'greenfee365' || p === 'leadingcourses' || p === 'golfscape' || p === 'golfnow') return p;
  }
  if (c.kind === 'club_online') return 'club_online';
  return 'website';
}

function Option({
  href,
  icon,
  title,
  hint,
  external = true,
  primary = false,
  onSelect,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  hint?: string;
  external?: boolean;
  primary?: boolean;
  onSelect?: () => void;
}) {
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})}
      onClick={() => {
        haptic();
        onSelect?.();
      }}
      className={
        primary
          ? 'flex min-h-14 items-center gap-3 rounded-[20px] bg-fairway-700 px-4 py-3 text-white shadow-[0_6px_20px_rgba(31,93,74,0.28)] transition-transform active:scale-[0.98] dark:bg-fairway-300 dark:text-fairway-950'
          : 'frost glass-interactive flex min-h-14 items-center gap-3 rounded-[20px] px-4 py-3'
      }
    >
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        {hint && <span className="block text-xs opacity-75">{hint}</span>}
      </span>
      {external && <ExternalLink className="size-4 shrink-0 opacity-60" aria-hidden />}
    </a>
  );
}

/**
 * Bouton « Réserver » présent sur chaque golf.
 * Chaque clic enregistre une tentative (traçabilité) et l'invitation des amis n'est proposée
 * qu'au retour sur GolFissa si le joueur confirme avoir réellement réservé (BookingReturnPrompt).
 */
export function BookingButton({
  golf,
  avail,
  size = 'sm',
  compact = false,
  fullWidth = false,
}: {
  golf: GolfSummary;
  avail?: Availability;
  size?: 'sm' | 'md';
  compact?: boolean;
  fullWidth?: boolean;
}) {
  const { t, locale } = useI18n();
  const { convert } = useSettings();
  const { playAt, criteria } = useSearch();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(() => toDate(playAt));
  const [time, setTime] = useState(() => toTime(playAt));
  const [players, setPlayers] = useState(criteria.players);
  const [compareOpen, setCompareOpen] = useState(false);

  const detail = useQuery({ queryKey: ['golf', golf.id], queryFn: () => api.golf(golf.id), enabled: open, staleTime: 10 * 60_000 });
  const email = detail.data?.email ?? null;
  const phone = golf.phone ?? detail.data?.phone ?? null;
  const wa = whatsappNumber(phone);

  const niceDate = new Date(`${date}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const holesLabel = criteria.holes === '9' ? t('filters.holes9') : criteria.holes === '18' ? t('filters.holes18') : null;
  const golfLabel = holesLabel ? `${golf.name} (${holesLabel})` : golf.name;
  const subject = t('book.subject', { date: niceDate, time });
  const body = t('book.body', { players, date: niceDate, time, golf: golfLabel });
  const bookingHref = realBookingUrl(golf.bookingUrl, golf.website);
  const nothing = !bookingHref && !golf.website && !email && !phone;

  const track = (
    channel: BookingChannel,
    opts?: { playDate?: string; timeFrom?: string; players?: number; estimatedPrice?: number | null; currency?: Currency | null },
  ) => {
    startBookingAttempt({
      golfId: golf.id,
      golfName: golf.name || t('card.unnamed'),
      channel,
      playDate: opts?.playDate ?? criteria.date,
      timeFrom: opts?.timeFrom ?? criteria.timeFrom,
      players: opts?.players ?? criteria.players,
      estimatedPrice: opts?.estimatedPrice ?? null,
      currency: opts?.currency ?? null,
    });
  };

  const btnCls = compact
    ? 'inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-fairway-700 px-3 text-xs font-semibold text-white whitespace-nowrap shadow-[0_3px_10px_rgba(31,93,74,0.22)] transition-transform active:scale-95 hover:bg-fairway-600 dark:bg-fairway-300 dark:text-fairway-950'
    : cx(buttonClass('primary', size), fullWidth && 'h-13 w-full text-base');

  const choices = bookingChoices(golf, criteria, avail, convert);
  if (choices.length > 1) {
    return (
      <>
        <button
          type="button"
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            haptic();
            trackEvent({
              type: 'price_compare_open',
              golfId: golf.id,
              golfName: golf.name || null,
              meta: { choices: choices.length, surface: 'dialog' },
            });
            setCompareOpen(true);
          }}
          className={btnCls}
          aria-haspopup="dialog"
        >
          <Ticket className={compact ? 'size-3.5' : 'size-4'} aria-hidden />
          {t('action.book')}
        </button>
        <Dialog open={compareOpen} onClose={() => setCompareOpen(false)} title={golf.name || t('card.unnamed')}>
          <CompareList
            golfId={golf.id}
            choices={choices}
            avail={avail}
            phone={golf.phone}
            onSelectChoice={(c) => {
              track(choiceChannel(c), { estimatedPrice: c.basis === 'date' ? c.amount : null, currency: c.currency });
              setCompareOpen(false);
            }}
            onCall={() => {
              track('phone');
              setCompareOpen(false);
            }}
          />
        </Dialog>
      </>
    );
  }

  if (bookingHref) {
    const link = prefilledBookingUrl(bookingHref, { date: criteria.date, timeFrom: criteria.timeFrom, timeTo: criteria.timeTo, players: criteria.players });
    const when = new Date(`${criteria.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
    const primaryChoice = choices[0];
    const goHref = buildOutboundHref({
      golfId: golf.id,
      channel: 'club_online',
      date: criteria.date,
      timeFrom: criteria.timeFrom,
      timeTo: criteria.timeTo,
      players: criteria.players,
      displayedPrice: primaryChoice?.basis === 'date' ? primaryChoice.amount : null,
      currency: primaryChoice?.currency ?? null,
    });
    return (
      <a
        href={goHref}
        target="_blank"
        rel="noopener noreferrer nofollow"
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          haptic();
          track('club_online', { estimatedPrice: primaryChoice?.basis === 'date' ? primaryChoice.amount : null, currency: primaryChoice?.currency ?? null });
        }}
        className={btnCls}
        title={link.filled.date ? t('book.prefilledFor', { date: when, n: criteria.players }) : t('book.onlineHint')}
      >
        <Ticket className={compact ? 'size-3.5' : 'size-4'} aria-hidden />
        {t('action.book')}
        <ExternalLink className={compact ? 'size-3 opacity-70' : 'size-3.5 opacity-60'} aria-hidden />
      </a>
    );
  }

  if (!bookingHref && !phone && !email && golf.website) {
    const siteCls = compact
      ? 'inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-card-2 px-2.5 text-xs font-semibold text-link whitespace-nowrap transition-transform active:scale-95 hover:underline'
      : cx(buttonClass('secondary', size), fullWidth && 'h-13 w-full text-base');
    const goSiteHref = buildOutboundHref({
      golfId: golf.id,
      channel: golf.pricingUrl ? 'pricing' : 'website',
      displayedPrice: choices[0]?.basis === 'date' ? choices[0].amount : null,
      currency: choices[0]?.currency ?? null,
    });
    return (
      <a
        href={goSiteHref}
        target="_blank"
        rel="noopener noreferrer nofollow"
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          haptic();
          track('website', { estimatedPrice: choices[0]?.basis === 'date' ? choices[0].amount : null, currency: choices[0]?.currency ?? null });
        }}
        className={siteCls}
      >
        <Globe className={compact ? 'size-3.5' : 'size-4'} aria-hidden />
        {t('action.clubSite')}
        <ExternalLink className={compact ? 'size-3 opacity-70' : 'size-3.5 opacity-60'} aria-hidden />
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          haptic();
          setDate(toDate(playAt));
          setTime(toTime(playAt));
          setPlayers(criteria.players);
          setOpen(true);
        }}
        className={btnCls}
        aria-haspopup="dialog"
      >
        <Ticket className={compact ? 'size-3.5' : 'size-4'} aria-hidden />
        {t('action.book')}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={golf.name || t('card.unnamed')}>
        <div className="space-y-4 pb-1">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col text-sm font-medium">
              {t('search.date')}
              <input type="date" min={toDate(new Date())} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="frost mt-1.5 h-12 rounded-[16px] px-3 text-base text-ink" />
            </label>
            <label className="flex flex-col text-sm font-medium">
              {t('search.time')}
              <input type="time" step={600} value={time} onChange={(e) => e.target.value && setTime(e.target.value)} className="frost mt-1.5 h-12 rounded-[16px] px-3 text-base text-ink" />
            </label>
          </div>
          <div className="flex items-center justify-between">
            <span id="players-label" className="text-sm font-medium">
              {t('book.players')}
            </span>
            <div className="frost flex items-center gap-1 rounded-full p-1" role="group" aria-labelledby="players-label">
              <button type="button" className="grid size-11 place-items-center rounded-full disabled:opacity-40" onClick={() => setPlayers((p) => Math.max(1, p - 1))} disabled={players <= 1} aria-label="−1">
                <Minus className="size-4" aria-hidden />
              </button>
              <output className="w-8 text-center text-lg font-semibold tabular-nums" aria-live="polite">
                {players}
              </output>
              <button type="button" className="grid size-11 place-items-center rounded-full disabled:opacity-40" onClick={() => setPlayers((p) => Math.min(8, p + 1))} disabled={players >= 8} aria-label="+1">
                <Plus className="size-4" aria-hidden />
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {golf.bookingUrl && (
              <Option
                primary
                href={buildOutboundHref({
                  golfId: golf.id,
                  channel: 'club_online',
                  date,
                  timeFrom: time,
                  timeTo: criteria.timeTo,
                  players,
                })}
                icon={<Ticket className="size-5" aria-hidden />}
                title={t('book.online')}
                onSelect={() => {
                  track('club_online', { playDate: date, timeFrom: time, players });
                  setOpen(false);
                }}
              />
            )}
            {golf.website && (
              <Option
                primary={!golf.bookingUrl}
                href={buildOutboundHref({
                  golfId: golf.id,
                  channel: golf.pricingUrl ? 'pricing' : 'website',
                  date,
                  players,
                })}
                icon={<Globe className="size-5" aria-hidden />}
                title={t('cmp.clubShort')}
                onSelect={() => {
                  track('website', { playDate: date, timeFrom: time, players });
                  setOpen(false);
                }}
              />
            )}
            {!golf.bookingUrl && golf.name && (
              <Option
                primary={!golf.website}
                href={buildOutboundHref({
                  golfId: golf.id,
                  channel: 'search',
                  date,
                  players,
                  searchSuffix: `tee times ${date}`,
                })}
                icon={<Search className="size-5" aria-hidden />}
                title={t('book.search')}
                onSelect={() => {
                  track('search', { playDate: date, timeFrom: time, players });
                  setOpen(false);
                }}
              />
            )}
            {email && (
              <Option
                external={false}
                href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}
                icon={<Mail className="size-5" aria-hidden />}
                title={t('book.email')}
                onSelect={() => {
                  track('email', { playDate: date, timeFrom: time, players });
                  setOpen(false);
                }}
              />
            )}
            {wa && (
              <Option
                href={`https://wa.me/${wa}?text=${encodeURIComponent(body)}`}
                icon={<MessageCircle className="size-5" aria-hidden />}
                title="WhatsApp"
                onSelect={() => {
                  track('whatsapp', { playDate: date, timeFrom: time, players });
                  setOpen(false);
                }}
              />
            )}
            {phone && (
              <Option
                external={false}
                href={telHref(phone)}
                icon={<Phone className="size-5" aria-hidden />}
                title={t('action.call')}
                hint={phone}
                onSelect={() => {
                  track('phone', { playDate: date, timeFrom: time, players });
                  setOpen(false);
                }}
              />
            )}
            {detail.isLoading && nothing && <div className="skeleton h-14 w-full rounded-[20px]" aria-hidden />}
          </div>
        </div>
      </Dialog>
    </>
  );
}

/** Comparatif ultra-épuré : date/créneau/joueurs + liste directe des options de réservation. */
function CompareList({
  golfId,
  choices,
  avail,
  phone,
  onSelectChoice,
  onCall,
}: {
  golfId: string;
  choices: BookingChoice[];
  avail?: Availability;
  phone: string | null;
  onSelectChoice: (choice: BookingChoice) => void;
  onCall: () => void;
}) {
  const { t, tp, locale, lang } = useI18n();
  const { money } = useSettings();
  const { criteria } = useSearch();
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

  return (
    <div className="space-y-3 pb-1">
      <div className="space-y-1">
        <p className="text-sm text-muted tabular-nums">
          {day(criteria.date)} · {criteria.timeFrom}–{criteria.timeTo} · {tp('bar.players', criteria.players)}
        </p>
        {avail?.status === 'available' ? (
          <p className="text-xs font-semibold text-fairway-700 dark:text-fairway-300">
            {tp('s2.teeTimesFree', avail.count, { t: avail.firstApprox ? `~${avail.first}` : avail.first })}
          </p>
        ) : (
          <p className="text-xs text-muted">{t('book.liveSlotsHint')}</p>
        )}
      </div>
      <ul className="space-y-2">
        {(() => {
          const priced = choices.filter((x) => x.amount != null);
          const clubUnpriced = choices.filter((x) => x.amount == null && x.kind !== 'platform');
          const unpriced = choices.filter((x) => x.amount == null && x.kind === 'platform');
          const main = priced.length > 0 || clubUnpriced.length > 0 ? [...priced, ...clubUnpriced] : choices;
          return (
            <>
              {main.map((c) => {
                const isDateValid = c.amount != null && c.basis === 'date';
                const isObserved = c.amount != null && c.basis === 'observed';
                const v = c.amount != null ? money(c.amount, c.currency) : null;
                const observedTag = c.clubOutOfPeriod
                  ? t('price.clubOutOfPeriod')
                  : c.observedFor
                    ? t('price.indicativeChecked', { d: formatShortObservedDate(c.observedFor, locale) })
                    : t('price.indicativeTag');
                const sub = choiceNote(c, lang, locale, t);
                return (
                  <li key={c.key}>
                    <a
                      href={buildChoiceOutboundHref(golfId, c, criteria)}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      onClick={() => {
                        haptic();
                        onSelectChoice(c);
                      }}
                      className={cx(
                        'flex min-h-15 items-center justify-between gap-3 rounded-[20px] px-4 py-3 transition-transform active:scale-[0.98]',
                        c.cheapest
                          ? 'bg-fairway-700 text-white shadow-[0_6px_20px_rgba(31,93,74,0.28)] dark:bg-fairway-300 dark:text-fairway-950'
                          : 'frost glass-interactive',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">
                          {c.kind === 'platform' ? c.name : t('cmp.clubShort')}
                        </span>
                        {(c.cheapest || sub) && (
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            {c.cheapest && <Badge tone="gold">{t('cmp.cheapest')}</Badge>}
                            {sub && <span className="text-xs opacity-80">{sub}</span>}
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {isDateValid && v ? (
                          <span className="text-right leading-none">
                            <span className={cx('block text-[11px]', c.cheapest ? 'opacity-80' : 'text-muted')}>{t('s2.from')}</span>
                            <span className="text-lg font-semibold tabular-nums">{v.text}</span>
                          </span>
                        ) : isObserved && v ? (
                          <span className="text-right leading-tight text-muted">
                            <span className="block text-[15px] font-medium whitespace-nowrap tabular-nums">
                              {c.clubOutOfPeriod ? `≈ ${v.text}` : t('price.approxFrom', { p: v.text })}
                            </span>
                            <span className="block text-[10px] font-normal text-muted">{observedTag}</span>
                          </span>
                        ) : (
                          <span
                            className="text-sm font-semibold text-muted"
                            title={t('price.notPublishedByClub')}
                            aria-label={t('price.notPublishedByClub')}
                          >
                            {t('price.onSite')}
                          </span>
                        )}
                        <ExternalLink className="size-4 opacity-70" aria-hidden />
                      </span>
                    </a>
                  </li>
                );
              })}
              {priced.length > 0 && unpriced.length > 0 && (
                <li className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {unpriced.map((c) => (
                    <a
                      key={c.key}
                      href={buildChoiceOutboundHref(golfId, c, criteria)}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      onClick={() => {
                        haptic();
                        onSelectChoice(c);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-card-2 px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
                    >
                      {c.kind === 'platform' ? c.name : t('cmp.clubShort')}
                      <ExternalLink className="size-3 opacity-70" aria-hidden />
                    </a>
                  ))}
                </li>
              )}
            </>
          );
        })()}
      </ul>
      {choices.some((c) => c.key === 'gora') && (
        // Crédit exigé par Rakuten Web Service (source des prix et disponibilités GORA)
        <p className="text-[11px] text-muted">
          Rakuten GORA ·{' '}
          <a href="https://webservice.rakuten.co.jp/" target="_blank" rel="noopener noreferrer" className="underline">
            Supported by Rakuten Developers
          </a>
        </p>
      )}
      {phone && (
        <a href={telHref(phone)} onClick={() => onCall()} className="flex h-11 items-center justify-center gap-1.5 text-sm font-medium text-link">
          <Phone className="size-4" aria-hidden /> {t('action.call')} · {phone}
        </a>
      )}
    </div>
  );
}

/** « Moins cher en fin de journée : 136 € (twilight) » quand la plage choisie est le matin. */
export function CheaperLater({ golf, className }: { golf: GolfSummary; className?: string }) {
  const { t } = useI18n();
  const { money } = useSettings();
  const { criteria } = useSearch();
  const tip = cheaperLater(golf, criteria);
  if (!tip) return null;
  const price = money(tip.amount, tip.currency).text;
  return <p className={cx('text-sm font-medium text-fairway-700 dark:text-fairway-300', className)}>{tip.fromTime ? t('cmp.laterFrom', { p: price, time: tip.fromTime }) : t('cmp.later', { p: price })}</p>;
}
