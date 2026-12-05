import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { cx, haptic } from './ui';

export type Snap = 'peek' | 'half' | 'full';
const ORDER: Snap[] = ['peek', 'half', 'full'];
/** Cran par défaut : la liste d'abord, une bande de carte reste visible au-dessus */
export const SHEET_LIST_RATIO = 0.76;
export const SHEET_PEEK = 196;
/** Sous la barre des filtres : part de la hauteur restante pour la liste à mi-hauteur (le reste montre la carte) */
export const SHEET_UNDER_FILTERS_RATIO = 0.58;

/**
 * Hauteurs des 3 crans, calculées sur la hauteur visible réelle (équivalent 100dvh).
 * topOffset : hauteur occupée en haut de l'écran par la barre des filtres ; le tiroir ne la recouvre jamais,
 * et à mi-hauteur il laisse la carte visible entre les filtres et la liste.
 */
function heights(topOffset = 0) {
  const vh = window.visualViewport?.height ?? window.innerHeight;
  if (topOffset > 0) {
    const room = vh - topOffset - 8;
    return { peek: Math.min(SHEET_PEEK, room), half: Math.round(Math.max(SHEET_PEEK, room * SHEET_UNDER_FILTERS_RATIO)), full: Math.round(room) };
  }
  // Plein écran : sous l'encoche / Dynamic Island de l'iPhone (zone sûre du haut), avec une marge
  return { peek: SHEET_PEEK, half: Math.round(vh * SHEET_LIST_RATIO), full: Math.round(vh - Math.max(64, safeTop() + 16)) };
}

/** Hauteur de la zone sûre du haut (encoche / barre d'état), lue depuis --gf-safe-top (Android + iOS) */
function safeTop() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;height:var(--gf-safe-top,env(safe-area-inset-top,0px));visibility:hidden;pointer-events:none';
  document.body.appendChild(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return h;
}

/**
 * Tiroir de verre à 3 crans (réduit / mi-hauteur / plein écran).
 * Glisser la poignée : la vitesse du geste est prise en compte (inertie) pour choisir le cran.
 * Toucher la poignée ou Entrée : passe au cran suivant.
 */
export function BottomSheet({
  snap,
  onSnap,
  header,
  lightBody = false,
  onBodyScroll,
  topOffset = 0,
  children,
}: {
  topOffset?: number;
  snap: Snap;
  onSnap: (s: Snap) => void;
  header?: ReactNode;
  lightBody?: boolean;
  onBodyScroll?: (scrollTop: number) => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [h, setH] = useState(() => heights(topOffset));
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ y: number; height: number } | null>(null);
  const samples = useRef<{ y: number; t: number }[]>([]);
  const moved = useRef(false);

  useEffect(() => {
    const on = () => setH(heights(topOffset));
    on();
    window.addEventListener('resize', on);
    window.visualViewport?.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
      window.visualViewport?.removeEventListener('resize', on);
    };
  }, [topOffset]);

  const height = drag ?? h[snap];

  const onPointerDown = (e: PointerEvent) => {
    start.current = { y: e.clientY, height: h[snap] };
    samples.current = [{ y: e.clientY, t: e.timeStamp }];
    moved.current = false;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!start.current) return;
    const dy = start.current.y - e.clientY;
    if (Math.abs(dy) > 5) moved.current = true;
    samples.current.push({ y: e.clientY, t: e.timeStamp });
    if (samples.current.length > 6) samples.current.shift();
    // Résistance élastique au-delà des bornes
    let next = start.current.height + dy;
    if (next > h.full) next = h.full + (next - h.full) * 0.25;
    if (next < h.peek) next = h.peek - (h.peek - next) * 0.25;
    setDrag(next);
  };
  const onPointerUp = () => {
    if (!start.current) return;
    if (drag !== null && moved.current) {
      const s = samples.current;
      const v = s.length > 1 ? (s[0].y - s[s.length - 1].y) / Math.max(1, s[s.length - 1].t - s[0].t) : 0; // px/ms, >0 = vers le haut
      const projected = drag + v * 220;
      const target = (Object.entries(h) as [Snap, number][]).reduce((a, b) => (Math.abs(b[1] - projected) < Math.abs(a[1] - projected) ? b : a))[0];
      if (target !== snap) haptic(6);
      onSnap(target);
    }
    start.current = null;
    setDrag(null);
  };
  const cycle = () => {
    if (moved.current) return;
    onSnap(ORDER[(ORDER.indexOf(snap) + 1) % ORDER.length]);
  };

  return (
    <div
      className={cx(
        'glass glass-refract absolute inset-x-0 bottom-0 z-[1000] mx-auto flex max-w-[640px] flex-col rounded-t-[28px] border-b-0',
        drag === null && 'transition-[height] duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
      )}
      style={{ height }}
    >
      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={cycle}
        aria-expanded={snap !== 'peek'}
        aria-label={snap === 'full' ? t('sheet.collapse') : t('sheet.expand')}
        className="-mb-3 flex h-11 w-full shrink-0 cursor-grab touch-none items-start justify-center pt-2.5 active:cursor-grabbing"
      >
        <span className="h-[5px] w-10 rounded-full bg-[rgba(15,26,36,0.22)] dark:bg-white/30" aria-hidden />
      </button>
      {header && <div className="relative z-20 shrink-0 border-b border-line/70 px-3 pt-1 pb-2.5">{header}</div>}
      <div
        data-scroll
        onScroll={(e) => onBodyScroll?.(e.currentTarget.scrollTop)}
        className={cx(
          'min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3 pt-3 pb-[calc(5.5rem+var(--gf-safe-bottom))]',
          lightBody && 'courses-surface rounded-t-[22px] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]',
        )}
      >
        {children}
      </div>
    </div>
  );
}
