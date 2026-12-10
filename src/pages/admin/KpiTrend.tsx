import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '../../components/ui';
import { DailyBars } from './DailyBars';
import { api, type AdminStatsQueryFilters, type SeriesMetric, type SeriesRange, type StatsPeriod, type StatsPlatform } from '../../lib/api';

/** Titres des cartes du rapport Fréquentation, repris tels quels au-dessus du graphique */
export const TREND_TITLES: Record<SeriesMetric, string> = {
  iosInstalls: 'Installations app iPhone',
  androidInstalls: 'Installations app Android',
  webVisitors: 'Visiteurs uniques Web',
  accounts: 'Comptes créés',
  sessions: 'Sessions',
  events: 'Actions des visiteurs',
  searches: 'Recherches golfs',
  golfClicks: 'Clics sur les clubs',
  outboundClicks: 'Clics sortants valides (/go/)',
  bookings: 'Réservations déclarées',
  newVisitors: 'Nouveaux visiteurs',
  returningVisitors: 'Visiteurs revenus',
};

const RANGES: { value: SeriesRange; label: string }[] = [
  { value: '1', label: '24 h' },
  { value: '7', label: '7 j' },
  { value: '30', label: '1 mois' },
  { value: '90', label: '3 mois' },
  { value: '180', label: '6 mois' },
  { value: '365', label: '1 an' },
  { value: 'all', label: 'Tout' },
];

const nf = (n: number) => n.toLocaleString('fr-FR');
const dayLabel = (d: string, long = false) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', long ? { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short' });

/** Graduations « rondes » de l'axe vertical (0 compris) */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(Math.round(v));
  if (ticks[ticks.length - 1] < max) ticks.push(Math.round(ticks[ticks.length - 1] + step));
  return ticks;
}

/**
 * Évolution d'un chiffre du rapport, façon cours de bourse : courbe jour par jour, choix de la période,
 * variation sur la période et valeur exacte au survol (ligne verticale + infobulle).
 */
