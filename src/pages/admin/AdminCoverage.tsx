import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Globe, Map as MapIcon, Plug, RefreshCw } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Button, cx, Notice } from '../../components/ui';
import { api } from '../../lib/api';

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

type RegionSortKey = 'name' | 'osmGolfs' | 'golfs' | 'coverage' | 'manualPrice' | 'liveOnly' | 'withPrice' | 'bookingLink' | 'live';

function SortHead({
  col,
  label,
  sort,
  onSort,
  align = 'right',
  rowSpan,
  className,
}: {
  col: RegionSortKey;
  label: string;
  sort: { key: RegionSortKey; dir: 'asc' | 'desc' };
  onSort: (k: RegionSortKey) => void;
  align?: 'left' | 'right';
  rowSpan?: number;
  className?: string;
}) {
  const active = sort.key === col;
  return (
    <th className={cx(className, align === 'right' ? 'text-right' : 'text-left')} rowSpan={rowSpan}>
      <button
        type="button"
        onClick={() => onSort(col)}
        className={cx(
          'inline-flex items-center gap-1 transition-colors hover:text-ink',
          align === 'right' && 'justify-end',
          active && 'font-semibold text-ink',
        )}
      >
        <span>{label}</span>
        {active && <span aria-hidden>{sort.dir === 'desc' ? '↓' : '↑'}</span>}
      </button>
    </th>
  );
}

type CoverageTab = 'regions' | 'engines' | 'countries';

