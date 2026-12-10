import { SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n';
import { registerBackHandler } from '../lib/platform';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useSearch } from '../state/search';
import { ClearFilters } from './ClearFilters';
import type { useLocate } from './SearchControls';
import { SearchForm } from './SearchForm';
import { Button, cx, haptic } from './ui';

/**
 * Écran / fenêtre Filtres 100 % statique (aucune poignée à tirer, aucun repli automatique au scroll).
 * - Mobile : plein écran lisible et aéré avec gros bouton vert fixe « Voir les N golfs » en bas.
 * - Ordinateur : fenêtre centrée propre avec bouton de fermeture clair.
 */
export function FiltersModal({
  open,
  onClose,
  resultCount,
  loading = false,
  loc,
}: {
  open: boolean;
  onClose: () => void;
  resultCount: number;
  loading?: boolean;
  loc: ReturnType<typeof useLocate>;
}) {
  const { t, tp } = useI18n();
  const { resolvePendingPlaceRef } = useSearch();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const ref = useRef<HTMLDivElement>(null);

  const handleApply = () => {
    haptic(8);
    void resolvePendingPlaceRef.current?.();
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const unregBack = registerBackHandler(() => {
      onClose();
      return true;
    });
    return () => {
      unregBack();
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const ctaLabel =
    loading || resultCount <= 0
      ? t('home.showResultsZero')
      : tp('home.showResults', resultCount);

  return createPortal(
    <div
      className={cx(
        'fixed inset-0 z-[1700] flex',
        desktop ? 'items-center justify-center bg-black/45 p-6 backdrop-blur-xs' : 'flex-col bg-white dark:bg-[#0d1f18]',
      )}
      role="dialog"
      aria-modal="true"
      aria-label={t('bar.filters')}
      onClick={desktop ? (e) => e.target === e.currentTarget && onClose() : undefined}
    >
      <div
        ref={ref}
        className={cx(
          'flex min-h-0 flex-col bg-white text-ink dark:bg-[#0d1f18]',
          desktop
            ? 'max-h-[88dvh] w-full max-w-lg overflow-hidden rounded-[28px] border border-line shadow-2xl'
            : 'h-full w-full',
        )}
      >
        {/* En-tête fixe */}
        <header
          className={cx(
            'flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3.5',
            !desktop && 'pt-[max(0.85rem,var(--gf-safe-top))]',
          )}
        >
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-full bg-fairway-700/10 text-fairway-700 dark:bg-fairway-300/15 dark:text-fairway-300">
              <SlidersHorizontal className="size-4" aria-hidden />
            </span>
            <h2 className="text-xl font-bold">{t('bar.filters')}</h2>
          </div>
          <div className="flex items-center gap-2">
            <ClearFilters />
            <button
              type="button"
              onClick={() => {
                haptic();
                onClose();
              }}
              aria-label={t('common.close')}
              className="grid size-11 place-items-center rounded-full bg-black/[0.05] text-ink hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
        </header>

        {/* Corps scrollable calme et spacieux : marge basse généreuse pour que le dernier contrôle reste 100 % visible */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-10">
          <SearchForm loc={loc} />
        </div>

        {/* Bouton de validation fixe bien visible */}
        <footer
          className={cx(
            'shrink-0 border-t border-line bg-white/95 px-5 py-3.5 dark:bg-[#0d1f18]/95',
            !desktop && 'pb-[max(1rem,var(--gf-safe-bottom))]',
          )}
        >
          <Button
            variant="primary"
            className="h-12 w-full rounded-2xl text-base font-semibold"
            onClick={handleApply}
          >
            {ctaLabel}
          </Button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
