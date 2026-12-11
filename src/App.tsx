import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType, type CSSProperties } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { GlassFx } from './components/glass';
import { RailProvider, useRail } from './components/ActionRail';
import { BookingReturnPrompt } from './components/BookingReturnPrompt';
import { Intro, introSeen, markSeen, splashSeen, WebSplash, type IntroMode } from './components/Intro';
import { api } from './lib/api';
import { useAuth } from './lib/auth';
import { useI18n } from './i18n';
import { OfflineBanner } from './components/OfflineBanner';
import { PageSkeleton } from './components/PageSkeleton';
import { isNative, onOpenInApp } from './lib/platform';
import { refreshPush } from './lib/push';
import { initAnalytics, trackPageView } from './lib/analytics';
import { SEO_PREFIX_LOCALES } from '../shared/seoLocales';

// Pages secondaires chargées à la demande : l'accueil (carte + recherche) s'affiche plus vite
const named = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })));
const MapLayout = named(() => import('./pages/MapLayout'), 'MapLayout');
const HomeScreen = named(() => import('./pages/MapLayout'), 'HomeScreen');
const InviteRoute = named(() => import('./pages/MapLayout'), 'InviteRoute');
const JoinPage = named(() => import('./pages/JoinPage'), 'JoinPage');
const GolfPage = named(() => import('./pages/GolfPage'), 'GolfPage');
const DestinationsIndexPage = named(() => import('./pages/DestinationPage'), 'DestinationsIndexPage');
const DestinationPage = named(() => import('./pages/DestinationPage'), 'DestinationPage');
const ClubPortalPage = named(() => import('./pages/ClubPortalPage'), 'ClubPortalPage');
const InvitationPage = named(() => import('./pages/InvitationPage'), 'InvitationPage');
const FavoritesPage = named(() => import('./pages/FavoritesPage'), 'FavoritesPage');
const ProfilePage = named(() => import('./pages/ProfilePage'), 'ProfilePage');
const LoginPage = named(() => import('./pages/LoginPage'), 'LoginPage');
const LegalPage = named(() => import('./pages/LegalPages'), 'LegalPage');
const PrivacyPage = named(() => import('./pages/LegalPages'), 'PrivacyPage');
const TermsPage = named(() => import('./pages/LegalPages'), 'TermsPage');
const SupportPage = named(() => import('./pages/SupportPage'), 'SupportPage');
const AdminApp = lazy(() => import('./pages/admin/AdminApp'));

/** App iOS : ouvre l'écran demandé par iOS (notification, lien golfissa.com) et tient à jour le jeton push. */
function NativeBridge() {
  const navigate = useNavigate();
  const { setOpen } = useRail();
  const { user } = useAuth();
  const { lang } = useI18n();
  useEffect(
    () =>
      onOpenInApp(({ path, panel }) => {
        if (path) navigate(path);
        if (panel) setOpen(panel);
      }),
    [navigate, setOpen],
  );
  useEffect(() => {
    if (user) void refreshPush(lang);
  }, [user?.id, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Aperçu local iPhone (développement uniquement — absent du build de production). */
function DevIosPreviewBar({
  onSelectScreen,
  onExit,
}: {
  onSelectScreen: (screen: 'intro' | 'splash' | 'list' | 'map' | 'filters' | 'auth') => void;
  onExit: () => void;
}) {
  const { pathname, search } = useLocation();
  const [active, setActive] = useState<'intro' | 'splash' | 'list' | 'map' | 'filters' | 'auth'>(() => {
    const sp = new URLSearchParams(search);
    const sc = sp.get('screen');
    if (pathname === '/connexion') return 'auth';
    if (sc === 'list' || sc === 'map' || sc === 'filters' || sc === 'intro' || sc === 'splash') return sc;
    return 'intro';
  });
  const pick = (s: 'intro' | 'splash' | 'list' | 'map' | 'filters' | 'auth') => {
    setActive(s);
    onSelectScreen(s);
  };
  const items: { id: 'intro' | 'splash' | 'list' | 'map' | 'filters' | 'auth'; label: string }[] = [
    { id: 'intro', label: '1. Invité' },
    { id: 'splash', label: '1b. Connecté 6s' },
    { id: 'list', label: '2. Liste' },
    { id: 'map', label: '3. Carte' },
    { id: 'filters', label: '4. Filtres' },
    { id: 'auth', label: '5. Compte' },
  ];
  return (
    <nav
      aria-label="Aperçu écrans iPhone"
      className="fixed inset-x-0 top-0 z-[4000] flex h-11 items-center gap-1 overflow-x-auto bg-[#0f2920] px-2 text-xs text-white shadow-md"
    >
      <span className="shrink-0 font-bold text-[#daaf58]">iPhone :</span>
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          onClick={() => pick(it.id)}
          className={`shrink-0 rounded-full px-2.5 py-1 font-semibold transition-colors ${
            active === it.id ? 'bg-white text-[#0f2920]' : 'bg-white/12 text-white/90 hover:bg-white/25'
          }`}
        >
          {it.label}
        </button>
      ))}
      <button
        type="button"
        onClick={onExit}
        className="ml-auto shrink-0 rounded-full border border-white/25 px-2 py-1 text-[11px] text-white/80 hover:bg-white/15"
      >
        ✕
      </button>
    </nav>
  );
}

