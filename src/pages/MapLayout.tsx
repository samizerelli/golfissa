import { useQuery } from '@tanstack/react-query';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Outlet, useMatch, useOutletContext, useSearchParams } from 'react-router-dom';
import type { GolfSummary } from '../../shared/types';
import { ActionRail } from '../components/ActionRail';
import { SectionBoundary } from '../components/ErrorBoundary';
import { BottomSheet, SHEET_LIST_RATIO, SHEET_PEEK, type Snap } from '../components/BottomSheet';
import { InviteForm } from '../components/InviteScreen';
import { Logo } from '../components/Logo';
import { MapView } from '../components/MapView';
import { MobileSearchBar } from '../components/MobileSearchBar';
import { ResultsList } from '../components/ResultsList';
import { SearchForm } from '../components/SearchForm';
import { haptic } from '../components/ui';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { cheapestGreenFee } from '../lib/prices';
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
 * Filtres recopiés dans l'adresse (?date=&from=&to=&holes=&players=&radius=) pour qu'un rechargement les garde.
 * La position n'y est jamais écrite (vie privée) : elle est redemandée à l'ouverture.
 */
function useFiltersInUrl() {
  const { criteria: c, radius, slotTouched } = useSearch();
  const [, setParams] = useSearchParams();
  useEffect(() => {
    const next: Record<string, string> = { holes: c.holes, players: String(c.players), radius: String(radius) };
    // Ne figer date/heure dans l'URL que si l'utilisateur les a choisies manuellement (sinon un rechargement garde un ancien créneau)
    if (slotTouched) {
      next.date = c.date;
      next.from = c.timeFrom;
      next.to = c.timeTo;
    }
    setParams(next, { replace: true });
  }, [c.date, c.timeFrom, c.timeTo, c.holes, c.players, radius, slotTouched, setParams]);
}

/** Écran d'arrivée (route « / ») : filtres et golfs disponibles. Sur ordinateur, la liste est dans un panneau à droite. */
export function HomeScreen() {
  const { cardRefs, desktop } = useLayout();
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
  const invite = useMatch('/inviter/:id');
  const inviteId = invite?.params.id ? decodeURIComponent(invite.params.id) : null;
  const { origin, radius, fitTrigger, viewport, setViewport, selectedId, setSelectedId, hoverId, mapHint } = useSearch();
  const { visible, all } = useResults();
  const { money, convert } = useSettings();
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const [snap, setSnap] = useState<Snap>('half');
  const [sheetScroll, setSheetScroll] = useState(0);

  const fromList = inviteId ? (all.find((g) => g.id === inviteId) ?? null) : null;
  const detail = useQuery({ queryKey: ['golf', inviteId], queryFn: () => api.golf(inviteId!), enabled: !!inviteId && !fromList, staleTime: 10 * 60_000 });
  const inviteGolf = fromList ?? detail.data ?? null;

  // Chaque changement d'écran repart du haut du panneau ; sur mobile, le tiroir reprend sa hauteur par défaut
  useEffect(() => {
    document.querySelectorAll<HTMLElement>('[data-scroll]').forEach((el) => el.scrollTo({ top: 0 }));
    // Recherche : la liste d'abord, avec une bande de carte au-dessus ; invitation : plein écran
    if (!desktop) setSnap(inviteId ? 'full' : 'half');
  }, [inviteId, desktop]);

  const golfsOnMap = useMemo(() => (inviteId ? (inviteGolf ? [inviteGolf] : []) : visible), [inviteId, inviteGolf, visible]);
  const insets = useMemo(
    () =>
      desktop
        ? { top: 0, bottom: 0, left: !inviteId ? 872 : 460, right: inviteId ? 440 : 90 }
        : { top: 48, bottom: snap === 'peek' ? SHEET_PEEK : Math.round(window.innerHeight * SHEET_LIST_RATIO), left: 0, right: 0 },
    [desktop, inviteId, snap],
  );

  const labelFor = useCallback(
    (g: GolfSummary) => {
      const p = cheapestGreenFee(g, convert);
      return p ? money(p.amount, p.currency).text.replace('≈ ', '') : null;
    },
    [money, convert],
  );

  // Clic sur un marqueur : la carte correspondante de la liste est mise en surbrillance et amenée à l'écran
  const selectFromMap = useCallback(
    (id: string) => {
      if (inviteId) return;
      haptic();
      setSelectedId(id);
      if (!desktop) setSnap((s) => (s === 'peek' ? 'half' : s));
      setTimeout(() => scrollListTo(cardRefs.current.get(id)), 350);
    },
    [desktop, inviteId, setSelectedId],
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
        <aside className="glass glass-rounded absolute top-4 bottom-4 left-4 z-[1000] flex w-[420px] flex-col">
          <div className="flex items-center gap-2.5 px-5 pt-4 pb-2">
            <Logo className="size-9" />
            <span className="text-lg font-semibold tracking-tight">
              Gol<span className="text-gold-ink">Fissa</span>
            </span>
          </div>
          <div data-scroll className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-5">
            {content}
          </div>
        </aside>
      ) : (
        <BottomSheet
          snap={snap}
          onSnap={setSnap}
          onBodyScroll={setSheetScroll}
          header={inviteId ? null : <MobileSearchBar scrollTop={sheetScroll} />}
        >
          {content}
        </BottomSheet>
      )}

      {/* Golfs disponibles selon les filtres, mis à jour en direct (ordinateur) */}
      {desktop && !inviteId && (
        <aside aria-label={t('results.list')} className="glass glass-rounded animate-rise absolute top-4 bottom-4 left-[452px] z-[1000] flex w-[404px] flex-col">
          <div data-scroll className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-5">
            <ResultsList cardRefs={cardRefs} />
          </div>
        </aside>
      )}

      <ActionRail />
    </div>
  );
}
