import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Globe, RefreshCw } from 'lucide-react';
import { Button, cx, Notice } from '../../components/ui';
import { api, type AdminCoverage as CoverageData } from '../../lib/api';
import { SortTable } from './SortTable';

function flag(code: string) {
  return /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '🌍';
}

const countryDisplay = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['fr'], { type: 'region' }) : null;
function countryLabel(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return countryDisplay?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Pourcentage à une décimale, à la française (ex. 98,7 %) */
function pct(n: number, d: number) {
  if (!d) return '—';
  const v = (n / d) * 100;
  return `${(Number.isInteger(Math.round(v * 10) / 10) ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('fr-FR')} %`;
}

const nf = (n: number) => n.toLocaleString('fr-FR');

/** Nombre suivi de sa part entre parenthèses */
function Cell({ n, d, strong, last }: { n: number; d: number; strong?: boolean; last?: boolean }) {
  return (
    <td className={cx(last ? 'py-2 pl-2' : 'px-2 py-2', 'text-right whitespace-nowrap', strong && 'font-semibold text-fairway-700 dark:text-fairway-300')}>
      {d ? (
        <>
          {nf(n)} <span className="text-xs text-muted">({pct(n, d)})</span>
        </>
      ) : (
        '—'
      )}
    </td>
  );
}

/** « Nom (précision) » → nom court + précision, renvoyée en note numérotée sous le tableau */
const splitLabel = (label: string) => {
  const m = label.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  return m ? { name: m[1], note: m[2] } : { name: label, note: null };
};
const SUP = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
const sup = (n: number) => String(n).split('').map((d) => SUP[Number(d)]).join('');

function fmtDate(d: string | null) {
  return d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
}

/** Titre de rapport : une phrase qui dit ce que montre le tableau, et une explication courte */
function ReportTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <p className="mt-1 text-sm text-muted">{children}</p>}
    </div>
  );
}

type RegionSortKey = 'name' | 'known' | 'contactable' | 'golfs' | 'withPrice' | 'bookingLink' | 'live' | 'coverage';

function SortHead({
  col,
  label,
  sort,
  onSort,
  align = 'right',
  className,
  sub,
}: {
  col: RegionSortKey;
  label: string;
  /** Précision sous le titre : sur quoi est calculé le pourcentage */
  sub?: string;
  sort: { key: RegionSortKey; dir: 'asc' | 'desc' };
  onSort: (k: RegionSortKey) => void;
  align?: 'left' | 'right';
  className?: string;
}) {
  const active = sort.key === col;
  return (
    <th className={cx(className, align === 'right' ? 'text-right' : 'text-left')}>
      <button
        type="button"
        onClick={() => onSort(col)}
        className={cx('inline-flex items-center gap-1 transition-colors hover:text-ink', align === 'right' && 'justify-end', active && 'font-semibold text-ink')}
      >
        <span>{label}</span>
        {active && <span aria-hidden>{sort.dir === 'desc' ? '↓' : '↑'}</span>}
      </button>
      {sub && <span className={cx('block text-[9.5px] font-normal text-muted', align === 'right' && 'text-right')}>{sub}</span>}
    </th>
  );
}

/** Les 5 niveaux de l'entonnoir, du plus large au plus précis */
function Funnel({ c }: { c: CoverageData }) {
  const known = c.world?.golfs ?? 0;
  const steps = [
    { label: 'Golfs connus dans le monde', value: known, sub: 'répertoire mondial (recherche par nom)' },
    { label: 'Golfs joignables', value: c.contactable ?? 0, sub: 'visibles sur la carte · tél., e-mail ou site' },
    { label: 'Réservables ou avec tarif', value: c.totals.golfs, sub: 'lien de réservation ou tarif trouvé' },
    { label: 'Golfs avec tarif', value: c.totals.withPrice, sub: 'un prix est affiché' },
    { label: 'Tarif en direct', value: c.totals.live, sub: 'prix et créneaux du jour' },
  ];
  return (
    <section className="flex flex-wrap items-stretch gap-2" aria-label="Entonnoir des golfs">
      {steps.map((s, i) => (
        <div key={s.label} className="flex min-w-36 flex-1 items-center gap-2">
          <div className="frost flex-1 rounded-[20px] p-4">
            <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">{s.label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{nf(s.value)}</p>
            <p className="mt-0.5 text-xs text-muted">
              {i > 0 && known ? `${pct(s.value, known)} des golfs connus · ` : ''}
              {s.sub}
            </p>
          </div>
          {i < steps.length - 1 && <ChevronRight className="hidden size-4 shrink-0 text-muted lg:block" aria-hidden />}
        </div>
      ))}
    </section>
  );
}

