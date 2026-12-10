import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import { DEFAULT_RADIUS_KM, defaultSlot, useSearch } from '../state/search';
import { cx, haptic } from './ui';

/**
 * Remet tous les filtres à leur valeur de départ (créneau proposé, 18 trous, 2 joueurs, toutes notes,
 * pas de favoris ni de réservation en ligne obligatoire, périmètre par défaut). Le lieu choisi est conservé.
 * Grisé quand aucun filtre n'est modifié.
 */
export function ClearFilters({ size = 'md', className }: { size?: 'sm' | 'md'; className?: string }) {
  const { t } = useI18n();
  const { criteria: c, origin, radius, slotTouched, resetFilters } = useSearch();
  const slot = defaultSlot(new Date(), origin ?? undefined);
  const slotChanged = slotTouched && (c.date !== slot.date || c.timeFrom !== slot.timeFrom || c.timeTo !== slot.timeTo);
  const active =
    c.holes !== '18' ||
    c.minRating !== 0 ||
    c.players !== 2 ||
    !!c.onlyFavorites ||
    !!c.onlineBookingOnly ||
    !!c.twilight ||
    !!c.hideUnknown ||
    radius !== DEFAULT_RADIUS_KM ||
    slotChanged;
  return (
    <button
      type="button"
      disabled={!active}
      onClick={() => {
        haptic();
        resetFilters();
      }}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border border-line font-semibold transition-all active:scale-95 disabled:cursor-default disabled:opacity-40 disabled:active:scale-100',
        size === 'sm' ? 'h-8 px-3 text-xs' : 'h-11 px-3.5 text-sm',
        'bg-white/70 text-ink hover:bg-white/90 dark:bg-white/10',
        className,
      )}
    >
      <X className={size === 'sm' ? 'size-3.5' : 'size-4'} aria-hidden />
      {t('s1.clearFilters')}
    </button>
  );
}
