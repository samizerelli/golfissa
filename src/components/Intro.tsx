import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { registerBackHandler } from '../lib/platform';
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
/** Un compte a-t-il déjà été utilisé sur cet appareil ? (→ connexion plutôt que création) */
export function hadAccount() {
  try {
    return localStorage.getItem(HAD_ACCOUNT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Balle de golf en SVG : alvéoles, ombrage et inscription « I wanna play ». */
export function GolfBall() {
  // Alvéoles disposées en quinconce, uniquement dans le disque
  const dimples: [number, number][] = [];
  for (let y = 18; y <= 182; y += 13) {
    const offset = (Math.round(y / 13) % 2) * 6.5;
    for (let x = 18 + offset; x <= 182; x += 13) {
      if ((x - 100) ** 2 + (y - 100) ** 2 < 86 ** 2) dimples.push([x, y]);
    }
  }
  return (
    <svg viewBox="0 0 200 200" className="size-full drop-shadow-[0_30px_40px_rgba(0,0,0,0.45)]" aria-hidden="true">
      <defs>
        <radialGradient id="ball-shade" cx="38%" cy="32%" r="75%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.55" stopColor="#f1f4f2" />
          <stop offset="0.85" stopColor="#cfd8d3" />
          <stop offset="1" stopColor="#a9b7af" />
        </radialGradient>
        <radialGradient id="dimple" cx="60%" cy="65%" r="60%">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="1" stopColor="#7c8b83" stopOpacity="0.35" />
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
      {/* Reflet spéculaire */}
      <ellipse cx="72" cy="58" rx="30" ry="18" fill="#fff" opacity=".75" transform="rotate(-28 72 58)" />
      {/* Inscription imprimée sur la balle */}
      <g fontFamily="'SF Pro Display', -apple-system, 'Inter', system-ui, sans-serif" textAnchor="middle" fill="#0f3d2e">
        <text x="100" y="97" fontSize="26" fontWeight="800" letterSpacing="-0.5">
          I wanna
        </text>
        <text x="100" y="125" fontSize="30" fontWeight="800" letterSpacing="-0.5" fontStyle="italic">
          play
        </text>
      </g>
      <circle cx="100" cy="100" r="92" fill="none" stroke="#ffffff" strokeOpacity=".5" />
    </svg>
  );
}

/**
 * Écran d'accueil (visiteur non connecté) : fond vert foncé et balle « I wanna play ».
 * Toucher la balle → création de compte à la première visite, sinon connexion.
 */
export function Intro({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [pressed, setPressed] = useState(false);
  const returning = hadAccount();
  const action = returning ? t('auth.tabLogin') : t('auth.tabRegister');

  // Fond sombre : la barre d'état passe en texte clair tant que l'intro est affichée ; retour Android ferme l'intro
  useEffect(() => {
    document.documentElement.classList.add('intro-open');
    const unregBack = registerBackHandler(() => {
      markSeen();
      onClose();
      return true;
    });
    return () => {
      unregBack();
      document.documentElement.classList.remove('intro-open');
    };
  }, [onClose]);

  const go = () => {
    haptic(18);
    setPressed(true);
    markSeen();
    setTimeout(() => {
      onClose();
      navigate(`/connexion?mode=${returning ? 'login' : 'register'}`);
    }, 380);
  };

  return (
    <div
      className="intro fixed inset-0 z-[2500] flex flex-col items-center justify-between overflow-hidden px-6 pt-[max(2.5rem,var(--gf-safe-top))] pb-[max(1.5rem,var(--gf-safe-bottom))] text-white"
      role="dialog"
      aria-modal="true"
      aria-labelledby="intro-title"
    >
      <div className="flex flex-col items-center gap-2">
        <h1 id="intro-title" className="text-center text-[34px] leading-none tracking-tight">
          Gol<span className="text-gold-400">Fissa</span>
        </h1>
        <p className="inline-flex items-center gap-2 text-[17px] font-light italic tracking-wide">
          <svg viewBox="0 0 56 18" className="h-3.5 w-11 shrink-0" aria-hidden="true">
            <defs>
              <linearGradient id="speed-w" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="100%" stopColor="#f5f8f6" stopOpacity="0.92" />
              </linearGradient>
              <linearGradient id="speed-m" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="100%" stopColor="#ece8d8" stopOpacity="0.85" />
              </linearGradient>
              <linearGradient id="speed-g" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#daaf58" stopOpacity="0" />
                <stop offset="100%" stopColor="#daaf58" stopOpacity="0.92" />
              </linearGradient>
            </defs>
            <polygon points="0,3 54,1.8 54,4.2" fill="url(#speed-w)" />
            <polygon points="10,9 54,7.9 54,10.1" fill="url(#speed-m)" />
            <polygon points="20,15 54,14 54,16" fill="url(#speed-g)" />
          </svg>
          <span>
            <span className="text-white/95">Fissa...</span>{' '}
            <span className="text-gold-400">Fissa...</span>
          </span>
        </p>
      </div>

      <div className="flex flex-col items-center gap-8">
        <button
          type="button"
          onClick={go}
          aria-label={`I wanna play — ${action}`}
          className={`intro-ball relative size-[min(68vw,320px)] rounded-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-gold-400 active:scale-95 ${pressed ? 'is-pressed' : ''}`}
        >
          <GolfBall />
        </button>
        {/* Ombre portée sur le « green » */}
        <span className="intro-shadow -mt-6 block h-4 w-[min(48vw,220px)] rounded-[50%] bg-black/35 blur-md" aria-hidden />
      </div>

      <button
        type="button"
        onClick={() => {
          markSeen();
          onClose();
        }}
        className="h-11 rounded-full px-4 text-sm font-medium text-white/80 underline-offset-4 hover:text-white hover:underline"
      >
        {t('intro.guest')}
      </button>
    </div>
  );
}

const SPLASH_KEY = 'gf.splashSeen';
const SPLASH_MS = 1400;

/** Écran de démarrage du site : affiché une fois par session (l'app iOS a son écran natif). */
export function splashSeen() {
  try {
    return sessionStorage.getItem(SPLASH_KEY) === '1';
  } catch {
    return true;
  }
}

/**
 * Écran de démarrage du site, identique à celui de l'app : balle « I wanna play », GolFissa, « Fissa... Fissa... ».
 * Reste 3,8 s (le temps de la géolocalisation en arrière-plan) puis s'efface ; un toucher le ferme plus tôt.
 */
export function WebSplash({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    try {
      sessionStorage.setItem(SPLASH_KEY, '1');
    } catch {
      /* stockage indisponible */
    }
    document.documentElement.classList.add('intro-open');
    const fade = setTimeout(() => setLeaving(true), SPLASH_MS - 400);
    const done = setTimeout(onDone, SPLASH_MS);
    return () => {
      clearTimeout(fade);
      clearTimeout(done);
      document.documentElement.classList.remove('intro-open');
    };
  }, [onDone]);
  return (
    <div
      className={`web-splash fixed inset-0 z-[3000] flex flex-col items-center justify-center gap-6 px-6 text-white transition-opacity duration-400 ${leaving ? 'opacity-0' : 'opacity-100'}`}
      role="presentation"
      onClick={() => setLeaving(true)}
      onTransitionEnd={() => leaving && onDone()}
    >
      <div className="size-[min(48vw,240px)]">
        <GolfBall />
      </div>
      <p className="text-center text-[44px] leading-none font-semibold tracking-tight">
        Gol<span className="text-gold-400">Fissa</span>
      </p>
      <p className="-mt-2 inline-flex items-center gap-2 text-[22px] font-light italic tracking-wide">
        <svg viewBox="0 0 56 18" className="h-3.5 w-11 shrink-0" aria-hidden="true">
          <polygon points="0,3 54,1.8 54,4.2" fill="#f5f8f6" opacity=".7" />
          <polygon points="10,9 54,7.9 54,10.1" fill="#ece8d8" opacity=".7" />
          <polygon points="20,15 54,14 54,16" fill="#daaf58" opacity=".8" />
        </svg>
        <span>
          <span className="text-white/95">Fissa...</span> <span className="text-gold-400">Fissa...</span>
        </span>
      </p>
    </div>
  );
}
