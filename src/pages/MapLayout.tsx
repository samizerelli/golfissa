import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Globe2, List, Loader2, LocateFixed, Map as MapIcon, MapPin, SlidersHorizontal, User, X } from 'lucide-react';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Link, Outlet, useMatch, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import type { GolfSummary, RadiusKm } from '../../shared/types';
import { RADII_KM } from '../../shared/types';
import { HOME_SEO_COPY, localizedPath } from '../../shared/seoLocales';
import { ActionRail, useRail } from '../components/ActionRail';
import { SectionBoundary } from '../components/ErrorBoundary';
import { FiltersModal } from '../components/FiltersModal';
import { InviteForm } from '../components/InviteScreen';
import { BrandLogo } from '../components/Logo';
import { MapView } from '../components/MapView';
import { RatingBadge, ResultsList } from '../components/ResultsList';
import { LocateError, LocateInline, LocationSearch, useLocate } from '../components/SearchControls';
import { useAutoLocate } from '../components/SearchForm';
import { Button, cx, haptic } from '../components/ui';
import { useI18n } from '../i18n';
import { trackEvent } from '../lib/analytics';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { resolveDisplayPrice } from '../lib/booking';
import { isNative, PUBLIC_ORIGIN, registerBackHandler } from '../lib/platform';
import { formatCheckedTime, formatMonthDay, formatShortObservedDate, visitorClosureOn } from '../lib/prices';
import { useSeo, useSeoLocale } from '../lib/seo';
import { useSettings } from '../lib/settings';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useResults } from '../lib/useResults';
import { todayStr, useSearch } from '../state/search';

interface Ctx {
  cardRefs: MutableRefObject<Map<string, HTMLElement>>;
  desktop: boolean;
  inviteGolf: GolfSummary | null;
  locating: boolean;
  geoError: boolean;
}
const useLayout = () => useOutletContext<Ctx>();

type MobileView = 'list' | 'map';

/** Fait défiler uniquement la liste (scrollIntoView déplacerait aussi la carte). */
function scrollListTo(el: HTMLElement | undefined) {
  const sc = el?.closest<HTMLElement>('[data-scroll]');
  if (!el || !sc) return;
  sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8, behavior: 'smooth' });
}

/**
 * Filtres recopiés dans l'adresse (?holes=&players=&radius=) ; la date et l'horaire restent calculés en direct.
 */
function useFiltersInUrl() {
  const { criteria: c, radius } = useSearch();
  const [, setParams] = useSearchParams();
  useEffect(() => {
    const next: Record<string, string> = { holes: c.holes, players: String(c.players), radius: String(radius) };
    if (c.minRating > 0) next.minRating = String(c.minRating);
    if (c.onlyFavorites) next.favorites = '1';
    if (c.onlineBookingOnly) next.online = '1';
    setParams(next, { replace: true });
  }, [c.holes, c.minRating, c.onlyFavorites, c.onlineBookingOnly, c.players, radius, setParams]);
}

/** Écran d'accueil (route « / » ou « /:lang ») : liste claire et lisible des golfs disponibles. */
export function HomeScreen() {
  const { cardRefs, locating, geoError } = useLayout();
  const seoLocale = useSeoLocale();
  const seo = HOME_SEO_COPY[seoLocale];
  const canonicalPath = localizedPath(seoLocale, '/');
  const jsonLd = useMemo(
    () => ({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'GolFissa',
      inLanguage: seoLocale,
      url: `${PUBLIC_ORIGIN}${canonicalPath}`,
    }),
    [seoLocale, canonicalPath],
  );
  useSeo({
    lang: seoLocale,
    title: seo.title,
    description: seo.description,
    canonicalPath,
    hreflangBasePath: '/',
    jsonLd,
  });
  useFiltersInUrl();
  return (
    <div className="flex min-h-full flex-col">
      <ResultsList cardRefs={cardRefs} locating={locating} geoError={geoError} />
    </div>
  );
}

/** Écran d'invitation (route « /inviter/:id ») */
export function InviteRoute() {
  const { inviteGolf } = useLayout();
  return (
    <div className="flex min-h-full flex-col">
      <InviteForm golf={inviteGolf} />
    </div>
  );
}

/**
 * Mise en page 100 % statique et simple (aucun tiroir glissable, aucune poignée à redimensionner) :
 * - Mobile : en-tête fixe avec Connexion / S'inscrire + recherche + bouton Filtres + 2 gros onglets Liste | Carte.
 * - Ordinateur : barre supérieure fixe + 2 colonnes fixes 50 % Liste à gauche / 50 % Carte dégagée à droite.
 */