export function KpiTrend({
  metric,
  days,
  platform,
  filters,
  onClose,
}: {
  metric: SeriesMetric;
  days: StatsPeriod;
  platform: StatsPlatform;
  filters?: AdminStatsQueryFilters;
  onClose: () => void;
}) {
  const [range, setRange] = useState<SeriesRange>(days);
  useEffect(() => {
    setRange(days);
  }, [days]);
  const q = useQuery({
    queryKey: ['admin-series', metric, range, platform, filters],
    queryFn: () => api.admin.series(metric, range, platform, filters),
    staleTime: 60_000,
  });
  const points = useMemo(() => q.data?.points ?? [], [q.data]);
  const cumulative = q.data?.kind === 'cumulative';
  const twoSeries = metric === 'bookings' || metric === 'outboundClicks';

  // Largeur réelle du conteneur (pas d'étirement du texte)
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(280, Math.round(el.getBoundingClientRect().width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [hover, setHover] = useState<number | null>(null);

  const H = 150;
  const pad = { top: 10, right: 12, bottom: 22, left: 44 };
  const innerW = width - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const max = Math.max(1, ...points.map((p) => Math.max(p.value, p.value2 ?? 0)));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const x = (i: number) => pad.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / top) * innerH;
  const line = (get: (p: (typeof points)[number]) => number) => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(get(p)).toFixed(1)}`).join(' ');
  const mainPath = line((p) => p.value);
  const areaPath = points.length ? `${mainPath} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z` : '';

  // En-tête : valeur actuelle et variation (cumulé) ou total et moyenne par jour (quotidien)
  const first = q.data?.base ?? 0;
  const last = points[points.length - 1]?.value ?? 0;
  const total = points.reduce((s, p) => s + p.value, 0);
  const total2 = points.reduce((s, p) => s + (p.value2 ?? 0), 0);
  const total3 = points.reduce((s, p) => s + (p.value3 ?? 0), 0);
  const delta = last - first;
  const deltaPct = first ? Math.round((delta / first) * 1000) / 10 : null;

  const xLabels = points.length ? [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])] : [];
  const onMove = (clientX: number, rect: DOMRect) => {
    if (!points.length) return;
    const rel = clientX - rect.left - pad.left;
    const i = Math.round((rel / Math.max(1, innerW)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const hp = hover != null ? points[hover] : null;

  return (
    <section className="glass glass-rounded space-y-2.5 p-4" aria-label={`Évolution : ${TREND_TITLES[metric]}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">Évolution · {TREND_TITLES[metric]}</p>
          {cumulative ? (
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5">
              <span className="text-2xl font-bold tabular-nums">{nf(last)}</span>
              <span className={cx('text-xs font-semibold tabular-nums', delta > 0 ? 'text-fairway-700 dark:text-fairway-300' : 'text-muted')}>
                {delta >= 0 ? '+' : ''}
                {nf(delta)}
                {deltaPct != null ? ` (${delta >= 0 ? '+' : ''}${deltaPct.toLocaleString('fr-FR')} %)` : ''} sur la période
              </span>
            </p>
          ) : (
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5">
              <span className="text-2xl font-bold tabular-nums">{nf(total)}</span>
              <span className="text-xs text-muted tabular-nums">
                {metric === 'bookings'
                  ? `déclarées sur ${nf(total2)} tentatives · `
                  : metric === 'outboundClicks'
                    ? `valides sur ${nf(total2)} bruts · ${nf(total3)} golfeurs uniques · `
                    : 'sur la période · '}
                {points.length ? `${(Math.round((total / points.length) * 10) / 10).toLocaleString('fr-FR')} par jour en moyenne` : ''}
              </span>
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <div className="frost inline-flex rounded-full p-0.5" role="radiogroup" aria-label="Période du graphique">
            {RANGES.map((r) => (
              <button
                key={r.value}
                type="button"
                role="radio"
                aria-checked={range === r.value}
                onClick={() => setRange(r.value)}
                className={cx(
                  'h-7 rounded-full px-2.5 text-xs font-semibold tabular-nums transition-all',
                  range === r.value ? 'bg-fairway-700 text-white shadow-xs dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink',
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer le graphique" className="frost grid size-8 place-items-center rounded-full text-muted hover:text-ink">
            <X className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      {twoSeries && (
        <div className="flex gap-4 text-xs text-muted" aria-hidden>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-5 rounded bg-fairway-700 dark:bg-fairway-300" /> {metric === 'outboundClicks' ? 'Clics valides' : 'Déclarées'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-5 border-t-2 border-dashed border-current" /> {metric === 'outboundClicks' ? 'Clics bruts' : 'Tentatives'}
          </span>
        </div>
      )}

      <div ref={boxRef}>
        {q.isLoading ? (
          <div className="skeleton h-[206px] w-full rounded-[16px]" aria-hidden />
        ) : q.error ? (
          <p className="text-sm text-muted">Impossible de charger l’évolution.</p>
        ) : (
          <>
            <DailyBars points={points} cumulative={cumulative} base={q.data?.base} width={width} padLeft={pad.left} padRight={pad.right} hover={hover} onHover={setHover} label={TREND_TITLES[metric]} />
            <div className="relative">
              <svg
              width={width}
              height={H}
              role="img"
              aria-label={`${TREND_TITLES[metric]}, ${points.length} jours`}
              className="block touch-none text-fairway-700 select-none dark:text-fairway-300"
              onMouseMove={(e) => onMove(e.clientX, e.currentTarget.getBoundingClientRect())}
              onMouseLeave={() => setHover(null)}
              onTouchMove={(e) => onMove(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())}
              onTouchEnd={() => setHover(null)}
            >
              <defs>
                <linearGradient id={`trend-fill-${metric}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>
              {/* Grille et axe vertical, discrets */}
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
                  <text x={pad.left - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)" className="tabular-nums">
                    {nf(t)}
                  </text>
                </g>
              ))}
              {xLabels.map((i) => (
                <text
                  key={i}
                  x={x(i)}
                  y={H - 6}
                  textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
                  fontSize="11"
                  fill="var(--muted)"
                >
                  {dayLabel(points[i].day)}
                </text>
              ))}
              {points.length > 0 && (
                <>
                  <path d={areaPath} fill={`url(#trend-fill-${metric})`} />
                  {twoSeries && <path d={line((p) => p.value2 ?? 0)} fill="none" stroke="var(--muted)" strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" />}
                  <path d={mainPath} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                </>
              )}
              {hp && hover != null && (
                <g>
                  <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={y(0)} stroke="var(--muted)" strokeWidth={1} strokeDasharray="3 3" />
                  <circle cx={x(hover)} cy={y(hp.value)} r={5} fill="currentColor" stroke="var(--card-solid)" strokeWidth={2} />
                </g>
              )}
            </svg>
            {hp && hover != null && (
              <div
                className="pointer-events-none absolute top-1 rounded-xl border border-line bg-[var(--card-solid)] px-3 py-2 text-xs shadow-md"
                style={{ left: Math.min(Math.max(x(hover) - 80, 0), width - 170), width: 170 }}
                role="status"
              >
                <p className="text-muted">{dayLabel(hp.day, true)}</p>
                <p className="text-sm font-semibold tabular-nums">
                  {nf(hp.value)}
                  {metric === 'bookings'
                    ? ` déclarée${hp.value > 1 ? 's' : ''} / ${nf(hp.value2 ?? 0)} tentative${(hp.value2 ?? 0) > 1 ? 's' : ''}`
                    : metric === 'outboundClicks'
                      ? ` valide${hp.value > 1 ? 's' : ''} / ${nf(hp.value2 ?? 0)} brut${(hp.value2 ?? 0) > 1 ? 's' : ''} · ${nf(hp.value3 ?? 0)} golfeur${(hp.value3 ?? 0) > 1 ? 's' : ''}`
                      : cumulative
                        ? ' au total'
                        : ' ce jour-là'}
                </p>
              </div>
            )}
            </div>
          </>
        )}
      </div>
      <p className="text-xs text-muted">
        {cumulative
          ? 'Total atteint chaque jour depuis le lancement. Passez la souris (ou le doigt) sur la courbe pour voir un jour précis.'
          : `Valeur de chaque jour${platform !== 'all' ? ' (filtre appareil appliqué)' : ''}. Passez la souris (ou le doigt) sur la courbe pour voir un jour précis.`}{' '}
        Vos appareils ne sont pas comptés.
      </p>
    </section>
  );
}
