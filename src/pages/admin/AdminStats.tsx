import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BarChart3, CalendarClock, Download, Globe, LineChart, Map as MapIcon, MapPin, Plug, RefreshCw, Search, Smartphone, Ticket, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, cx, Notice } from '../../components/ui';
import { AdminCoverage, type CoverageView } from './AdminCoverage';
import { KpiTrend } from './KpiTrend';
import { Loyalty } from './Loyalty';
import { OwnerDevices } from './OwnerDevices';
import './dashboard.css';
import { api, type AdminStatsQueryFilters, type SeriesMetric, type StatsAuthFilter, type StatsPeriod, type StatsPlatform } from '../../lib/api';
import { SortTable } from './SortTable';

const CHANNEL_LABEL: Record<string, string> = {
  club_online: 'Moteur en ligne du club',
  gora: 'Rakuten GORA',
  greenfee365: 'Greenfee365',
  leadingcourses: 'Leading Courses',
  golfscape: 'Golfscape',
  golfnow: 'GolfNow',
  website: 'Site officiel du club',
  pricing: 'Page tarifs du club',
  access_source: 'Source accès membres',
  search: 'Recherche web',
  email: 'E-mail',
  whatsapp: 'WhatsApp',
  phone: 'Téléphone',
};

const PARTNER_LABEL: Record<string, string> = {
  golfmanager: 'Golfmanager',
  teeone: 'TeeOne',
  teeitup: 'TeeItUp',
  clubv1: 'ClubV1',
  brsgolf: 'BRS Golf',
  intelligentgolf: 'IntelligentGolf',
  chronogolf: 'Chronogolf',
  cpsgolf: 'CPS Golf',
  imaster: 'iMaster',
  greenfee365: 'greenfee365',
  leadingcourses: 'Leading Courses',
  golfscape: 'Golfscape',
  golfnow: 'GolfNow',
  gora: 'Rakuten GORA',
  club_direct: 'Moteur club direct',
  club_website: 'Site officiel du club',
  google_search: 'Recherche Google',
};

const DISQUALIFY_LABEL: Record<string, string> = {
  bot: 'Robot / préchargement',
  duplicate_30m: 'Doublon < 30 min',
  rate_burst: 'Cadence anormale',
  owner: 'Propriétaire',
};

const EVENT_LABEL: Record<string, string> = {
  session_start: 'Ouverture session / app',
  page_view: 'Page vue',
  search: 'Recherche parcours',
  search_no_result: 'Recherche sans résultat',
  price_compare_open: 'Comparateur de tarifs ouvert',
  golf_view: 'Fiche club ouverte',
  golf_map_click: 'Clic marqueur carte',
  golf_book_click: 'Clic Réserver',
  golf_website_click: 'Clic site du club',
  golf_call_click: 'Clic Appeler',
  golf_directions_click: 'Clic Itinéraire GPS',
  golf_share: 'Partage club',
  golf_favorite: 'Favori (♡ / ♥)',
  filter_change: 'Changement filtre',
  friend_request: 'Demande d’ami',
  friend_remind: 'Rappel demande d’ami',
  contact_invite: 'Invitation contact',
  outing_create: 'Sortie / invitation créée',
  signup: 'Inscription compte',
};

const STATUS_BADGE = {
  confirmed: { label: 'Confirmée', tone: 'green' as const },
  not_booked: { label: 'Non réservée', tone: 'red' as const },
  attempted: { label: 'Tentée', tone: 'neutral' as const },
};

const PERIODS: { value: StatsPeriod; label: string }[] = [
  { value: '1', label: '24 h' },
  { value: '7', label: '7 j' },
  { value: '30', label: '30 j' },
  { value: '90', label: '90 j' },
  { value: 'all', label: 'Tout' },
];

const PERIOD_SUB_LABEL: Record<StatsPeriod, string> = {
  '1': 'sur 24 h',
  '7': 'sur 7 j',
  '30': 'sur 30 j',
  '90': 'sur 90 j',
  all: 'depuis le lancement',
};

const PERIOD_LONG_LABEL: Record<StatsPeriod, string> = {
  '1': '24 dernières heures',
  '7': '7 derniers jours',
  '30': '30 derniers jours',
  '90': '90 derniers jours',
  all: 'depuis le lancement',
};

const PLATFORM_NAME: Record<string, string> = {
  web: 'Site Web',
  ios: 'App iOS',
  android: 'App Android',
};

