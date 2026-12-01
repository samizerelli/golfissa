import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ArrowLeft, CalendarCheck, CalendarClock, ExternalLink, Lock, Globe, Mail, MapPin, MessageCircle, Navigation, Pencil, Phone, Search } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Currency, GolfDetail } from '../../shared/types';
import { hasAppHistory } from '../components/BackLink';
import { choiceChannel } from '../components/BookingButton';
import { GlassButton, GlassCard } from '../components/glass';
import { FavoriteButton, GolfPhoto, OpenPill, ShareButton } from '../components/GolfBits';
import { RatingLine, StatusBadge } from '../components/ResultsList';
import { Badge, Button, buttonClass, cx, haptic, Notice } from '../components/ui';
import { useI18n } from '../i18n';
import { api, ApiError, type BookingChannel } from '../lib/api';
import { trackEvent } from '../lib/analytics';
import { bookingChoices } from '../lib/booking';
import { startBookingAttempt } from '../lib/bookingTrack';
import { haversineKm } from '../lib/geo';
import { golfName, vtName } from '../lib/golf';
import { directionsUrl, internationalDigits as whatsappNumber, telHref } from '../lib/links';
import { useSettings } from '../lib/settings';
import { useSearch } from '../state/search';

/** Raccourcit les mentions de relevé de prix : « [précision ·] Tarif indicatif · relevé le JJ/MM/AAAA » */
function shortNote(note: string, t: (k: 'price.observed', v: { d: string }) => string): string {
  const m = note.match(/relevé le (\d{2}\/\d{2}\/\d{4})/);
  if (!m) return note;
  const head = note.split(' — ')[0].trim();
  const extra = head && !head.startsWith('Prix') ? `${head} · ` : '';
  return `${extra}${t('price.observed', { d: m[1] })}`;
}

/** Bloc fusionné : liste directe des options de réservation cliquables avec leurs prix (temps réel si disponible). */
function BookPricesSection({ golf }: { golf: GolfDetail }) {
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
          <a href={golf.accessSource} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-link">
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
        <span className="text-xs text-muted tabular-nums">
          {day(criteria.date)} · {criteria.timeFrom}–{criteria.timeTo} · {tp('bar.players', criteria.players)}
        </span>
      </div>
      {liveAvail?.status === 'full' && (
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted">
          <CalendarClock className="size-4" aria-hidden />
          {t('status.fullDetail')}
        </p>
      )}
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
                {main.map((c) => {
                  const v = c.amount != null ? money(c.amount, c.currency) : null;
                  const sub = c.note ?? '';
                  return (
                    <li key={c.key}>
                      <a
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          haptic();
                          track(choiceChannel(c), c.amount, c.currency);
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
                              {c.kind === 'platform' ? c.name : c.kind === 'club_online' ? t('s2.onlineClub') : t('cmp.clubShort')}
                            </span>
                            {c.cheapest && (
                              <span className="rounded-full bg-fairway-700 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-fairway-300 dark:text-fairway-950">
                                {t('cmp.cheapest')}
                              </span>
                            )}
                          </span>
                          {sub && <span className="mt-0.5 block text-xs leading-snug text-muted">{shortNote(sub, t)}</span>}
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {v ? (
                            <span className="text-right leading-none">
                              <span className="block text-[11px] text-muted">{t('s2.from')}</span>
                              <span className={cx('text-xl font-semibold tabular-nums', c.cheapest && 'text-fairway-700 dark:text-fairway-300')}>{v.text}</span>
                            </span>
                          ) : (
                            <span className="text-sm font-medium">{t('cmp.seePrice')}</span>
                          )}
                          <ExternalLink className="size-4 text-muted" aria-hidden />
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
                          track(choiceChannel(c), c.amount, c.currency);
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
              href={`https://www.google.com/search?q=${encodeURIComponent(`${golf.name} ${t('book.searchTerms')}`)}`}
              target="_blank"
              rel="noopener noreferrer"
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

export function GolfPage() {
  const { id = '' } = useParams();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { origin } = useSearch();
  const q = useQuery({ queryKey: ['golf', id], queryFn: () => api.golf(id), retry: (n, e) => n < 1 && (e as ApiError).status !== 404 });
  const session = useQuery({ queryKey: ['admin-session'], queryFn: api.admin.session, staleTime: 60_000, retry: false });

  useEffect(() => {
    if (!q.data) return;
    trackEvent({ type: 'golf_view', golfId: q.data.id, golfName: q.data.name || null });
  }, [q.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
          {(g.isDemo || g.holes || g.par || g.access === 'members') && (
            <div className="flex flex-wrap gap-1.5">
              {g.access === 'members' && <StatusBadge status="members" />}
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
                href={g.website}
                target="_blank"
                rel="noopener noreferrer"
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

        {session.data?.admin && (
          <div className="pt-1">
            <Link to={`/admin/golf/${encodeURIComponent(g.id)}`} className={buttonClass('secondary', 'sm')}>
              <Pencil className="size-4" aria-hidden /> {t('detail.edit')}
            </Link>
          </div>
        )}
      </article>
    </div>
  );
}
