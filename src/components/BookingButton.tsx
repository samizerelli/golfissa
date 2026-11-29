import { useQuery } from '@tanstack/react-query';
import { Check, ExternalLink, Flag, Globe, Mail, MessageCircle, Minus, Phone, Plus, Search, Ticket } from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Availability, GolfSummary } from '../../shared/types';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { bookingChoices, prefilledBookingUrl, type BookingChoice } from '../lib/booking';
import { cheaperLater } from '../lib/criteria';
import { internationalDigits as whatsappNumber, telHref } from '../lib/links';
import { useSearch } from '../state/search';
import { useSettings } from '../lib/settings';
import { Badge, buttonClass, cx, Dialog, haptic, Notice } from './ui';

const pad = (n: number) => String(n).padStart(2, '0');
const toDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTime = (d: Date) => `${pad(d.getHours())}:${pad(Math.floor(d.getMinutes() / 15) * 15)}`;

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
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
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

/** Proposé uniquement APRÈS que l'utilisateur a cliqué sur une option de réservation. */
export function AfterBookingPrompt({
  golf,
  onClose,
  onBack,
}: {
  golf: GolfSummary;
  onClose: () => void;
  onBack?: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <div className="space-y-4 py-2 text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-full bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950">
        <Check className="size-6" aria-hidden />
      </span>
      <div className="space-y-1">
        <p className="text-lg font-semibold">{t('book.afterTitle')}</p>
        <p className="text-sm text-muted">{t('book.afterBody')}</p>
      </div>
      <button
        type="button"
        onClick={() => {
          haptic();
          onClose();
          navigate(`/inviter/${encodeURIComponent(golf.id)}`, { viewTransition: true });
        }}
        className={cx(buttonClass('primary'), 'h-13 w-full text-base')}
      >
        <Flag className="size-4" aria-hidden /> {t('detail.invite')}
      </button>
      {onBack && (
        <button type="button" onClick={onBack} className="text-sm font-medium text-link hover:underline">
          {t('book.backOptions')}
        </button>
      )}
    </div>
  );
}

