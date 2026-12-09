import { ArrowRight } from 'lucide-react';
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
/** Un compte a-t-il déjà été utilisé sur cet appareil ? (→ connexion mise en avant) */
export function hadAccount() {
  try {
    return localStorage.getItem(HAD_ACCOUNT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Balle de golf en SVG : alvéoles, ombrage et inscription « I wanna play ». */
export function GolfBall() {
  const dimples: [number, number][] = [];
  for (let y = 18; y <= 182; y += 13) {
    const offset = (Math.round(y / 13) % 2) * 6.5;
    for (let x = 18 + offset; x <= 182; x += 13) {
      if ((x - 100) ** 2 + (y - 100) ** 2 < 86 ** 2) dimples.push([x, y]);
    }
  }
  return (
    <svg viewBox="0 0 200 200" className="size-full drop-shadow-[0_24px_32px_rgba(0,0,0,0.42)]" aria-hidden="true">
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
      <ellipse cx="72" cy="58" rx="30" ry="18" fill="#fff" opacity=".75" transform="rotate(-28 72 58)" />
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
 * Écran d'ouverture mobile (1re visite non connecté) :
 * - Balle GolFissa compacte + promesse claire
 * - 3 gros boutons explicites et contrastés : Créer un compte, Se connecter, Explorer sans compte.
 */
export function Intro({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const returning = hadAccount();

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

  const goToAuth = (mode: 'login' | 'register') => {
    haptic(12);
    markSeen();
    onClose();
    navigate(`/connexion?mode=${mode}`);
  };

  const exploreGuest = () => {
    haptic(8);
    markSeen();
    onClose();
  };

  const primaryBtn =
    'flex h-[54px] w-full items-center justify-center rounded-2xl bg-white px-5 text-base font-bold text-[#0f3d2e] shadow-[0_10px_28px_rgba(0,0,0,0.28)] transition-transform active:scale-[0.98]';
  const secondaryBtn =
    'flex h-[52px] w-full items-center justify-center rounded-2xl border-2 border-white/80 bg-white/10 px-5 text-base font-semibold text-white transition-colors hover:bg-white/18 active:scale-[0.98]';

  return (
    <div
      className="intro fixed inset-0 z-[2500] flex flex-col items-center justify-between overflow-y-auto px-6 pt-[max(2.5rem,var(--gf-safe-top))] pb-[max(2rem,var(--gf-safe-bottom))] text-white"
      role="dialog"
      aria-modal="true"
      aria-labelledby="intro-title"
    >
      {/* Identité GolFissa + balle compacte */}
      <div className="my-auto flex w-full max-w-[360px] flex-col items-center gap-6 py-4">
        <div className="flex flex-col items-center gap-3">
          <div className="size-[116px] sm:size-[132px]">
            <GolfBall />
          </div>
          <h1 id="intro-title" className="text-center text-[36px] leading-none font-bold tracking-tight">
            Gol<span className="text-gold-400">Fissa</span>
          </h1>
          <p className="inline-flex items-center gap-2 text-[15px] font-light italic tracking-wide">
            <svg viewBox="0 0 56 18" className="h-3 w-9 shrink-0" aria-hidden="true">
              <defs>
                <linearGradient id="speed-w" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
                  <stop offset="100%" stopColor="#f5f8f6" stopOpacity="0.92" />
                </linearGradient>
                <linearGradient id="speed-m" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
                  <stop offset="100%" stopColor="#ece8d8" stopOpacity="0.85" />
                </linearGradient>
                <linearGradient id="speed-g" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0" stopColor="#daaf58" stopOpacity="0" />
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
          <p className="mt-1 max-w-[290px] text-center text-[16px] leading-snug text-white/90">
            {t('intro.tagline')}
          </p>
        </div>

        {/* 3 choix explicites et immédiats : Créer un compte / Se connecter / Sans compte */}
        <div className="w-full space-y-3 pt-2">
          {returning ? (
            <>
              <button type="button" onClick={() => goToAuth('login')} className={primaryBtn}>
                {t('auth.tabLogin')}
              </button>
              <button type="button" onClick={() => goToAuth('register')} className={secondaryBtn}>
                {t('auth.tabRegister')}
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => goToAuth('register')} className={primaryBtn}>
                {t('auth.tabRegister')}
              </button>
              <button type="button" onClick={() => goToAuth('login')} className={secondaryBtn}>
                {t('auth.tabLogin')}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={exploreGuest}
            className="mt-1 flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl px-4 text-[15px] font-semibold text-white/95 underline decoration-white/45 underline-offset-4 transition-colors hover:bg-white/10"
          >
            <span>{t('intro.guestCta')}</span>
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </button>
        </div>
      </div>

      <p className="max-w-[320px] text-center text-xs leading-relaxed text-white/70">
        {t('auth.guestNote')}
      </p>
    </div>
  );
}

const SPLASH_KEY = 'gf.splashSeen';
const SPLASH_MS = 1000;

/** Écran de démarrage bref du site (1 s, 1 fois par session). */
export function splashSeen() {
  try {
    return sessionStorage.getItem(SPLASH_KEY) === '1';
  } catch {
    return true;
  }
}

export function WebSplash({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    try {
      sessionStorage.setItem(SPLASH_KEY, '1');
    } catch {
      /* stockage indisponible */
    }
    document.documentElement.classList.add('intro-open');
    const fade = setTimeout(() => setLeaving(true), SPLASH_MS - 350);
    const done = setTimeout(onDone, SPLASH_MS);
    return () => {
      clearTimeout(fade);
      clearTimeout(done);
      document.documentElement.classList.remove('intro-open');
    };
  }, [onDone]);
  return (
    <div
      className={`web-splash fixed inset-0 z-[3000] flex flex-col items-center justify-center gap-5 px-6 text-white transition-opacity duration-350 ${leaving ? 'opacity-0' : 'opacity-100'}`}
      role="presentation"
      onClick={() => setLeaving(true)}
      onTransitionEnd={() => leaving && onDone()}
    >
      <div className="size-[min(38vw,176px)]">
        <GolfBall />
      </div>
      <p className="text-center text-[40px] leading-none font-semibold tracking-tight">
        Gol<span className="text-gold-400">Fissa</span>
      </p>
    </div>
  );
}
