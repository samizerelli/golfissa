import { useQuery } from '@tanstack/react-query';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Link, Outlet, useMatch, useOutletContext, useSearchParams } from 'react-router-dom';
import type { Currency, GolfSummary } from '../../shared/types';
import { ActionRail } from '../components/ActionRail';
import { SectionBoundary } from '../components/ErrorBoundary';
import { BottomSheet, SHEET_LIST_RATIO, SHEET_PEEK, SHEET_UNDER_FILTERS_RATIO, type Snap } from '../components/BottomSheet';
import { InviteForm } from '../components/InviteScreen';
import { Logo } from '../components/Logo';
import { MapView } from '../components/MapView';
import { MobileSearchBar } from '../components/MobileSearchBar';
import { ResultsList } from '../components/ResultsList';
import { SearchForm } from '../components/SearchForm';
import { haptic } from '../components/ui';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { trackEvent } from '../lib/analytics';
import { pricePerPerson } from '../lib/criteria';
import { isNative, PUBLIC_ORIGIN, registerBackHandler } from '../lib/platform';
import { cheapestGreenFee, isOutsideDatedPrices } from '../lib/prices';
import { useSeo } from '../lib/seo';
import { useSettings } from '../lib/settings';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useResults } from '../lib/useResults';
import { useSearch } from '../state/search';

interface Ctx {
  cardRefs: MutableRefObject<Map<string, HTMLElement>>;
  desktop: boolean;
  inviteGolf: GolfSummary | null;
}
const useLayout = () => useOutletContext<Ctx>();

/** Fait défiler uniquement la liste (scrollIntoView déplacerait aussi la carte). */
function scrollListTo(el: HTMLElement | undefined) {
  const sc = el?.closest<HTMLElement>('[data-scroll]');
  if (!el || !sc) return;
  sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8, behavior: 'smooth' });
}

/**
 * Filtres recopiés dans l'adresse (?holes=&players=&radius=) ; la date et l'horaire restent calculés en direct
 * (lever du soleil + heure actuelle) pour qu'un rechargement ne restaure jamais un ancien créneau.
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

const HOME_SEO = {
  fr: {
    title: 'GolFissa — Trouvez un golf, comparez les green fees et réservez',
    description:
      'Trouvez un golf près de chez vous ou de votre lieu de vacances, comparez les green fees en direct sans commission et invitez vos amis à jouer.',
  },
  en: {
    title: 'GolFissa — Find golf courses, compare green fees & book direct',
    description:
      'Find golf courses near you or your holiday destination, compare direct green fees with 0% commission, and invite friends to play.',
  },
  es: {
    title: 'GolFissa — Encuentra campos de golf, compara green fees y reserva',
    description:
      'Encuentra campos de golf cerca de ti o de tu destino, compara tarifas directas sin comisiones e invita a tus amigos a jugar.',
  },
} as const;

const HOME_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'GolFissa',
  url: `${PUBLIC_ORIGIN}/`,
};

/** Écran d'arrivée (route « / ») : filtres et golfs disponibles. Sur ordinateur, la liste est dans un panneau à droite. */
export function HomeScreen() {
  const { cardRefs, desktop } = useLayout();
  const { lang } = useI18n();
  const seo = HOME_SEO[lang] ?? HOME_SEO.fr;
  useSeo({ title: seo.title, description: seo.description, canonicalPath: '/', jsonLd: HOME_JSON_LD });
  useFiltersInUrl();
  return (
    <div className="animate-rise flex min-h-full flex-col">
      {desktop ? <SearchForm /> : <ResultsList cardRefs={cardRefs} compact />}
    </div>
  );
}

/** Écran 3 (route « /inviter/:id ») */
export function InviteRoute() {
  const { inviteGolf } = useLayout();
  return (
    <div className="animate-rise flex min-h-full flex-col">
      <InviteForm golf={inviteGolf} />
    </div>
  );
}

/**
 * Mise en page commune aux 3 écrans : carte plein écran toujours visible en fond,
 * panneau de verre à gauche (tiroir à 3 crans sur mobile), menu d'actions à droite.
 */
