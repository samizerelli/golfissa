import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, cx, Notice } from '../../components/ui';
import { api, type AdminFunnelPoint, type SeriesRange } from '../../lib/api';

const RANGES: { value: SeriesRange; label: string }[] = [
  { value: '1', label: '24 h' },
  { value: '7', label: '7 j' },
  { value: '30', label: '30 j' },
  { value: '90', label: '90 j' },
  { value: '180', label: '6 mois' },
  { value: '365', label: '1 an' },
  { value: 'all', label: 'Tout' },
];

type Mode = 'count' | 'pct';

interface MetricDef {
  id: 'knownGolfs' | 'contactable' | 'bookableOrPriced' | 'withPrice' | 'bookingLink' | 'live' | 'reliablePct';
  label: string;
  shortLabel: string;
  color: string;
  /** Visible par défaut en mode Nombres (Golfs connus est 10× plus grand et reste activable en 1 clic) */
  defaultCount: boolean;
  /** Visible par défaut en mode Pourcentages (%) */
  defaultPct: boolean;
  /** Uniquement disponible en mode Pourcentages (%) */
  pctOnly?: boolean;
  /** Uniquement disponible en mode Nombres */
  countOnly?: boolean;
  countValue: (p: AdminFunnelPoint) => number | null;
  pctValue: (p: AdminFunnelPoint) => number | null;
}

const METRICS: MetricDef[] = [
  {
    id: 'knownGolfs',
    label: 'Golfs connus',
    shortLabel: 'Connus',
    color: '#64748b',
    defaultCount: false,
    defaultPct: false,
    countOnly: true,
    countValue: (p) => p.knownGolfs,
    pctValue: () => 100,
  },
  {
    id: 'contactable',
    label: 'Joignables',
    shortLabel: 'Joignables',
    color: '#0284c7',
    defaultCount: true,
    defaultPct: true,
    countValue: (p) => p.contactable,
    pctValue: (p) => (p.knownGolfs > 0 ? Math.round((p.contactable / p.knownGolfs) * 1000) / 10 : null),
  },
  {
    id: 'bookableOrPriced',
    label: 'Réservables ou avec tarif',
    shortLabel: 'Réserv./tarif',
    color: '#7c3aed',
    defaultCount: true,
    defaultPct: true,
    countValue: (p) => p.bookableOrPriced,
    pctValue: (p) => (p.knownGolfs > 0 ? Math.round((p.bookableOrPriced / p.knownGolfs) * 1000) / 10 : null),
  },
  {
    id: 'withPrice',
    label: 'Avec tarif',
    shortLabel: 'Avec tarif',
    color: '#d97706',
    defaultCount: true,
    defaultPct: true,
    countValue: (p) => p.withPrice,
    pctValue: (p) => (p.knownGolfs > 0 ? Math.round((p.withPrice / p.knownGolfs) * 1000) / 10 : null),
  },
  {
    id: 'bookingLink',
    label: 'Réservables en ligne',
    shortLabel: 'En ligne',
    color: '#0d9488',
    defaultCount: true,
    defaultPct: true,
    countValue: (p) => p.bookingLink,
    pctValue: (p) => (p.knownGolfs > 0 ? Math.round((p.bookingLink / p.knownGolfs) * 1000) / 10 : null),
  },
  {
    id: 'live',
    label: 'Tarif en direct (🟢)',
    shortLabel: 'En direct',
    color: '#16a34a',
    defaultCount: true,
    defaultPct: true,
    countValue: (p) => p.live,
    pctValue: (p) => (p.knownGolfs > 0 ? Math.round((p.live / p.knownGolfs) * 1000) / 10 : null),
  },
  {
    id: 'reliablePct',
    label: 'Part prix fiables (🟢+⚪ ÷ prix affichés)',
    shortLabel: '% prix fiables',
    color: '#1f5d4a',
    defaultCount: false,
    defaultPct: true,
    pctOnly: true,
    countValue: (p) => p.reliableCount,
    pctValue: (p) => p.reliablePct,
  },
];