export default function App() {
  const { t } = useI18n();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const { lang } = useI18n();
  const [devPreviewIos, setDevPreviewIos] = useState(() => {
    if (!import.meta.env.DEV) return false;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('preview_ios') === '1') {
        sessionStorage.setItem('gf.devPreviewIos', '1');
        return true;
      }
      if (sp.get('preview_ios') === '0') {
        sessionStorage.removeItem('gf.devPreviewIos');
        return false;
      }
      return sessionStorage.getItem('gf.devPreviewIos') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const sp = new URLSearchParams(search);
    if (sp.get('preview_ios') === '1') {
      try {
        sessionStorage.setItem('gf.devPreviewIos', '1');
      } catch {
        /* ignore */
      }
      setDevPreviewIos(true);
    }
  }, [search]);
  useEffect(() => {
    initAnalytics();
  }, []);
  useEffect(() => {
    trackPageView(pathname);
  }, [pathname]);
  // Langue de l'app enregistrée sur le compte : e-mails de notification dans la bonne langue
  useEffect(() => {
    if (user && user.lang !== lang) api.updateMe({ lang }).catch(() => undefined);
  }, [user, lang]);
  // Premier écran d'ouverture sur « / » (1 fois par session) :
  // - Utilisateur connecté : splash animé de 6 s (balle blanche qui rebondit dans le « o » de GolFissa + étincelles) pendant que la géolocalisation tourne en arrière-plan.
  // - Nouvel utilisateur sans compte (app mobile) : même animation + 3 encadrés blancs qui restent ouverts jusqu'à son choix.
  const [introOpen, setIntroOpen] = useState(() => {
    if (import.meta.env.DEV) {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('preview_ios') === '1') {
        const sc = sp.get('screen');
        return !sc || sc === 'intro' || sc === 'splash';
      }
    }
    return !introSeen();
  });
  const [devIntroMode, setDevIntroMode] = useState<'onboarding' | 'splash'>(() => {
    if (import.meta.env.DEV) {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('screen') === 'splash') return 'splash';
    }
    return 'onboarding';
  });
  // Site web : écran de démarrage animé 6 s sur l'accueil « / » (jamais sur un lien partagé, une fiche golf ou /admin)
  const [splashOpen, setSplashOpen] = useState(() => !isNative() && !devPreviewIos && pathname === '/' && !splashSeen());
  const closeIntro = useCallback(() => setIntroOpen(false), []);
  const closeSplash = useCallback(() => setSplashOpen(false), []);
  const showIntro = (isNative() || (import.meta.env.DEV && devPreviewIos)) && introOpen && pathname === '/';
  const introMode: IntroMode =
    import.meta.env.DEV && devPreviewIos
      ? devIntroMode
      : user
        ? 'splash'
        : loading
          ? 'resolving'
          : 'onboarding';
  // Le visiteur part sur une autre page : l'intro ne doit plus surgir par-dessus en revenant.
  useEffect(() => {
    if (introOpen && pathname !== '/') {
      markSeen();
      setIntroOpen(false);
    }
  }, [pathname, introOpen]);
  const [devIntroKey, setDevIntroKey] = useState(0);
  const handleDevScreen = useCallback(
    (screen: 'intro' | 'splash' | 'list' | 'map' | 'filters' | 'auth') => {
      if (screen === 'intro' || screen === 'splash') {
        setDevIntroMode(screen === 'splash' ? 'splash' : 'onboarding');
        setDevIntroKey((k) => k + 1);
        setIntroOpen(true);
        navigate('/');
        window.dispatchEvent(new CustomEvent('gf-dev-screen', { detail: 'list' }));
      } else if (screen === 'auth') {
        setIntroOpen(false);
        navigate('/connexion');
      } else {
        setIntroOpen(false);
        if (pathname !== '/') navigate('/');
        setTimeout(() => window.dispatchEvent(new CustomEvent('gf-dev-screen', { detail: screen })), 30);
      }
    },
    [navigate, pathname],
  );
  const exitDevPreview = useCallback(() => {
    try {
      sessionStorage.removeItem('gf.devPreviewIos');
    } catch {
      /* ignore */
    }
    setDevPreviewIos(false);
    setIntroOpen(false);
  }, []);
  return (
    <RailProvider>
    {isNative() && <NativeBridge />}
    <BookingReturnPrompt />
    {import.meta.env.DEV && devPreviewIos && <DevIosPreviewBar onSelectScreen={handleDevScreen} onExit={exitDevPreview} />}
    <div
      className={`flex h-dvh flex-col ${import.meta.env.DEV && devPreviewIos ? 'mx-auto w-full max-w-[412px] border-x border-black/15 shadow-2xl' : ''}`}
      style={import.meta.env.DEV && devPreviewIos ? ({ '--gf-safe-top': '52px' } as CSSProperties) : undefined}
    >
      <GlassFx />
      <OfflineBanner />
      {showIntro && <Intro key={import.meta.env.DEV ? devIntroKey : 0} mode={introMode} onClose={closeIntro} />}
      {splashOpen && pathname === '/' && <WebSplash onDone={closeSplash} />}
      <a
        href="#main"
        className="sr-only z-[2000] rounded-full bg-fairway-700 px-4 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        {t('nav.skip')}
      </a>
      <main id="main" className="relative flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<PageSkeleton label={t('common.loading')} />}>
          <Routes>
            {/* Les 3 écrans partagent la carte en fond */}
            <Route element={<MapLayout />}>
              <Route index element={<HomeScreen />} />
              <Route path="/inviter/:id" element={<InviteRoute />} />
            </Route>
            <Route path="/invitation/:token" element={<InvitationPage />} />
            <Route path="/rejoindre/:code" element={<JoinPage />} />
            <Route path="/golf/:id" element={<GolfPage />} />
            <Route path="/golfs" element={<DestinationsIndexPage />} />
            <Route path="/golfs/:slug" element={<DestinationPage />} />
            {SEO_PREFIX_LOCALES.map((loc) => (
              <Route key={loc} path={`/${loc}`}>
                <Route element={<MapLayout />}>
                  <Route index element={<HomeScreen />} />
                </Route>
                <Route path="golfs" element={<DestinationsIndexPage />} />
                <Route path="golfs/:slug" element={<DestinationPage />} />
                <Route path="golf/:id" element={<GolfPage />} />
              </Route>
            ))}
            <Route path="/gerer/:id" element={<ClubPortalPage />} />
            <Route path="/favoris" element={<FavoritesPage />} />
            <Route path="/profil" element={<ProfilePage />} />
            <Route path="/connexion" element={<LoginPage />} />
            <Route path="/mentions-legales" element={<LegalPage />} />
            <Route path="/confidentialite" element={<PrivacyPage />} />
            <Route path="/conditions" element={<TermsPage />} />
            <Route path="/aide" element={<SupportPage />} />
            <Route path="/admin/*" element={<AdminApp />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
    </RailProvider>
  );
}
