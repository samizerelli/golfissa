import { useQuery } from '@tanstack/react-query';
import { Map as MapIcon, RefreshCw } from 'lucide-react';
import { Button, cx, Notice } from '../../components/ui';
import { api, type AdminCoverageRegion } from '../../lib/api';

function flag(code: string) {
  return /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '🌍';
}

/** Pourcentage à une décimale, à la française (ex. 98,7 %) */
function pct(n: number, d: number) {
  if (!d) return '—';
  const v = (n / d) * 100;
  return `${(Number.isInteger(Math.round(v * 10) / 10) ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('fr-FR')} %`;
}

function Cell({ n, d, strong, last }: { n: number; d: number; strong?: boolean; last?: boolean }) {
  return (
    <td className={cx(last ? 'py-2 pl-2' : 'px-2 py-2', 'text-right', strong && 'font-semibold text-fairway-700 dark:text-fairway-300')}>
      {n} <span className="text-xs text-muted">({pct(n, d)})</span>
    </td>
  );
}

function fmtDate(d: string | null) {
  return d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
}

const ENGINE_LABEL: Record<keyof AdminCoverageRegion['engines'], string> = {
  golfmanager: 'Golfmanager (temps réel)',
  teeone: 'TeeOne',
  rioreal: 'Río Real',
  other: 'Autre moteur / site du club',
  none: 'Aucun lien',
};

function Kpi({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="frost rounded-[20px] p-4">
      <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
    </div>
  );
}

