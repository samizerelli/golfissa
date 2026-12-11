import { ArrowRight, LogIn, Mail } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '../i18n';
import { isNative, registerBackHandler } from '../lib/platform';
import { AuthFormCard, SocialAuthButtons, type AuthStep } from './AuthFormCard';
import { Logo } from './Logo';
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

interface DimpleSpec {
  key: string;
  x: number;
  y: number;
  rx: number;
  ry: number;
  angleDeg: number;
  shX: number;
  shY: number;
  hiX: number;
  hiY: number;
  shadowOpacity: number;
  glintOpacity: number;
}

/**
 * Projection sphérique 3D réaliste d'alvéoles de balle de golf (81 alvéoles sur l'hémisphère visible).
 * Chaque alvéole concave possède une ombre douce côté lumière (haut-gauche) et un reflet spéculaire
 * blanc brillant sur sa lèvre opposée (bas-droite), comme une vraie balle blanche vernie.
 */
const REALISTIC_DIMPLES: DimpleSpec[] = (() => {
  const out: DimpleSpec[] = [];
  const R = 94.5;
  const baseR = 9.5;
  // Direction de la source lumineuse studio (haut-gauche)
  const lx = -0.52;
  const ly = -0.58;
  const lz = 0.626;

  const rings: [number, number][] = [
    [0, 1],
    [16, 6],
    [32, 12],
    [48, 17],
    [63, 21],
    [77, 24],
  ];

  rings.forEach(([thetaDeg, count], ringIdx) => {
    const theta = (thetaDeg * Math.PI) / 180;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const phase = (ringIdx % 2) * (Math.PI / Math.max(count, 1));
    for (let i = 0; i < count; i++) {
      const phi = count === 1 ? 0 : (i / count) * Math.PI * 2 + phase;
      const nx = sinT * Math.cos(phi);
      const ny = sinT * Math.sin(phi);
      const nz = cosT;

      const x = 100 + nx * R;
      const y = 100 + ny * R;
      // Raccourcissement radial naturel près des bords de la sphère
      const rx = baseR * Math.max(0.24, nz);
      const ry = baseR * (0.94 + 0.06 * nz);
      const angleDeg = count === 1 ? 0 : (phi * 180) / Math.PI;

      // Projection de la direction lumineuse dans le repère local (radial u, tangent v)
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);
      const uLight = count === 1 ? lx : lx * cosP + ly * sinP;
      const vLight = count === 1 ? ly : -lx * sinP + ly * cosP;

      const ndotl = Math.max(-1, Math.min(1, nx * lx + ny * ly + nz * lz));
      const lit = Math.max(0, ndotl);

      // Alvéole concave : ombre sur la paroi côté lumière, reflet brillant sur la paroi opposée
      const shX = uLight * rx * 0.24;
      const shY = vLight * ry * 0.24;
      const hiX = -uLight * rx * 0.34;
      const hiY = -vLight * ry * 0.34;

      const shadowOpacity = Number((0.24 + (1 - lit) * 0.38).toFixed(3));
      const glintOpacity = Number((0.46 + lit * 0.52).toFixed(3));

      out.push({
        key: `${ringIdx}-${i}`,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        rx: Number(rx.toFixed(2)),
        ry: Number(ry.toFixed(2)),
        angleDeg: Number(angleDeg.toFixed(1)),
        shX: Number(shX.toFixed(2)),
        shY: Number(shY.toFixed(2)),
        hiX: Number(hiX.toFixed(2)),
        hiY: Number(hiY.toFixed(2)),
        shadowOpacity,
        glintOpacity,
      });
    }
  });
  return out;
})();

