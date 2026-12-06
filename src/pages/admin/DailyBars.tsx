/**
 * Barres « jour par jour » affichées au-dessus de la courbe d'évolution (KpiTrend).
 * - Chiffres cumulés (installations, visiteurs, comptes) : nouveaux du jour = total du jour − total de la veille.
 * - Chiffres quotidiens (sessions, recherches…) : la valeur du jour.
 * Mêmes marges horizontales que la courbe pour que chaque barre tombe pile au-dessus de son jour,
 * et même survol (index partagé) : la barre survolée est mise en avant avec sa valeur.
 * Axe propre (pas de double axe) : les barres ont leur échelle, la courbe la sienne.
 */
type Point = { day: string; value: number };

const nf = (n: number) => n.toLocaleString('fr-FR');

export function dailyValues(points: Point[], cumulative: boolean, base = 0): number[] {
  if (!cumulative) return points.map((p) => p.value);
  return points.map((p, i) => Math.max(0, p.value - (i ? points[i - 1].value : base)));
}

export function DailyBars({
  points,
  cumulative,
  base,
  width,
  padLeft,
  padRight,
  hover,
  onHover,
  label,
}: {
  points: Point[];
  cumulative: boolean;
  base?: number;
  width: number;
  padLeft: number;
  padRight: number;
  hover: number | null;
  onHover: (i: number | null) => void;
  label: string;
}) {
  const H = 70;
  const top = 14;
  const bottom = 4;
  const innerW = width - padLeft - padRight;
  const innerH = H - top - bottom;
  const values = dailyValues(points, cumulative, base);
  const max = Math.max(1, ...values);
  const n = values.length;
  const x = (i: number) => padLeft + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const bw = Math.max(2, Math.min(18, (innerW / Math.max(1, n)) * 0.7));
  const h = (v: number) => (v / max) * innerH;
  // Barres rentrées aux deux bouts : la 1re ne déborde plus sur l'axe de gauche, la dernière reste dans le cadre
  const barX = (i: number) => Math.min(Math.max(x(i) - bw / 2, padLeft), width - padRight - bw);
  const peak = values.indexOf(max);
  const shown = hover ?? peak;

  const onMove = (clientX: number, rect: DOMRect) => {
    if (!n) return;
    const rel = clientX - rect.left - padLeft;
    onHover(Math.max(0, Math.min(n - 1, Math.round((rel / Math.max(1, innerW)) * (n - 1)))));
  };

  return (
    <svg
      width={width}
      height={H}
      role="img"
      aria-label={`${label}, valeur de chaque jour`}
      className="mb-2 block touch-none text-fairway-700 select-none dark:text-fairway-300"
      onMouseMove={(e) => onMove(e.clientX, e.currentTarget.getBoundingClientRect())}
      onMouseLeave={() => onHover(null)}
      onTouchMove={(e) => onMove(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())}
      onTouchEnd={() => onHover(null)}
    >
      <text x={padLeft - 8} y={top + 4} textAnchor="end" fontSize="11" fill="var(--muted)" className="tabular-nums">
        {nf(max)}
      </text>
      <text x={padLeft - 8} y={H - bottom} textAnchor="end" fontSize="11" fill="var(--muted)">
        0
      </text>
      <line x1={padLeft} x2={width - padRight} y1={H - bottom} y2={H - bottom} stroke="var(--line)" strokeWidth={1} />
      {values.map((v, i) =>
        v > 0 ? (
          <rect
            key={points[i].day}
            x={barX(i)}
            y={H - bottom - h(v)}
            width={bw}
            height={h(v)}
            rx={Math.min(4, bw / 2)}
            fill="currentColor"
            opacity={hover == null || hover === i ? 0.85 : 0.35}
          />
        ) : null,
      )}
      {n > 0 && values[shown] > 0 && (
        <text
          x={shown === 0 ? barX(0) : shown === n - 1 ? barX(n - 1) + bw : barX(shown) + bw / 2}
          y={Math.max(11, H - bottom - h(values[shown]) - 4)}
          textAnchor={shown === 0 ? 'start' : shown === n - 1 ? 'end' : 'middle'}
          fontSize="11"
          fontWeight={600}
          fill="var(--ink)"
          className="tabular-nums"
        >
          {cumulative ? '+' : ''}
          {nf(values[shown])}
        </text>
      )}
    </svg>
  );
}
