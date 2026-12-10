import { useQuery } from '@tanstack/react-query';
import { LineChart, UserCheck } from 'lucide-react';
import { cx } from '../../components/ui';
import { api, type AdminStatsQueryFilters, type SeriesMetric, type StatsPeriod, type StatsPlatform } from '../../lib/api';

const nf = (n: number) => n.toLocaleString('fr-FR');
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)} %` : '—');

/**
 * Bloc « Nouveaux et fidèles » du rapport Fréquentation : arrivée de nouveaux visiteurs, visiteurs qui reviennent,
 * nombre de visites par appareil et part des nouveaux déjà revenus. Les deux chiffres principaux ouvrent leur courbe.
 */
export function Loyalty({
  days,
  platform,
  filters,
  trend,
  onTrend,
}: {
  days: StatsPeriod;
  platform: StatsPlatform;
  filters?: AdminStatsQueryFilters;
  trend: SeriesMetric | null;
  onTrend: (m: SeriesMetric) => void;
}) {
  const q = useQuery({
    queryKey: ['admin-loyalty', days, platform, filters],
    queryFn: () => api.admin.loyalty(days, platform, filters),
    staleTime: 15_000,
  });
  const d = q.data;

  return (
    <section className="glass glass-rounded space-y-3 p-5" aria-label="Nouveaux et fidèles">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <UserCheck className="size-4 text-muted" aria-hidden /> Nouveaux et fidèles
      </h2>
      {q.isLoading ? (
        <div className="skeleton h-20 w-full rounded-[12px]" aria-hidden />
      ) : q.error || !d ? (
        <p className="text-sm text-muted">Impossible de charger ce bloc.</p>
      ) : !d.active ? (
        <p className="text-sm text-muted">Aucun visiteur sur cette période.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['newVisitors', 'Nouveaux', d.newCount, `${pct(d.newCount, d.active)} des visiteurs`],
                ['returningVisitors', 'Revenus', d.returningCount, d.allTime ? 'choisissez une période' : `${pct(d.returningCount, d.active)} des visiteurs`],
              ] as const
            ).map(([metric, label, value, sub]) => (
              <button
                key={metric}
                type="button"
                onClick={() => onTrend(metric)}
                aria-pressed={trend === metric}
                className={cx(
                  'frost min-w-0 rounded-[12px] px-2.5 py-1.5 text-left transition-all hover:shadow-md',
                  trend === metric && 'ring-2 ring-fairway-700 dark:ring-fairway-300',
                )}
              >
                <span className="flex items-center justify-between gap-1 text-[9.5px] font-semibold tracking-wide text-muted uppercase">
                  {label}
                  <LineChart className={cx('size-3 shrink-0', trend === metric ? 'text-fairway-700 dark:text-fairway-300' : 'opacity-50')} aria-hidden />
                </span>
                <span className="block text-lg leading-tight font-bold tabular-nums">{nf(value)}</span>
                <span className="block truncate text-[10.5px] leading-tight text-muted">{sub}</span>
              </button>
            ))}
            <div className="frost min-w-0 rounded-[12px] px-2.5 py-1.5">
              <span className="block text-[9.5px] font-semibold tracking-wide text-muted uppercase">Taux de retour</span>
              <span className="block text-lg leading-tight font-bold tabular-nums">{pct(d.newReturned, d.newCount)}</span>
              <span className="block truncate text-[10.5px] leading-tight text-muted" title="Part des nouveaux visiteurs de la période déjà revenus au moins une fois">
                {nf(d.newReturned)} nouveaux déjà revenus
              </span>
            </div>
          </div>

          {/* Répartition nouveaux / revenus */}
          <div className="flex h-2 overflow-hidden rounded-full bg-card-2" role="img" aria-label={`Nouveaux ${pct(d.newCount, d.active)}, revenus ${pct(d.returningCount, d.active)}`}>
            <div className="h-full bg-fairway-700 dark:bg-fairway-300" style={{ width: `${(d.newCount / d.active) * 100}%` }} />
            <div className="h-full bg-gold-500/70" style={{ width: `${(d.returningCount / d.active) * 100}%` }} />
          </div>

          {/* Fidélité : nombre total de visites des visiteurs de la période */}
          <ul className="space-y-1">
            {d.visits.map((v) => (
              <li key={v.label} className="grid grid-cols-[7.5rem_minmax(0,1fr)_5.5rem] items-center gap-2 text-xs">
                <span className="text-muted">{v.label}</span>
                <span className="h-1.5 overflow-hidden rounded-full bg-card-2">
                  <span className="block h-full rounded-full bg-fairway-700 dark:bg-fairway-300" style={{ width: `${Math.max((v.count / d.active) * 100, v.count ? 2 : 0)}%` }} />
                </span>
                <span className="text-right tabular-nums">
                  <strong>{nf(v.count)}</strong> <span className="text-muted">({pct(v.count, d.active)})</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