/** Onglet « Couverture » : golfs avec prix, liens de réservation et temps réel, par région */
export function AdminCoverage() {
  const q = useQuery({ queryKey: ['admin-coverage'], queryFn: () => api.admin.coverage(), staleTime: 60_000 });
  const c = q.data;
  if (q.isLoading) return <div className="skeleton h-48 w-full rounded-[24px]" aria-hidden />;
  if (q.error || !c) return <Notice tone="error">Impossible de charger la couverture.</Notice>;
  const listed = c.regions.filter((r) => r.golfs > 0);
  const counted = c.regions.filter((r) => r.osmGolfs != null).sort((a, b) => b.withPrice / b.osmGolfs! - a.withPrice / a.osmGolfs! || b.osmGolfs! - a.osmGolfs!);
  const maxGolfs = Math.max(1, ...listed.map((r) => r.golfs));
  const manual = c.regions.reduce((s, r) => s + r.manualPrice, 0);
  const liveOnly = c.totals.withPrice - manual;
  const noPrice = c.totals.golfs - c.totals.withPrice;
  const engines = Object.keys(ENGINE_LABEL) as (keyof AdminCoverageRegion['engines'])[];
  const engineTotals = engines.map((e) => [e, c.regions.reduce((s, r) => s + r.engines[e], 0)] as const);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Données de la base en ligne (fiches relevées et modifiées dans l’admin) · indépendant de la période et de la plateforme · calculé le{' '}
          {new Date(c.generatedAt).toLocaleString('fr-FR')}
        </p>
        <Button size="sm" variant="secondary" onClick={() => void q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={cx('size-4', q.isFetching && 'animate-spin')} aria-hidden /> Recalculer
        </Button>
      </div>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Golfs relevés" value={c.totals.golfs} sub={`${c.totals.regions} régions suivies`} />
        <Kpi label="Avec prix" value={c.totals.withPrice} sub={pct(c.totals.withPrice, c.totals.golfs)} />
        <Kpi label="Lien de réservation" value={c.totals.bookingLink} sub={pct(c.totals.bookingLink, c.totals.golfs)} />
        <Kpi label="Temps réel" value={c.totals.live} sub="prix + créneaux du jour" />
        <Kpi label="À relever" value={c.totals.stale} sub="relevé > 6 mois ou non daté" />
        <Kpi label="Relevés auto (sites)" value={c.autoScans.withPrice} sub={`avec prix sur ${c.autoScans.scanned} sites lus`} />
      </section>

      <section className="glass glass-rounded space-y-3 p-5">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <MapIcon className="size-4 text-muted" aria-hidden /> Couverture GolFissa au {fmtDate(c.generatedAt.slice(0, 10))}
          </h2>
          <p className="mt-1 text-sm">
            <strong>{c.totals.golfs}</strong> golfs relevés dans <strong>{c.totals.regions}</strong> régions.{' '}
            <strong>{c.totals.withPrice}</strong> affichent un prix ({pct(c.totals.withPrice, c.totals.golfs)}), et <strong>{c.totals.live}</strong> l’affichent en temps réel (
            {pct(c.totals.live, c.totals.golfs)}).
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="py-1.5 pr-3">Région</th>
                <th className="px-2 py-1.5 text-right">Golfs</th>
                <th className="px-2 py-1.5 text-right">% du total</th>
                <th className="px-2 py-1.5 text-right">Prix affiché</th>
                <th className="px-2 py-1.5 text-right">Lien de réservation</th>
                <th className="py-1.5 pl-2 text-right">Temps réel</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {listed.map((r) => (
                <tr key={r.name}>
                  <td className="py-2 pr-3">
                    <div className="font-medium">
                      {flag(r.country)} {r.name}
                    </div>
                    <div className="mt-1 h-1.5 w-full max-w-40 rounded-full bg-line">
                      <div className="h-1.5 rounded-full bg-fairway-600" style={{ width: `${(r.golfs / maxGolfs) * 100}%` }} />
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right font-semibold">{r.golfs}</td>
                  <td className="px-2 py-2 text-right text-muted">{pct(r.golfs, c.totals.golfs)}</td>
                  <Cell n={r.withPrice} d={r.golfs} />
                  <Cell n={r.bookingLink} d={r.golfs} />
                  <Cell n={r.live} d={r.golfs} strong={r.live > 0} last />
                </tr>
              ))}
              <tr className="border-t-2 border-line font-semibold">
                <td className="py-2 pr-3">TOTAL</td>
                <td className="px-2 py-2 text-right">{c.totals.golfs}</td>
                <td className="px-2 py-2 text-right">100 %</td>
                <Cell n={c.totals.withPrice} d={c.totals.golfs} />
                <Cell n={c.totals.bookingLink} d={c.totals.golfs} />
                <Cell n={c.totals.live} d={c.totals.golfs} last />
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="glass glass-rounded space-y-3 p-5">
          <h2 className="text-lg font-semibold">D’où viennent les prix</h2>
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="py-1.5 pr-3">Source</th>
                <th className="px-2 py-1.5 text-right">Golfs</th>
                <th className="py-1.5 pl-2 text-right">% du total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {[
                ['Prix relevé à la main (grille officielle, moteur du club ou plateforme)', manual],
                ['Prix uniquement en temps réel', liveOnly],
                ['Sans prix', noPrice],
              ].map(([label, n]) => (
                <tr key={label as string}>
                  <td className="py-2 pr-3">{label}</td>
                  <td className="px-2 py-2 text-right font-semibold">{n}</td>
                  <td className="py-2 pl-2 text-right text-muted">{pct(n as number, c.totals.golfs)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-line font-semibold">
                <td className="py-2 pr-3">TOTAL</td>
                <td className="px-2 py-2 text-right">{c.totals.golfs}</td>
                <td className="py-2 pl-2 text-right">100 %</td>
              </tr>
            </tbody>
          </table>
          <p className="text-xs text-muted">
            Relevés à refaire (plus de 6 mois ou non datés) : <strong className={c.totals.stale ? 'text-amber-600' : ''}>{c.totals.stale}</strong> (
            {pct(c.totals.stale, c.totals.golfs)}). Ils ont bien un prix, mais ancien : déjà comptés dans « relevé à la main ».
          </p>
        </section>

        <section className="glass glass-rounded space-y-3 p-5">
          <h2 className="text-lg font-semibold">Part des golfs de chaque région déjà relevée</h2>
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="py-1.5 pr-3">Région</th>
                <th className="px-2 py-1.5 text-right">Relevés / golfs de la région¹</th>
                <th className="py-1.5 pl-2 text-right">Couverture²</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {counted.map((r) => (
                <tr key={r.name}>
                  <td className="py-2 pr-3 font-medium">
                    {flag(r.country)} {r.name}
                  </td>
                  <td className="px-2 py-2 text-right">
                    {r.withPrice} / {r.osmGolfs}
                  </td>
                  <td className={cx('py-2 pl-2 text-right font-semibold', r.withPrice ? 'text-fairway-700 dark:text-fairway-300' : 'text-muted')}>{pct(r.withPrice, r.osmGolfs ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="space-y-1.5 border-t border-line pt-2 text-xs text-muted">
            <p>
              <strong>¹ Relevés / golfs de la région.</strong> <em>Relevés</em> : golfs de la région présents dans les fiches GolFissa avec un prix (relevé à la main
              sur une source officielle ou lu en temps réel sur le moteur du club). <em>Golfs de la région</em> : tous les golfs recensés par OpenStreetMap dans la zone
              au {fmtDate(c.osmSurveyDate)} ; ils apparaissent déjà sur la carte de l’app, mais sans prix.
            </p>
            <p>
              <strong>² Couverture = Relevés ÷ Golfs de la région</strong> : part des golfs de la destination pour lesquels l’utilisateur voit un prix. Ordre de grandeur :
              OpenStreetMap compte parfois un club plusieurs fois (un objet par parcours) et inclut quelques parcours privés ou practices, donc la couverture réelle est un peu
              plus élevée. Les régions relevées avant ce comptage (Costa del Sol, Genève, Gand, Austin, Miami, Dubaï, Abu Dhabi) n’ont pas de total OpenStreetMap.
            </p>
          </div>
        </section>
      </div>

      <section className="glass glass-rounded space-y-3 p-5">
        <h2 className="text-lg font-semibold">Moteurs de réservation des golfs relevés</h2>
        <p className="text-xs text-muted">Un moteur relié en direct apporte d’un coup prix et créneaux pour tous ses clubs.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="py-1.5 pr-3">Région</th>
                {engines.map((e) => (
                  <th key={e} className="px-2 py-1.5 text-right">
                    {ENGINE_LABEL[e]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {listed.map((r) => (
                <tr key={r.name}>
                  <td className="py-2 pr-3 font-medium">
                    {flag(r.country)} {r.name}
                  </td>
                  {engines.map((e) => (
                    <td key={e} className={cx('px-2 py-2 text-right', r.engines[e] ? '' : 'text-muted')}>
                      {r.engines[e] || '·'}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="border-t-2 border-line font-semibold">
                <td className="py-2 pr-3">Total</td>
                {engineTotals.map(([e, n]) => (
                  <td key={e} className="px-2 py-2 text-right">
                    {n}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