/** Onglet « Couverture » : golfs avec prix, liens de réservation et temps réel, par région et par pays */
export function AdminCoverage() {
  const q = useQuery({ queryKey: ['admin-coverage'], queryFn: () => api.admin.coverage(), staleTime: 60_000 });
  const [params, setParams] = useSearchParams();
  const vueParam = params.get('vue');
  const activeTab: CoverageTab = vueParam === 'engines' || vueParam === 'countries' ? vueParam : 'regions';
  const setActiveTab = (next: CoverageTab) => {
    const p = new URLSearchParams(params);
    if (next === 'regions') p.delete('vue');
    else p.set('vue', next);
    setParams(p, { replace: true });
  };
  const [sort, setSort] = useState<{ key: RegionSortKey; dir: 'asc' | 'desc' }>({ key: 'osmGolfs', dir: 'desc' });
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
  if (q.error || !c) return <Notice tone="error">Impossible de charger la couverture.</Notice>;
  const listed = c.regions.filter((r) => r.golfs > 0);
  const toggleSort = (key: RegionSortKey) =>
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));
  const sortValue = (r: (typeof c.regions)[number], key: RegionSortKey): number | string => {
    switch (key) {
      case 'name':
        return r.name;
      case 'osmGolfs':
        return r.osmGolfs ?? -1;
      case 'golfs':
        return r.golfs;
      case 'coverage':
        return r.osmGolfs ? r.withPrice / r.osmGolfs : -1;
      case 'manualPrice':
        return r.manualPrice;
      case 'liveOnly':
        return r.withPrice - r.manualPrice;
      case 'withPrice':
        return r.withPrice;
      case 'bookingLink':
        return r.bookingLink;
      case 'live':
        return r.live;
    }
  };
  // Par défaut : ordre décroissant du total de golfs de la région (OSM), avec « Autres (hors zones suivies) » en bas avant TOTAL
  const rows = [...c.regions].sort((a, b) => {
    const otherCmp = Number(a.country === '') - Number(b.country === '');
    if (otherCmp !== 0) return otherCmp;
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    const cmp = typeof va === 'string' && typeof vb === 'string' ? va.localeCompare(vb, 'fr') : Number(va) - Number(vb);
    if (cmp !== 0) return sort.dir === 'asc' ? cmp : -cmp;
    return (b.osmGolfs ?? 0) - (a.osmGolfs ?? 0) || b.golfs - a.golfs;
  });
  const counted = c.regions.filter((r) => r.osmGolfs != null);
  const countedPriced = counted.reduce((s, r) => s + r.withPrice, 0);
  const countedOsm = counted.reduce((s, r) => s + r.osmGolfs!, 0);
  const maxGolfs = Math.max(1, ...listed.map((r) => r.golfs));
  const manual = c.regions.reduce((s, r) => s + r.manualPrice, 0);
  const liveOnly = c.totals.withPrice - manual;
  // Moteurs et plateformes présents dans au moins une fiche ; les autres, reconnus mais absents, sont cités sous le tableau
  const totalOf = (k: 'engines' | 'platforms', id: string) => c.regions.reduce((s, r) => s + (r[k][id] ?? 0), 0);
  const tailOrder = (id: string) => (id === 'website' ? 1 : id === 'none' ? 2 : 0);
  const engines = c.engineDefs
    .filter((e) => totalOf('engines', e.id) > 0)
    .sort((a, b) => tailOrder(a.id) - tailOrder(b.id) || totalOf('engines', b.id) - totalOf('engines', a.id));
  const platforms = c.platformDefs.filter((p) => totalOf('platforms', p.id) > 0);
  const absent = [...c.engineDefs.filter((e) => e.id !== 'none' && totalOf('engines', e.id) === 0), ...c.platformDefs.filter((p) => totalOf('platforms', p.id) === 0)].map((e) => e.label);

  const world = c.world ?? { golfs: 0, countries: 0, withWebsite: 0, updatedAt: null };
  const allCountries = c.countries ?? [];
  const normFilter = countrySearch.trim().toLowerCase();
  const filteredCountries = normFilter
    ? allCountries.filter((x) => x.country.toLowerCase().includes(normFilter) || countryLabel(x.country).toLowerCase().includes(normFilter))
    : showAllCountries
      ? allCountries
      : allCountries.slice(0, 30);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Données de la base en ligne (fiches relevées et répertoire mondial) · indépendant de la période et de la plateforme · calculé le{' '}
          {new Date(c.generatedAt).toLocaleString('fr-FR')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => void syncWorld()} disabled={syncState.running}>
            <Globe className={cx('size-4', syncState.running && 'animate-spin')} aria-hidden />{' '}
            {syncState.running
              ? `Synchro monde (${syncState.imported.toLocaleString('fr-FR')}${syncState.total ? ` / ${syncState.total.toLocaleString('fr-FR')}` : ''}…)`
              : world.golfs > 0
                ? 'Actualiser le répertoire mondial'
                : 'Importer le répertoire mondial'}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={cx('size-4', q.isFetching && 'animate-spin')} aria-hidden /> Recalculer
          </Button>
        </div>
      </div>
      {syncState.error && <Notice tone="error">{syncState.error}</Notice>}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
        <Kpi
          label="Répertoire mondial"
          value={world.golfs.toLocaleString('fr-FR')}
          sub={world.countries ? `${world.countries} pays · ${world.withWebsite.toLocaleString('fr-FR')} sites` : 'non synchronisé'}
        />
        <Kpi label="Golfs relevés" value={c.totals.golfs.toLocaleString('fr-FR')} sub={`${c.totals.regions} régions suivies`} />
        <Kpi label="Avec prix" value={c.totals.withPrice.toLocaleString('fr-FR')} sub={pct(c.totals.withPrice, c.totals.golfs)} />
        <Kpi label="Lien de réservation" value={c.totals.bookingLink.toLocaleString('fr-FR')} sub={pct(c.totals.bookingLink, c.totals.golfs)} />
        <Kpi label="Temps réel" value={c.totals.live.toLocaleString('fr-FR')} sub="prix + créneaux du jour" />
        <Kpi label="À relever" value={c.totals.stale} sub="relevé > 6 mois ou non daté" />
        <Kpi label="Relevés auto (sites)" value={c.autoScans.withPrice} sub={`avec prix sur ${c.autoScans.scanned} sites lus`} />
      </section>

      <nav className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Rapports de couverture">
        {(
          [
            { id: 'regions', label: `Couverture GolFissa au ${fmtDate(c.generatedAt.slice(0, 10))}`, icon: MapIcon },
            { id: 'engines', label: 'Moteurs de réservation des golfs relevés', icon: Plug },
            { id: 'countries', label: `Couverture mondiale par pays (${allCountries.length} pays)`, icon: Globe },
          ] as { id: CoverageTab; label: string; icon: typeof MapIcon }[]
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={cx(
              'inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-colors',
              activeTab === id ? 'bg-fairway-700 text-white shadow-sm dark:bg-fairway-300 dark:text-fairway-950' : 'frost text-muted hover:text-ink',
            )}
          >
            <Icon className="size-4" aria-hidden /> {label}
          </button>
        ))}
      </nav>

      {activeTab === 'regions' && (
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
                <SortHead col="name" label="Région" sort={sort} onSort={toggleSort} align="left" rowSpan={2} className="py-1.5 pr-3" />
                <SortHead col="osmGolfs" label="Golfs de la région (total)¹" sort={sort} onSort={toggleSort} rowSpan={2} className="px-2 py-1.5" />
                <SortHead col="golfs" label="Golfs relevés" sort={sort} onSort={toggleSort} rowSpan={2} className="px-2 py-1.5" />
                <SortHead col="coverage" label="Couverture²" sort={sort} onSort={toggleSort} rowSpan={2} className="px-2 py-1.5" />
                <th className="px-2 py-1.5 text-center" colSpan={2}>
                  D’où viennent les prix
                </th>
                <SortHead col="withPrice" label="Prix affiché" sort={sort} onSort={toggleSort} rowSpan={2} className="px-2 py-1.5" />
                <SortHead col="bookingLink" label="Lien de réservation" sort={sort} onSort={toggleSort} rowSpan={2} className="px-2 py-1.5" />
                <SortHead col="live" label="Temps réel" sort={sort} onSort={toggleSort} rowSpan={2} className="py-1.5 pl-2" />
              </tr>
              <tr className="border-b border-line">
                <SortHead col="manualPrice" label="Relevé à la main³" sort={sort} onSort={toggleSort} className="px-2 py-1.5" />
                <SortHead col="liveOnly" label="Temps réel seul⁴" sort={sort} onSort={toggleSort} className="px-2 py-1.5" />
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
                  <td className="px-2 py-2 text-right whitespace-nowrap">{r.osmGolfs != null ? r.osmGolfs.toLocaleString('fr-FR') : '—'}</td>
                  <td className="px-2 py-2 text-right font-semibold whitespace-nowrap">{r.golfs.toLocaleString('fr-FR')}</td>
                  <td className={cx('px-2 py-2 text-right font-semibold whitespace-nowrap', r.osmGolfs != null && r.withPrice > 0 && 'text-fairway-700 dark:text-fairway-300')}>
                    {r.osmGolfs != null ? pct(r.withPrice, r.osmGolfs) : '—'}
                  </td>
                  <Cell n={r.manualPrice} d={r.golfs} />
                  <Cell n={r.withPrice - r.manualPrice} d={r.golfs} />
                  <Cell n={r.withPrice} d={r.golfs} />
                  <Cell n={r.bookingLink} d={r.golfs} />
                  <Cell n={r.live} d={r.golfs} strong={r.live > 0} last />
                </tr>
              ))}
              <tr className="border-t-2 border-line font-semibold">
                <td className="py-2 pr-3">TOTAL</td>
                <td className="px-2 py-2 text-right whitespace-nowrap">{countedOsm.toLocaleString('fr-FR')}</td>
                <td className="px-2 py-2 text-right whitespace-nowrap">{c.totals.golfs.toLocaleString('fr-FR')}</td>
                <td className="px-2 py-2 text-right">{pct(countedPriced, countedOsm)}</td>
                <Cell n={manual} d={c.totals.golfs} />
                <Cell n={liveOnly} d={c.totals.golfs} />
                <Cell n={c.totals.withPrice} d={c.totals.golfs} />
                <Cell n={c.totals.bookingLink} d={c.totals.golfs} />
                <Cell n={c.totals.live} d={c.totals.golfs} last />
              </tr>
            </tbody>
          </table>
        </div>
        <div className="space-y-1.5 border-t border-line pt-2 text-xs text-muted">
          <p>
            <strong>¹ Golfs de la région (total)</strong> : tous les golfs recensés par OpenStreetMap dans la zone au {fmtDate(c.osmSurveyDate)} (practices et
            mini-golfs exclus ; un golf n’est compté que dans une seule zone). Ils apparaissent tous sur la carte de l’app ; seuls les « golfs relevés » ont un prix.
          </p>
          <p>
            <strong>² Couverture = golfs relevés avec prix ÷ golfs de la région</strong> : part des golfs de la destination pour lesquels l’utilisateur voit un prix.
            Ordre de grandeur : OpenStreetMap compte parfois un club plusieurs fois (un objet par parcours) et inclut quelques parcours privés, donc la couverture réelle
            est un peu plus élevée.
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
      )}

      {activeTab === 'engines' && (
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
      )}

      {activeTab === 'countries' && (
      <section className="glass glass-rounded space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Globe className="size-4 text-muted" aria-hidden /> Couverture mondiale par pays ({allCountries.length} pays)
            </h2>
            <p className="mt-1 text-xs text-muted">
              Tous les pays ayant au moins un parcours répertorié dans la base mondiale (OpenStreetMap ODbL) ou une fiche vérifiée GolFissa.
            </p>
          </div>
          <input
            type="search"
            value={countrySearch}
            onChange={(e) => setCountrySearch(e.target.value)}
            placeholder="Filtrer un pays (ex. Japon, FR, US…)"
            className="rounded-xl border border-line bg-surface/80 px-3 py-1.5 text-sm outline-none focus:border-fairway-500"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="py-1.5 pr-3">Pays</th>
                <th className="px-2 py-1.5 text-right">Répertoriés (monde)</th>
                <th className="px-2 py-1.5 text-right">Avec site web</th>
                <th className="px-2 py-1.5 text-right">Fiches relevées</th>
                <th className="px-2 py-1.5 text-right">Avec prix</th>
                <th className="px-2 py-1.5 text-right">Temps réel</th>
                <th className="py-1.5 pl-2 text-right">Couverture prix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {filteredCountries.map((row) => {
                const denom = row.worldGolfs || row.golfs;
                return (
                  <tr key={row.country} className={cx(row.golfs === 0 && 'text-muted')}>
                    <td className="py-2 pr-3 font-medium">
                      {flag(row.country)} {countryLabel(row.country)}{' '}
                      <span className="text-xs text-muted">({row.country})</span>
                    </td>
                    <td className="px-2 py-2 text-right">{row.worldGolfs ? row.worldGolfs.toLocaleString('fr-FR') : '—'}</td>
                    <td className="px-2 py-2 text-right">{row.withWebsite ? row.withWebsite.toLocaleString('fr-FR') : '—'}</td>
                    <td className="px-2 py-2 text-right font-semibold">{row.golfs ? row.golfs.toLocaleString('fr-FR') : '0'}</td>
                    <td className="px-2 py-2 text-right">{row.withPrice ? row.withPrice.toLocaleString('fr-FR') : '0'}</td>
                    <td className={cx('px-2 py-2 text-right', row.live > 0 && 'font-semibold text-fairway-700 dark:text-fairway-300')}>
                      {row.live ? row.live.toLocaleString('fr-FR') : '0'}
                    </td>
                    <td className="py-2 pl-2 text-right whitespace-nowrap">{denom ? pct(row.withPrice, denom) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!normFilter && allCountries.length > 30 && (
          <div className="pt-1">
            <Button size="sm" variant="secondary" onClick={() => setShowAllCountries((v) => !v)}>
              {showAllCountries ? 'Afficher le top 30' : `Afficher tous les ${allCountries.length} pays`}
            </Button>
          </div>
        )}
      </section>
      )}
    </div>
  );
}