export function MapLayout() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { setOpen: setRailOpen } = useRail();
  const navigate = useNavigate();
  const devPreviewIos =
    import.meta.env.DEV &&
    (() => {
      try {
        return new URLSearchParams(window.location.search).get('preview_ios') === '1' || sessionStorage.getItem('gf.devPreviewIos') === '1';
      } catch {
        return false;
      }
    })();
  const desktop = useMediaQuery('(min-width: 1024px)') && !devPreviewIos;
  const invite = useMatch('/inviter/:id');
  const inviteId = invite?.params.id ? decodeURIComponent(invite.params.id) : null;

  const {
    origin,
    radius,
    setRadius,
    criteria,
    draft,
    setCriteria,
    fitTrigger,
    viewport,
    setViewport,
    selectedId,
    setSelectedId,
    hoverId,
    mapHint,
  } = useSearch();
  const { visible, all, avail, golfsQ } = useResults();
  const { money, convert } = useSettings();
  const loc = useLocate();
  useAutoLocate(loc);

  const cardRefs = useRef(new Map<string, HTMLElement>());
  const [mobileView, setMobileView] = useState<MobileView>(() => {
    if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('screen') === 'map') return 'map';
    return 'list';
  });
  const [filtersOpen, setFiltersOpen] = useState(() => import.meta.env.DEV && new URLSearchParams(window.location.search).get('screen') === 'filters');

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const onScreen = (e: Event) => {
      const screen = (e as CustomEvent<string>).detail;
      if (screen === 'list') {
        setFiltersOpen(false);
        setMobileView('list');
      } else if (screen === 'map') {
        setFiltersOpen(false);
        setMobileView('map');
      } else if (screen === 'filters') {
        setFiltersOpen(true);
      }
    };
    window.addEventListener('gf-dev-screen', onScreen);
    return () => window.removeEventListener('gf-dev-screen', onScreen);
  }, []);

  const fromList = inviteId ? (all.find((g) => g.id === inviteId) ?? null) : null;
  const detail = useQuery({
    queryKey: ['golf', inviteId],
    queryFn: () => api.golf(inviteId!),
    enabled: !!inviteId && !fromList,
    staleTime: 10 * 60_000,
  });
  const inviteGolf = fromList ?? detail.data ?? null;

  // Nombre de filtres personnalisés actifs (badge clair sur le bouton « Filtres »)
  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (draft.holes !== 'any') n += 1;
    if (draft.minRating > 0) n += 1;
    if (draft.onlyFavorites) n += 1;
    if (draft.onlineBookingOnly) n += 1;
    if (draft.twilight) n += 1;
    if (draft.players !== 2) n += 1;
    if (draft.date !== todayStr()) n += 1;
    if (radius !== 25) n += 1;
    return n;
  }, [draft.holes, draft.minRating, draft.onlyFavorites, draft.onlineBookingOnly, draft.twilight, draft.players, draft.date, radius]);

  // Changement de route : retour en haut du panneau
  useEffect(() => {
    document.querySelectorAll<HTMLElement>('[data-scroll]').forEach((el) => el.scrollTo({ top: 0 }));
  }, [inviteId, desktop]);

  // Bouton retour Android sur la vue Carte mobile : fermer la fiche sélectionnée puis revenir à la Liste
  useEffect(() => {
    if (desktop || inviteId || filtersOpen || mobileView !== 'map') return;
    return registerBackHandler(() => {
      if (selectedId) {
        setSelectedId(null);
        return true;
      }
      setMobileView('list');
      return true;
    });
  }, [desktop, inviteId, filtersOpen, mobileView, selectedId, setSelectedId]);

  const golfsOnMap = useMemo(() => (inviteId ? (inviteGolf ? [inviteGolf] : []) : visible), [inviteId, inviteGolf, visible]);

  const selectedMapGolf = useMemo(
    () => (!desktop && mobileView === 'map' && selectedId ? (golfsOnMap.find((g) => g.id === selectedId) ?? null) : null),
    [desktop, mobileView, selectedId, golfsOnMap],
  );

  const insets = useMemo(
    () =>
      desktop
        ? { top: 16, bottom: 16, left: 16, right: 80 }
        : { top: 12, bottom: selectedMapGolf ? 156 : 16, left: 12, right: 12 },
    [desktop, selectedMapGolf],
  );

  const priceBadgeFor = useCallback(
    (
      g: GolfSummary,
    ): { pinText: string; cardText: string; subLabel: string; kind: 'slot' | 'indicative' | 'community'; live: boolean; verified: boolean } | null => {
      const dp = resolveDisplayPrice(g, criteria, avail?.[g.id], convert);
      if (!dp) return null;
      const formatted = money(dp.amount, dp.currency).text;
      if (dp.kind === 'indicative') {
        const subLabel = dp.clubOutOfPeriod
          ? t('price.clubOutOfPeriod')
          : dp.observedFor
            ? t('price.indicativeChecked', { d: formatShortObservedDate(dp.observedFor, locale) })
            : dp.fromDate && dp.toDate
              ? `${t('price.indicativeTag')} · ${formatMonthDay(dp.fromDate, locale)}–${formatMonthDay(dp.toDate, locale)}`
              : t('price.indicativeTag');
        return {
          pinText: `≈ ${formatted}`,
          cardText: dp.clubOutOfPeriod ? `≈ ${formatted}` : t('price.approxFrom', { p: formatted }),
          subLabel,
          kind: 'indicative',
          live: false,
          verified: false,
        };
      }
      const liveTime = dp.live ? formatCheckedTime(dp.checkedAt, locale) : null;
      return {
        pinText: formatted,
        cardText: formatted,
        subLabel: dp.live
          ? liveTime
            ? t('price.liveShortAt', { t: liveTime })
            : t('price.liveShort')
          : dp.verified
            ? t('price.verifiedClubShort')
            : t('price.officialClubShort'),
        kind: dp.kind,
        live: dp.live,
        verified: dp.verified,
      };
    },
    [money, convert, avail, criteria, locale, t],
  );
  const labelFor = useCallback((g: GolfSummary) => priceBadgeFor(g)?.pinText ?? null, [priceBadgeFor]);

  const selectFromMap = useCallback(
    (id: string) => {
      if (inviteId) return;
      haptic();
      const clicked = golfsOnMap.find((g) => g.id === id);
      trackEvent({ type: 'golf_map_click', golfId: id, golfName: clicked?.name ?? null });
      setSelectedId(id);
      if (desktop) setTimeout(() => scrollListTo(cardRefs.current.get(id)), 150);
    },
    [desktop, golfsOnMap, inviteId, setSelectedId],
  );

  const locating = !origin && !loc.error && !loc.autoFailed;
  const ctx: Ctx = { cardRefs, desktop, inviteGolf, locating, geoError: Boolean(loc.error) };
  const outlet = (
    <Suspense fallback={<div className="skeleton mt-2 h-40 w-full rounded-[24px]" aria-hidden />}>
      <Outlet context={ctx} />
    </Suspense>
  );

  const filterButton = (
    <button
      type="button"
      onClick={() => {
        haptic();
        setFiltersOpen(true);
      }}
      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-fairway-700 bg-fairway-700/10 px-3.5 text-sm font-semibold text-fairway-700 transition-colors hover:bg-fairway-700/15 active:scale-[0.98] dark:border-fairway-300 dark:bg-fairway-300/15 dark:text-fairway-300 dark:hover:bg-fairway-300/20"
    >
      <SlidersHorizontal className="size-4 shrink-0" aria-hidden />
      <span>{t('bar.filters')}</span>
      {activeFilterCount > 0 && (
        <span className="grid size-5 place-items-center rounded-full bg-fairway-700 text-[11px] font-bold text-white dark:bg-fairway-300 dark:text-fairway-950">
          {activeFilterCount}
        </span>
      )}
    </button>
  );

  const accountActions = user ? (
    <button
      type="button"
      onClick={() => {
        haptic();
        setRailOpen('account');
      }}
      className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-line bg-white px-3 text-sm font-semibold text-ink hover:bg-black/[0.03] dark:bg-white/10"
    >
      <User className="size-4 text-fairway-700 dark:text-fairway-300" aria-hidden />
      <span className="max-w-[110px] truncate">{user.name || t('rail.short.account')}</span>
    </button>
  ) : (
    <Link
      to="/connexion"
      className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full bg-fairway-700 px-3.5 text-xs font-semibold text-white shadow-xs hover:bg-fairway-600 sm:text-sm dark:bg-fairway-300 dark:text-fairway-950"
    >
      <User className="size-3.5 shrink-0" aria-hidden />
      <span>{desktop ? t('auth.cta') : t('auth.title')}</span>
    </Link>
  );

  // Sur la vue Liste (mobile et ordinateur), ResultsList affiche déjà le chargement pendant la localisation :
  // on n'affiche la pastille séparée « Localisation… » que sur la vue Carte mobile pour éviter tout doublon.
  const showLocatingBanner = !loc.error && loc.busy && !origin && !desktop && mobileView === 'map';
  const geoStatusBanner = !inviteId && (loc.error || showLocatingBanner || loc.autoFailed) ? (
    <div className="mb-3 space-y-2">
      <LocateError loc={loc} />
      {showLocatingBanner && (
        <div role="status" className="flex items-center gap-2 rounded-2xl border border-line bg-white/95 px-3.5 py-2.5 text-sm text-muted dark:bg-white/10">
          <Loader2 className="size-4 shrink-0 animate-spin text-fairway-700 dark:text-fairway-300" aria-hidden />
          <span>{t('search.locating')}</span>
        </div>
      )}
      {!loc.error && !loc.busy && loc.autoFailed && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-white/95 px-3.5 py-2 text-sm dark:bg-white/10">
          <span className="text-muted">
            {origin?.label ? t('geo.autoFailedWithPlace', { place: origin.label }) : t('geo.autoFailed')}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={loc.locateByIp}
              disabled={loc.ipBusy}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-fairway-700 px-3 text-xs font-semibold text-white dark:bg-fairway-300 dark:text-fairway-950"
            >
              {loc.ipBusy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Globe2 className="size-3.5" aria-hidden />}
              {loc.ipBusy ? t('geo.ipLoading') : t('geo.useIp')}
            </button>
            <button
              type="button"
              onClick={() => loc.locate()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-xs font-semibold text-ink dark:bg-white/10"
            >
              <LocateFixed className="size-3.5" aria-hidden />
              {t('geo.retry')}
            </button>
            <button
              type="button"
              onClick={loc.clearAutoFailed}
              aria-label={t('common.close')}
              className="grid size-8 place-items-center rounded-full text-muted hover:bg-black/5 hover:text-ink dark:hover:bg-white/10"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  ) : null;

  // ─────────────── ORDINATEUR : barre supérieure fixe + 2 colonnes fixes 50 % Liste / 50 % Carte ───────────────
  if (desktop) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <header className="relative z-[1100] flex shrink-0 items-center gap-3 border-b border-line bg-white/95 px-5 py-2.5 backdrop-blur-md dark:bg-[#0d1f18]/95">
          <Link to="/" className="flex shrink-0 items-center" aria-label="GolFissa">
            <BrandLogo size="md" />
          </Link>

          <div className="mx-auto flex min-w-0 flex-1 max-w-2xl items-center gap-2">
            <LocationSearch compact className="min-w-0 flex-1" trailing={<LocateInline loc={loc} compact />} />
            <select
              aria-label={t('s1.radius')}
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value) as RadiusKm)}
              className="h-11 shrink-0 rounded-full border border-line bg-white px-3 text-sm font-semibold text-ink dark:bg-white/10"
            >
              {RADII_KM.map((r) => (
                <option key={r} value={r}>
                  {r} km
                </option>
              ))}
            </select>
            <input
              type="date"
              aria-label={t('s1.date')}
              min={todayStr()}
              value={draft.date}
              onChange={(e) => {
                if (e.target.value) setCriteria({ date: e.target.value });
              }}
              className="h-11 shrink-0 rounded-full border border-line bg-white px-3 text-sm font-medium text-ink dark:bg-white/10"
            />
            {filterButton}
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {!isNative() && (
              <Link to="/golfs" className="hidden text-sm font-medium text-muted underline-offset-2 hover:text-ink hover:underline xl:inline">
                {t('s2.quickCities')}
              </Link>
            )}
            {accountActions}
          </div>
        </header>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside
            aria-label={t('results.list')}
            className="courses-surface flex w-[48%] max-w-[600px] min-w-[420px] shrink-0 flex-col border-r border-line"
          >
            <div data-scroll className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-6">
              {geoStatusBanner}
              {outlet}
            </div>
          </aside>

          <div className="relative min-w-0 flex-1">
            <SectionBoundary resetKey={inviteId ?? 'search-desktop'}>
              <MapView
                origin={origin}
                golfs={golfsOnMap}
                radiusKm={radius}
                fitTrigger={fitTrigger}
                hasViewport={!!viewport}
                selectedId={inviteId ?? selectedId}
                onSelect={selectFromMap}
                onViewportChange={setViewport}
                unnamedLabel={t('card.unnamed')}
                labelFor={labelFor}
                insets={insets}
                showRadius={!inviteId && !viewport}
                focus={inviteId ? inviteGolf : null}
                highlightId={inviteId ? null : hoverId}
                hint={mapHint}
              />
            </SectionBoundary>
            <ActionRail />
          </div>
        </div>

        <FiltersModal open={filtersOpen} onClose={() => setFiltersOpen(false)} resultCount={visible.length} loading={golfsQ.isFetching} loc={loc} />
      </div>
    );
  }

  // ─────────────── MOBILE : 100 % statique (En-tête + Recherche/Filtres + Onglets Liste | Carte + Barre bas) ───────────────
  const selectedPrice = selectedMapGolf ? priceBadgeFor(selectedMapGolf) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white dark:bg-[#0d1f18]">
      {/* En-tête statique fixe */}
      <header className="relative z-[1100] shrink-0 space-y-2 border-b border-line bg-white/98 px-3 pt-[max(0.5rem,var(--gf-safe-top))] pb-2.5 dark:bg-[#0d1f18]/98">
        <div className="flex items-center justify-between gap-2">
          <Link to="/" className="flex shrink-0 items-center" aria-label="GolFissa">
            <BrandLogo size="sm" />
          </Link>
          {accountActions}
        </div>

        {!inviteId && (
          <>
            {/* Ligne 2 : Recherche lieu + bouton Filtres statique bien visible */}
            <div className="flex items-center gap-2">
              <LocationSearch compact className="min-w-0 flex-1" trailing={<LocateInline loc={loc} compact />} />
              {filterButton}
            </div>

            {/* Ligne 3 : 2 gros boutons fixes Liste | Carte (encadré vert + fond vert clair quand inactif) */}
            <div
              role="tablist"
              aria-label={t('results.list')}
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileView === 'list'}
                onClick={() => {
                  haptic();
                  setMobileView('list');
                }}
                className={cx(
                  'flex h-11 items-center justify-center gap-2 rounded-full border text-[15px] font-semibold transition-colors active:scale-[0.98]',
                  mobileView === 'list'
                    ? 'border-fairway-700 bg-fairway-700 text-white shadow-sm dark:border-fairway-300 dark:bg-fairway-300 dark:text-fairway-950'
                    : 'border-fairway-700 bg-fairway-700/10 text-fairway-700 hover:bg-fairway-700/15 dark:border-fairway-300 dark:bg-fairway-300/15 dark:text-fairway-300 dark:hover:bg-fairway-300/20',
                )}
              >
                <List className="size-4 shrink-0" aria-hidden />
                <span>
                  {t('home.tabList')}
                  {origin && golfsQ.data ? ` (${visible.length})` : ''}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileView === 'map'}
                onClick={() => {
                  haptic();
                  setMobileView('map');
                }}
                className={cx(
                  'flex h-11 items-center justify-center gap-2 rounded-full border text-[15px] font-semibold transition-colors active:scale-[0.98]',
                  mobileView === 'map'
                    ? 'border-fairway-700 bg-fairway-700 text-white shadow-sm dark:border-fairway-300 dark:bg-fairway-300 dark:text-fairway-950'
                    : 'border-fairway-700 bg-fairway-700/10 text-fairway-700 hover:bg-fairway-700/15 dark:border-fairway-300 dark:bg-fairway-300/15 dark:text-fairway-300 dark:hover:bg-fairway-300/20',
                )}
              >
                <MapIcon className="size-4 shrink-0" aria-hidden />
                <span>{t('home.tabMap')}</span>
              </button>
            </div>
          </>
        )}
      </header>

      {/* Bandeau géolocalisation visible sur Liste ET sur Carte */}
      {geoStatusBanner && <div className="shrink-0 bg-white px-3 pt-2.5 dark:bg-[#0d1f18]">{geoStatusBanner}</div>}

      {/* Corps principal statique : Liste plein écran OU Carte plein écran */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* Liste (toujours montée sur l'accueil pour conserver SEO, filtres URL et position de défilement) */}
        <div
          data-scroll
          className={cx(
            'courses-surface h-full overflow-y-auto px-3 pt-3 pb-6',
            !inviteId && mobileView === 'map' && 'hidden',
          )}
        >
          {outlet}
        </div>

        {/* Carte plein écran statique (affichée uniquement quand l'onglet Carte est actif) */}
        {!inviteId && mobileView === 'map' && (
          <div className="relative size-full">
            <SectionBoundary resetKey="search-mobile-map">
              <MapView
                origin={origin}
                golfs={golfsOnMap}
                radiusKm={radius}
                fitTrigger={fitTrigger}
                hasViewport={!!viewport}
                selectedId={selectedId}
                onSelect={selectFromMap}
                onViewportChange={setViewport}
                unnamedLabel={t('card.unnamed')}
                labelFor={labelFor}
                insets={insets}
                showRadius={!viewport}
                focus={null}
                highlightId={hoverId}
                hint={mapHint}
              />
            </SectionBoundary>

            {/* Aide discrète tant qu'aucun golf n'est sélectionné */}
            {!selectedMapGolf && golfsOnMap.length > 0 && (
              <div className="pointer-events-none absolute inset-x-3 top-3 z-[1040] flex justify-center">
                <span className="rounded-full border border-black/10 bg-white/95 px-3.5 py-1.5 text-xs font-medium text-ink shadow-md">
                  {t('home.tapPinHint')}
                </span>
              </div>
            )}

            {/* Fiche fixe unique en bas de la carte quand on touche un golf (aucun tiroir à glisser) */}
            {selectedMapGolf && (
              <div className="courses-surface absolute inset-x-3 bottom-3 z-[1050] rounded-2xl border border-black/10 bg-white p-3.5 shadow-[0_12px_32px_rgba(15,26,36,0.22)]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <RatingBadge golf={selectedMapGolf} />
                      <h3 className="truncate text-base font-bold text-ink">{selectedMapGolf.name || t('card.unnamed')}</h3>
                    </div>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                      <MapPin className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">
                        {[
                          selectedMapGolf.address,
                          selectedMapGolf.distanceKm != null
                            ? `${selectedMapGolf.distanceKm.toLocaleString(locale, { maximumFractionDigits: 1 })} km`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {selectedPrice ? (
                      <span className="text-right leading-tight">
                        <span
                          className={cx(
                            'block tabular-nums',
                            selectedPrice.kind === 'indicative'
                              ? 'text-sm font-medium text-muted'
                              : 'text-base font-bold text-fairway-700 dark:text-fairway-300',
                          )}
                        >
                          {selectedPrice.cardText}
                        </span>
                        <span
                          className={cx(
                            'block text-[10px]',
                            selectedPrice.kind === 'indicative'
                              ? 'font-normal text-muted'
                              : selectedPrice.live || selectedPrice.verified
                                ? 'font-semibold text-fairway-700 dark:text-fairway-300'
                                : 'font-semibold text-ink/70 dark:text-white/75',
                          )}
                        >
                          {selectedPrice.subLabel}
                        </span>
                      </span>
                    ) : selectedMapGolf.access !== 'members' &&
                      !visitorClosureOn(selectedMapGolf.visitorClosed, new Date(`${criteria.date}T12:00:00`)) ? (
                      <span
                        className="rounded-full bg-black/[0.05] px-2 py-0.5 text-xs font-semibold text-muted dark:bg-white/10"
                        title={t('price.notPublishedByClub')}
                        aria-label={t('price.notPublishedByClub')}
                      >
                        {t('price.onSite')}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      aria-label={t('common.close')}
                      className="grid size-8 place-items-center rounded-full bg-black/[0.06] text-ink"
                    >
                      <X className="size-4" aria-hidden />
                    </button>
                  </div>
                </div>
                <Button
                  variant="primary"
                  className="mt-3 h-11 w-full rounded-xl text-sm font-semibold"
                  onClick={() => {
                    haptic();
                    navigate(`/golf/${encodeURIComponent(selectedMapGolf.id)}`);
                  }}
                >
                  <span>{t('home.openGolf')}</span>
                  <ChevronRight className="size-4" aria-hidden />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Barre de navigation fixe en bas (ne recouvre jamais la liste ni la carte) */}
      <ActionRail />

      <FiltersModal open={filtersOpen} onClose={() => setFiltersOpen(false)} resultCount={visible.length} loading={golfsQ.isFetching} loc={loc} />
    </div>
  );
}
