import { CalendarDays, ChevronDown, ChevronUp, Sunset } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import { useI18n } from '../i18n';
import { minSlotForDate, todayStr, twilightSlot, useSearch, type HolesFilter } from '../state/search';
import { useMediaQuery } from '../lib/useMediaQuery';
import { Stepper, TimeRange } from './SearchForm';
import { cx, haptic, Segmented } from './ui';

/**
 * Filtres de la partie, toujours visibles en haut de la fiche d'un club : date, horaire, trous, joueurs.
 * Chaque changement relance aussitôt la recherche de départs et les prix du club (mêmes filtres que la liste).
 * Sur téléphone : une ligne de résumé qui se déplie ; sur ordinateur : dépliés en haut de page puis repliés
 * automatiquement en 1 ligne collante pendant le défilement (sauf clic manuel).
 */
export function SlotFiltersBar({ scrollRef }: { scrollRef?: RefObject<HTMLDivElement | null> }) {
  const { t, tp, locale } = useI18n();
  const { draft: c, setCriteria, origin } = useSearch();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [open, setOpen] = useState<boolean | null>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const el = scrollRef?.current;
    if (!el || !desktop) return;
    const onScroll = () => {
      const y = el.scrollTop;
      setScrolled((prev) => (prev ? y > 40 : y > 140));
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [scrollRef, desktop]);

  const expanded = open ?? (desktop && !scrolled);
  const day = new Date(`${c.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const holes = c.holes === '9' ? t('filters.holes9') : c.holes === '18' ? t('filters.holes18') : t('s1.holesAny');
  const summary = `${day} · ${c.timeFrom}–${c.timeTo} · ${holes} · ${tp('bar.players', c.players)}`;

  return (
    <section
      aria-label={t('slotBar.title')}
      className="filters-surface sticky top-[max(0.5rem,var(--gf-safe-top))] z-30 rounded-[20px] border shadow-md"
      // Fond opaque sous le dégradé (légèrement transparent) des filtres : le contenu qui défile dessous ne transparaît pas
      style={{ backgroundColor: 'var(--surface)' }}
    >
      <button
        type="button"
        onClick={() => {
          haptic();
          setOpen(!expanded);
        }}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left"
      >
        <CalendarDays className="size-4 shrink-0 text-fairway-700 dark:text-fairway-300" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-semibold tracking-wide text-muted uppercase">{t('slotBar.title')}</span>
          <span className="block text-sm leading-snug font-semibold tabular-nums">{summary}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-link">
          {expanded ? t('common.close') : t('slotBar.change')}
          {expanded ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
        </span>
      </button>

      {expanded && (
        <div className="grid gap-3 border-t border-line px-3.5 pt-3 pb-3.5 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] font-semibold tracking-wide text-muted uppercase">{t('s1.date')}</span>
            <input
              type="date"
              min={todayStr()}
              value={c.date}
              onChange={(e) => e.target.value && setCriteria({ date: e.target.value })}
              className="frost h-11 w-full min-w-0 appearance-none rounded-[14px] px-3 text-left text-base text-ink [&::-webkit-date-and-time-value]:text-left"
            />
          </label>
          <div className="space-y-1">
            <div className="flex items-baseline justify-between text-[11px] font-semibold tracking-wide text-muted uppercase">
              <span>{t('s1.timeRange')}</span>
              <span className="text-sm text-ink tabular-nums normal-case">{`${c.timeFrom} – ${c.timeTo}`}</span>
            </div>
            <TimeRange
              compact
              from={c.timeFrom}
              to={c.timeTo}
              min={minSlotForDate(c.date, origin)}
              onChange={(timeFrom, timeTo) => setCriteria({ timeFrom, timeTo })}
            />
            {(() => {
              const preview = twilightSlot(c.date, origin);
              return (
                <label
                  className={cx(
                    'mt-1.5 flex h-9 cursor-pointer items-center justify-between gap-2 rounded-[12px] border px-3 text-xs font-semibold transition-all select-none',
                    c.twilight
                      ? 'border-fairway-700 bg-fairway-700/10 text-fairway-700 dark:border-fairway-300 dark:bg-fairway-300/15 dark:text-fairway-300'
                      : 'frost text-ink hover:bg-card-2',
                  )}
                >
                  <span className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!!c.twilight}
                      onChange={(e) => {
                        haptic();
                        setCriteria({ twilight: e.target.checked });
                      }}
                      className="size-3.5 cursor-pointer rounded accent-fairway-700 dark:accent-fairway-300"
                    />
                    <Sunset className="size-3.5 shrink-0 text-amber-600 dark:text-gold-400" aria-hidden />
                    <span>{t('filters.twilight')}</span>
                  </span>
                  <span className="font-medium text-muted tabular-nums">{`${preview.timeFrom}–${preview.timeTo}`}</span>
                </label>
              );
            })()}
          </div>
          <div className="space-y-1">
            <span className="block text-[11px] font-semibold tracking-wide text-muted uppercase">{t('s1.holes')}</span>
            <Segmented<HolesFilter>
              label={t('s1.holes')}
              value={c.holes}
              onChange={(h) => setCriteria({ holes: h })}
              options={[
                { value: 'any', label: t('s1.holesAny') },
                { value: '9', label: t('filters.holes9') },
                { value: '18', label: t('filters.holes18') },
              ]}
            />
          </div>
          <div className="space-y-1">
            <span className="block text-[11px] font-semibold tracking-wide text-muted uppercase">{t('s1.players')}</span>
            <Stepper label={t('s1.players')} value={c.players} onChange={(players) => setCriteria({ players })} />
          </div>
        </div>
      )}
    </section>
  );
}
