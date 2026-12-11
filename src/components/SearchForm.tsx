import { Minus, Plus, Sunset } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { RADII_KM, type RadiusKm } from '../../shared/types';
import { useI18n } from '../i18n';
import { minSlotForDate, todayStr, twilightSlot, useSearch, type HolesFilter, type RatingFilter } from '../state/search';
import { LocateError, LocateInline, LocationSearch, useLocate } from './SearchControls';
import { ClearFilters } from './ClearFilters';
import { cx, haptic, Segmented } from './ui';

const toMin = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const MIN = 6 * 60;
const MAX = 21 * 60;
const STEP = 30;

function Field({ label, htmlFor, children, aside }: { label: string; htmlFor?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-[13px] font-semibold tracking-wide text-muted uppercase">
            {label}
          </label>
        ) : (
          <span className="text-[13px] font-semibold tracking-wide text-muted uppercase">{label}</span>
        )}
        {aside}
      </div>
      {children}
    </div>
  );
}

/** Curseur à deux poignées (deux curseurs natifs superposés : clavier et lecteurs d'écran compris). */
export function TimeRange({
  from,
  to,
  min = MIN,
  onChange,
  compact = false,
}: {
  from: string;
  to: string;
  /** Borne inférieure en minutes (pour aujourd'hui : jamais avant l'heure actuelle ; jours futurs : 06:00). */
  min?: number;
  onChange: (from: string, to: string) => void;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const lo = Math.max(MIN, Math.min(MAX - STEP, min));
  const a = Math.max(lo, toMin(from));
  const b = Math.max(a + STEP, toMin(to));
  const span = Math.max(STEP, MAX - lo);
  const pct = (m: number) => Math.max(0, Math.min(100, ((m - lo) / span) * 100));
  const thumb = compact
    ? 'pointer-events-none absolute inset-x-0 top-1/2 h-8 w-full -translate-y-1/2 appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:size-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-fairway-700 [&::-webkit-slider-thumb]:shadow-[0_2px_6px_rgba(0,0,0,0.25)] [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:size-6 [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-fairway-700'
    : 'pointer-events-none absolute inset-x-0 top-1/2 h-11 w-full -translate-y-1/2 appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:size-7 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-fairway-700 [&::-webkit-slider-thumb]:shadow-[0_2px_8px_rgba(0,0,0,0.25)] [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:size-7 [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-fairway-700';
  return (
    <div>
      <div className={compact ? 'relative h-8' : 'relative h-11'}>
        <div className="absolute inset-x-3 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-card-2" aria-hidden>
          <div className="absolute h-full rounded-full bg-gradient-to-r from-glacier-400 to-fairway-500" style={{ left: `${pct(a)}%`, right: `${100 - pct(b)}%` }} />
        </div>
        <input
          type="range"
          min={lo}
          max={MAX}
          step={STEP}
          value={a}
          aria-label={t('s1.timeStart')}
          aria-valuetext={from}
          onChange={(e) => onChange(toHHMM(Math.min(Number(e.target.value), b - STEP)), to)}
          className={thumb}
        />
        <input
          type="range"
          min={lo}
          max={MAX}
          step={STEP}
          value={b}
          aria-label={t('s1.timeEnd')}
          aria-valuetext={to}
          onChange={(e) => onChange(from, toHHMM(Math.max(Number(e.target.value), a + STEP)))}
          className={thumb}
        />
      </div>
      <div className={compact ? 'flex justify-between text-[11px] text-muted tabular-nums' : 'flex justify-between text-xs text-muted tabular-nums'} aria-hidden>
        <span>{toHHMM(lo)}</span>
        <span>21:00</span>
      </div>
    </div>
  );
}

export function Stepper({ value, onChange, min = 1, max = 8, label }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="frost inline-flex items-center gap-1 rounded-full p-1" role="group" aria-label={label}>
      <button type="button" className="grid size-11 place-items-center rounded-full disabled:opacity-40" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={`${label} −1`}>
        <Minus className="size-4" aria-hidden />
      </button>
      <output className="w-10 text-center text-lg font-semibold tabular-nums" aria-live="polite">
        {value >= max ? `${max}+` : value}
      </output>
      <button type="button" className="grid size-11 place-items-center rounded-full disabled:opacity-40" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={`${label} +1`}>
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

let autoLocateTried = false;

/**
 * Localisation automatique à l'ouverture (une seule fois par chargement de page) :
 * - Pendant le splash 6 s (utilisateur connecté ou web), elle démarre aussitôt en arrière-plan pour
 *   que la position et les golfs proches soient déjà prêts à la fin de l'animation.
 * - Elle ne patiente que si l'écran d'inscription/connexion (`intro-defer-geo`) est affiché à un nouvel utilisateur sans compte.
 */
export function useAutoLocate(loc: ReturnType<typeof useLocate>) {
  const { origin } = useSearch();
  useEffect(() => {
    if (origin || autoLocateTried) return;
    const run = () => {
      if (autoLocateTried) return;
      autoLocateTried = true;
      void loc.locate({ auto: true });
    };
    if (!document.documentElement.classList.contains('intro-defer-geo')) {
      run();
      return;
    }
    const obs = new MutationObserver(() => {
      if (!document.documentElement.classList.contains('intro-defer-geo')) {
        obs.disconnect();
        run();
      }
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Filtres de la partie : chaque changement met à jour la liste des golfs disponibles (pas de bouton à valider). */
export function SearchForm({ loc: externalLoc }: { loc?: ReturnType<typeof useLocate> } = {}) {
  const { t } = useI18n();
  const { draft: c, setCriteria, radius, setRadius, origin } = useSearch();
  const ownLoc = useLocate();
  const loc = externalLoc ?? ownLoc;

  useAutoLocate(loc);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => e.preventDefault()}
    >

      <Field
        label={t('s1.location')}
        aside={
          <label className="flex items-center gap-1 text-xs text-muted">
            {t('s1.radius')}
            <select value={radius} onChange={(e) => setRadius(Number(e.target.value) as RadiusKm)} className="h-8 rounded-full bg-transparent px-1 text-sm font-semibold text-ink">
              {RADII_KM.map((r) => (
                <option key={r} value={r}>
                  {r} km
                </option>
              ))}
            </select>
          </label>
        }
      >
        <LocationSearch trailing={<LocateInline loc={loc} />} />
        {loc.busy && !origin && <p className="text-xs text-muted" aria-live="polite">{t('search.locating')}</p>}
        {loc.autoFailed && !origin && (
          <p className="text-xs text-muted" role="status">
            {t('geo.autoFailed')}{' '}
            <button type="button" className="font-semibold text-link underline-offset-2 hover:underline" onClick={() => document.getElementById('place-search')?.focus()}>
              {t('geo.typeCity')}
            </button>
          </p>
        )}
        <LocateError loc={loc} />
      </Field>

      <Field label={t('s1.date')} htmlFor="play-date">
        <input
          id="play-date"
          type="date"
          min={todayStr()}
          value={c.date}
          onChange={(e) => e.target.value && setCriteria({ date: e.target.value })}
          className="frost h-12 w-full min-w-0 appearance-none rounded-[16px] px-4 text-left text-base text-ink [&::-webkit-date-and-time-value]:text-left"
        />
      </Field>

      <Field label={t('s1.timeRange')} aside={<span className="text-sm font-semibold tabular-nums">{`${c.timeFrom} – ${c.timeTo}`}</span>}>
        <TimeRange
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
                'mt-2 flex h-11 cursor-pointer items-center justify-between gap-2.5 rounded-[16px] border px-3.5 text-sm font-semibold transition-all select-none',
                c.twilight
                  ? 'border-fairway-700 bg-fairway-700/10 text-fairway-700 shadow-xs dark:border-fairway-300 dark:bg-fairway-300/15 dark:text-fairway-300'
                  : 'frost text-ink hover:bg-card-2',
              )}
            >
              <span className="inline-flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={!!c.twilight}
                  onChange={(e) => {
                    haptic();
                    setCriteria({ twilight: e.target.checked });
                  }}
                  className="size-4 cursor-pointer rounded accent-fairway-700 dark:accent-fairway-300"
                />
                <Sunset className="size-4 shrink-0 text-amber-600 dark:text-gold-400" aria-hidden />
                <span>{t('filters.twilight')}</span>
              </span>
              <span className="text-xs font-medium text-muted tabular-nums">
                {`${preview.timeFrom}–${preview.timeTo}`}
              </span>
            </label>
          );
        })()}
      </Field>

      <Field label={t('s1.holes')}>
        <Segmented<HolesFilter>
          label={t('s1.holes')}
          value={c.holes}
          onChange={(holes) => setCriteria({ holes })}
          options={[
            { value: 'any', label: t('s1.holesAny') },
            { value: '9', label: t('filters.holes9') },
            { value: '18', label: t('filters.holes18') },
          ]}
        />
      </Field>

      <Field label={t('s1.minRating')}>
        <Segmented<RatingFilter>
          label={t('s1.minRating')}
          value={c.minRating}
          onChange={(minRating) => setCriteria({ minRating })}
          options={[
            { value: 0, label: t('s1.ratingAny') },
            { value: 3.5, label: '★ 3.5+' },
            { value: 4, label: '★ 4+' },
            { value: 4.5, label: '★ 4.5+' },
          ]}
        />
      </Field>

      <div className="flex items-end justify-between gap-2">
        <Field label={t('s1.players')}>
          <Stepper label={t('s1.players')} value={c.players} onChange={(players) => setCriteria({ players })} />
        </Field>
      </div>

      <div className="flex items-center gap-2 pb-1">
      <label
        className={cx(
          'flex h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[16px] border px-3.5 text-sm font-semibold transition-all select-none',
          c.onlineBookingOnly
            ? 'border-fairway-600/40 bg-fairway-50 text-fairway-800 shadow-xs dark:bg-fairway-500/15 dark:text-fairway-200'
            : 'frost text-ink hover:bg-card-2',
        )}
      >
        <input
          type="checkbox"
          checked={!!c.onlineBookingOnly}
          onChange={(e) => {
            haptic();
            setCriteria({ onlineBookingOnly: e.target.checked });
          }}
          className="size-4 cursor-pointer rounded accent-fairway-700 dark:accent-fairway-300"
        />
        <span>{t('s1.onlineBookingOnly')}</span>
      </label>
      <ClearFilters />
      </div>

    </form>
  );
}
