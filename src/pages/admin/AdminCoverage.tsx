import { useQuery } from '@tanstack/react-query';
import { Map as MapIcon, RefreshCw } from 'lucide-react';
import { Button, cx, Notice } from '../../components/ui';
import { api, type AdminCoverageRegion } from '../../lib/api';

function flag(code: string) {
  return /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '🌍';
}

function pct(n: number, d: number) {
  return d ? `${Math.round((n / d) * 100)} %` : '—';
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
  const maxGolfs = Math.max(1, ...c.regions.map((r) => r.golfs));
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
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <MapIcon className="size-4 text-muted" aria-hidden /> Couverture des prix par région
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="py-1.5 pr-3">Région</th>
                <th className="px-2 py-1.5 text-right">Golfs</th>
                <th className="px-2 py-1.5 text-right">Avec prix</th>
                <th className="px-2 py-1.5 text-right" title="Grille officielle du club (saisons, horaires)">Grille club</th>
                <th className="px-2 py-1.5 text-right" title="Prix relevé sur le moteur de réservation du club">Moteur club</th>
                <th className="px-2 py-1.5 text-right" title="Prix relevé sur une plateforme (greenfee365, Leading Courses…)">Plateformes</th>
                <th className="px-2 py-1.5 text-right">Lien résa</th>
                <th className="px-2 py-1.5 text-right">Temps réel</th>
                <th className="px-2 py-1.5 text-right">À relever</th>
                <th className="py-1.5 pl-2 text-right">Relevés (du → au)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {c.regions.map((r) => (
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
                  <td className="px-2 py-2 text-right">
                    {r.withPrice} <span className="text-xs text-muted">({pct(r.withPrice, r.golfs)})</span>
                  </td>
                  <td className="px-2 py-2 text-right text-muted">{r.officialGrid}</td>
                  <td className="px-2 py-2 text-right text-muted">{r.clubOnline}</td>
                  <td className="px-2 py-2 text-right text-muted">{r.platform}</td>
                  <td className="px-2 py-2 text-right">{r.bookingLink}</td>
                  <td className={cx('px-2 py-2 text-right font-semibold', r.live ? 'text-fairway-700 dark:text-fairway-300' : 'text-muted')}>{r.live}</td>
                  <td className={cx('px-2 py-2 text-right', r.stale ? 'font-semibold text-amber-600' : 'text-muted')}>{r.stale}</td>
                  <td className="py-2 pl-2 text-right text-xs text-muted">
                    {fmtDate(r.oldestUpdate)} → {fmtDate(r.newestUpdate)}
                  </td>
                </tr>
              ))}
              <tr className="border-t-2 border-line font-semibold">
                <td className="py-2 pr-3">Total</td>
                <td className="px-2 py-2 text-right">{c.totals.golfs}</td>
                <td className="px-2 py-2 text-right">{c.totals.withPrice}</td>
                <td className="px-2 py-2 text-right">{c.regions.reduce((s, r) => s + r.officialGrid, 0)}</td>
                <td className="px-2 py-2 text-right">{c.regions.reduce((s, r) => s + r.clubOnline, 0)}</td>
                <td className="px-2 py-2 text-right">{c.regions.reduce((s, r) => s + r.platform, 0)}</td>
                <td className="px-2 py-2 text-right">{c.totals.bookingLink}</td>
                <td className="px-2 py-2 text-right">{c.totals.live}</td>
                <td className="px-2 py-2 text-right">{c.totals.stale}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </section>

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
              {c.regions.map((r) => (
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
