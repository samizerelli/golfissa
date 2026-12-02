import { useQuery } from '@tanstack/react-query';
import { Map as MapIcon, RefreshCw } from 'lucide-react';
import { Button, cx, Notice } from '../../components/ui';
import { api } from '../../lib/api';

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
    <td className={cx(last ? 'py-2 pl-2' : 'px-2 py-2', 'text-right whitespace-nowrap', strong && 'font-semibold text-fairway-700 dark:text-fairway-300')}>
      {d ? (
        <>
          {n} <span className="text-xs text-muted">({pct(n, d)})</span>
        </>
      ) : (
        '—'
      )}
    </td>
  );
}

function fmtDate(d: string | null) {
  return d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
}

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
  // Une seule table : régions relevées (par nombre de golfs), puis destinations ciblées pas encore relevées (par taille)
  const rows = [...listed, ...c.regions.filter((r) => r.golfs === 0 && r.osmGolfs != null).sort((a, b) => b.osmGolfs! - a.osmGolfs!)];
  const counted = c.regions.filter((r) => r.osmGolfs != null);
  const countedPriced = counted.reduce((s, r) => s + r.withPrice, 0);
  const countedOsm = counted.reduce((s, r) => s + r.osmGolfs!, 0);
  const maxGolfs = Math.max(1, ...listed.map((r) => r.golfs));
  const manual = c.regions.reduce((s, r) => s + r.manualPrice, 0);
  const liveOnly = c.totals.withPrice - manual;
  const noPrice = c.totals.golfs - c.totals.withPrice;
  // Moteurs et plateformes présents dans au moins une fiche ; les autres, reconnus mais absents, sont cités sous le tableau
  const totalOf = (k: 'engines' | 'platforms', id: string) => c.regions.reduce((s, r) => s + (r[k][id] ?? 0), 0);
  const engines = c.engineDefs.filter((e) => totalOf('engines', e.id) > 0);
  const platforms = c.platformDefs.filter((p) => totalOf('platforms', p.id) > 0);
  const absent = [...c.engineDefs.filter((e) => e.id !== 'none' && totalOf('engines', e.id) === 0), ...c.platformDefs.filter((p) => totalOf('platforms', p.id) === 0)].map((e) => e.label);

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
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line/60">
                <th className="py-1.5 pr-3" rowSpan={2}>
                  Région
                </th>
                <th className="px-2 py-1.5 text-right" rowSpan={2}>
                  Golfs relevés
                </th>
                <th className="px-2 py-1.5 text-right" rowSpan={2}>
                  % du total
                </th>
                <th className="px-2 py-1.5 text-center" colSpan={2}>
                  Part de la région déjà relevée
                </th>
                <th className="px-2 py-1.5 text-center" colSpan={3}>
                  D’où viennent les prix
                </th>
                <th className="px-2 py-1.5 text-right" rowSpan={2}>
                  Prix affiché
                </th>
                <th className="px-2 py-1.5 text-right" rowSpan={2}>
                  Lien de réservation
                </th>
                <th className="py-1.5 pl-2 text-right" rowSpan={2}>
                  Temps réel
                </th>
              </tr>
              <tr className="border-b border-line">
                <th className="px-2 py-1.5 text-right">Relevés / golfs de la région¹</th>
                <th className="px-2 py-1.5 text-right">Couverture²</th>
                <th className="px-2 py-1.5 text-right">Relevé à la main³</th>
                <th className="px-2 py-1.5 text-right">Temps réel seul⁴</th>
                <th className="px-2 py-1.5 text-right">Sans prix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {rows.map((r) => (
                <tr key={r.name} className={cx(r.golfs === 0 && 'text-muted')}>
                  <td className="min-w-44 py-2 pr-3">
                    <div className="font-medium">
                      {flag(r.country)} {r.name}
                    </div>
                    <div className="mt-1 h-1.5 w-full max-w-40 rounded-full bg-line">
                      <div className="h-1.5 rounded-full bg-fairway-600" style={{ width: `${(r.golfs / maxGolfs) * 100}%` }} />
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right font-semibold">{r.golfs}</td>
                  <td className="px-2 py-2 text-right whitespace-nowrap text-muted">{pct(r.golfs, c.totals.golfs)}</td>
                  <td className="px-2 py-2 text-right whitespace-nowrap">{r.osmGolfs != null ? `${r.withPrice} / ${r.osmGolfs}` : '—'}</td>
                  <td className={cx('px-2 py-2 text-right font-semibold whitespace-nowrap', r.osmGolfs != null && r.withPrice > 0 && 'text-fairway-700 dark:text-fairway-300')}>
                    {r.osmGolfs != null ? pct(r.withPrice, r.osmGolfs) : '—'}
                  </td>
                  <Cell n={r.manualPrice} d={r.golfs} />
                  <Cell n={r.withPrice - r.manualPrice} d={r.golfs} />
                  <Cell n={r.golfs - r.withPrice} d={r.golfs} />
                  <Cell n={r.withPrice} d={r.golfs} />
                  <Cell n={r.bookingLink} d={r.golfs} />
                  <Cell n={r.live} d={r.golfs} strong={r.live > 0} last />
                </tr>
              ))}
              <tr className="border-t-2 border-line font-semibold">
                <td className="py-2 pr-3">TOTAL</td>
                <td className="px-2 py-2 text-right">{c.totals.golfs}</td>
                <td className="px-2 py-2 text-right">100 %</td>
                <td className="px-2 py-2 text-right">
                  {countedPriced} / {countedOsm}
                </td>
                <td className="px-2 py-2 text-right">{pct(countedPriced, countedOsm)}</td>
                <Cell n={manual} d={c.totals.golfs} />
                <Cell n={liveOnly} d={c.totals.golfs} />
                <Cell n={noPrice} d={c.totals.golfs} />
                <Cell n={c.totals.withPrice} d={c.totals.golfs} />
                <Cell n={c.totals.bookingLink} d={c.totals.golfs} />
                <Cell n={c.totals.live} d={c.totals.golfs} last />
              </tr>
            </tbody>
          </table>
        </div>
        <div className="space-y-1.5 border-t border-line pt-2 text-xs text-muted">
          <p>
            <strong>¹ Relevés / golfs de la région.</strong> <em>Relevés</em> : golfs de la région présents dans les fiches GolFissa avec un prix (relevé à la main sur une
            source officielle ou lu en temps réel sur le moteur du club). <em>Golfs de la région</em> : tous les golfs recensés par OpenStreetMap dans la zone au{' '}
            {fmtDate(c.osmSurveyDate)} ; ils apparaissent déjà sur la carte de l’app, mais sans prix. Le total ne compte que les régions dont le nombre de golfs est connu.
          </p>
          <p>
            <strong>² Couverture = Relevés ÷ Golfs de la région</strong> : part des golfs de la destination pour lesquels l’utilisateur voit un prix. Ordre de grandeur :
            OpenStreetMap compte parfois un club plusieurs fois (un objet par parcours) et inclut quelques parcours privés ou practices, donc la couverture réelle est un peu
            plus élevée. « — » : région relevée avant ce comptage (pas de total OpenStreetMap).
          </p>
          <p>
            <strong>³ Relevé à la main</strong> : grille officielle du club, prix vu sur son moteur de réservation ou sur une plateforme, avec la date du relevé.{' '}
            <strong>⁴ Temps réel seul</strong> : aucun prix saisi, le tarif du jour est lu sur le moteur du club à chaque recherche. Les pourcentages de ces colonnes et des
            trois suivantes sont calculés sur les golfs relevés de la région.
          </p>
          <p>
            Relevés à refaire (plus de 6 mois ou non datés) : <strong className={c.totals.stale ? 'text-amber-600' : ''}>{c.totals.stale}</strong> (
            {pct(c.totals.stale, c.totals.golfs)}) ; ils ont bien un prix, déjà compté dans « relevé à la main ».
          </p>
        </div>
      </section>


      <section className="glass glass-rounded space-y-3 p-5">
        <h2 className="text-lg font-semibold">Moteurs de réservation des golfs relevés</h2>
        <p className="text-xs text-muted">
          Moteur repéré d’après le lien « Réserver » de chaque fiche, et plateformes dont un prix est relevé. Un moteur relié en direct apporte d’un coup prix et
          créneaux pour tous ses clubs.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line/60">
                <th className="py-1.5 pr-3" rowSpan={2}>
                  Région
                </th>
                <th className="px-2 py-1.5 text-center" colSpan={engines.length}>
                  Moteur de réservation (lien « Réserver »)
                </th>
                {platforms.length > 0 && (
                  <th className="border-l border-line px-2 py-1.5 text-center" colSpan={platforms.length}>
                    Plateformes (prix relevé)
                  </th>
                )}
              </tr>
              <tr className="border-b border-line">
                {engines.map((e) => (
                  <th key={e.id} className={cx('px-2 py-1.5 text-right', e.live && 'text-fairway-700 dark:text-fairway-300')}>
                    {e.label}
                  </th>
                ))}
                {platforms.map((p, i) => (
                  <th key={p.id} className={cx('px-2 py-1.5 text-right', i === 0 && 'border-l border-line')}>
                    {p.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {listed.map((r) => (
                <tr key={r.name}>
                  <td className="min-w-44 py-2 pr-3 font-medium">
                    {flag(r.country)} {r.name}
                  </td>
                  {engines.map((e) => (
                    <td key={e.id} className={cx('px-2 py-2 text-right', r.engines[e.id] ? (e.live ? 'font-semibold text-fairway-700 dark:text-fairway-300' : '') : 'text-muted')}>
                      {r.engines[e.id] || '·'}
                    </td>
                  ))}
                  {platforms.map((p, i) => (
                    <td key={p.id} className={cx('px-2 py-2 text-right', i === 0 && 'border-l border-line', r.platforms[p.id] ? '' : 'text-muted')}>
                      {r.platforms[p.id] || '·'}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="border-t-2 border-line font-semibold">
                <td className="py-2 pr-3">Total</td>
                {engines.map((e) => (
                  <td key={e.id} className="px-2 py-2 text-right">
                    {totalOf('engines', e.id)}
                  </td>
                ))}
                {platforms.map((p, i) => (
                  <td key={p.id} className={cx('px-2 py-2 text-right', i === 0 && 'border-l border-line')}>
                    {totalOf('platforms', p.id)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        {absent.length > 0 && (
          <p className="text-xs text-muted">
            Aussi reconnus, mais aucun golf relevé pour l’instant : {absent.join(', ')}. « Moteur propre du club » : moteur maison du club (ex. book.pestanagolf.com).
            « Golfmanager eu./uk. » : clubs hébergés sur une adresse partagée qui interdit les robots, donc jamais interrogés en temps réel.
          </p>
        )}
      </section>
    </div>
  );
}