function fmtDateTimeFr(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const PLATFORMS: { value: StatsPlatform; label: string }[] = [
  { value: 'all', label: 'Tout' },
  { value: 'web', label: 'Web' },
  { value: 'ios', label: 'iOS' },
  { value: 'android', label: 'Android' },
];

type Family = 'visiteurs' | 'golfs';
type TabKey = 'frequentation' | 'origine' | 'recherches' | 'reservations' | CoverageView;

/** Deux familles de rapports, un rapport par onglet */
const TABS: { id: TabKey; family: Family; label: string; icon: typeof BarChart3 }[] = [
  { id: 'frequentation', family: 'visiteurs', label: 'Fréquentation', icon: BarChart3 },
  { id: 'origine', family: 'visiteurs', label: 'Origine', icon: Globe },
  { id: 'recherches', family: 'visiteurs', label: 'Recherches et clubs', icon: Search },
  { id: 'reservations', family: 'visiteurs', label: 'Réservations', icon: Ticket },
  { id: 'tarifs', family: 'golfs', label: 'Tarifs par région', icon: MapIcon },
  { id: 'evolution', family: 'golfs', label: 'Évolution', icon: LineChart },
  { id: 'sources', family: 'golfs', label: 'Origine des tarifs', icon: Plug },
  { id: 'monde', family: 'golfs', label: 'Golfs dans le monde', icon: Globe },
  { id: 'a-jour', family: 'golfs', label: 'Tarifs à mettre à jour', icon: CalendarClock },
];

const FAMILIES: { id: Family; label: string; first: TabKey }[] = [
  { id: 'visiteurs', label: '👥 Les visiteurs', first: 'frequentation' },
  { id: 'golfs', label: '⛳ Les golfs et les tarifs', first: 'tarifs' },
];

/** Anciennes adresses (?onglet=coverage&vue=engines…) redirigées vers le nouvel onglet */
const LEGACY_TABS: Record<string, TabKey> = { overview: 'frequentation', live: 'frequentation', geo: 'origine', clubs: 'recherches', bookings: 'reservations', coverage: 'tarifs' };
const LEGACY_VIEWS: Record<string, TabKey> = { engines: 'sources', countries: 'monde' };

function countryFlag(code: string): string {
  const c = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '🌍';
  return String.fromCodePoint(...[...c].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

function countryName(code: string): string {
  const c = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return code;
  try {
    const dn = new Intl.DisplayNames(['fr'], { type: 'region' });
    return dn.of(c) ?? c;
  } catch {
    return c;
  }
}

function Kpi({ label, value, sub, onClick, active }: { label: string; value: string | number; sub?: string; onClick?: () => void; active?: boolean }) {
  const body = (
    <>
      <p className="flex items-center justify-between gap-1 text-[9.5px] leading-tight font-semibold tracking-wide text-muted uppercase" title={label}>
        <span className="truncate">{label}</span>
        {onClick && <LineChart className={cx('size-3 shrink-0', active ? 'text-fairway-700 dark:text-fairway-300' : 'opacity-50')} aria-hidden />}
      </p>
      <p className="text-lg leading-tight font-bold tabular-nums">{value}</p>
      {sub && <p className="truncate text-[10.5px] leading-tight text-muted" title={sub}>{sub}</p>}
    </>
  );
  if (!onClick) return <div className="frost min-w-0 rounded-[12px] px-2.5 py-1.5">{body}</div>;
  // Carte cliquable : ouvre l'évolution du chiffre sous les cartes
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={!!active}
      className={cx(
        'frost min-w-0 rounded-[12px] px-2.5 py-1.5 text-left transition-all hover:shadow-md active:scale-[0.99]',
        active && 'ring-2 ring-fairway-700 dark:ring-fairway-300',
      )}
    >
      {body}
    </button>
  );
}

/** Légende en bas de chaque rapport : explique chaque titre en une phrase. */
function Legend({ items }: { items: [string, string][] }) {
  return (
    <footer className="gap-x-6 border-t border-line pt-1.5 text-[10.5px] leading-snug text-muted md:columns-2 2xl:columns-3">
      <p className="mb-0.5 font-semibold break-inside-avoid">Légende</p>
      {items.map(([title, text]) => (
        <p key={title} className="mb-0.5 break-inside-avoid">
          <strong className="text-ink">{title}</strong> : {text}
        </p>
      ))}
    </footer>
  );
}

export function AdminStats() {
  const qc = useQueryClient();
  const [days, setDays] = useState<StatsPeriod>('30');
  const [trend, setTrend] = useState<SeriesMetric | null>(null);
  const trendProps = (m: SeriesMetric) => ({ onClick: () => setTrend((cur) => (cur === m ? null : m)), active: trend === m });
  const [platform, setPlatform] = useState<StatsPlatform>('all');
  const [country, setCountry] = useState<string>('');
  const [region, setRegion] = useState<string>('');
  const [golfId, setGolfId] = useState<string>('');
  const [partner, setPartner] = useState<string>('');
  const [authenticated, setAuthenticated] = useState<StatsAuthFilter>('all');
  const extraFilters: AdminStatsQueryFilters = {
    ...(country ? { country } : {}),
    ...(region ? { region } : {}),
    ...(golfId ? { golfId } : {}),
    ...(partner ? { partner } : {}),
    ...(authenticated !== 'all' ? { authenticated } : {}),
  };
  const hasExtraFilter = Boolean(country || region || golfId || partner || authenticated !== 'all');
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('onglet') ?? '';
  const tab: TabKey = TABS.some((x) => x.id === tabParam)
    ? (tabParam as TabKey)
    : (tabParam === 'coverage' && LEGACY_VIEWS[params.get('vue') ?? '']) || LEGACY_TABS[tabParam] || 'frequentation';
  const setTab = (t: TabKey) => setParams(t === 'frequentation' ? {} : { onglet: t }, { replace: true });
  const family: Family = TABS.find((x) => x.id === tab)!.family;

  const ovQ = useQuery({
    queryKey: ['admin-analytics-overview', days, platform, extraFilters],
    queryFn: () => api.admin.analyticsOverview(days, platform, extraFilters),
    enabled: family === 'visiteurs',
    staleTime: 15_000,
  });

  const bkQ = useQuery({
    queryKey: ['admin-booking-stats', days, platform, extraFilters],
    queryFn: () => api.admin.bookingStats(days, platform, extraFilters),
    enabled: family === 'visiteurs',
    staleTime: 15_000,
  });

  const ov = ovQ.data;
  const bk = bkQ.data;
  const refreshing = ovQ.isFetching || bkQ.isFetching;

  const maxDayEvents = Math.max(1, ...(ov?.byDay.map((d) => d.events) ?? [1]));
  const maxCountry = Math.max(1, ...(ov?.byCountry.map((c) => c.sessions) ?? [1]));
  const maxEventType = Math.max(1, ...(ov?.eventBreakdown.map((e) => e.count) ?? [1]));
  const maxChannel = Math.max(1, ...(bk?.byChannel.map((c) => c.attempts) ?? [1]));

  return (
    <div className="gf-dash mx-auto w-full max-w-[1680px] space-y-2 px-2 pt-2 pb-6 sm:px-3">
      {/* Une seule barre : retour, familles, rapports, période, appareil, actions */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Link to="/admin" aria-label="Retour" title="Retour" className="frost grid size-7 shrink-0 place-items-center rounded-full text-muted hover:text-ink">
          <ArrowLeft className="size-3.5" aria-hidden />
        </Link>
        <h1 className="mr-1 text-[15px] font-semibold" title="Site golfissa.com, app iPhone et app Android · données 100 % GolFissa">
          Rapports
        </h1>
        <div className="frost inline-flex shrink-0 rounded-full p-0.5" role="tablist" aria-label="Famille de rapports">
          {FAMILIES.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={family === f.id}
              onClick={() => family !== f.id && setTab(f.first)}
              className={cx('h-6 rounded-full px-2 text-[11px] font-semibold transition-colors', family === f.id ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink')}
            >
              {f.label}
            </button>
          ))}
        </div>
        <nav className="no-scrollbar flex min-w-0 gap-1 overflow-x-auto" aria-label="Rapports">
          {TABS.filter((x) => x.family === family).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cx(
                'inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition-colors',
                tab === id ? 'bg-fairway-700 text-white shadow-sm dark:bg-fairway-300 dark:text-fairway-950' : 'frost text-muted hover:text-ink',
              )}
            >
              <Icon className="size-3.5" aria-hidden /> {label}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {family === 'visiteurs' && (
            <>
              <div className="frost inline-flex rounded-full p-0.5" role="group" aria-label="Période">
                {PERIODS.map((p) => (
                  <button key={p.value} type="button" onClick={() => setDays(p.value)} className={cx('h-6 rounded-full px-2 text-[11px] font-semibold transition-colors', days === p.value ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink')}>
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="frost inline-flex rounded-full p-0.5" role="group" aria-label="Plateforme">
                {PLATFORMS.map((p) => (
                  <button key={p.value} type="button" onClick={() => setPlatform(p.value)} className={cx('h-6 rounded-full px-2 text-[11px] font-semibold transition-colors', platform === p.value ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink')}>
                    {p.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-label="Actualiser"
                title="Actualiser"
                className="frost grid size-7 place-items-center rounded-full text-muted hover:text-ink disabled:opacity-50"
                onClick={() => {
                  void ovQ.refetch();
                  void bkQ.refetch();
                  void qc.invalidateQueries({ queryKey: ['admin-loyalty'] });
                  void qc.invalidateQueries({ queryKey: ['admin-series'] });
                }}
                disabled={refreshing}
              >
                <RefreshCw className={cx('size-3.5', refreshing && 'animate-spin')} aria-hidden />
              </button>
              <a
                href={api.admin.activityCsvUrl(days, platform, extraFilters)}
                title="Télécharger l’activité (CSV)"
                className="frost inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold text-ink hover:bg-card-2"
                download
              >
                <Download className="size-3.5" aria-hidden /> CSV Activité
              </a>
              <a
                href={api.admin.outboundCsvUrl(days, platform, extraFilters)}
                title="Télécharger les clics sortants côté serveur (CSV)"
                className="frost inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold text-ink hover:bg-card-2"
                download
              >
                <Download className="size-3.5" aria-hidden /> CSV Clics /go/
              </a>
              <a
                href={api.admin.bookingStatsCsvUrl(days, platform, extraFilters)}
                title="Télécharger les réservations déclarées (CSV)"
                className="inline-flex h-7 items-center gap-1 rounded-full bg-fairway-700 px-2.5 text-[11px] font-semibold text-white dark:bg-fairway-300 dark:text-fairway-950"
                download
              >
                <Download className="size-3.5" aria-hidden /> CSV Résas
              </a>
            </>
          )}
          <OwnerDevices />
        </div>
      </div>

      {/* Filtres P1 : connecté oui/non, pays, région, club, partenaire */}
      {family === 'visiteurs' && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <div className="frost inline-flex rounded-full p-0.5" role="group" aria-label="État connecté">
            {(
              [
                ['all', 'Tous'],
                ['yes', 'Connectés'],
                ['no', 'Sans compte'],
              ] as const
            ).map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => setAuthenticated(val)}
                className={cx(
                  'h-6 rounded-full px-2 font-semibold transition-colors',
                  authenticated === val ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink',
                )}
              >
                {lbl}
              </button>
            ))}
          </div>
          <select
            aria-label="Filtrer par pays"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="frost h-7 rounded-full px-2.5 text-[11px] font-medium text-ink"
          >
            <option value="">Tous pays</option>
            {(ov?.filterOptions?.countries ?? []).map((c) => (
              <option key={c} value={c}>
                {countryFlag(c)} {countryName(c)}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrer par région"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            className="frost h-7 max-w-[170px] rounded-full px-2.5 text-[11px] font-medium text-ink"
          >
            <option value="">Toutes régions</option>
            {(ov?.filterOptions?.regions ?? []).map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrer par club"
            value={golfId}
            onChange={(e) => setGolfId(e.target.value)}
            className="frost h-7 max-w-[200px] rounded-full px-2.5 text-[11px] font-medium text-ink"
          >
            <option value="">Tous les clubs</option>
            {(ov?.filterOptions?.clubs ?? []).map((g) => (
              <option key={g.golfId} value={g.golfId}>
                {g.golfName}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrer par partenaire"
            value={partner}
            onChange={(e) => setPartner(e.target.value)}
            className="frost h-7 rounded-full px-2.5 text-[11px] font-medium text-ink"
          >
            <option value="">Tous partenaires</option>
            {(ov?.filterOptions?.partners ?? []).map((p) => (
              <option key={p} value={p}>
                {PARTNER_LABEL[p] ?? p}
              </option>
            ))}
          </select>
          {hasExtraFilter && (
            <button
              type="button"
              onClick={() => {
                setCountry('');
                setRegion('');
                setGolfId('');
                setPartner('');
                setAuthenticated('all');
              }}
              className="frost h-7 rounded-full px-2.5 font-semibold text-muted hover:text-ink"
            >
              Réinitialiser
            </button>
          )}
        </div>
      )}

      {family === 'visiteurs' && ov?.dataRange && (() => {
        const dr = ov.dataRange;
        const firstEv = fmtDateTimeFr(dr.firstEventAt);
        const firstOc = fmtDateTimeFr(dr.firstOutboundAt);
        const sinceMs = dr.periodSince ? Date.parse(dr.periodSince) : null;
        const firstEvMs = dr.firstEventAt ? Date.parse(dr.firstEventAt) : null;
        const firstOcMs = dr.firstOutboundAt ? Date.parse(dr.firstOutboundAt) : null;
        const allEventsInsideWindow = sinceMs != null && firstEvMs != null && firstEvMs >= sinceMs;
        const allClicksInsideWindow = sinceMs != null && firstOcMs != null && firstOcMs >= sinceMs;
        const showSamePeriodHint = tab === 'reservations' ? allClicksInsideWindow : allEventsInsideWindow;
        const refDate = tab === 'reservations' ? firstOc : firstEv;
        return (
          <div className="frost flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[14px] px-3 py-1.5 text-[11px] text-muted">
            <span>
              Fenêtre active : <strong className="text-ink">{PERIOD_LONG_LABEL[days]}</strong>
              {dr.periodSince ? ` (dès le ${fmtDateTimeFr(dr.periodSince)})` : ''}
            </span>
            {firstEv && (
              <span>
                Premier événement en base : <strong className="text-ink tabular-nums">{firstEv}</strong>
              </span>
            )}
            {firstOc && (
              <span>
                Premier clic /go/ : <strong className="text-ink tabular-nums">{firstOc}</strong>
              </span>
            )}
            {showSamePeriodHint && refDate && (
              <span className="font-medium text-amber-700 dark:text-amber-300">
                ℹ Toutes les données {tab === 'reservations' ? 'de clics /go/' : 'enregistrées'} datent d’après le {refDate} : les périodes plus longues affichent donc logiquement les mêmes totaux.
              </span>
            )}
          </div>
        );
      })()}

      {family === 'golfs' && <AdminCoverage view={tab as CoverageView} />}

      {family === 'visiteurs' && (ovQ.isLoading || bkQ.isLoading) && <div className="skeleton h-48 w-full rounded-[24px]" aria-hidden />}
      {family === 'visiteurs' && (ovQ.error || bkQ.error) && <Notice tone="error">Impossible de charger les statistiques.</Notice>}

      {/* ───────── FRÉQUENTATION ───────── */}
      {tab === 'frequentation' && ov && (
        <div className="space-y-2">
          <section className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-5 xl:grid-cols-10">
            <Kpi
              {...trendProps('iosInstalls')}
              label="iPhone (cumul)"
              value={ov.kpis.iosInstalls}
              sub={`+${ov.kpis.newIosInstalls} ${PERIOD_SUB_LABEL[days]}`}
            />
            <Kpi
              {...trendProps('androidInstalls')}
              label="Android (cumul)"
              value={ov.kpis.androidInstalls ?? 0}
              sub={`+${ov.kpis.newAndroidInstalls ?? 0} ${PERIOD_SUB_LABEL[days]}`}
            />
            <Kpi
              {...trendProps('webVisitors')}
              label="Web uniques (cumul)"
              value={ov.kpis.webVisitors}
              sub={`+${ov.kpis.newWebVisitors} nouv. ${PERIOD_SUB_LABEL[days]}`}
            />
            <Kpi
              {...trendProps('accounts')}
              label="Comptes (cumul)"
              value={ov.kpis.totalUsers}
              sub={`+${ov.kpis.newUsers} ${PERIOD_SUB_LABEL[days]} · ${ov.kpis.pushDevices} push`}
            />
            <Kpi
              {...trendProps('sessions')}
              label="Sessions"
              value={ov.kpis.sessions}
              sub={`${ov.kpis.authenticatedSessions ?? 0} conn. · ${ov.kpis.guestSessions ?? 0} invité`}
            />
            <Kpi
              {...trendProps('events')}
              label="Actions des visiteurs"
              value={ov.kpis.totalEvents}
              sub={`${ov.kpis.pageViews} pages · ${ov.kpis.priceCompareOpens ?? 0} compar.`}
            />
            <Kpi
              {...trendProps('searches')}
              label="Recherches golfs"
              value={ov.kpis.searches}
              sub={`${ov.kpis.zeroResultSearches ?? 0} sans résultat`}
            />
            <Kpi
              {...trendProps('golfClicks')}
              label="Clics sur les clubs"
              value={ov.kpis.golfClicks}
              sub={`${ov.kpis.golfViews} fiches détaillées vues`}
            />
            <Kpi
              {...trendProps('outboundClicks')}
              label="Clics sortants (/go/)"
              value={`${ov.kpis.outboundClicksQualified ?? 0} valides`}
              sub={`${ov.kpis.outboundClicksTotal ?? 0} bruts · ${ov.kpis.outboundUniqueGolfers ?? 0} golfeurs uniq.`}
            />
            <Kpi
              {...trendProps('bookings')}
              label="Résas déclarées"
              value={`${ov.kpis.bookingConfirmed} / ${ov.kpis.bookingAttempts}`}
              sub={`Déclaratif : ${ov.kpis.conversionRate} %`}
            />
          </section>

          {/* Tableau de bord : courbe ou jour par jour à gauche, appareils et dernières actions à droite */}
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 md:grid-cols-2 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <div className="min-w-0 space-y-2">
              {trend ? (
                <KpiTrend metric={trend} days={days} platform={platform} filters={extraFilters} onClose={() => setTrend(null)} />
              ) : (
                <section className="glass glass-rounded space-y-3 p-5">
                  <h2 className="text-lg font-semibold">Jour par jour : visiteurs, recherches et clics sortants</h2>
                  {!ov.byDay.length ? (
                    <p className="text-sm text-muted">Aucune donnée quotidienne sur cette période.</p>
                  ) : (
                    <>
                      <div className="flex h-24 items-end gap-0.5 pt-2">
                        {ov.byDay.slice(-30).map((d) => {
                          const h = Math.max(4, Math.round((d.events / maxDayEvents) * 85));
                          return (
                            <div key={d.day} className="group flex h-full max-w-8 min-w-0 flex-1 flex-col items-center justify-end gap-1">
                              <div
                                className="w-full rounded-t-md bg-fairway-700/80 transition-colors group-hover:bg-fairway-700 dark:bg-fairway-300/80 dark:group-hover:bg-fairway-300"
                                style={{ height: `${h}%` }}
                                title={`${d.day} : ${d.events} évt · ${d.sessions} sessions · ${d.outboundQualified ?? 0}/${d.outboundTotal ?? 0} clics /go/ (${d.outboundUniqueGolfers ?? 0} golfeurs) · ${d.bookingConfirmed}/${d.bookingAttempts} résas`}
                              />
                              <span className="text-[9px] text-muted tabular-nums">{d.day.slice(8)}</span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="overflow-x-auto">
                        <SortTable className="w-full text-xs">
                          <thead className="border-b border-line text-left text-muted">
                            <tr>
                              <th className="py-1.5 pr-3">Jour</th>
                              <th className="px-2 py-1.5 text-right">Nouv.</th>
                              <th className="px-2 py-1.5 text-right">Actifs</th>
                              <th className="px-2 py-1.5 text-right">Sessions</th>
                              <th className="px-2 py-1.5 text-right">Recherches</th>
                              <th className="px-2 py-1.5 text-right">Clics bruts</th>
                              <th className="px-2 py-1.5 text-right">Clics valides</th>
                              <th className="px-2 py-1.5 text-right">Golfeurs uniq.</th>
                              <th className="px-2 py-1.5 text-right">Résas</th>
                              <th className="py-1.5 pl-2 text-right">Total évt</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line tabular-nums">
                            {[...ov.byDay].reverse().slice(0, 14).map((d) => (
                              <tr key={d.day}>
                                <td className="py-1.5 pr-3 font-medium">{d.day}</td>
                                <td className="px-2 py-1.5 text-right">+{d.newInstalls}</td>
                                <td className="px-2 py-1.5 text-right">{d.activeInstalls}</td>
                                <td className="px-2 py-1.5 text-right">{d.sessions}</td>
                                <td className="px-2 py-1.5 text-right">{d.searches}</td>
                                <td className="px-2 py-1.5 text-right text-muted">{d.outboundTotal ?? 0}</td>
                                <td className="px-2 py-1.5 text-right font-semibold text-fairway-700 dark:text-fairway-300">{d.outboundQualified ?? 0}</td>
                                <td className="px-2 py-1.5 text-right font-medium">{d.outboundUniqueGolfers ?? 0}</td>
                                <td className="px-2 py-1.5 text-right">
                                  <strong>{d.bookingConfirmed}</strong>/{d.bookingAttempts}
                                </td>
                                <td className="py-1.5 pl-2 text-right font-semibold">{d.events}</td>
                              </tr>
                            ))}
                          </tbody>
                        </SortTable>
                      </div>
                    </>
                  )}
                </section>
              )}
              <Loyalty days={days} platform={platform} filters={extraFilters} trend={trend} onTrend={(m) => setTrend((cur) => (cur === m ? null : m))} />
            </div>
            <div className="min-w-0 space-y-2">
              <section className="glass glass-rounded space-y-3 p-5">
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <Smartphone className="size-4 text-muted" aria-hidden /> Sur quel appareil
                </h2>
                {!ov.byPlatform.length ? (
                  <p className="text-sm text-muted">Aucune activité enregistrée sur cette période.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <SortTable className="w-full text-sm">
                      <thead className="border-b border-line text-left text-xs text-muted">
                        <tr>
                          <th className="py-1.5 pr-3">Plateforme</th>
                          <th className="px-2 py-1.5 text-right">Appareils</th>
                          <th className="px-2 py-1.5 text-right">Sessions</th>
                          <th className="px-2 py-1.5 text-right">Recherches</th>
                          <th className="px-2 py-1.5 text-right">Fiches</th>
                          <th className="py-1.5 pl-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line tabular-nums">
                        {ov.byPlatform.map((p) => (
                          <tr key={p.platform}>
                            <td className="py-2 pr-3 font-semibold">
                              {p.platform === 'ios' ? 'App iOS' : p.platform === 'android' ? 'App Android' : 'Site Web'}
                            </td>
                            <td className="px-2 py-2 text-right">{p.activeInstalls}</td>
                            <td className="px-2 py-2 text-right">{p.sessions}</td>
                            <td className="px-2 py-2 text-right">{p.searches}</td>
                            <td className="px-2 py-2 text-right">{p.golfViews}</td>
                            <td className="py-2 pl-2 text-right font-semibold">{p.events}</td>
                          </tr>
                        ))}
                      </tbody>
                    </SortTable>
                  </div>
                )}

                <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-1.5 text-xs text-muted">
                  <span>
                    Amis liés <strong className="text-ink tabular-nums">{ov.kpis.friendshipsCount}</strong>
                  </span>
                  <span>
                    Sorties <strong className="text-ink tabular-nums">{ov.kpis.outingsCount}</strong>
                  </span>
                  <span>
                    Avis <strong className="text-ink tabular-nums">{ov.kpis.reviewsCount}</strong>
                  </span>
                </p>
              </section>
              <section className="glass glass-rounded space-y-3 p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-lg font-semibold">Dernières actions des visiteurs</h2>
                  <span className="text-xs text-muted">les plus récentes en haut</span>
                </div>
                {!ov.recentEvents.length ? (
                  <p className="text-sm text-muted">Aucune interaction enregistrée sur cette période.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <SortTable className="w-full text-sm">
                      <thead className="border-b border-line text-left text-xs text-muted">
                        <tr>
                          <th className="py-2 pr-3">Heure</th>
                          <th className="px-2 py-2">App</th>
                          <th className="px-2 py-2">Pays / Ville</th>
                          <th className="px-2 py-2">Action</th>
                          <th className="px-2 py-2">Club / Destination / Page</th>
                          <th className="py-2 pl-2">Utilisateur</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {ov.recentEvents.slice(0, 20).map((e) => {
                          const geoStr = [e.country ? `${countryFlag(e.country)} ${e.country}` : null, e.city || e.region].filter(Boolean).join(' · ') || '—';
                          const detail = e.golfName || (e.searchLabel ? `${e.searchLabel}${e.radiusKm ? ` (${e.radiusKm} km)` : ''}` : null) || e.path || '—';
                          return (
                            <tr key={e.id}>
                              <td className="py-2 pr-3 text-xs whitespace-nowrap text-muted tabular-nums">
                                {new Date(e.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                              </td>
                              <td className="px-2 py-2">
                                <Badge tone={e.platform === 'ios' || e.platform === 'android' ? 'green' : 'neutral'}>{e.platform.toUpperCase()}</Badge>
                              </td>
                              <td className="px-2 py-2 text-xs whitespace-nowrap text-muted">{geoStr}</td>
                              <td className="px-2 py-2 font-medium">{EVENT_LABEL[e.eventType] ?? e.eventType}</td>
                              <td className="px-2 py-2 text-xs">
                                {e.golfId ? (
                                  <Link to={`/golf/${encodeURIComponent(e.golfId)}`} className="font-medium hover:underline">
                                    {detail}
                                  </Link>
                                ) : (
                                  detail
                                )}
                              </td>
                              <td className="py-2 pl-2 text-xs text-muted">
                                {e.isAuthenticated === true ? 'Connecté' : e.isAuthenticated === false ? 'Sans compte' : 'Visiteur'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </SortTable>
                  </div>
                )}
              </section>
            </div>
          </div>
          <Legend
            items={[
              ['Installations app iPhone', 'iPhone différents qui ont ouvert l’app au moins une fois, depuis le lancement.'],
              ['Installations app Android', 'téléphones Android différents qui ont ouvert l’app au moins une fois, depuis le lancement.'],
              ['Visiteurs uniques Web', 'navigateurs différents (ordinateur ou téléphone) venus sur golfissa.com depuis le lancement. Une personne venue 10 fois compte pour 1 ; « nouveaux » = venus pour la première fois sur la période.'],
              ['Comptes créés', 'personnes inscrites (e-mail, Apple ou Google), depuis le lancement. « Push actifs » : appareils (iPhone + Android) qui acceptent les notifications.'],
              ['Sessions', 'visites sur la période : une session va de l’ouverture du site ou de l’app jusqu’à la fermeture. Une personne venue 3 fois = 3 sessions. « Appareils actifs » = appareils différents venus sur la période.'],
              ['Actions des visiteurs', 'somme de tous les gestes enregistrés sur la période : pages vues, recherches, filtres, fiches ouvertes, clics, partages… C’est le chiffre le plus large.'],
              ['Recherches golfs', 'fois où un visiteur a cherché des golfs autour d’une ville, d’une adresse ou de sa position. C’est une partie des « Actions ».'],
              ['Clics sur les clubs', 'gestes sur un golf en particulier : ouvrir sa fiche, toucher son point sur la carte, Réserver, site du club, appeler, itinéraire, partager, favori. « Fiches détaillées vues » = fiches ouvertes seulement.'],
              ['Clics sortants (/go/)', 'redirections côté serveur (modèle « B protégé ») : Clics bruts = total hors propriétaire ; Clics valides = hors robots, doublons < 30 min et cadences anormales ; Golfeurs uniques = empreintes journalières HMAC-SHA256 distinctes (sel détruit chaque jour, aucune IP, aucun suivi inter-jours).'],
              ['Réservations', 'confirmées / tentatives sur la période (détail dans l’onglet Réservations).'],
              ['Nouveaux / Revenus', 'parmi les appareils venus sur la période : venus pour la première fois sur la période, ou déjà venus avant. Avec « Tout », tous comptent comme nouveaux. Cliquez pour voir la courbe jour par jour.'],
              ['Taux de retour', 'part des nouveaux visiteurs de la période qui sont déjà revenus au moins une fois.'],
              ['1 visite, 2 à 3…', 'nombre total de visites (sessions) depuis la première venue, pour les visiteurs de la période : mesure la fidélité. Un même visiteur qui change de navigateur ou efface ses cookies compte comme nouveau.'],
              ['Tableau « Jour par jour »', 'Nouv. app/web : nouveaux appareils ce jour-là ; Actifs : appareils venus ; Clics clubs : comme « Clics sur les clubs » ; Résas : confirmées / tentatives ; Total évt : comme « Actions des visiteurs ».'],
              ['Sessions et actions', 'comptées sur la période choisie en haut (24 h, 7 j, 30 j, 90 j, Tout). Tout est anonyme et vos propres appareils sont retirés.'],
            ]}
          />
        </div>
      )}

      {/* ───────── ORIGINE DES VISITEURS ───────── */}
      {tab === 'origine' && ov && (
        <div className="space-y-2">
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <Globe className="size-4 text-muted" aria-hidden /> De quel pays viennent les visiteurs
              </h2>
              {!ov.byCountry.length ? (
                <p className="text-sm text-muted">Aucune donnée géographique sur cette période.</p>
              ) : (
                <ul className="space-y-2.5">
                  {ov.byCountry.map((c) => {
                    const pct = Math.round((c.sessions / maxCountry) * 100);
                    return (
                      <li key={c.country} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="truncate font-medium">
                            {countryFlag(c.country)} {countryName(c.country)}
                          </span>
                          <span className="shrink-0 text-xs text-muted tabular-nums">
                            <strong className="text-ink">{c.sessions}</strong> sess. · {c.installs} app. · {c.events} clics
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-card-2">
                          <div className="h-full rounded-full bg-fairway-700 dark:bg-fairway-300" style={{ width: `${Math.max(pct, 3)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

          <section className="gf-tall glass glass-rounded space-y-3 p-5">
            <h2 className="text-lg font-semibold">De quelles régions et villes viennent les visiteurs</h2>
            {!ov.byRegion.length ? (
              <p className="text-sm text-muted">Les villes/régions sont détectées automatiquement en production sur Netlify.</p>
            ) : (
              <div className="overflow-x-auto">
                <SortTable className="w-full text-sm">
                  <thead className="border-b border-line text-left text-xs text-muted">
                    <tr>
                      <th className="py-1.5 pr-3">Pays</th>
                      <th className="px-2 py-1.5">Région</th>
                      <th className="px-2 py-1.5">Ville</th>
                      <th className="px-2 py-1.5 text-right">Appareils</th>
                      <th className="px-2 py-1.5 text-right">Sessions</th>
                      <th className="py-1.5 pl-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {ov.byRegion.map((r, i) => (
                      <tr key={`${r.country}-${r.region}-${r.city}-${i}`}>
                        <td className="py-2 pr-3 font-medium">
                          {countryFlag(r.country)} {countryName(r.country)}
                        </td>
                        <td className="px-2 py-2 text-muted">{r.region || '—'}</td>
                        <td className="px-2 py-2">{r.city || '—'}</td>
                        <td className="px-2 py-2 text-right">{r.installs}</td>
                        <td className="px-2 py-2 text-right">{r.sessions}</td>
                        <td className="py-2 pl-2 text-right font-semibold">{r.events}</td>
                      </tr>
                    ))}
                  </tbody>
                </SortTable>
              </div>
            )}
          </section>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 md:grid-cols-2">
            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="text-lg font-semibold">Campagnes d’acquisition (UTM à l’ouverture)</h2>
              {!(ov.acquisition?.bySource.length) ? (
                <p className="text-sm text-muted">Aucun paramètre UTM enregistré sur cette période.</p>
              ) : (
                <div className="overflow-x-auto">
                  <SortTable className="w-full text-sm">
                    <thead className="border-b border-line text-left text-xs text-muted">
                      <tr>
                        <th className="py-1.5 pr-3">Source</th>
                        <th className="px-2 py-1.5">Medium</th>
                        <th className="px-2 py-1.5">Campagne</th>
                        <th className="px-2 py-1.5 text-right">Sessions</th>
                        <th className="py-1.5 pl-2 text-right">Appareils</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {ov.acquisition.bySource.map((s, idx) => (
                        <tr key={`${s.source}-${s.medium ?? ''}-${s.campaign ?? ''}-${idx}`}>
                          <td className="py-2 pr-3 font-medium">{s.source}</td>
                          <td className="px-2 py-2 text-muted">{s.medium || '—'}</td>
                          <td className="px-2 py-2 text-muted">{s.campaign || '—'}</td>
                          <td className="px-2 py-2 text-right font-semibold">{s.sessions}</td>
                          <td className="py-2 pl-2 text-right text-muted">{s.installs}</td>
                        </tr>
                      ))}
                    </tbody>
                  </SortTable>
                </div>
              )}
            </section>
            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="text-lg font-semibold">Domaines référents (domaine seul, sans URL complète)</h2>
              {!(ov.acquisition?.byReferrer.length) ? (
                <p className="text-sm text-muted">Aucun domaine référent externe sur cette période.</p>
              ) : (
                <div className="overflow-x-auto">
                  <SortTable className="w-full text-sm">
                    <thead className="border-b border-line text-left text-xs text-muted">
                      <tr>
                        <th className="py-1.5 pr-3">Domaine d’origine</th>
                        <th className="px-2 py-1.5 text-right">Sessions</th>
                        <th className="py-1.5 pl-2 text-right">Appareils</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {ov.acquisition.byReferrer.map((r) => (
                        <tr key={r.domain}>
                          <td className="py-2 pr-3 font-medium">{r.domain}</td>
                          <td className="px-2 py-2 text-right font-semibold">{r.sessions}</td>
                          <td className="py-2 pl-2 text-right text-muted">{r.installs}</td>
                        </tr>
                      ))}
                    </tbody>
                  </SortTable>
                </div>
              )}
            </section>
          </div>
          <Legend
            items={[
              ['Pays, région, ville', 'lieu approximatif de la connexion internet, donné par l’hébergeur (Netlify). L’adresse IP n’est jamais enregistrée.'],
              ['Campagnes UTM & Domaines référents', 'capturés uniquement à l’ouverture de session (paramètres utm_* et nom de domaine externe seulement, jamais l’URL complète).'],
              ['Sessions', 'nombre de visites venues de ce lieu sur la période choisie.'],
            ]}
          />
        </div>
      )}

      {/* ───────── RECHERCHES ET CLUBS ───────── */}
      {tab === 'recherches' && ov && (
        <div className="space-y-2">
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.6fr)]">
            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <MapPin className="size-4 text-muted" aria-hidden /> Quelles destinations de golf les visiteurs recherchent
              </h2>
              {!ov.topDestinations.length ? (
                <p className="text-sm text-muted">Aucune recherche enregistrée sur cette période.</p>
              ) : (
                <div className="overflow-x-auto">
                  <SortTable className="w-full text-sm">
                    <thead className="border-b border-line text-left text-xs text-muted">
                      <tr>
                        <th className="py-1.5 pr-3">Zone / Ville recherchée</th>
                        <th className="px-2 py-1.5 text-right">Recherches</th>
                        <th className="px-2 py-1.5 text-right">Utilisateurs</th>
                        <th className="py-1.5 pl-2 text-right">Rayon moy.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {ov.topDestinations.map((d) => (
                        <tr key={d.searchLabel}>
                          <td className="py-2 pr-3 font-medium">{d.searchLabel}</td>
                          <td className="px-2 py-2 text-right font-semibold">{d.searches}</td>
                          <td className="px-2 py-2 text-right text-muted">{d.uniqueInstalls}</td>
                          <td className="py-2 pl-2 text-right text-muted">{d.avgRadius} km</td>
                        </tr>
                      ))}
                    </tbody>
                  </SortTable>
                </div>
              )}
            </section>
            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <Users className="size-4 text-muted" aria-hidden /> Ce que font les visiteurs dans GolFissa
              </h2>
              {!ov.eventBreakdown.length ? (
                <p className="text-sm text-muted">Aucune action enregistrée.</p>
              ) : (
                <ul className="space-y-2">
                  {ov.eventBreakdown.slice(0, 12).map((e) => {
                    const pct = Math.round((e.count / maxEventType) * 100);
                    return (
                      <li key={e.eventType} className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium">{EVENT_LABEL[e.eventType] ?? e.eventType}</span>
                          <span className="text-xs text-muted tabular-nums">
                            <strong className="text-ink">{e.count}</strong> · {e.uniqueInstalls} uniq.
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-card-2">
                          <div className="h-full rounded-full bg-fairway-700 dark:bg-fairway-300" style={{ width: `${Math.max(pct, 2)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
        <section className="gf-tall glass glass-rounded space-y-3 p-5 md:col-span-2 xl:col-span-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">Quels clubs sont les plus consultés et cliqués</h2>
            <span className="text-xs text-muted">Les 40 clubs avec le plus d’actions</span>
          </div>
          {!ov.topGolfs.length ? (
            <p className="text-sm text-muted">Aucune interaction sur un club pour cette période.</p>
          ) : (
            <div className="overflow-x-auto">
              <SortTable className="w-full text-sm">
                <thead className="border-b border-line text-left text-xs text-muted">
                  <tr>
                    <th className="py-2 pr-3">Club</th>
                    <th className="px-2 py-2 text-right">Fiches</th>
                    <th className="px-2 py-2 text-right">Carte</th>
                    <th className="px-2 py-2 text-right">Favoris</th>
                    <th className="px-2 py-2 text-right">Réserver</th>
                    <th className="px-2 py-2 text-right">Confirmées</th>
                    <th className="px-2 py-2 text-right">Site</th>
                    <th className="px-2 py-2 text-right">Tél</th>
                    <th className="px-2 py-2 text-right">GPS</th>
                    <th className="px-2 py-2 text-right">Partages</th>
                    <th className="py-2 pl-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {ov.topGolfs.map((g) => (
                    <tr key={g.golfId}>
                      <td className="py-2 pr-3 font-medium">
                        <Link to={`/golf/${encodeURIComponent(g.golfId)}`} className="hover:underline">
                          {g.golfName}
                        </Link>
                      </td>
                      <td className="px-2 py-2 text-right">{g.views}</td>
                      <td className="px-2 py-2 text-right">{g.mapClicks}</td>
                      <td className="px-2 py-2 text-right">{g.favorites}</td>
                      <td className="px-2 py-2 text-right font-semibold">{g.bookClicks}</td>
                      <td className="px-2 py-2 text-right font-semibold text-fairway-700 dark:text-fairway-300">{g.bookConfirmed}</td>
                      <td className="px-2 py-2 text-right text-muted">{g.websiteClicks}</td>
                      <td className="px-2 py-2 text-right text-muted">{g.callClicks}</td>
                      <td className="px-2 py-2 text-right text-muted">{g.directionsClicks}</td>
                      <td className="px-2 py-2 text-right text-muted">{g.shares}</td>
                      <td className="py-2 pl-2 text-right font-bold">{g.totalInteractions}</td>
                    </tr>
                  ))}
                </tbody>
              </SortTable>
            </div>
          )}
        </section>
          </div>
          {ov.zeroResultTop && ov.zeroResultTop.length > 0 && (
            <section className="glass glass-rounded space-y-2 p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-semibold">Recherches sans résultat ({ov.kpis.zeroResultSearches ?? 0})</h2>
                <span className="text-xs text-muted">Zones où aucun golf n’a été renvoyé (priorités de couverture)</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ov.zeroResultTop.map((z) => (
                  <span key={z.searchLabel} className="frost inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs">
                    <span className="font-medium text-ink">{z.searchLabel}</span>
                    <strong className="text-fairway-700 tabular-nums dark:text-fairway-300">{z.count}</strong>
                  </span>
                ))}
              </div>
            </section>
          )}
          <Legend
            items={[
              ['Zone / Ville recherchée', 'lieu autour duquel le visiteur a cherché des golfs.'],
              ['Recherches', 'nombre de recherches sur ce lieu ; Utilisateurs : appareils différents qui l’ont cherché ; Rayon moy. : distance moyenne choisie autour du lieu.'],
              ['Fiches', 'fiches du club ouvertes ; Carte : point du club touché sur la carte ; Favoris : ajouts aux favoris.'],
              ['Réserver / Confirmées', 'clics sur Réserver / réservations que le visiteur a ensuite déclarées faites.'],
              ['Site, Tél, GPS, Partages', 'clics vers le site du club, sur le téléphone, sur l’itinéraire, et partages de la fiche.'],
              ['Total', 'somme de tous ces gestes pour le club (c’est le « Clics sur les clubs » de l’onglet Fréquentation, club par club).'],
            ]}
          />
        </div>
      )}

      {/* ───────── RÉSERVATIONS & CLICS SORTANTS (/go/) ───────── */}
      {tab === 'reservations' && bk && (
        <div className="space-y-2">
          {/* Bloc 1 : Clics sortants prouvés côté serveur (/go/:offer, modèle « B protégé ») */}
          {ov?.outbound && (
            <div className="space-y-2">
              <section className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
                <Kpi
                  label="Clics bruts (/go/)"
                  value={ov.outbound.total}
                  sub="Total redirections hors propriétaire"
                />
                <Kpi
                  label="Clics valides"
                  value={ov.outbound.qualified}
                  sub={ov.outbound.total ? `${Math.round((ov.outbound.qualified / ov.outbound.total) * 100)} % des clics bruts` : 'Aucun clic'}
                />
                <Kpi
                  label="Golfeurs uniques"
                  value={ov.outbound.uniqueGolfers ?? 0}
                  sub="Empreinte du jour (sans suivi inter-jours)"
                />
                <Kpi
                  label="Clics filtrés (anti-fraude)"
                  value={ov.outbound.disqualified}
                  sub={
                    ov.outbound.byReason.length
                      ? ov.outbound.byReason.map((r) => `${DISQUALIFY_LABEL[r.reason] ?? r.reason} : ${r.count}`).join(' · ')
                      : 'Aucun robot ou doublon'
                  }
                />
                <Kpi
                  label="Partenaires / Clubs"
                  value={`${ov.outbound.byPartner.length} / ${ov.outbound.byGolf.length}`}
                  sub={ov.outbound.byPartner[0] ? `1er : ${PARTNER_LABEL[ov.outbound.byPartner[0].partner] ?? ov.outbound.byPartner[0].partner}` : 'Aucun clic'}
                />
                <Kpi
                  label="Comparateur ouvert"
                  value={ov.kpis.priceCompareOpens ?? 0}
                  sub={`${ov.kpis.authenticatedSessions ?? 0} sess. conn. · ${ov.kpis.guestSessions ?? 0} sans compte`}
                />
              </section>

              <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 md:grid-cols-2 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,0.95fr)_minmax(0,1.95fr)]">
                <section className="glass glass-rounded space-y-3 p-5">
                  <h2 className="text-lg font-semibold">Clics sortants par partenaire (/go/)</h2>
                  {!ov.outbound.byPartner.length ? (
                    <p className="text-sm text-muted">Aucun clic sortant enregistré sur cette période.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <SortTable className="w-full text-sm">
                        <thead className="border-b border-line text-left text-xs text-muted">
                          <tr>
                            <th className="py-1.5 pr-3">Partenaire</th>
                            <th className="px-2 py-1.5 text-right">Clics bruts</th>
                            <th className="px-2 py-1.5 text-right">Clics valides</th>
                            <th className="py-1.5 pl-2 text-right">Golfeurs uniques</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line tabular-nums">
                          {ov.outbound.byPartner.slice(0, 15).map((p) => (
                            <tr key={p.partner}>
                              <td className="py-2 pr-3 font-medium">{PARTNER_LABEL[p.partner] ?? p.partner}</td>
                              <td className="px-2 py-2 text-right text-muted">{p.total}</td>
                              <td className="px-2 py-2 text-right font-semibold text-fairway-700 dark:text-fairway-300">{p.qualified}</td>
                              <td className="py-2 pl-2 text-right font-medium">{p.uniqueGolfers ?? 0}</td>
                            </tr>
                          ))}
                        </tbody>
                      </SortTable>
                    </div>
                  )}
                </section>

                <section className="glass glass-rounded space-y-3 p-5">
                  <h2 className="text-lg font-semibold">Top clubs en clics sortants (/go/)</h2>
                  {!ov.outbound.byGolf.length ? (
                    <p className="text-sm text-muted">Aucun club cliqué sur cette période.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <SortTable className="w-full text-sm">
                        <thead className="border-b border-line text-left text-xs text-muted">
                          <tr>
                            <th className="py-1.5 pr-3">Club</th>
                            <th className="px-2 py-1.5 text-right">Clics bruts</th>
                            <th className="px-2 py-1.5 text-right">Clics valides</th>
                            <th className="py-1.5 pl-2 text-right">Golfeurs uniques</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line tabular-nums">
                          {ov.outbound.byGolf.slice(0, 15).map((g) => (
                            <tr key={g.golfId}>
                              <td className="py-2 pr-3 font-medium">
                                <Link to={`/golf/${encodeURIComponent(g.golfId)}`} className="hover:underline">
                                  {g.golfName}
                                </Link>
                              </td>
                              <td className="px-2 py-2 text-right text-muted">{g.total}</td>
                              <td className="px-2 py-2 text-right font-semibold text-fairway-700 dark:text-fairway-300">{g.qualified}</td>
                              <td className="py-2 pl-2 text-right font-medium">{g.uniqueGolfers ?? 0}</td>
                            </tr>
                          ))}
                        </tbody>
                      </SortTable>
                    </div>
                  )}
                </section>

                <section className="gf-tall glass glass-rounded space-y-3 p-5 md:col-span-2 xl:col-span-1">
                  <h2 className="text-lg font-semibold">Derniers clics sortants côté serveur ({ov.outbound.recent.length})</h2>
                  {!ov.outbound.recent.length ? (
                    <p className="text-sm text-muted">Aucun clic sortant enregistré.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <SortTable className="w-full text-xs">
                        <thead className="border-b border-line text-left text-[11px] text-muted">
                          <tr>
                            <th className="py-2 pr-2">Date</th>
                            <th className="px-1.5 py-2">Club</th>
                            <th className="px-1.5 py-2">Partenaire</th>
                            <th className="px-1.5 py-2">App</th>
                            <th className="px-1.5 py-2 text-right">Prix</th>
                            <th className="py-2 pl-1.5 text-right">Statut</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {ov.outbound.recent.slice(0, 30).map((r) => (
                            <tr key={r.id}>
                              <td className="py-2 pr-2 text-[11px] whitespace-nowrap text-muted tabular-nums">
                                {new Date(r.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                              </td>
                              <td className="max-w-[160px] truncate px-1.5 py-2 font-medium" title={r.golfName ?? r.golfId}>{r.golfName ?? r.golfId}</td>
                              <td className="px-1.5 py-2 text-[11px] whitespace-nowrap text-muted">{PARTNER_LABEL[r.partner] ?? r.partner}</td>
                              <td className="px-1.5 py-2 text-[11px] uppercase text-muted">{r.platform}</td>
                              <td className="px-1.5 py-2 text-right text-[11px] whitespace-nowrap tabular-nums">
                                {r.displayedPrice != null ? `${r.displayedPrice} ${r.currency ?? ''}`.trim() : '—'}
                              </td>
                              <td className="py-2 pl-1.5 text-right whitespace-nowrap">
                                <Badge tone={r.qualified ? 'green' : 'neutral'}>
                                  {r.qualified ? 'Valide' : (DISQUALIFY_LABEL[r.disqualifyReason ?? ''] ?? r.disqualifyReason ?? 'Filtré')}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </SortTable>
                    </div>
                  )}
                </section>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 md:grid-cols-2">
                <section className="glass glass-rounded space-y-3 p-5">
                  <h2 className="text-lg font-semibold">Clics sortants par jour (/go/)</h2>
                  {!(ov.outbound.byDay?.length) ? (
                    <p className="text-sm text-muted">Aucun clic quotidien sur cette période.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <SortTable className="w-full text-sm">
                        <thead className="border-b border-line text-left text-xs text-muted">
                          <tr>
                            <th className="py-1.5 pr-3">Jour (UTC)</th>
                            <th className="px-2 py-1.5 text-right">Clics bruts</th>
                            <th className="px-2 py-1.5 text-right">Clics valides</th>
                            <th className="py-1.5 pl-2 text-right">Golfeurs uniques</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line tabular-nums">
                          {[...ov.outbound.byDay].reverse().slice(0, 14).map((d) => (
                            <tr key={d.day}>
                              <td className="py-2 pr-3 font-medium">{d.day}</td>
                              <td className="px-2 py-2 text-right text-muted">{d.total}</td>
                              <td className="px-2 py-2 text-right font-semibold text-fairway-700 dark:text-fairway-300">{d.qualified}</td>
                              <td className="py-2 pl-2 text-right font-medium">{d.uniqueGolfers ?? 0}</td>
                            </tr>
                          ))}
                        </tbody>
                      </SortTable>
                    </div>
                  )}
                </section>

                <section className="glass glass-rounded space-y-3 p-5">
                  <h2 className="text-lg font-semibold">Clics sortants par plateforme (/go/)</h2>
                  {!ov.outbound.byPlatform.length ? (
                    <p className="text-sm text-muted">Aucun clic par plateforme sur cette période.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <SortTable className="w-full text-sm">
                        <thead className="border-b border-line text-left text-xs text-muted">
                          <tr>
                            <th className="py-1.5 pr-3">Plateforme</th>
                            <th className="px-2 py-1.5 text-right">Clics bruts</th>
                            <th className="px-2 py-1.5 text-right">Clics valides</th>
                            <th className="py-1.5 pl-2 text-right">Golfeurs uniques</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line tabular-nums">
                          {ov.outbound.byPlatform.map((p) => (
                            <tr key={p.platform}>
                              <td className="py-2 pr-3 font-medium">{PLATFORM_NAME[p.platform] ?? p.platform}</td>
                              <td className="px-2 py-2 text-right text-muted">{p.total}</td>
                              <td className="px-2 py-2 text-right font-semibold text-fairway-700 dark:text-fairway-300">{p.qualified}</td>
                              <td className="py-2 pl-2 text-right font-medium">{p.uniqueGolfers ?? 0}</td>
                            </tr>
                          ))}
                        </tbody>
                      </SortTable>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* Bloc 2 : Réservations déclarées par les golfeurs (retour d'expérience déclaratif) */}
          <section className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
            <Kpi label="Tentatives (déclaratif)" value={bk.summary.totalAttempts} sub={`${bk.summary.pending} en attente`} />
            <Kpi label="Réservations déclarées" value={bk.summary.confirmed} sub={`${bk.summary.notBooked} non réservées`} />
            <Kpi label="Taux déclaratif" value={`${bk.summary.conversionRate} %`} sub="Déclarées / tentatives" />
            <Kpi label="Invitations amis" value={bk.summary.withInvites} sub="Parties créées après résa" />
            <Kpi
              label="Web / iOS / Android"
              value={`${bk.summary.webCount} / ${bk.summary.iosCount} / ${bk.summary.androidCount ?? 0}`}
              sub="Répartition plateforme"
            />
          </section>

          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 md:grid-cols-2 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,2fr)]">
            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="text-lg font-semibold">Par où passent les réservations</h2>
              {!bk.byChannel.length ? (
                <p className="text-sm text-muted">Aucune tentative enregistrée sur cette période.</p>
              ) : (
                <ul className="space-y-2.5">
                  {bk.byChannel.map((c) => {
                    const pct = Math.round((c.attempts / maxChannel) * 100);
                    const conv = c.attempts ? Math.round((c.confirmed / c.attempts) * 100) : 0;
                    return (
                      <li key={c.channel} className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium">{CHANNEL_LABEL[c.channel] ?? c.channel}</span>
                          <span className="text-xs text-muted tabular-nums">
                            <strong className="text-ink">{c.confirmed}</strong> conf. / {c.attempts} tent. ({conv} %)
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-card-2">
                          <div className="h-full rounded-full bg-fairway-700 dark:bg-fairway-300" style={{ width: `${Math.max(pct, 4)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="text-lg font-semibold">Les golfs les plus réservés</h2>
              {!bk.topGolfs.length ? (
                <p className="text-sm text-muted">Aucun golf réservé sur cette période.</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {bk.topGolfs.map((g) => (
                    <li key={g.golfId} className="flex items-center justify-between gap-2 py-2">
                      <Link to={`/golf/${encodeURIComponent(g.golfId)}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                        {g.golfName}
                      </Link>
                      <span className="shrink-0 text-xs text-muted tabular-nums">
                        <strong className="text-ink">{g.confirmed}</strong> conf. / {g.attempts} tent.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          <section className="gf-tall glass glass-rounded space-y-3 p-5 md:col-span-2 xl:col-span-1">
            <h2 className="text-lg font-semibold">Toutes les réservations, les plus récentes en haut ({bk.recent.length})</h2>
            {!bk.recent.length ? (
              <p className="text-sm text-muted">Aucun événement enregistré.</p>
            ) : (
              <div className="overflow-x-auto">
                <SortTable className="w-full text-sm">
                  <thead className="border-b border-line text-left text-xs text-muted">
                    <tr>
                      <th className="py-2 pr-3">Date</th>
                      <th className="px-2 py-2">Club</th>
                      <th className="px-2 py-2">Canal</th>
                      <th className="px-2 py-2">App</th>
                      <th className="px-2 py-2">Partie</th>
                      <th className="px-2 py-2">Joueur</th>
                      <th className="py-2 pl-2 text-right">Statut</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {bk.recent.map((r) => {
                      const st = STATUS_BADGE[r.status] ?? STATUS_BADGE.attempted;
                      return (
                        <tr key={r.id}>
                          <td className="py-2 pr-3 text-xs whitespace-nowrap text-muted tabular-nums">
                            {new Date(r.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                          </td>
                          <td className="px-2 py-2 font-medium">{r.golfName}</td>
                          <td className="px-2 py-2 text-xs text-muted">{CHANNEL_LABEL[r.channel] ?? r.channel}</td>
                          <td className="px-2 py-2 text-xs uppercase text-muted">{r.platform}</td>
                          <td className="px-2 py-2 text-xs whitespace-nowrap tabular-nums">
                            {[r.playDate, r.timeFrom, r.players ? `${r.players}j` : null].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="px-2 py-2 text-xs text-muted">{r.userName || r.userEmail || 'Anonyme'}</td>
                          <td className="py-2 pl-2 text-right">
                            <Badge tone={st.tone}>{st.label}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </SortTable>
              </div>
            )}
          </section>
          </div>
          <Legend
            items={[
              ['Clics bruts (/go/)', 'toutes les redirections serveur vers un club ou une plateforme, appareils du propriétaire exclus.'],
              ['Clics valides', 'clics bruts après filtrage anti-fraude : robots/préchargements, doublons (même empreinte du jour + même offre en moins de 30 min) et cadences anormales (≥ 10 clics / 5 min) écartés.'],
              ['Golfeurs uniques', 'nombre d’empreintes journalières HMAC-SHA256 distinctes ayant généré au moins un clic valide. Le sel aléatoire est détruit chaque jour (zéro IP, zéro suivi dans le temps) ; sur plusieurs jours, il s’agit du cumul de golfeurs uniques par jour. Conservation des lignes détaillées : 90 jours.'],
              ['Tentatives (déclaratif)', 'clics sur Réserver côté client. « En attente » : le visiteur n’a pas encore dit s’il a réservé.'],
              ['Confirmées (déclaratif)', 'le visiteur est revenu et a répondu « Oui, j’ai réservé ». C’est sa déclaration : le club ne nous envoie pas de confirmation. « Non réservées » : il a répondu non.'],
              ['Conversion', 'sur 100 tentatives déclaratives, combien sont confirmées par le golfeur.'],
              ['Invitations amis', 'réservations rattachées à une partie créée dans GolFissa pour inviter des amis.'],
              ['Web / iOS / Android', 'd’où le visiteur a cliqué sur Réserver : site, app iPhone, app Android.'],
            ]}
          />
        </div>
      )}

    </div>
  );
}
