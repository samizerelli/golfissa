import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarCheck, ExternalLink, Globe, Mail, MapPin, MessageCircle, Navigation, Pencil, Phone, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { GolfDetail, PriceCategory, PriceRow } from '../../shared/types';
import { hasAppHistory } from '../components/BackLink';
import { AfterBookingPrompt } from '../components/BookingButton';
import { GlassButton, GlassCard } from '../components/glass';
import { FavoriteButton, GolfPhoto, OpenPill, ShareButton } from '../components/GolfBits';
import { RatingLine } from '../components/ResultsList';
import { Badge, Button, buttonClass, cx, Dialog, haptic, Notice } from '../components/ui';
import { useI18n } from '../i18n';
import { api, ApiError } from '../lib/api';
import { bookingChoices } from '../lib/booking';
import { haversineKm } from '../lib/geo';
import { golfName, vtName } from '../lib/golf';
import { directionsUrl, internationalDigits as whatsappNumber, telHref } from '../lib/links';
import { inDateRange, priceMatrix } from '../lib/prices';
import { useSettings } from '../lib/settings';
import { useSearch } from '../state/search';

/** Bloc fusionné : liste directe des options de réservation cliquables avec leurs prix (temps réel si disponible). */
function BookPricesSection({ golf, onBooked }: { golf: GolfDetail; onBooked: () => void }) {
  const { t, tp, locale } = useI18n();
  const { money } = useSettings();
  const { criteria } = useSearch();
  const hasLiveEngine = Boolean(golf.bookingUrl && /\.golfmanager\.com\b/i.test(golf.bookingUrl));
  const liveQ = useQuery({
    queryKey: ['availability', golf.id, criteria.date, criteria.timeFrom, criteria.timeTo, criteria.players],
    queryFn: ({ signal }) => api.availability([golf.id], criteria.date, criteria.timeFrom, criteria.timeTo, criteria.players, signal),
    enabled: hasLiveEngine,
    staleTime: 60_000,
  });
  const liveAvail = liveQ.data?.[golf.id];
  const choices = bookingChoices(golf, criteria, liveAvail);
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

  const wa = whatsappNumber(golf.phone);
  const niceDate = new Date(`${criteria.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const holesLabel = criteria.holes === '9' ? t('filters.holes9') : criteria.holes === '18' ? t('filters.holes18') : null;
  const golfLabel = holesLabel ? `${golf.name} (${holesLabel})` : golf.name;
  const subject = t('book.subject', { date: niceDate, time: criteria.timeFrom });
  const body = t('book.body', { players: criteria.players, date: niceDate, time: criteria.timeFrom, golf: golfLabel });

  return (
    <GlassCard role="region" aria-labelledby="s-book" className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h2 id="s-book" className="text-lg font-semibold">
          {t('action.book')}
        </h2>
        <span className="text-xs text-muted tabular-nums">
          {day(criteria.date)} · {criteria.timeFrom}–{criteria.timeTo} · {tp('bar.players', criteria.players)}
        </span>
      </div>
      {liveAvail?.status === 'available' && (
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-fairway-700 dark:text-fairway-300">
          <CalendarCheck className="size-4" aria-hidden />
          {tp('s2.teeTimesFree', liveAvail.count, { t: liveAvail.first })}
        </p>
      )}

      {choices.length > 0 ? (
        <ul className="space-y-2">
          {(() => {
            const priced = choices.filter((x) => x.amount != null);
            const unpriced = choices.filter((x) => x.amount == null);
            const main = priced.length > 0 ? priced : choices;
            return (
              <>
                {main.map((c, idx) => {
                  const v = c.amount != null ? money(c.amount, c.currency) : null;
                  const sub = c.note ?? '';
                  const highlight = c.cheapest || (idx === 0 && (v != null || main.length === 1));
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
                          'flex min-h-14 items-center justify-between gap-3 rounded-[20px] px-4 py-3 transition-transform active:scale-[0.98]',
                          highlight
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
                  <li className="flex flex-wrap items-center gap-2 pt-1">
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
      ) : (
        <div className="space-y-2">
          {golf.email && (
            <a
              href={`mailto:${golf.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}
              onClick={() => {
                haptic();
                onBooked();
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
                onBooked();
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
                onBooked();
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
              href={`https://www.google.com/search?q=${encodeURIComponent(`${golf.name} ${t('book.searchTerms')}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                haptic();
                onBooked();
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

/** Grille des tarifs du club (affichée uniquement si le club publie plusieurs tarifs : 18 trous, 9 trous, twilight…). */
function ClubRatesCard({ golf }: { golf: GolfDetail }) {
  const { t, locale } = useI18n();
  const { money } = useSettings();
  if (!golf.prices.length) return null;

  const timed = golf.prices.some((p) => p.fromTime || p.toTime || p.fromDate || p.toDate);
  const grid: PriceCategory[] = timed ? ['green_fee_18', 'green_fee_9', 'twilight'] : ['green_fee_18', 'green_fee_9'];
  const present = grid.filter((c) => golf.prices.some((p) => p.category === c));
  const extras = golf.prices.filter((p) => !grid.includes(p.category));

  const catLabel = (c: PriceCategory) =>
    c === 'green_fee_18' ? t('filters.holes18') : c === 'green_fee_9' ? t('filters.holes9') : t(`price.cat.${c}`);
  const seasonLabel = (s: string) => (s === 'low' ? t('price.low') : s === 'high' ? t('price.high') : t('price.allYear'));
  const dayLabel = (d: string) => (d === 'weekday' ? t('price.weekday') : d === 'weekend' ? t('price.weekend') : t('price.all'));
  const windowLabel = (p: { fromTime?: string | null; toTime?: string | null }) =>
    p.fromTime && p.toTime ? `${p.fromTime}–${p.toTime}` : p.fromTime ? t('price.fromTime', { t: p.fromTime }) : p.toTime ? t('price.untilTime', { t: p.toTime }) : null;

  const md = (s: string) => new Date(2000, Number(s.slice(0, 2)) - 1, Number(s.slice(3))).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const groupOf = (p: PriceRow) => (p.fromDate || p.toDate ? `${p.fromDate ?? '01-01'}|${p.toDate ?? '12-31'}` : p.season);
  const groups = [...new Set(golf.prices.filter((p) => grid.includes(p.category)).map(groupOf))].sort();
  const today = new Date();
  const groupTitle = (k: string) => {
    if (!k.includes('|')) return k === 'all' ? null : seasonLabel(k);
    const [a, b] = k.split('|');
    return `${md(a)} – ${md(b)}`;
  };
  const isNow = (k: string) => k.includes('|') && inDateRange({ fromDate: k.split('|')[0], toDate: k.split('|')[1] }, today);

  const currentGroups = timed ? groups.filter(isNow) : [];
  const otherGroups = timed ? groups.filter((g) => !isNow(g)) : [];
  const primaryGroups = timed ? (currentGroups.length ? currentGroups : groups) : [];
  const headerPeriod = primaryGroups.length === 1 ? groupTitle(primaryGroups[0]) : null;

  const renderGroupRows = (s: string, showHeader: boolean) => {
    const title = groupTitle(s);
    const rows = golf.prices
      .filter((p) => grid.includes(p.category) && groupOf(p) === s)
      .sort((a, b) => (a.fromTime ?? '').localeCompare(b.fromTime ?? ''));
    return (
      <div key={s}>
        {showHeader && title && <p className="mb-1 text-xs font-medium text-muted">{title}</p>}
        <ul className="divide-y divide-line/50">
          {rows.map((p, i) => {
            const v = money(p.amount, p.currency);
            const sub = [windowLabel(p), p.dayType !== 'all' && dayLabel(p.dayType), p.note].filter(Boolean).join(' · ');
            return (
              <li key={i} className="flex items-baseline justify-between gap-3 py-2 first:pt-0.5 last:pb-0.5">
                <div className="min-w-0">
                  <span className="text-[15px] font-medium">{catLabel(p.category)}</span>
                  {sub && <span className="block text-xs text-muted">{sub}</span>}
                </div>
                <span className="shrink-0 text-base font-semibold tabular-nums" title={v.converted ? v.original : undefined}>
                  {v.text}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <GlassCard role="region" aria-labelledby="s-prices" className="space-y-3 p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="s-prices" className="text-lg font-semibold">
          {t('detail.prices')}
        </h2>
        {headerPeriod && <span className="text-xs font-medium text-muted tabular-nums">{headerPeriod}</span>}
      </div>

      {timed ? (
        <>
          <div className="space-y-3">
            {primaryGroups.map((g) => renderGroupRows(g, primaryGroups.length > 1))}
          </div>
          {currentGroups.length > 0 && otherGroups.length > 0 && (
            <details className="pt-1">
              <summary className="cursor-pointer text-sm font-medium text-link">
                {t('price.otherPeriods', { n: otherGroups.length })}
              </summary>
              <div className="mt-3 space-y-3 border-t border-line/50 pt-3">
                {otherGroups.map((g) => renderGroupRows(g, true))}
              </div>
            </details>
          )}
        </>
      ) : (
        <div className="space-y-3">
          {present.map((cat) => {
            const m = priceMatrix(golf.prices, cat);
            return (
              <table key={cat} className="w-full text-sm">
                <caption className="mb-1 text-left text-xs font-medium text-muted">{catLabel(cat)}</caption>
                {m.daily && (
                  <thead>
                    <tr className="border-b border-line/50 text-xs text-muted">
                      <th scope="col" className="py-1 text-left font-normal" />
                      <th scope="col" className="py-1 text-right font-normal">{t('price.weekday')}</th>
                      <th scope="col" className="py-1 text-right font-normal">{t('price.weekend')}</th>
                    </tr>
                  </thead>
                )}
                <tbody className="divide-y divide-line/50">
                  {m.rows.map((r) => (
                    <tr key={r.season}>
                      <th scope="row" className="py-2 text-left text-[15px] font-normal">
                        {seasonLabel(r.season)}
                      </th>
                      {[r.weekday, ...(m.daily ? [r.weekend] : [])].map((p, i) => {
                        const v = p && money(p.amount, p.currency);
                        return (
                          <td key={i} className="py-2 text-right text-base font-semibold tabular-nums" title={v && v.converted ? v.original : undefined}>
                            {v ? v.text : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          })}
        </div>
      )}

      {extras.length > 0 && (
        <ul className="divide-y divide-line/50 border-t border-line/50 pt-2">
          {extras.map((p, i) => {
            const v = money(p.amount, p.currency);
            return (
              <li key={i} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span className="text-muted">
                  {t(`price.cat.${p.category}`)}
                  {p.note && <span className="block text-xs">{p.note}</span>}
                </span>
                <span className="shrink-0 font-semibold tabular-nums" title={v.converted ? v.original : undefined}>
                  {v.text}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </GlassCard>
  );
}

export function GolfPage() {
  const { id = '' } = useParams();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { origin } = useSearch();
  const [afterBookOpen, setAfterBookOpen] = useState(false);
  const q = useQuery({ queryKey: ['golf', id], queryFn: () => api.golf(id), retry: (n, e) => n < 1 && (e as ApiError).status !== 404 });
  const session = useQuery({ queryKey: ['admin-session'], queryFn: api.admin.session, staleTime: 60_000, retry: false });

  const fromApp = hasAppHistory();
  const backLabel = fromApp ? t('nav.back') : t('detail.back');
  const goBack = () => (fromApp ? navigate(-1) : navigate('/'));
  const back = (
    <button type="button" onClick={goBack} className="glass glass-interactive inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold">
      <ArrowLeft className="size-4" aria-hidden /> {backLabel}
    </button>
  );

  if (q.isLoading) {
    return (
      <div className="mx-auto w-full max-w-2xl space-y-3 overflow-y-auto px-3 pt-[max(0.75rem,env(safe-area-inset-top))]" aria-busy="true">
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
    <div className="min-h-0 flex-1 overflow-y-auto">
      <article className="mx-auto w-full max-w-2xl space-y-3.5 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-12 sm:px-4" aria-labelledby="golf-title">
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
              <GlassButton round onClick={goBack} aria-label={backLabel}>
                <ArrowLeft className="size-5" aria-hidden />
              </GlassButton>
              <div className="flex gap-2">
                <ShareButton golf={g} variant="icon" />
                <FavoriteButton golf={g} />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <GlassButton round onClick={goBack} aria-label={backLabel}>
              <ArrowLeft className="size-5" aria-hidden />
            </GlassButton>
            <div className="flex gap-2">
              <ShareButton golf={g} variant="icon" />
              <FavoriteButton golf={g} />
            </div>
          </div>
        )}

        <GlassCard strong className={cx('relative space-y-2 p-4 sm:p-5', hasPhoto && 'mx-1.5 -mt-12 sm:mx-4')}>
          {(g.isDemo || g.holes || g.par) && (
            <div className="flex flex-wrap gap-1.5">
              {g.isDemo && <Badge tone="demo">{t('demo.notice')}</Badge>}
              {g.holes && <Badge>{t('card.holes', { n: g.holes })}</Badge>}
              {g.par && <Badge>{t('card.par', { n: g.par })}</Badge>}
            </div>
          )}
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
        </GlassCard>

        <div className="flex gap-2">
          {g.phone && (
            <a href={telHref(g.phone)} className={cx(buttonClass('secondary', 'sm'), 'h-11 flex-1')}>
              <Phone className="size-4" aria-hidden /> {t('action.call')}
            </a>
          )}
          {g.website && (
            <a href={g.website} target="_blank" rel="noopener noreferrer" className={cx(buttonClass('secondary', 'sm'), 'h-11 flex-1')}>
              <Globe className="size-4" aria-hidden /> {t('action.website')}
            </a>
          )}
          <a
            href={directionsUrl(g.lat, g.lon, g.name)}
            target="_blank"
            rel="noopener noreferrer"
            className={cx(buttonClass('secondary', 'sm'), 'h-11 flex-1')}
          >
            <Navigation className="size-4" aria-hidden /> {t('action.directions')}
          </a>
        </div>

        <BookPricesSection golf={g} onBooked={() => setAfterBookOpen(true)} />

        <ClubRatesCard golf={g} />

        {session.data?.admin && (
          <div className="pt-1">
            <Link to={`/admin/golf/${encodeURIComponent(g.id)}`} className={buttonClass('secondary', 'sm')}>
              <Pencil className="size-4" aria-hidden /> {t('detail.edit')}
            </Link>
          </div>
        )}
      </article>

      <Dialog open={afterBookOpen} onClose={() => setAfterBookOpen(false)} title={name}>
        <AfterBookingPrompt golf={g} onClose={() => setAfterBookOpen(false)} />
      </Dialog>
    </div>
  );
}
