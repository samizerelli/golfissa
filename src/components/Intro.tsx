import { ArrowRight, LogIn, Mail } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { isNative, registerBackHandler } from '../lib/platform';
import { AuthFormCard, SocialAuthButtons, type AuthStep } from './AuthFormCard';
import { BrandLogo, Logo } from './Logo';
import { haptic } from './ui';

const SEEN_KEY = 'gf.introSeen';
export const HAD_ACCOUNT_KEY = 'gf.hadAccount';

export function introSeen() {
  try {
    return sessionStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}
export function markSeen() {
  try {
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* stockage indisponible */
  }
}
/** Un compte a-t-il déjà été utilisé sur cet appareil ? (→ connexion mise en avant) */
export function hadAccount() {
  try {
    return localStorage.getItem(HAD_ACCOUNT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Balle de golf 3D alvéolée (ivoire / doré champagne, coordonnée au logo officiel GolFissa). */
export function GolfBall() {
  const dimples: [number, number][] = [];
  for (let y = 18; y <= 182; y += 13) {
    const offset = (Math.round(y / 13) % 2) * 6.5;
    for (let x = 18 + offset; x <= 182; x += 13) {
      if ((x - 100) ** 2 + (y - 100) ** 2 < 86 ** 2) dimples.push([x, y]);
    }
  }
  return (
    <svg viewBox="0 0 200 200" className="size-full drop-shadow-[0_18px_28px_rgba(0,0,0,0.42)]" aria-hidden="true">
      <defs>
        <radialGradient id="ball-shade" cx="34%" cy="28%" r="76%">
          <stop offset="0" stopColor="#fffdf8" />
          <stop offset="0.48" stopColor="#f6efe0" />
          <stop offset="0.82" stopColor="#dcb67c" />
          <stop offset="1" stopColor="#b88848" />
        </radialGradient>
        <radialGradient id="dimple" cx="60%" cy="65%" r="60%">
          <stop offset="0" stopColor="#fffdf8" stopOpacity="0" />
          <stop offset="1" stopColor="#8a622d" stopOpacity="0.34" />
        </radialGradient>
        <clipPath id="ball-clip">
          <circle cx="100" cy="100" r="92" />
        </clipPath>
      </defs>
      <circle cx="100" cy="100" r="92" fill="url(#ball-shade)" />
      <g clipPath="url(#ball-clip)">
        {dimples.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="4.6" fill="url(#dimple)" />
        ))}
      </g>
      <ellipse cx="70" cy="56" rx="30" ry="18" fill="#fffdf8" opacity=".72" transform="rotate(-28 70 56)" />
      <circle cx="100" cy="100" r="92" fill="none" stroke="#fff7e6" strokeOpacity=".42" />
    </svg>
  );
}

export type IntroMode = 'resolving' | 'splash' | 'onboarding';

const SPLASH_DURATION_MS = 3000;
const SPLASH_FADE_MS = 320;

/**
 * Premier écran d'ouverture unifié (zéro flash) :
 * - `splash` (utilisateur connecté ou web) : balle qui rebondit en rapetissant puis disparaît + marque GolFissa
 *   et slogan doré pendant exactement 3 s pendant que la géolocalisation travaille en arrière-plan.
 * - `onboarding` (nouvel utilisateur sans compte dans l'app mobile) : même animation de balle qui rebondit et
 *   disparaît, puis la page reste ouverte avec les 3 encadrés blancs (Se connecter, Créer un compte, Continuer
 *   sans compte) jusqu'à ce que l'utilisateur choisisse comment sortir de cette page.
 * - `resolving` (premier instant ~150 ms pendant la lecture de session) : affiche l'animation de marque seule
 *   sans flasher les boutons de connexion.
 */
export function Intro({ onClose, mode = 'onboarding' }: { onClose: () => void; mode?: IntroMode }) {
  const { t } = useI18n();
  const [view, setView] = useState<'welcome' | 'login' | 'register'>('welcome');
  const [subStep, setSubStep] = useState<AuthStep>('login');
  const [leaving, setLeaving] = useState(false);
  const mountedAtRef = useRef(Date.now());
  const [ballDone, setBallDone] = useState(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  );

  useEffect(() => {
    if (ballDone) return;
    const id = setTimeout(() => setBallDone(true), 2680);
    return () => clearTimeout(id);
  }, [ballDone]);

  // Mode splash (utilisateur connecté / web) : reste exactement 3 s depuis l'ouverture pendant que la géolocalisation
  // tourne en arrière-plan, puis s'efface en douceur.
  useEffect(() => {
    if (mode !== 'splash') {
      setLeaving(false);
      return;
    }
    const elapsed = Date.now() - mountedAtRef.current;
    const remaining = Math.max(0, SPLASH_DURATION_MS - elapsed);
    const fadeDelay = Math.max(0, remaining - SPLASH_FADE_MS);
    const fadeTimer = setTimeout(() => setLeaving(true), fadeDelay);
    const doneTimer = setTimeout(() => {
      markSeen();
      markSplashSeen();
      onClose();
    }, remaining);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, [mode, onClose]);

  // Synchrone avant les useEffect (donc avant useAutoLocate) :
  // - `intro-open` : barre d'état blanche sur fond vert foncé (tous modes)
  // - `intro-defer-geo` : diffère la géolocalisation UNIQUEMENT pour un nouvel utilisateur sans compte en onboarding,
  //   jamais pour un utilisateur connecté ni pour le splash 3 s (où la géoloc travaille aussitôt en arrière-plan).
  const deferGeo = mode === 'onboarding' || (mode === 'resolving' && isNative() && !hadAccount());
  useLayoutEffect(() => {
    const cl = document.documentElement.classList;
    cl.add('intro-open');
    if (deferGeo) cl.add('intro-defer-geo');
    else cl.remove('intro-defer-geo');
    return () => {
      cl.remove('intro-open');
      cl.remove('intro-defer-geo');
    };
  }, [deferGeo]);

  useEffect(() => {
    if (mode !== 'onboarding') return;
    const unregBack = registerBackHandler(() => {
      if (view !== 'welcome') {
        setView('welcome');
        return true;
      }
      markSeen();
      onClose();
      return true;
    });
    return () => {
      unregBack();
    };
  }, [mode, onClose, view]);

  const finishAuth = useCallback(() => {
    haptic(12);
    markSeen();
    onClose();
  }, [onClose]);

  const exploreGuest = () => {
    haptic(8);
    markSeen();
    onClose();
  };

  const handleStepChange = useCallback((step: AuthStep) => {
    setSubStep(step);
  }, []);

  const whiteCard =
    'w-full rounded-[18px] border border-white/70 bg-white/[0.98] px-3.5 py-2.5 text-ink shadow-[0_12px_30px_rgba(0,0,0,0.28)] dark:border-white/15 dark:bg-[#10221c]/95';

  const taglineParts = t('intro.tagline').split(' — ');

  const subHeading =
    subStep === 'forgot'
      ? t('auth.forgot')
      : view === 'register'
        ? t('auth.tabRegister')
        : t('intro.loginBtn');
  const subSubtitle =
    subStep === 'forgot'
      ? null
      : view === 'register'
        ? t('auth.newAccountIntro')
        : t('auth.loginSubtitle');

  const showOnboardingCards = mode === 'onboarding';
  // En mode resolving sur un nouvel appareil iOS/Android sans compte connu, on réserve la place des 3 encadrés
  // afin que le bloc marque GolFissa reste strictement immobile (aucun saut vertical à l'apparition des boutons).
  const reserveOnboardingSpace = showOnboardingCards || (mode === 'resolving' && isNative() && !hadAccount());

  return (
    <div
      className={`intro fixed inset-0 z-[2500] flex flex-col items-center overflow-x-clip overflow-y-auto px-4 pt-[max(1.25rem,var(--gf-safe-top))] pb-[max(1.25rem,var(--gf-safe-bottom))] text-white transition-opacity duration-300 ${
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      role={showOnboardingCards ? 'dialog' : 'presentation'}
      aria-modal={showOnboardingCards ? 'true' : undefined}
      aria-labelledby={showOnboardingCards ? 'intro-title' : undefined}
    >
      <div className="flex min-h-full w-full max-w-[380px] flex-col items-center sm:max-w-[600px]">
        {view === 'welcome' || !showOnboardingCards ? (
          <>
            {/* Bloc marque 100 % stable (zéro saut vertical) : balle rebondissante non rognée (< 3 s) puis fondu propre */}
            <header className="flex w-full flex-1 flex-col items-center justify-center px-2 pb-3 text-center">
              <div
                className="relative mb-1.5 flex h-[86px] w-full items-center justify-center overflow-visible sm:mb-2 sm:h-[112px]"
                aria-hidden="true"
              >
                {!ballDone && (
                  <>
                    <div
                      className="intro-ball-bounce size-[68px] sm:size-[88px]"
                      onAnimationEnd={() => setBallDone(true)}
                    >
                      <GolfBall />
                    </div>
                    <div className="intro-shadow-bounce pointer-events-none absolute bottom-1.5 h-2.5 w-14 rounded-full bg-black/55 blur-[3px] sm:w-20" />
                  </>
                )}
              </div>

              <div>
                <h1 id="intro-title" className="flex justify-center pb-2 sm:pb-3">
                  <BrandLogo variant="seamless" size="hero" alt="GolFissa — Fissa… Fissa…" />
                </h1>

                {taglineParts.length === 2 ? (
                  <p className="mt-1.5 max-w-[320px] leading-snug sm:mt-3 sm:max-w-[540px]">
                    <span className="block text-[15px] font-bold tracking-wide text-[#d4a96a] sm:text-[24px]">{taglineParts[0]}</span>
                    <span className="mt-1 block text-[12.5px] font-medium text-[#f6efe0]/90 sm:mt-2 sm:text-[17px]">{taglineParts[1]}</span>
                  </p>
                ) : (
                  <p className="mt-1.5 max-w-[300px] text-[14px] font-semibold leading-snug text-[#d4a96a] sm:mt-3 sm:max-w-[520px] sm:text-[21px]">
                    {t('intro.tagline')}
                  </p>
                )}
              </div>
            </header>

            {/* 3 encadrés blancs pour un nouvel utilisateur sans compte : action principale « Chercher un golf sans compte » en premier */}
            {reserveOnboardingSpace && (
              <div
                aria-hidden={!showOnboardingCards || undefined}
                className={`flex w-full max-w-[340px] shrink-0 flex-col gap-3.5 pb-2 transition-opacity duration-200 ${
                  showOnboardingCards ? 'opacity-100' : 'pointer-events-none invisible opacity-0'
                }`}
              >
                {/* ENCADRÉ 1 (action principale) — Chercher un golf sans compte */}
                <section className={whiteCard} aria-label={t('intro.guestCta')}>
                  <button
                    type="button"
                    onClick={exploreGuest}
                    className="flex h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-fairway-700 px-4 text-[15px] font-bold text-white shadow-xs transition-colors hover:bg-fairway-600 active:scale-[0.99] dark:bg-fairway-300 dark:text-fairway-950"
                  >
                    <span>{t('intro.guestCta')}</span>
                    <ArrowRight className="size-4 shrink-0" aria-hidden />
                  </button>
                  <p className="mt-1.5 text-center text-[10.5px] leading-snug text-muted">{t('auth.guestNote')}</p>
                </section>

                {/* ENCADRÉ 2 — Se connecter (utilisateur existant) */}
                <section className={whiteCard} aria-label={t('intro.loginBtn')}>
                  <p className="mb-1.5 text-center text-[11px] font-medium text-muted">{t('intro.alreadyAccount')}</p>
                  <button
                    type="button"
                    onClick={() => {
                      haptic(10);
                      setView('login');
                    }}
                    className="flex h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-fairway-700 bg-fairway-700/10 px-4 text-[14.5px] font-semibold text-fairway-700 transition-colors hover:bg-fairway-700/15 active:scale-[0.99] dark:border-fairway-300 dark:bg-fairway-300/15 dark:text-fairway-300"
                  >
                    <LogIn className="size-4 shrink-0" aria-hidden />
                    <span>{t('intro.loginBtn')}</span>
                  </button>
                </section>

                {/* ENCADRÉ 3 — Créer un compte (Apple, Google ou e-mail) */}
                <section className={whiteCard} aria-label={t('auth.tabRegister')}>
                  <div className="mb-2 text-center">
                    <p className="text-[11px] font-medium text-muted">{t('intro.newAccount')}</p>
                    <h2 className="text-[14.5px] leading-snug font-bold text-ink">{t('auth.tabRegister')}</h2>
                  </div>

                  <div className="space-y-1.5">
                    <SocialAuthButtons onSuccess={finishAuth} compact appleLabel="continue" />
                    <button
                      type="button"
                      onClick={() => {
                        haptic(10);
                        setView('register');
                      }}
                      className="flex h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-fairway-700 bg-fairway-700/10 px-4 text-[14px] font-semibold text-fairway-700 transition-colors hover:bg-fairway-700/15 active:scale-[0.99] dark:border-fairway-300 dark:bg-fairway-300/15 dark:text-fairway-300"
                    >
                      <Mail className="size-4 shrink-0" aria-hidden />
                      <span>{t('intro.signupEmail')}</span>
                    </button>
                  </div>

                  <p className="mt-1.5 text-center text-[10px] leading-snug text-muted">{t('auth.socialTerms')}</p>
                </section>
              </div>
            )}
          </>
        ) : (
          <div className="my-auto flex w-full flex-col items-center gap-4 py-2">
            {/* Formulaire direct Se connecter ou Créer un compte */}
            <div className="flex w-full items-center gap-3 px-1">
              <Logo className="size-11 shrink-0" />
              <div className="min-w-0 text-left">
                <h1 id="intro-title" className="text-[22px] leading-tight font-bold text-white">
                  {subHeading}
                </h1>
                {subSubtitle && <p className="mt-0.5 text-xs leading-snug text-white/80">{subSubtitle}</p>}
              </div>
            </div>

            <div className={`${whiteCard} p-4`}>
              <AuthFormCard
                key={view}
                compact
                directMode={view}
                onBack={() => setView('welcome')}
                onSuccess={finishAuth}
                onStepChange={handleStepChange}
              />
            </div>

            <button
              type="button"
              onClick={exploreGuest}
              className={`${whiteCard} py-3 text-center transition-transform hover:bg-white active:scale-[0.99]`}
            >
              <span className="inline-flex items-center justify-center gap-1.5 text-[14.5px] font-bold text-fairway-700 dark:text-fairway-300">
                <span>{t('intro.guestCta')}</span>
                <ArrowRight className="size-4 shrink-0" aria-hidden />
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const SPLASH_KEY = 'gf.splashSeen';

/** Écran de démarrage animé du site (3 s, 1 fois par session, avec géolocalisation immédiate en arrière-plan). */
export function splashSeen() {
  try {
    return sessionStorage.getItem(SPLASH_KEY) === '1';
  } catch {
    return true;
  }
}

export function markSplashSeen() {
  try {
    sessionStorage.setItem(SPLASH_KEY, '1');
  } catch {
    /* stockage indisponible */
  }
}

export function WebSplash({ onDone }: { onDone: () => void }) {
  return <Intro mode="splash" onClose={onDone} />;
}