/** Balle de golf 3D ultra-réaliste, blanche brillante avec alvéoles sphériques et reflets lumineux. */
export function GolfBall({ animated = false }: { animated?: boolean }) {
  const uid = useId().replace(/:/g, '');
  const shadeId = `${uid}-shade`;
  const rimId = `${uid}-rim`;
  const sheenId = `${uid}-sheen`;
  const clipId = `${uid}-clip`;
  const dimpleId = `${uid}-dimple`;

  return (
    <svg
      viewBox="0 0 200 200"
      className="size-full overflow-visible drop-shadow-[0_6px_12px_rgba(0,0,0,0.42)]"
      aria-hidden="true"
    >
      <defs>
        {/* Base blanche pure de vraie balle de golf (aucune teinte beige/ivoire) */}
        <radialGradient id={shadeId} cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="28%" stopColor="#fdfefe" />
          <stop offset="56%" stopColor="#eef2f6" />
          <stop offset="78%" stopColor="#cfd8e1" />
          <stop offset="93%" stopColor="#94a3b1" />
          <stop offset="100%" stopColor="#6c7d8c" />
        </radialGradient>
        {/* Subtil rebond lumineux vert émeraude sur le bord inférieur droit */}
        <radialGradient id={rimId} cx="78%" cy="84%" r="48%">
          <stop offset="0%" stopColor="#4aa686" stopOpacity="0.28" />
          <stop offset="55%" stopColor="#266e56" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#034835" stopOpacity="0" />
        </radialGradient>
        {/* Reflet verni (clear-coat) sur la calotte supérieure gauche */}
        <radialGradient id={sheenId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="48%" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        {/* Ombre intérieure douce d'une alvéole concave */}
        <radialGradient id={dimpleId} cx="45%" cy="45%" r="55%">
          <stop offset="0%" stopColor="#4d5d6d" stopOpacity="0.78" />
          <stop offset="68%" stopColor="#728393" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <clipPath id={clipId}>
          <circle cx="100" cy="100" r="96" />
        </clipPath>
      </defs>

      {/* Sphère principale blanche */}
      <circle cx="100" cy="100" r="96" fill={`url(#${shadeId})`} />

      {/* Alvéoles 3D raccourcies + reflets lumineux sur chaque point */}
      <g clipPath={`url(#${clipId})`}>
        <g className={animated ? 'intro-ball-dimples-spin' : undefined}>
          {REALISTIC_DIMPLES.map((d) => (
            <g key={d.key} transform={`translate(${d.x} ${d.y}) rotate(${d.angleDeg})`}>
              {/* Creux ombré de l'alvéole */}
              <ellipse
                cx={d.shX}
                cy={d.shY}
                rx={d.rx}
                ry={d.ry}
                fill={`url(#${dimpleId})`}
                opacity={d.shadowOpacity}
              />
              {/* Reflet lumineux blanc net sur le bord éclairé de l'alvéole */}
              <ellipse
                cx={d.hiX}
                cy={d.hiY}
                rx={d.rx * 0.54}
                ry={d.ry * 0.5}
                fill="#ffffff"
                opacity={d.glintOpacity}
              />
            </g>
          ))}
        </g>

        {/* Reflet d'ambiance vert gazon sur la zone d'ombre */}
        <circle cx="100" cy="100" r="96" fill={`url(#${rimId})`} />

        {/* Éclat spéculaire verni principal (reste fixe par rapport à la lumière) */}
        <ellipse
          cx="68"
          cy="54"
          rx="36"
          ry="21"
          fill={`url(#${sheenId})`}
          transform="rotate(-32 68 54)"
        />
        <ellipse
          cx="58"
          cy="45"
          rx="12"
          ry="6.5"
          fill="#ffffff"
          opacity="0.92"
          transform="rotate(-32 58 45)"
        />

        {/* Passage lumineux subtil une fois la balle posée en « o » */}
        {animated && (
          <g transform="rotate(28 100 100)">
            <rect
              x="-80"
              y="-60"
              width="58"
              height="320"
              fill="#ffffff"
              opacity="0"
              className="intro-o-gleam"
            />
          </g>
        )}
      </g>

      {/* Contour spéculaire ultra-fin pour une découpe impeccable sur fond vert profond */}
      <circle cx="100" cy="100" r="95.5" fill="none" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="1.2" />
    </svg>
  );
}

interface SparkleSpec {
  sx: string;
  sy: string;
  size: number;
  delayMs: number;
  durMs: number;
  color: string;
  star: boolean;
  rot: string;
}

/** 14 étincelles magiques (étoiles 4 branches + poussière dorée/blanche) éclatant quand la balle devient le « o ». */
const MAGIC_SPARKLES: SparkleSpec[] = [
  { sx: '-118%', sy: '-112%', size: 42, delayMs: 0, durMs: 780, color: '#ffffff', star: true, rot: '-45deg' },
  { sx: '14%', sy: '-136%', size: 46, delayMs: 25, durMs: 840, color: '#fff3c4', star: true, rot: '35deg' },
  { sx: '116%', sy: '-106%', size: 38, delayMs: 45, durMs: 790, color: '#ffffff', star: true, rot: '60deg' },
  { sx: '138%', sy: '-8%', size: 34, delayMs: 15, durMs: 740, color: '#e9c37a', star: true, rot: '80deg' },
  { sx: '110%', sy: '104%', size: 40, delayMs: 55, durMs: 820, color: '#ffffff', star: true, rot: '110deg' },
  { sx: '-8%', sy: '132%', size: 36, delayMs: 35, durMs: 760, color: '#fff0bc', star: true, rot: '-75deg' },
  { sx: '-112%', sy: '98%', size: 38, delayMs: 20, durMs: 810, color: '#e9c37a', star: true, rot: '-120deg' },
  { sx: '-136%', sy: '-6%', size: 34, delayMs: 50, durMs: 750, color: '#ffffff', star: true, rot: '-30deg' },
  // Poussière scintillante secondaire
  { sx: '-68%', sy: '-132%', size: 16, delayMs: 70, durMs: 680, color: '#ffe59c', star: false, rot: '0deg' },
  { sx: '76%', sy: '-126%', size: 16, delayMs: 85, durMs: 700, color: '#ffffff', star: false, rot: '0deg' },
  { sx: '132%', sy: '56%', size: 15, delayMs: 65, durMs: 660, color: '#fff3c4', star: false, rot: '0deg' },
  { sx: '64%', sy: '128%', size: 16, delayMs: 95, durMs: 710, color: '#ffffff', star: false, rot: '0deg' },
  { sx: '-70%', sy: '124%', size: 15, delayMs: 80, durMs: 690, color: '#ffe59c', star: false, rot: '0deg' },
  { sx: '-128%', sy: '-62%', size: 16, delayMs: 60, durMs: 670, color: '#ffffff', star: false, rot: '0deg' },
];

/**
 * Logo GolFissa animé : affiche « G   lFissa » sans le « o », fait rebondir une vraie balle de golf blanche
 * rapide et énergique (comme sur route), la fait tomber dans le vide du « o » avec un éclat d'étincelles
 * magiques, et laisse ensuite la balle posée définitivement comme le « o » de GolFissa.
 */
function AnimatedWordmark() {
  return (
    <div className="relative mx-auto w-[262px] max-w-[82vw] overflow-visible select-none sm:w-[416px]">
      {/* Mot-symbole officiel exact SANS le « o » (1068 × 360) */}
      <img
        src="/logo-golfissa-no-ball.png"
        alt="GolFissa — Fissa… Fissa…"
        width={1068}
        height={360}
        decoding="async"
        className="block h-auto w-full select-none"
      />

      {/* Emplacement exact du « o » (d = 135.4 / 1068 = 12.678 %, cx = 29.17 %, cy = 39.17 %) */}
      <div
        className="pointer-events-none absolute overflow-visible"
        style={{
          left: '22.828%',
          top: '20.361%',
          width: '12.678%',
          height: '37.611%',
        }}
        aria-hidden="true"
      >
        {/* Ombre dynamique au sol qui suit chaque impact de rebond puis s'efface dans le « o » */}
        <div className="intro-shadow-into-o absolute bottom-[-16%] left-[8%] h-[22%] w-[84%] rounded-full bg-black/55 blur-[3px]" />

        {/* Éclat magique (anneaux lumineux + 14 étincelles) au moment précis où la balle comble le « o » */}
        <div className="intro-sparkle-flash absolute inset-[-32%] rounded-full" />
        <div className="intro-sparkle-ring absolute inset-[-14%] rounded-full border-2 border-white/95" />
        <div className="intro-sparkle-ring-2 absolute inset-[-18%] rounded-full border border-[#f5d588]/90" />

        {MAGIC_SPARKLES.map((sp, idx) => (
          <span
            key={idx}
            className="intro-sparkle-particle absolute inset-0 flex items-center justify-center"
            style={
              {
                '--sx': sp.sx,
                '--sy': sp.sy,
                '--sr': sp.rot,
                animationDelay: `${1690 + sp.delayMs}ms`,
                animationDuration: `${sp.durMs}ms`,
              } as CSSProperties
            }
          >
            {sp.star ? (
              <svg
                viewBox="0 0 24 24"
                style={{ width: `${sp.size}%`, height: `${sp.size}%` }}
                className="overflow-visible drop-shadow-[0_0_6px_rgba(255,244,200,0.95)]"
              >
                <path
                  d="M12 0 L14.4 9.6 L24 12 L14.4 14.4 L12 24 L9.6 14.4 L0 12 L9.6 9.6 Z"
                  fill={sp.color}
                />
              </svg>
            ) : (
              <span
                className="block rounded-full shadow-[0_0_8px_rgba(255,244,200,0.95)]"
                style={{ width: `${sp.size}%`, height: `${sp.size}%`, backgroundColor: sp.color }}
              />
            )}
          </span>
        ))}

        {/* Balle blanche ultra-réaliste : X et Y séparés pour de vraies paraboles fluides façon balle sur route */}
        <div className="intro-ball-x-into-o relative z-10 size-full overflow-visible">
          <div className="intro-ball-y-into-o size-full overflow-visible">
            <div className="intro-ball-magic-glow size-full overflow-visible">
              <GolfBall animated />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export type IntroMode = 'resolving' | 'splash' | 'onboarding';

const SPLASH_DURATION_MS = 6000;
const SPLASH_FADE_MS = 350;

/**
 * Premier écran d'ouverture unifié (zéro flash) :
 * - `splash` (utilisateur connecté ou web) : la balle blanche réaliste rebondit rapidement sur plusieurs grands arcs
 *   puis tombe dans le « o » vide de « G   lFissa » avec des étincelles magiques et reste en place pendant exactement
 *   6 s pendant que la géolocalisation et la recherche des golfs proches tournent en arrière-plan.
 * - `onboarding` (nouvel utilisateur sans compte dans l'app mobile) : même animation qui complète « GolFissa »,
 *   puis la page reste ouverte avec les 3 encadrés blancs jusqu'à ce que l'utilisateur choisisse comment sortir.
 * - `resolving` (premier instant ~150 ms pendant la lecture de session) : affiche le bloc marque stable sans flash.
 */
export function Intro({ onClose, mode = 'onboarding' }: { onClose: () => void; mode?: IntroMode }) {
  const { t } = useI18n();
  const [view, setView] = useState<'welcome' | 'login' | 'register'>('welcome');
  const [subStep, setSubStep] = useState<AuthStep>('login');
  const [leaving, setLeaving] = useState(false);
  const mountedAtRef = useRef(Date.now());

  // Mode splash (utilisateur connecté / web) : reste exactement 6 s depuis l'ouverture pendant que la géolocalisation
  // travaille en arrière-plan, puis s'efface en douceur.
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
  //   jamais pour un utilisateur connecté ni pour le splash 6 s (où la géoloc travaille aussitôt en arrière-plan).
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
      className={`intro fixed inset-0 z-[2500] flex flex-col items-center overflow-x-clip overflow-y-auto px-4 pt-[max(1.25rem,var(--gf-safe-top))] pb-[max(1.25rem,var(--gf-safe-bottom))] text-white transition-opacity duration-350 ${
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      role={showOnboardingCards ? 'dialog' : 'presentation'}
      aria-modal={showOnboardingCards ? 'true' : undefined}
      aria-labelledby={showOnboardingCards ? 'intro-title' : undefined}
    >
      <div className="flex min-h-full w-full max-w-[380px] flex-col items-center sm:max-w-[640px]">
        {view === 'welcome' || !showOnboardingCards ? (
          <>
            {/* Bloc marque 100 % stable (zéro saut vertical) : espace supérieur généreux pour les grands rebonds non rognés */}
            <header className="flex w-full flex-1 flex-col items-center justify-center overflow-visible px-2 pt-14 pb-3 text-center sm:pt-20">
              <div className="overflow-visible">
                <h1 id="intro-title" className="flex justify-center overflow-visible pb-2 sm:pb-3">
                  <AnimatedWordmark />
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

/** Écran de démarrage animé du site (6 s, 1 fois par session, avec géolocalisation immédiate en arrière-plan). */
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