const nf = (n: number) => n.toLocaleString('fr-FR');
const fmtPct = (v: number) => `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;

function niceTicks(max: number, isPct: boolean): number[] {
  if (isPct) {
    if (max <= 20) return [0, 5, 10, 15, 20];
    if (max <= 50) return [0, 10, 20, 30, 40, 50];
    return [0, 25, 50, 75, 100];
  }
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(Math.round(v));
  if (ticks[ticks.length - 1] < max) ticks.push(Math.round(ticks[ticks.length - 1] + step));
  return ticks;
}

function fmtPointTime(iso: string, is24h: boolean, long = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (long) {
    return d.toLocaleString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  if (is24h) {
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

/**
 * Onglet « Évolution » dans Rapports › « Les golfs et les tarifs » :
 * - Suit les photos horodatées réelles de l'entonnoir (aucun historique inventé avant la première photo) ;
 * - Filtres de période (24 h, 7 j, 30 j, 90 j, 6 mois, 1 an, Tout) et filtre région (identique au tableau) ;
 * - Un seul axe vertical, bouton Nombres / Pourcentages (%), infobulle au survol et légende interactive.
 */
export function FunnelEvolution({ tableRegions }: { tableRegions: string[] }) {
  const qc = useQueryClient();
  const [range, setRange] = useState<SeriesRange>('30');
  const [region, setRegion] = useState<string>('__all__');
  const [mode, setMode] = useState<Mode>('count');
  const [capturing, setCapturing] = useState(false);
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const m of METRICS) init[m.id] = m.defaultCount;
    return init;
  });

  // Bascule propre des courbes par défaut quand on change de mode (Nombres ↔ Pourcentages)
  const switchMode = (next: Mode) => {
    setMode(next);
    setEnabled((prev) => {
      const copy = { ...prev };
      for (const m of METRICS) {
        if (next === 'pct' && m.pctOnly) copy[m.id] = true;
        if (next === 'count' && m.pctOnly) copy[m.id] = false;
      }
      return copy;
    });
  };

  const q = useQuery({
    queryKey: ['admin-funnel-history', range, region],
    queryFn: () => api.admin.funnelHistory(range, region),
    staleTime: 30_000,
  });

  const points = useMemo(() => q.data?.points ?? [], [q.data]);
  const availableRegions = useMemo(() => {
    const merged = [...tableRegions];
    for (const r of q.data?.regions ?? []) {
      if (!merged.includes(r)) merged.push(r);
    }
    return merged;
  }, [tableRegions, q.data]);

  const visibleMetrics = useMemo(
    () => METRICS.filter((m) => (mode === 'count' ? !m.pctOnly : !m.countOnly)),
    [mode],
  );
  const activeMetrics = useMemo(
    () => visibleMetrics.filter((m) => enabled[m.id]),
    [visibleMetrics, enabled],
  );

  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(300, Math.round(el.getBoundingClientRect().width)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [q.isLoading, points.length]);
  const [hover, setHover] = useState<number | null>(null);

  const getVal = (m: MetricDef, p: AdminFunnelPoint): number | null => (mode === 'count' ? m.countValue(p) : m.pctValue(p));

  const H = 240;
  const pad = { top: 14, right: 16, bottom: 26, left: 52 };
  const innerW = width - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const allValues = points.flatMap((p) =>
    activeMetrics.map((m) => getVal(m, p)).filter((v): v is number => v != null && Number.isFinite(v)),
  );
  const maxVal = Math.max(mode === 'pct' ? 10 : 1, ...allValues);
  const ticks = niceTicks(maxVal, mode === 'pct');
  const top = ticks[ticks.length - 1] || 1;
  const x = (i: number) => pad.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / top) * innerH;

  const buildPath = (m: MetricDef) => {
    const segs: string[] = [];
    let drawing = false;
    for (let i = 0; i < points.length; i++) {
      const v = getVal(m, points[i]);
      if (v == null) {
        drawing = false;
        continue;
      }
      segs.push(`${drawing ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`);
      drawing = true;
    }
    return segs.join(' ');
  };

  const is24h = range === '1';
  const xLabels = points.length ? [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])] : [];
  const onMove = (clientX: number, rect: DOMRect) => {
    if (!points.length) return;
    const rel = clientX - rect.left - pad.left;
    const i = Math.round((rel / Math.max(1, innerW)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const hp = hover != null ? points[hover] : null;
  const firstPt = points[0] ?? null;
  const lastPt = points[points.length - 1] ?? null;

  async function captureNow() {
    setCapturing(true);
    try {
      await api.admin.coverage(true);
      await qc.invalidateQueries({ queryKey: ['admin-coverage'] });
      await qc.invalidateQueries({ queryKey: ['admin-funnel-history'] });
    } finally {
      setCapturing(false);
    }
  }

  return (
    <section className="glass glass-rounded space-y-4 p-5" aria-label="Évolution de l'entonnoir des golfs et tarifs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Évolution des golfs et des tarifs dans le temps</h2>
          <p className="mt-0.5 text-xs text-muted">
            Courbes construites uniquement à partir des photos horodatées réelles (aucun historique inventé). Une photo est enregistrée à chaque « Recalculer », à chaque mise à jour du répertoire et automatiquement toutes les 2 h.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void captureNow()} disabled={capturing || q.isFetching}>
          <Camera className="size-3.5" aria-hidden />
          {capturing ? 'Capture…' : 'Prendre une photo'}
        </Button>
      </div>

      {/* Barre de contrôles : Période · Région · Axe (Nombres / %) */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="frost flex items-center gap-0.5 rounded-full p-0.5" role="group" aria-label="Période">
          {RANGES.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => setRange(r.value)}
              className={cx(
                'h-7 rounded-full px-2.5 text-xs font-semibold transition-colors',
                range === r.value ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink',
              )}
            >
              {r.label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-xs text-muted">
          <span>Région :</span>
          <select
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            aria-label="Filtrer par région"
            className="frost h-8 max-w-60 cursor-pointer rounded-full px-3 py-0 text-xs font-semibold leading-none text-ink"
          >
            <option value="__all__">Toutes les régions (Monde)</option>
            {availableRegions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>

        <div className="frost ml-auto flex items-center gap-0.5 rounded-full p-0.5" role="group" aria-label="Unité de l'axe vertical">
          <button
            type="button"
            onClick={() => switchMode('count')}
            className={cx(
              'h-7 rounded-full px-3 text-xs font-semibold transition-colors',
              mode === 'count' ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink',
            )}
          >
            Nombres
          </button>
          <button
            type="button"
            onClick={() => switchMode('pct')}
            className={cx(
              'h-7 rounded-full px-3 text-xs font-semibold transition-colors',
              mode === 'pct' ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink',
            )}
          >
            Pourcentages (%)
          </button>
        </div>
      </div>

      {q.isLoading && <div className="skeleton h-60 w-full rounded-[20px]" aria-hidden />}
      {q.error && <Notice tone="error">Impossible de charger l’historique d’évolution.</Notice>}

      {!q.isLoading && !q.error && (
        <>
          {q.data?.firstCapturedAt && (
            <p className="text-xs text-muted">
              Première photo enregistrée le <strong>{fmtPointTime(q.data.firstCapturedAt, false, true)}</strong> ·{' '}
              <strong>{nf(points.length)}</strong> {points.length > 1 ? 'points réels' : 'point réel'} sur la période choisie
              {points.length <= 1 ? ' — la courbe se dessinera dès la prochaine photo.' : '.'}
            </p>
          )}

          {points.length === 0 ? (
            <Notice tone="info">
              Aucune photo enregistrée sur cette période pour cette région. Cliquez sur « Prendre une photo » pour démarrer le suivi.
            </Notice>
          ) : (
            <div ref={boxRef} className="relative select-none">
              {/* Infobulle au survol */}
              {hp && hover != null && (
                <div
                  className="pointer-events-none absolute top-1 z-10 min-w-48 rounded-xl border border-line bg-[var(--card-solid)] px-3 py-2 text-xs shadow-lg"
                  style={{
                    left: x(hover) > width * 0.62 ? undefined : Math.min(width - 210, Math.max(8, x(hover) + 12)),
                    right: x(hover) > width * 0.62 ? Math.max(8, width - x(hover) + 12) : undefined,
                  }}
                >
                  <p className="mb-1 font-semibold text-ink">{fmtPointTime(hp.capturedAt, is24h, true)}</p>
                  <ul className="space-y-0.5 tabular-nums">
                    {activeMetrics.map((m) => {
                      const val = getVal(m, hp);
                      return (
                        <li key={m.id} className="flex items-center justify-between gap-3">
                          <span className="inline-flex items-center gap-1.5 text-muted">
                            <span className="inline-block size-2 rounded-full" style={{ backgroundColor: m.color }} />
                            {m.shortLabel}
                          </span>
                          <span className="font-semibold text-ink">
                            {val == null ? '—' : mode === 'pct' ? fmtPct(val) : nf(val)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <svg
                width={width}
                height={H}
                role="img"
                aria-label="Graphique d'évolution des golfs et tarifs"
                className="block overflow-visible"
                onMouseMove={(e) => onMove(e.clientX, e.currentTarget.getBoundingClientRect())}
                onMouseLeave={() => setHover(null)}
                onTouchMove={(e) => e.touches[0] && onMove(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())}
                onTouchEnd={() => setHover(null)}
              >
                {/* Grille horizontale + axe Y unique */}
                {ticks.map((tk) => (
                  <g key={tk}>
                    <line x1={pad.left} x2={width - pad.right} y1={y(tk)} y2={y(tk)} stroke="var(--line)" strokeDasharray="2 3" />
                    <text x={pad.left - 8} y={y(tk) + 3.5} textAnchor="end" fontSize={10.5} fill="var(--muted)">
                      {mode === 'pct' ? `${tk} %` : nf(tk)}
                    </text>
                  </g>
                ))}

                {/* Repères de l'axe X */}
                {xLabels.map((idx) => (
                  <text
                    key={idx}
                    x={x(idx)}
                    y={H - 6}
                    textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
                    fontSize={10.5}
                    fill="var(--muted)"
                  >
                    {fmtPointTime(points[idx].capturedAt, is24h)}
                  </text>
                ))}

                {/* Courbes (une par indicateur actif) */}
                {activeMetrics.map((m) => {
                  const d = buildPath(m);
                  return (
                    <g key={m.id}>
                      {points.length > 1 && d && (
                        <path d={d} fill="none" stroke={m.color} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
                      )}
                      {points.length <= 24 &&
                        points.map((p, idx) => {
                          const v = getVal(m, p);
                          if (v == null) return null;
                          return (
                            <circle
                              key={`${m.id}-${idx}`}
                              cx={x(idx)}
                              cy={y(v)}
                              r={hover === idx ? 4.5 : points.length === 1 ? 5 : 2.8}
                              fill={m.color}
                              stroke="var(--card-solid)"
                              strokeWidth={1.4}
                            />
                          );
                        })}
                    </g>
                  );
                })}

                {/* Ligne verticale de survol */}
                {hover != null && points[hover] && (
                  <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={H - pad.bottom} stroke="var(--ink)" strokeOpacity={0.25} strokeWidth={1} />
                )}
              </svg>
            </div>
          )}

          {/* Légende interactive (clic pour afficher / masquer chaque courbe) */}
          <div className="flex flex-wrap gap-2 border-t border-line pt-3" role="group" aria-label="Légende des courbes">
            {visibleMetrics.map((m) => {
              const on = !!enabled[m.id];
              const lastV = lastPt ? getVal(m, lastPt) : null;
              const firstV = firstPt ? getVal(m, firstPt) : null;
              const diff = lastV != null && firstV != null && points.length > 1 ? Math.round((lastV - firstV) * 10) / 10 : null;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setEnabled((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                  aria-pressed={on}
                  className={cx(
                    'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs transition-opacity',
                    on ? 'border-line bg-white/80 text-ink dark:bg-white/10' : 'border-transparent bg-black/[0.03] text-muted opacity-55 dark:bg-white/5',
                  )}
                >
                  <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ backgroundColor: m.color }} />
                  <span className="font-medium">{m.label}</span>
                  {lastV != null && (
                    <span className="font-bold tabular-nums">{mode === 'pct' ? fmtPct(lastV) : nf(lastV)}</span>
                  )}
                  {diff != null && diff !== 0 && (
                    <span className={cx('text-[10.5px] font-semibold tabular-nums', diff > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300')}>
                      {diff > 0 ? '+' : ''}
                      {mode === 'pct' ? `${diff.toLocaleString('fr-FR')} pts` : nf(diff)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