/**
 * Bouton « Réserver » présent sur chaque golf.
 * L'invitation des amis est proposée juste après la réservation (et non avant).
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
  const { playAt, criteria } = useSearch();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(() => toDate(playAt));
  const [time, setTime] = useState(() => toTime(playAt));
  const [players, setPlayers] = useState(criteria.players);
  const [compareOpen, setCompareOpen] = useState(false);
  const [afterBook, setAfterBook] = useState(false);
  const [directAfterOpen, setDirectAfterOpen] = useState(false);

  const detail = useQuery({ queryKey: ['golf', golf.id], queryFn: () => api.golf(golf.id), enabled: open, staleTime: 10 * 60_000 });
  const email = detail.data?.email ?? null;
  const phone = golf.phone ?? detail.data?.phone ?? null;
  const wa = whatsappNumber(phone);

  const niceDate = new Date(`${date}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const holesLabel = criteria.holes === '9' ? t('filters.holes9') : criteria.holes === '18' ? t('filters.holes18') : null;
  const golfLabel = holesLabel ? `${golf.name} (${holesLabel})` : golf.name;
  const subject = t('book.subject', { date: niceDate, time });
  const body = t('book.body', { players, date: niceDate, time, golf: golfLabel });
  const nothing = !golf.bookingUrl && !golf.website && !email && !phone;

  const btnCls = compact
    ? 'inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-fairway-700 px-3 text-xs font-semibold text-white whitespace-nowrap shadow-[0_3px_10px_rgba(31,93,74,0.22)] transition-transform active:scale-95 hover:bg-fairway-600 dark:bg-fairway-300 dark:text-fairway-950'
    : cx(buttonClass('primary', size), fullWidth && 'h-13 w-full text-base');

  const choices = bookingChoices(golf, criteria, avail);
  if (choices.length > 1) {
    return (
      <>
        <button
          type="button"
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            haptic();
            setAfterBook(false);
            setCompareOpen(true);
          }}
          className={btnCls}
          aria-haspopup="dialog"
        >
          <Ticket className={compact ? 'size-3.5' : 'size-4'} aria-hidden />
          {t('action.book')}
        </button>
        <Dialog
          open={compareOpen}
          onClose={() => {
            setCompareOpen(false);
            setAfterBook(false);
          }}
          title={golf.name || t('card.unnamed')}
        >
          {afterBook ? (
            <AfterBookingPrompt
              golf={golf}
              onClose={() => {
                setCompareOpen(false);
                setAfterBook(false);
              }}
              onBack={() => setAfterBook(false)}
            />
          ) : (
            <CompareList choices={choices} phone={golf.phone} onBooked={() => setAfterBook(true)} />
          )}
        </Dialog>
      </>
    );
  }

  if (golf.bookingUrl) {
    const link = prefilledBookingUrl(golf.bookingUrl, { date: criteria.date, timeFrom: criteria.timeFrom, timeTo: criteria.timeTo, players: criteria.players });
    const when = new Date(`${criteria.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
    return (
      <>
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            haptic();
            setDirectAfterOpen(true);
          }}
          className={btnCls}
          title={link.filled.date ? t('book.prefilledFor', { date: when, n: criteria.players }) : t('book.onlineHint')}
        >
          <Ticket className={compact ? 'size-3.5' : 'size-4'} aria-hidden />
          {t('action.book')}
          <ExternalLink className={compact ? 'size-3 opacity-70' : 'size-3.5 opacity-60'} aria-hidden />
        </a>
        <Dialog open={directAfterOpen} onClose={() => setDirectAfterOpen(false)} title={golf.name || t('card.unnamed')}>
          <AfterBookingPrompt golf={golf} onClose={() => setDirectAfterOpen(false)} />
        </Dialog>
      </>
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
          setAfterBook(false);
          setOpen(true);
        }}
        className={btnCls}
        aria-haspopup="dialog"
      >
        <Ticket className={compact ? 'size-3.5' : 'size-4'} aria-hidden />
        {t('action.book')}
      </button>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
          setAfterBook(false);
        }}
        title={golf.name || t('card.unnamed')}
      >
        {afterBook ? (
          <AfterBookingPrompt
            golf={golf}
            onClose={() => {
              setOpen(false);
              setAfterBook(false);
            }}
            onBack={() => setAfterBook(false)}
          />
        ) : (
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
              {golf.bookingUrl && <Option primary href={golf.bookingUrl} icon={<Ticket className="size-5" aria-hidden />} title={t('book.online')} onSelect={() => setAfterBook(true)} />}
              {golf.website && (
                <Option
                  primary={!golf.bookingUrl}
                  href={golf.pricingUrl ?? golf.website}
                  icon={<Globe className="size-5" aria-hidden />}
                  title={t('cmp.clubShort')}
                  onSelect={() => setAfterBook(true)}
                />
              )}
              {!golf.bookingUrl && golf.name && (
                <Option
                  href={`https://www.google.com/search?q=${encodeURIComponent(`${golf.name} tee times ${date}`)}`}
                  icon={<Search className="size-5" aria-hidden />}
                  title={t('book.search')}
                  onSelect={() => setAfterBook(true)}
                />
              )}
              {email && (
                <Option
                  external={false}
                  href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}
                  icon={<Mail className="size-5" aria-hidden />}
                  title={t('book.email')}
                  onSelect={() => setAfterBook(true)}
                />
              )}
              {wa && (
                <Option href={`https://wa.me/${wa}?text=${encodeURIComponent(body)}`} icon={<MessageCircle className="size-5" aria-hidden />} title="WhatsApp" onSelect={() => setAfterBook(true)} />
              )}
              {phone && <Option external={false} href={telHref(phone)} icon={<Phone className="size-5" aria-hidden />} title={t('action.call')} hint={phone} onSelect={() => setAfterBook(true)} />}
              {detail.isLoading && nothing && <div className="skeleton h-14 w-full rounded-[20px]" aria-hidden />}
              {nothing && !detail.isLoading && !email && (
                <>
                  <Notice>{t('book.none')}</Notice>
                  <Option
                    href={`https://www.google.com/search?q=${encodeURIComponent(`${golf.name} ${t('book.searchTerms')}`)}`}
                    icon={<Search className="size-5" aria-hidden />}
                    title={t('book.search')}
                    onSelect={() => setAfterBook(true)}
                  />
                </>
              )}
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}

/** Comparatif ultra-épuré : date/créneau/joueurs + liste directe des options de réservation. */
function CompareList({ choices, phone, onBooked }: { choices: BookingChoice[]; phone: string | null; onBooked: () => void }) {
  const { t, tp, locale } = useI18n();
  const { money } = useSettings();
  const { criteria } = useSearch();
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

  return (
    <div className="space-y-3 pb-1">
      <p className="text-sm text-muted tabular-nums">
        {day(criteria.date)} · {criteria.timeFrom}–{criteria.timeTo} · {tp('bar.players', criteria.players)}
      </p>
      <ul className="space-y-2">
        {(() => {
          const priced = choices.filter((x) => x.amount != null);
          const unpriced = choices.filter((x) => x.amount == null);
          const main = priced.length > 0 ? priced : choices;
          return (
            <>
              {main.map((c) => {
                const v = c.amount != null ? money(c.amount, c.currency) : null;
                const sub = [c.note, c.basis === 'observed' ? t('s2.indicative') : null].filter(Boolean).join(' · ');
                return (
                  <li key={c.key}>
                    <a
                      href={c.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        haptic();
                        onBooked();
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
                          {c.kind === 'platform' ? c.name : c.kind === 'club_online' ? t('s2.onlineClub') : t('cmp.clubShort')}
                        </span>
                        {(c.cheapest || sub) && (
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            {c.cheapest && <Badge tone="gold">{t('cmp.cheapest')}</Badge>}
                            {sub && <span className="text-xs opacity-80">{sub}</span>}
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {v ? (
                          <span className="text-lg font-semibold tabular-nums">{v.text}</span>
                        ) : (
                          <span className="text-sm font-medium">{t('cmp.seePrice')}</span>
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
                      href={c.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        haptic();
                        onBooked();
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
      {phone && (
        <a href={telHref(phone)} onClick={() => onBooked()} className="flex h-11 items-center justify-center gap-1.5 text-sm font-medium text-link">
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