export type CoverageView = 'tarifs' | 'sources' | 'monde' | 'a-jour';

/** Rapports « Les golfs et les tarifs » : un rapport par onglet, calculés sur la base en ligne */
export function AdminCoverage({ view }: { view: CoverageView }) {
  const q = useQuery({ queryKey: ['admin-coverage'], queryFn: () => api.admin.coverage(), staleTime: 60_000 });
  const [sort, setSort] = useState<{ key: RegionSortKey; dir: 'asc' | 'desc' }>({ key: 'known', dir: 'desc' });
  const [countrySearch, setCountrySearch] = useState('');
  const [showAllCountries, setShowAllCountries] = useState(false);
  const [syncState, setSyncState] = useState<{ running: boolean; imported: number; total: number; error: string | null }>({
    running: false,
    imported: 0,
    total: 0,
    error: null,
  });

  async function syncWorld() {
    setSyncState({ running: true, imported: 0, total: 0, error: null });
    try {
      let offset = 0;
      let done = false;
      while (!done) {
        const res = await api.admin.syncWorldChunk(offset, 4000);
        offset = res.nextOffset;
        done = res.done;
        setSyncState({ running: !done, imported: Math.min(offset, res.total), total: res.total, error: null });
      }
      await q.refetch();
    } catch (e) {
      setSyncState((s) => ({ ...s, running: false, error: (e as Error).message || 'Erreur de synchronisation' }));
    }
  }

  const c = q.data;
  if (q.isLoading) return <div className="skeleton h-48 w-full rounded-[24px]" aria-hidden />;
  if (q.error || !c) return <Notice tone="error">Impossible de charger les chiffres des golfs.</Notice>;

  const known = (r: (typeof c.regions)[number]) => r.osmGolfs ?? 0;
  const contactable = (r: (typeof c.regions)[number]) => r.contactable ?? r.golfs;
  const toggleSort = (key: RegionSortKey) =>
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));
  const sortValue = (r: (typeof c.regions)[number], key: RegionSortKey): number | string => {
    switch (key) {
      case 'name':
        return r.name;
      case 'known':
        return known(r);
      case 'contactable':
        return contactable(r);
      case 'golfs':
        return r.golfs;
      case 'withPrice':
        return r.withPrice;
      case 'bookingLink':
        return r.bookingLink;
      case 'live':
        return r.live;
      case 'coverage':
        return contactable(r) ? r.golfs / contactable(r) : -1;
    }
  };
  // « Autres (hors zones suivies) » toujours en bas, avant le total
  const regionRows = [...c.regions].sort((a, b) => {
    const otherCmp = Number(a.country === '') - Number(b.country === '');
    if (otherCmp !== 0) return otherCmp;
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    const cmp = typeof va === 'string' && typeof vb === 'string' ? va.localeCompare(vb, 'fr') : Number(va) - Number(vb);
    if (cmp !== 0) return sort.dir === 'asc' ? cmp : -cmp;
    return known(b) - known(a) || b.golfs - a.golfs;
  });
  const totalKnown = c.regions.reduce((s, r) => s + known(r), 0);
  const totalContactable = c.regions.reduce((s, r) => s + contactable(r), 0);
  const listed = c.regions.filter((r) => r.golfs > 0);
  const manual = c.regions.reduce((s, r) => s + r.manualPrice, 0);
  const liveOnly = c.totals.withPrice - manual;

  // Moteurs et plateformes présents dans au moins un golf ; les autres, reconnus mais absents, sont cités sous le tableau
  const totalOf = (k: 'engines' | 'platforms', id: string) => c.regions.reduce((s, r) => s + (r[k][id] ?? 0), 0);
  const tailOrder = (id: string) => (id === 'website' ? 1 : id === 'none' ? 2 : 0);
  const engines = c.engineDefs
    .filter((e) => totalOf('engines', e.id) > 0)
    .sort((a, b) => tailOrder(a.id) - tailOrder(b.id) || totalOf('engines', b.id) - totalOf('engines', a.id));
  const platforms = c.platformDefs.filter((p) => totalOf('platforms', p.id) > 0);
  const absent = [
    ...c.engineDefs.filter((e) => e.id !== 'none' && totalOf('engines', e.id) === 0),
    ...c.platformDefs.filter((p) => totalOf('platforms', p.id) === 0),
  ].map((e) => e.label);

  // Notes de bas de tableau : une même précision (ex. « temps réel ») garde un seul numéro, dans l'ordre des colonnes
  const notes: { text: string; cols: string[] }[] = [];
  const noteNo = (text: string | null, col?: string) => {
    if (!text) return null;
    let i = notes.findIndex((n) => n.text === text);
    if (i < 0) i = notes.push({ text, cols: [] }) - 1;
    if (col) notes[i].cols.push(col);
    return i + 1;
  };
  const platformsNote = noteNo('tarif copié depuis la plateforme', 'Plateformes');
  const colHead = [...engines, ...platforms].map((d) => {
    const { name, note } = splitLabel(d.label);
    return { id: d.id, name, no: noteNo(note, name) };
  });
  const head = (id: string) => colHead.find((h) => h.id === id)!;

  const world = c.world ?? { golfs: 0, countries: 0, withWebsite: 0, updatedAt: null };
  const allCountries = c.countries ?? [];
  const normFilter = countrySearch.trim().toLowerCase();
  const filteredCountries = normFilter
    ? allCountries.filter((x) => x.country.toLowerCase().includes(normFilter) || countryLabel(x.country).toLowerCase().includes(normFilter))
    : showAllCountries
      ? allCountries
      : allCountries.slice(0, 30);

  const staleRows = c.regions.filter((r) => r.manualPrice > 0).sort((a, b) => b.stale - a.stale || b.manualPrice - a.manualPrice);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Photo de la base en ligne au {new Date(c.generatedAt).toLocaleString('fr-FR')} · ne dépend ni de la période ni de l’appareil
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => void syncWorld()} disabled={syncState.running}>
            <Globe className={cx('size-4', syncState.running && 'animate-spin')} aria-hidden />{' '}
            {syncState.running
              ? `Mise à jour des golfs du monde (${nf(syncState.imported)}${syncState.total ? ` / ${nf(syncState.total)}` : ''}…)`
              : world.golfs > 0
                ? 'Mettre à jour les golfs du monde'
                : 'Importer les golfs du monde'}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={cx('size-4', q.isFetching && 'animate-spin')} aria-hidden /> Recalculer
          </Button>
        </div>
      </div>
      {syncState.error && <Notice tone="error">{syncState.error}</Notice>}

      {/* ───────── TARIFS PAR RÉGION ───────── */}
      {view === 'tarifs' && (
        <>
          <Funnel c={c} />
          <section className="glass glass-rounded space-y-3 p-5">
            <ReportTitle title="Pour combien de golfs nous affichons un tarif, région par région">
              Chaque ligne suit l’entonnoir : des golfs connus de la région jusqu’à ceux dont le tarif du jour est lu en direct. Cliquez sur un titre de colonne pour trier.
            </ReportTitle>
            <div className="overflow-x-auto">
              <SortTable className="w-full text-sm">
                <thead className="border-b border-line text-left text-xs text-muted">
                  <tr>
                    <SortHead col="name" label="Région" sort={sort} onSort={toggleSort} align="left" className="py-1.5 pr-3" />
                    <SortHead col="known" label="Golfs connus" sort={sort} onSort={toggleSort} className="px-2 py-1.5" />
                    <SortHead col="contactable" label="Joignables" sub="(% = ÷ golfs connus)" sort={sort} onSort={toggleSort} className="px-2 py-1.5" />
                    <SortHead col="golfs" label="Réservables ou avec tarif" sub="(% = ÷ golfs connus)" sort={sort} onSort={toggleSort} className="px-2 py-1.5" />
                    <SortHead col="withPrice" label="Avec tarif" sub="(% = ÷ golfs connus)" sort={sort} onSort={toggleSort} className="px-2 py-1.5" />
                    <SortHead col="bookingLink" label="Réservables en ligne" sub="(% = ÷ golfs connus)" sort={sort} onSort={toggleSort} className="px-2 py-1.5" />
                    <SortHead col="live" label="Tarif en direct" sub="(% = ÷ golfs connus)" sort={sort} onSort={toggleSort} className="px-2 py-1.5" />
                    <SortHead col="coverage" label="% réservables ou avec tarif" sub="= réservables ou avec tarif ÷ joignables" sort={sort} onSort={toggleSort} className="py-1.5 pl-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  <tr data-pin className="border-b-2 border-line bg-card-2 font-semibold">
                    <td className="py-2 pr-3">TOTAL (toutes régions)</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">{nf(totalKnown)}</td>
                    <Cell n={totalContactable} d={totalKnown} />
                    <Cell n={c.totals.golfs} d={totalKnown} />
                    <Cell n={c.totals.withPrice} d={totalKnown} />
                    <Cell n={c.totals.bookingLink} d={totalKnown} />
                    <Cell n={c.totals.live} d={totalKnown} />
                    <td className="py-2 pl-2 text-right">{pct(c.totals.golfs, totalContactable)}</td>
                  </tr>
                  {regionRows.map((r) => (
                    <tr key={r.name} className={cx(r.golfs === 0 && 'text-muted')}>
                      <td className="min-w-44 py-2 pr-3 font-medium">
                        {flag(r.country)} {r.name}
                      </td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">{known(r) ? nf(known(r)) : '—'}</td>
                      <Cell n={contactable(r)} d={known(r)} />
                      <Cell n={r.golfs} d={known(r)} />
                      <Cell n={r.withPrice} d={known(r)} />
                      <Cell n={r.bookingLink} d={known(r)} />
                      <Cell n={r.live} d={known(r)} strong={r.live > 0} />
                      <td className={cx('py-2 pl-2 text-right font-semibold whitespace-nowrap', r.golfs > 0 && 'text-fairway-700 dark:text-fairway-300')}>
                        {pct(r.golfs, contactable(r))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </SortTable>
            </div>
            <div className="space-y-1 border-t border-line pt-2 text-xs text-muted">
              <p>
                <strong>Golfs connus</strong> : tous les golfs de la région dans notre répertoire mondial (OpenStreetMap), practices et mini-golfs exclus. Un golf ne compte que
                dans une seule région.
              </p>
              <p>
                <strong>Joignables</strong> : on connaît leur téléphone, leur e-mail ou leur site ; le golfeur peut réserver par appel, e-mail ou WhatsApp depuis GolFissa.
              </p>
              <p>
                <strong>Réservables ou avec tarif</strong> : on a trouvé un lien de réservation en ligne ou un tarif. <strong>Avec tarif</strong> : un prix est affiché.{' '}
                <strong>Tarif en direct</strong> : prix et créneaux du jour lus sur le moteur du club à chaque recherche. Les pourcentages entre parenthèses sont calculés sur les golfs connus de la
                région. <strong>% réservables ou avec tarif sur joignables</strong> : parmi les golfs qu’on peut joindre, la part qu’on peut réserver en ligne ou dont on affiche un tarif.
              </p>
            </div>
          </section>
        </>
      )}

      {/* ───────── ORIGINE DES TARIFS ───────── */}
      {view === 'sources' && (
        <section className="glass glass-rounded space-y-3 p-5">
          <ReportTitle title="D’où viennent nos tarifs, région par région">
            Sur {nf(c.totals.withPrice)} golfs avec tarif : <strong className="text-ink">{nf(manual)}</strong> tarifs copiés (site du club, grille officielle ou plateforme
            de réservation) et <strong className="text-ink">{nf(liveOnly)}</strong> lus uniquement en direct. Le robot a aussi trouvé un tarif sur{' '}
            <strong className="text-ink">{nf(c.autoScans.withPrice)}</strong> des {nf(c.autoScans.scanned)} sites de clubs qu’il a lus récemment.
          </ReportTitle>
          <div className="overflow-x-auto">
            <SortTable className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr className="border-b border-line/60">
                  <th className="py-1.5 pr-3" rowSpan={2}>
                    Région
                  </th>
                  <th className="px-2 py-1.5 text-center" colSpan={3}>
                    Origine du tarif
                  </th>
                  <th className="border-l border-line px-2 py-1.5 text-center" colSpan={engines.length} title="Outil de réservation du club (bouton « Réserver »)">
                    Outil de réservation du club
                  </th>
                  {platforms.length > 0 && (
                    <th className="border-l border-line px-2 py-1.5 text-center" colSpan={platforms.length} title="Plateformes où un tarif a été copié">
                      Plateformes<sup className="ml-0.5 font-normal">{sup(platformsNote!)}</sup>
                    </th>
                  )}
                </tr>
                <tr className="border-b border-line">
                  <th className="max-w-[5.5rem] px-2 py-1.5 text-right align-bottom">Avec tarif</th>
                  <th className="max-w-[5.5rem] px-2 py-1.5 text-right align-bottom" title="Tarif copié : % calculé sur les golfs avec tarif">
                    Copié<span className="block text-[9.5px] font-normal text-muted">÷ avec tarif</span>
                  </th>
                  <th className="max-w-[5.5rem] px-2 py-1.5 text-right align-bottom" title="En direct uniquement : % calculé sur les golfs avec tarif">
                    Direct seul<span className="block text-[9.5px] font-normal text-muted">÷ avec tarif</span>
                  </th>
                  {engines.map((e, i) => (
                    <th
                      key={e.id}
                      title={e.label}
                      className={cx('max-w-[5.5rem] px-2 py-1.5 text-right align-bottom', i === 0 && 'border-l border-line', e.live && 'text-fairway-700 dark:text-fairway-300')}
                    >
                      {head(e.id).name}
                      {head(e.id).no && <sup className="ml-0.5 font-normal">{sup(head(e.id).no!)}</sup>}
                    </th>
                  ))}
                  {platforms.map((p, i) => (
                    <th key={p.id} title={p.label} className={cx('max-w-[5.5rem] px-2 py-1.5 text-right align-bottom', i === 0 && 'border-l border-line')}>
                      {head(p.id).name}
                      {head(p.id).no && <sup className="ml-0.5 font-normal">{sup(head(p.id).no!)}</sup>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums">
                <tr data-pin className="border-b-2 border-line bg-card-2 font-semibold">
                  <td className="py-2 pr-3">TOTAL (toutes régions)</td>
                  <td className="px-2 py-2 text-right">{nf(c.totals.withPrice)}</td>
                  <Cell n={manual} d={c.totals.withPrice} />
                  <Cell n={liveOnly} d={c.totals.withPrice} />
                  {engines.map((e, i) => (
                    <td key={e.id} className={cx('px-2 py-2 text-right', i === 0 && 'border-l border-line')}>
                      {totalOf('engines', e.id)}
                    </td>
                  ))}
                  {platforms.map((p, i) => (
                    <td key={p.id} className={cx('px-2 py-2 text-right', i === 0 && 'border-l border-line')}>
                      {totalOf('platforms', p.id)}
                    </td>
                  ))}
                </tr>
                {listed.map((r) => (
                  <tr key={r.name}>
                    <td className="min-w-44 py-2 pr-3 font-medium">
                      {flag(r.country)} {r.name}
                    </td>
                    <td className="px-2 py-2 text-right font-semibold">{nf(r.withPrice)}</td>
                    <Cell n={r.manualPrice} d={r.withPrice} />
                    <Cell n={r.withPrice - r.manualPrice} d={r.withPrice} />
                    {engines.map((e, i) => (
                      <td
                        key={e.id}
                        className={cx(
                          'px-2 py-2 text-right',
                          i === 0 && 'border-l border-line',
                          r.engines[e.id] ? (e.live ? 'font-semibold text-fairway-700 dark:text-fairway-300' : '') : 'text-muted',
                        )}
                      >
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
              </tbody>
            </SortTable>
          </div>
          <div className="space-y-1 border-t border-line pt-2 text-xs text-muted">
            <p>
              <strong>Copié</strong> : prix repris de la grille officielle du club, de son site ou d’une plateforme, avec sa date. <strong>Direct seul</strong> : aucun prix
              enregistré, le tarif du jour est lu sur l’outil de réservation du club à chaque recherche. Les % de ces deux colonnes sont calculés sur les golfs avec tarif.
            </p>
            <p>
              Les outils en vert donnent prix et créneaux en direct. « Moteur propre du club » : outil maison du club (ex. book.pestanagolf.com). « Golfmanager eu./uk. » :
              adresse partagée qui interdit les robots, jamais interrogée en direct.
            </p>
            {notes.length > 0 && (
              <ol className="flex flex-wrap gap-x-4 gap-y-0.5">
                {notes.map((n, i) => (
                  <li key={n.text}>
                    <span className="font-semibold text-ink">{sup(i + 1)}</span> {n.cols.length > 0 && <>{n.cols.join(', ')} : </>}
                    {n.text}
                  </li>
                ))}
              </ol>
            )}
            {absent.length > 0 && <p>Aussi reconnus, mais utilisés par aucun golf pour l’instant : {absent.join(', ')}.</p>}
          </div>
        </section>
      )}

      {/* ───────── GOLFS DANS LE MONDE ───────── */}
      {view === 'monde' && (
        <section className="glass glass-rounded space-y-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <ReportTitle title={`Combien de golfs nous connaissons dans chaque pays (${allCountries.length} pays)`}>
              {nf(world.golfs)} golfs connus dans {world.countries} pays (OpenStreetMap), dont {nf(c.contactable ?? 0)} joignables. Le même entonnoir que le rapport par
              région, pays par pays.
            </ReportTitle>
            <input
              type="search"
              value={countrySearch}
              onChange={(e) => setCountrySearch(e.target.value)}
              placeholder="Chercher un pays (ex. Japon, FR, US…)"
              className="rounded-xl border border-line bg-surface/80 px-3 py-1.5 text-sm outline-none focus:border-fairway-500"
            />
          </div>
          <div className="overflow-x-auto">
            <SortTable className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="py-1.5 pr-3">Pays</th>
                  <th className="px-2 py-1.5 text-right">Golfs connus</th>
                  <th className="px-2 py-1.5 text-right">
                    Joignables<span className="block text-[9.5px] font-normal text-muted">(% = ÷ golfs connus)</span>
                  </th>
                  <th className="px-2 py-1.5 text-right">dont avec site web</th>
                  <th className="px-2 py-1.5 text-right">Réservables ou avec tarif</th>
                  <th className="px-2 py-1.5 text-right">Avec tarif</th>
                  <th className="px-2 py-1.5 text-right">Tarif en direct</th>
                  <th className="py-1.5 pl-2 text-right">
                    % réservables ou avec tarif<span className="block text-[9.5px] font-normal text-muted">= réservables ou avec tarif ÷ joignables</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums">
                {filteredCountries.map((row) => {
                  const denom = Math.max(row.worldGolfs, row.golfs, row.contactable ?? 0);
                  return (
                    <tr key={row.country} className={cx(row.golfs === 0 && 'text-muted')}>
                      <td className="py-2 pr-3 font-medium">
                        {flag(row.country)} {countryLabel(row.country)} <span className="text-xs text-muted">({row.country})</span>
                      </td>
                      <td className="px-2 py-2 text-right">{denom ? nf(denom) : '—'}</td>
                      <Cell n={row.contactable ?? 0} d={denom} />
                      <td className="px-2 py-2 text-right">{row.withWebsite ? nf(row.withWebsite) : '—'}</td>
                      <td className="px-2 py-2 text-right font-semibold">{nf(row.golfs)}</td>
                      <td className="px-2 py-2 text-right">{nf(row.withPrice)}</td>
                      <td className={cx('px-2 py-2 text-right', row.live > 0 && 'font-semibold text-fairway-700 dark:text-fairway-300')}>{nf(row.live)}</td>
                      <td className="py-2 pl-2 text-right whitespace-nowrap">{pct(row.golfs, row.contactable ?? 0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </SortTable>
          </div>
          {!normFilter && allCountries.length > 30 && (
            <div className="pt-1">
              <Button size="sm" variant="secondary" onClick={() => setShowAllCountries((v) => !v)}>
                {showAllCountries ? 'Afficher les 30 premiers' : `Afficher les ${allCountries.length} pays`}
              </Button>
            </div>
          )}
        </section>
      )}

      {/* ───────── TARIFS À METTRE À JOUR ───────── */}
      {view === 'a-jour' && (
        <section className="glass glass-rounded space-y-3 p-5">
          <ReportTitle title="Les tarifs copiés qui ont plus de 6 mois, région par région">
            <strong className={c.totals.stale ? 'text-amber-600' : 'text-ink'}>{nf(c.totals.stale)}</strong> tarifs copiés sur {nf(manual)} sont à vérifier de nouveau (plus
            de 6 mois ou sans date). Ils restent affichés en attendant. Les tarifs lus en direct ne vieillissent pas et n’apparaissent pas ici.
          </ReportTitle>
          {!staleRows.length ? (
            <p className="text-sm text-muted">Aucun tarif copié pour l’instant.</p>
          ) : (
            <div className="overflow-x-auto">
              <SortTable className="w-full text-sm">
                <thead className="border-b border-line text-left text-xs text-muted">
                  <tr>
                    <th className="py-1.5 pr-3">Région</th>
                    <th className="px-2 py-1.5 text-right">Tarifs copiés</th>
                    <th className="px-2 py-1.5 text-right">À mettre à jour</th>
                    <th className="px-2 py-1.5 text-right">Tarif le plus ancien</th>
                    <th className="py-1.5 pl-2 text-right">Tarif le plus récent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {staleRows.map((r) => (
                    <tr key={r.name} className={cx(r.stale === 0 && 'text-muted')}>
                      <td className="min-w-44 py-2 pr-3 font-medium">
                        {flag(r.country)} {r.name}
                      </td>
                      <td className="px-2 py-2 text-right">{nf(r.manualPrice)}</td>
                      <td className={cx('px-2 py-2 text-right whitespace-nowrap', r.stale > 0 && 'font-semibold text-amber-600')}>
                        {nf(r.stale)} <span className="text-xs font-normal text-muted">({pct(r.stale, r.manualPrice)})</span>
                      </td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">{fmtDate(r.oldestUpdate)}</td>
                      <td className="py-2 pl-2 text-right whitespace-nowrap">{fmtDate(r.newestUpdate)}</td>
                    </tr>
                  ))}
                </tbody>
              </SortTable>
            </div>
          )}
          <div className="space-y-2 border-t border-line pt-4">
            <h3 className="text-base font-semibold">Clubs sans tarif pour les 60 prochains jours ({(c.priceGaps ?? []).length})</h3>
            <p className="text-xs text-muted">
              Clubs vérifiés dont les tarifs publiés ne couvrent pas certains jours à venir (ex. tarifs d’été seulement), sans fermeture aux visiteurs connue. La fiche
              affiche alors le tarif connu le plus proche, en gris et marqué « Indicatif ». Liste revue chaque mois : les nouveaux tarifs sont relevés sur le site du club.
            </p>
            {!(c.priceGaps ?? []).length ? (
              <p className="text-sm text-muted">Aucun : tous les clubs vérifiés ont un tarif ou une fermeture connue pour les 60 prochains jours.</p>
            ) : (
              <div className="overflow-x-auto">
                <SortTable className="w-full text-sm">
                  <thead className="border-b border-line text-left text-xs text-muted">
                    <tr>
                      <th className="py-1.5 pr-3">Club</th>
                      <th className="px-2 py-1.5">Sans tarif dès le</th>
                      <th className="px-2 py-1.5 text-right">Jours sans tarif</th>
                      <th className="px-2 py-1.5">Dernier relevé</th>
                      <th className="py-1.5 pl-2">Page des tarifs</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {(c.priceGaps ?? []).map((g) => (
                      <tr key={g.id}>
                        <td className="py-2 pr-3 font-medium">
                          <Link to={`/golf/${encodeURIComponent(g.id)}`} className="hover:underline">
                            {g.name}
                          </Link>
                        </td>
                        <td className="px-2 py-2 whitespace-nowrap">{new Date(`${g.firstGap}T12:00:00`).toLocaleDateString('fr-FR')}</td>
                        <td className="px-2 py-2 text-right">{g.gapDays}</td>
                        <td className="px-2 py-2 whitespace-nowrap">{g.priceUpdatedAt ? new Date(`${g.priceUpdatedAt}T12:00:00`).toLocaleDateString('fr-FR') : '—'}</td>
                        <td className="max-w-64 truncate py-2 pl-2 text-xs">
                          {g.url ? (
                            <a href={g.url} target="_blank" rel="noopener noreferrer" className="text-link hover:underline">
                              {g.url.replace(/^https?:\/\//, '')}
                            </a>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </SortTable>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
