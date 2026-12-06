import { ChevronDown, ChevronUp, Heart, Loader2, Minus, Plus, SlidersHorizontal, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { RADII_KM, type RadiusKm } from '../../shared/types';
import { useI18n } from '../i18n';
import { minSlotForDate, todayStr, useSearch, type HolesFilter, type RatingFilter } from '../state/search';
import { LocateError, LocateInline, LocationSearch, useLocate } from './SearchControls';
import { TimeRange, useAutoLocate } from './SearchForm';
import { ClearFilters } from './ClearFilters';
import { cx, haptic } from './ui';

/**
 * Zone 1 du tiroir mobile : filtres intégrés en direct au-dessus de la liste des parcours.
 * - Ouvert par défaut au lancement (format compact pour voir Carte + Filtres + Liste en même temps).
 * - Se replie automatiquement en barre 1 ligne dès que l'utilisateur fait défiler la liste des golfs,
 *   et se rouvre en 1 clic sur « Filters ▼ ».
 */
export function MobileSearchBar({ scrollTop = 0 }: { scrollTop?: number }) {
  const { t, tp, locale } = useI18n();
  const { draft: c, setCriteria, origin, radius, setRadius } = useSearch();
  const [expanded, setExpanded] = useState(true);
  const lastScroll = useRef(0);
  const loc = useLocate();
  useAutoLocate(loc);

  // Repli automatique quand l'utilisateur scrolle vers le bas dans la liste des parcours
  useEffect(() => {
    if (expanded && scrollTop > 28 && scrollTop > lastScroll.current + 16) {
      setExpanded(false);
    }
    lastScroll.current = scrollTop;
  }, [scrollTop, expanded]);

  const place = !origin ? (loc.busy ? t('search.locating') : t('s2.pickPlace')) : `${origin.label ?? t('bar.myPosition')} · ${radius} km`;
  const dateLabel = new Date(`${c.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const details = [
    dateLabel,
    `${c.timeFrom}–${c.timeTo}`,
    c.holes === '9' ? t('filters.holes9') : c.holes === '18' ? t('filters.holes18') : null,
    c.minRating > 0 ? `★ ${c.minRating}+` : null,
    c.onlyFavorites ? `♥ ${t('s1.favoritesOnly')}` : null,
    c.onlineBookingOnly ? t('s1.onlineBookingOnly') : null,
    tp('bar.players', c.players),
  ].filter(Boolean);

  const toggleExpanded = (next: boolean) => {
    haptic();
    lastScroll.current = scrollTop;
    setExpanded(next);
    if (next && origin?.source === 'gps') void loc.refreshIfMoved();
  };

  if (!expanded) {
    return (
      <div className="filters-surface rounded-[18px] border">
      <button
        type="button"
        onClick={() => toggleExpanded(true)}
        aria-expanded={false}
        aria-label={`${t('bar.edit')} : ${place}, ${details.join(', ')}`}
        className="flex w-full items-center justify-between gap-2 px-3 pt-2 pb-0.5 text-left transition-transform active:scale-[0.99]"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{place}</span>
          <span className="block truncate text-xs text-muted tabular-nums">{details.join(' · ')}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-fairway-700/10 px-2.5 py-1 text-xs font-semibold text-fairway-700 dark:bg-fairway-300/15 dark:text-fairway-300">
          <SlidersHorizontal className="size-3.5" aria-hidden />
          {t('bar.filters')}
          <ChevronDown className="size-3.5" aria-hidden />
        </span>
      </button>
      <FiltersGrip expanded={false} onChange={toggleExpanded} label={t('bar.edit')} />
      </div>
    );
  }

  const holeOptions: { value: HolesFilter; label: string }[] = [
    { value: 'any', label: t('s1.holesAny') },
    { value: '9', label: t('filters.holes9') },
    { value: '18', label: t('filters.holes18') },
  ];

  const ratingOptions: { value: RatingFilter; label: string }[] = [
    { value: 0, label: t('s1.ratingAny') },
    { value: 3.5, label: '★ 3.5+' },
    { value: 4, label: '★ 4+' },
    { value: 4.5, label: '★ 4.5+' },
  ];

  return (
    <section
      aria-label={t('bar.filters')}
      className="filters-surface space-y-2 rounded-[22px] border p-2.5 pb-0"
    >
      {/* En-tête distinct de la zone Filtres + bouton replier */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-fairway-700 uppercase dark:text-fairway-300">
          <SlidersHorizontal className="size-3.5" aria-hidden />
          {t('bar.filters')}
          {loc.busy && <Loader2 className="size-3 animate-spin" aria-hidden />}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => toggleExpanded(false)}
            aria-expanded={true}
            aria-label={t('common.close')}
            className="inline-flex h-7 items-center gap-0.5 rounded-full px-2 text-xs font-medium text-muted hover:bg-card-2 hover:text-ink"
          >
            <ChevronUp className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      {/* Ligne 1 : Lieu + Me localiser + Rayon */}
      <div className="flex items-center gap-1.5">
        <LocationSearch compact className="min-w-0 flex-1" trailing={<LocateInline loc={loc} compact />} />
        <label className="sr-only" htmlFor="mobile-radius">
          {t('s1.radius')}
        </label>
        <select
          id="mobile-radius"
          value={radius}
          onChange={(e) => {
            haptic();
            setRadius(Number(e.target.value) as RadiusKm);
          }}
          className="h-10 shrink-0 rounded-full border border-line bg-white/80 px-2.5 text-xs font-semibold text-ink dark:bg-white/10"
        >
          {RADII_KM.map((r) => (
            <option key={r} value={r}>
              {r} km
            </option>
          ))}
        </select>
      </div>

      {/* Ligne 2 : Date + Joueurs côte à côte */}
      <div className="flex items-center gap-1.5">
        <label className="sr-only" htmlFor="mobile-play-date">
          {t('s1.date')}
        </label>
        <input
          id="mobile-play-date"
          type="date"
          min={todayStr()}
          value={c.date}
          onChange={(e) => e.target.value && setCriteria({ date: e.target.value })}
          className="h-10 min-w-0 flex-1 appearance-none rounded-[14px] border border-line bg-white/80 px-2.5 text-left text-sm font-medium text-ink dark:bg-white/10 [&::-webkit-date-and-time-value]:text-left"
        />
        <div
          className="inline-flex h-10 shrink-0 items-center gap-0.5 rounded-full border border-line bg-white/80 px-1 dark:bg-white/10"
          role="group"
          aria-label={t('s1.players')}
        >
          <button
            type="button"
            onClick={() => {
              haptic();
              setCriteria({ players: Math.max(1, c.players - 1) });
            }}
            disabled={c.players <= 1}
            className="grid size-8 place-items-center rounded-full disabled:opacity-35"
            aria-label={`${t('s1.players')} −1`}
          >
            <Minus className="size-3.5" aria-hidden />
          </button>
          <output className="inline-flex min-w-9 items-center justify-center gap-1 text-sm font-semibold tabular-nums" aria-live="polite">
            <Users className="size-3.5 text-muted" aria-hidden />
            {c.players}
          </output>
          <button
            type="button"
            onClick={() => {
              haptic();
              setCriteria({ players: Math.min(8, c.players + 1) });
            }}
            disabled={c.players >= 8}
            className="grid size-8 place-items-center rounded-full disabled:opacity-35"
            aria-label={`${t('s1.players')} +1`}
          >
            <Plus className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      {/* Ligne 3 : Plage horaire compacte */}
      <div className="px-0.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-muted uppercase">{t('s1.timeRange')}</span>
          <span className="text-xs font-semibold tabular-nums">{`${c.timeFrom} – ${c.timeTo}`}</span>
        </div>
        <TimeRange
          compact
          from={c.timeFrom}
          to={c.timeTo}
          min={minSlotForDate(c.date, origin)}
          onChange={(timeFrom, timeTo) => setCriteria({ timeFrom, timeTo })}
        />
      </div>

      {/* Ligne 4 : Trous (Any / 9 / 18) */}
      <div
        role="radiogroup"
        aria-label={t('s1.holes')}
        className="grid grid-cols-3 gap-1 rounded-full border border-line bg-white/60 p-0.5 dark:bg-white/8"
      >
        {holeOptions.map((o) => {
          const active = o.value === c.holes;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => {
                haptic();
                setCriteria({ holes: o.value });
              }}
              className={cx(
                'h-8 rounded-full text-xs font-semibold transition-all',
                active
                  ? 'bg-fairway-700 text-white shadow-xs dark:bg-fairway-300 dark:text-fairway-950'
                  : 'text-muted hover:text-ink',
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>

      {/* Ligne 5 : Note minimale (Toutes / ★ 3.5+ / ★ 4+ / ★ 4.5+) */}
      <div
        role="radiogroup"
        aria-label={t('s1.minRating')}
        className="grid grid-cols-4 gap-1 rounded-full border border-line bg-white/60 p-0.5 dark:bg-white/8"
      >
        {ratingOptions.map((o) => {
          const active = o.value === c.minRating;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => {
                haptic();
                setCriteria({ minRating: o.value });
              }}
              className={cx(
                'h-8 rounded-full text-xs font-semibold tabular-nums transition-all',
                active
                  ? 'bg-fairway-700 text-white shadow-xs dark:bg-fairway-300 dark:text-fairway-950'
                  : 'text-muted hover:text-ink',
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>

      {/* Ligne 6 : Réservation en ligne uniquement + Parcours favoris */}
      <div className="flex items-center gap-1.5">
        <label
          className={cx(
            'flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-full border px-3 text-xs font-semibold transition-all select-none',
            c.onlineBookingOnly
              ? 'border-fairway-600/40 bg-fairway-50 text-fairway-800 dark:bg-fairway-500/15 dark:text-fairway-200'
              : 'border-line bg-white/70 text-ink hover:bg-white/90 dark:bg-white/10',
          )}
        >
          <input
            type="checkbox"
            checked={!!c.onlineBookingOnly}
            onChange={(e) => {
              haptic();
              setCriteria({ onlineBookingOnly: e.target.checked });
            }}
            className="size-3.5 cursor-pointer rounded accent-fairway-700 dark:accent-fairway-300"
          />
          <span className="truncate">{t('s1.onlineBookingOnly')}</span>
        </label>
        <button
          type="button"
          onClick={() => {
            haptic();
            setCriteria({ onlyFavorites: !c.onlyFavorites });
          }}
          aria-pressed={!!c.onlyFavorites}
          className={cx(
            'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-all active:scale-95',
            c.onlyFavorites
              ? 'border-rose-500/40 bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
              : 'border-line bg-white/70 text-muted hover:text-ink dark:bg-white/10',
          )}
        >
          <Heart className={cx('size-3.5', c.onlyFavorites && 'fill-rose-500 text-rose-500')} aria-hidden />
          {t('s1.favoritesOnly')}
        </button>
      </div>

      <div className="flex justify-end">
        <ClearFilters size="sm" />
      </div>

      <LocateError loc={loc} />
      <FiltersGrip expanded onChange={toggleExpanded} label={t('common.close')} />
    </section>
  );
}

/**
 * Poignée sous les filtres (même trait que celui de la liste) : glisser vers le haut les replie en une ligne,
 * glisser vers le bas les déplie ; un simple toucher alterne.
 */
function FiltersGrip({ expanded, onChange, label }: { expanded: boolean; onChange: (next: boolean) => void; label: string }) {
  const start = useRef<number | null>(null);
  const moved = useRef(false);
  const end = () => {
    start.current = null;
  };
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-label={label}
      onPointerDown={(e) => {
        start.current = e.clientY;
        moved.current = false;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current == null || moved.current) return;
        const dy = e.clientY - start.current;
        if (Math.abs(dy) < 16) return;
        moved.current = true;
        const next = dy > 0;
        if (next !== expanded) onChange(next);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onClick={() => {
        if (moved.current) {
          moved.current = false;
          return;
        }
        onChange(!expanded);
      }}
      className="flex h-6 w-full shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
    >
      <span className="h-[5px] w-10 rounded-full bg-[rgba(15,26,36,0.22)] dark:bg-white/30" aria-hidden />
    </button>
  );
}