export function MapLayout() {
  const { t } = useI18n();
  const desktop = useMediaQuery('(min-width: 1024px)');
  // Grands écrans : liste plus large pour afficher le nom complet des clubs sur une ligne
  const wide = useMediaQuery('(min-width: 1440px)');
  const mid = useMediaQuery('(min-width: 1280px)');
  const invite = useMatch('/inviter/:id');
  const inviteId = invite?.params.id ? decodeURIComponent(invite.params.id) : null;
  const { origin, radius, criteria, fitTrigger, viewport, setViewport, selectedId, setSelectedId, hoverId, mapHint } = useSearch();
  const { visible, all, avail } = useResults();
  const { money, convert } = useSettings();
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const [snap, setSnap] = useState<Snap>('half');
  const [sheetScroll, setSheetScroll] = useState(0);
  // Mobile : filtres tout en haut, carte au milieu, liste en bas (hauteur des filtres mesurée en direct)
  const topBarRef = useRef<HTMLDivElement>(null);
  const [topBarH, setTopBarH] = useState(0);
  const filtersOnTop = !desktop && !inviteId;
  useEffect(() => {
    const el = topBarRef.current;
    if (!filtersOnTop || !el) {
      setTopBarH(0);
      return;
    }
    const ro = new ResizeObserver(() => setTopBarH(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [filtersOnTop]);

  const fromList = inviteId ? (all.find((g) => g.id === inviteId) ?? null) : null;
  const detail = useQuery({ queryKey: ['golf', inviteId], queryFn: () => api.golf(inviteId!), enabled: !!inviteId && !fromList, staleTime: 10 * 60_000 });
  const inviteGolf = fromList ?? detail.data ?? null;

  // Chaque changement d'écran repart du haut du panneau ; sur mobile, le tiroir reprend sa hauteur par défaut
  useEffect(() => {
    document.querySelectorAll<HTMLElement>('[data-scroll]').forEach((el) => el.scrollTo({ top: 0 }));
    // Recherche : la liste d'abord, avec une bande de carte au-dessus ; invitation : plein écran
    if (!desktop) setSnap(inviteId ? 'full' : 'half');
  }, [inviteId, desktop]);

  // Bouton retour Android : si le tiroir liste est en plein écran sur l'accueil, le ramener à mi-hauteur avant de quitter
  useEffect(() => {
    if (desktop || inviteId || snap !== 'full') return;
    return registerBackHandler(() => {
      setSnap('half');
      return true;
    });
  }, [desktop, inviteId, snap]);

  const golfsOnMap = useMemo(() => (inviteId ? (inviteGolf ? [inviteGolf] : []) : visible), [inviteId, inviteGolf, visible]);
  const insets = useMemo(
    () =>
      desktop
        ? { top: 0, bottom: 0, left: !inviteId ? (wide ? 952 : mid ? 892 : 872) : 460, right: inviteId ? 440 : 90 }
        : filtersOnTop
          ? {
              top: topBarH,
              bottom: snap === 'peek' ? SHEET_PEEK : Math.round((window.innerHeight - topBarH - 8) * (snap === 'half' ? SHEET_UNDER_FILTERS_RATIO : 1)),
              left: 0,
              right: 0,
            }
          : { top: 48, bottom: snap === 'peek' ? SHEET_PEEK : Math.round(window.innerHeight * SHEET_LIST_RATIO), left: 0, right: 0 },
    [desktop, wide, mid, inviteId, snap, filtersOnTop, topBarH],
  );

  const labelFor = useCallback(
    (g: GolfSummary) => {
      const list: { amount: number; currency: Currency }[] = [];
      const a = avail?.[g.id];
      if (a?.status === 'available' && a.minPrice != null) list.push({ amount: a.minPrice, currency: a.currency ?? 'EUR' });
      const outsideDated = isOutsideDatedPrices(g.prices, new Date(`${criteria.date}T12:00:00`));
      const p = pricePerPerson(g, criteria) ?? (!outsideDated ? cheapestGreenFee(g, convert) : null);
      if (p) list.push({ amount: p.amount, currency: p.currency });
      for (const o of g.offers ?? []) {
        if (o.amount != null) list.push({ amount: o.amount, currency: o.currency });
      }
      if (!list.length) {
        if (g.communityPrice) return money(g.communityPrice.amount, g.communityPrice.currency).text;
        return null;
      }
      let best = list[0];
      let bestVal = convert(best.amount, best.currency) ?? best.amount;
      for (let i = 1; i < list.length; i++) {
        const val = convert(list[i].amount, list[i].currency) ?? list[i].amount;
        if (val < bestVal) {
          best = list[i];
          bestVal = val;
        }
      }
      return money(best.amount, best.currency).text;
    },
    [money, convert, avail, criteria],
  );

  // Clic sur un marqueur : la carte correspondante de la liste est mise en surbrillance et amenée à l'écran
  const selectFromMap = useCallback(
    (id: string) => {
      if (inviteId) return;
      haptic();
      const clicked = golfsOnMap.find((g) => g.id === id);
      trackEvent({ type: 'golf_map_click', golfId: id, golfName: clicked?.name ?? null });
      setSelectedId(id);
      if (!desktop) setSnap((s) => (s === 'peek' ? 'half' : s));
      setTimeout(() => scrollListTo(cardRefs.current.get(id)), 350);
    },
    [desktop, golfsOnMap, inviteId, setSelectedId],
  );

  const ctx: Ctx = { cardRefs, desktop, inviteGolf };
  const content = (
    <Suspense fallback={<div className="skeleton mt-2 h-40 w-full rounded-[24px]" aria-hidden />}>
      <Outlet context={ctx} />
    </Suspense>
  );

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      <SectionBoundary resetKey={inviteId ?? 'search'}>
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

      {desktop ? (
        <aside className="filters-surface glass glass-rounded absolute top-4 bottom-4 left-4 z-[1000] flex w-[420px] flex-col">
          <div className="flex items-center gap-2.5 px-5 pt-4 pb-2">
            <Logo className="size-9" />
            <span className="text-lg font-semibold tracking-tight">
              Gol<span className="text-gold-ink">Fissa</span>
            </span>
          </div>
          <div data-scroll className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-4">
            {content}
          </div>
          <footer className="flex items-center justify-center gap-2 border-t border-fairway-700/15 px-5 py-2.5 text-center text-[11px] font-medium text-muted dark:border-fairway-300/15">
            <span>{t('footer.copyright')}</span>
            {!isNative() && (
              <>
                <span aria-hidden>·</span>
                <Link to="/golfs" className="underline-offset-2 hover:text-ink hover:underline">
                  {t('s2.quickCities')}
                </Link>
              </>
            )}
          </footer>
        </aside>
      ) : (
        <>
          {filtersOnTop && (
            <div
              ref={topBarRef}
              className="absolute inset-x-0 top-0 z-[1001] mx-auto max-w-[640px] px-3 pt-[max(0.5rem,var(--gf-safe-top))] pb-2"
            >
              <MobileSearchBar scrollTop={sheetScroll} />
            </div>
          )}
          <BottomSheet snap={snap} onSnap={setSnap} lightBody={!inviteId} onBodyScroll={setSheetScroll} topOffset={filtersOnTop ? topBarH : 0}>
            {content}
          </BottomSheet>
        </>
      )}

      {/* Golfs disponibles selon les filtres, mis à jour en direct (ordinateur) — surface blanche distincte des filtres */}
      {desktop && !inviteId && (
        <aside
          aria-label={t('results.list')}
          className="courses-surface animate-rise absolute top-4 bottom-4 left-[452px] z-[1000] flex w-[404px] min-[1280px]:w-[424px] min-[1440px]:w-[484px] flex-col rounded-[28px] border border-white/85 shadow-[0_12px_36px_rgba(15,26,36,0.14)] backdrop-blur-xl"
        >
          <div data-scroll className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-5">
            <ResultsList cardRefs={cardRefs} />
          </div>
        </aside>
      )}

      <ActionRail />
    </div>
  );
}
