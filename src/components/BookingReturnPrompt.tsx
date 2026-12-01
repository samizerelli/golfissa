import { useQueryClient } from '@tanstack/react-query';
import { Check, Flag, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import {
  clearPendingBooking,
  readPendingBooking,
  resolvePendingBooking,
  subscribePendingBooking,
  type PendingBooking,
} from '../lib/bookingTrack';
import { isNative } from '../lib/platform';
import { buttonClass, cx, Dialog, haptic } from './ui';

/** Temps minimum passé sur le site du club pour qu'on demande « Avez-vous réservé ? » (un coup d'œil au prix ne suffit pas) */
const MIN_AWAY_MS = 60_000;
const ASKED_KEY = 'gf.bookingAsked';

const today = () => new Date().toISOString().slice(0, 10);
/** Au plus une question par golf et par jour */
function alreadyAskedToday(golfId: string): boolean {
  try {
    const m = JSON.parse(localStorage.getItem(ASKED_KEY) ?? '{}') as Record<string, string>;
    return m[golfId] === today();
  } catch {
    return false;
  }
}
function markAsked(golfId: string) {
  try {
    const m = JSON.parse(localStorage.getItem(ASKED_KEY) ?? '{}') as Record<string, string>;
    const d = today();
    // On ne garde que les entrées du jour
    const next: Record<string, string> = { [golfId]: d };
    for (const [k, v] of Object.entries(m)) if (v === d) next[k] = v;
    localStorage.setItem(ASKED_KEY, JSON.stringify(next));
  } catch {
    /* stockage indisponible : la règle d'une minute s'applique quand même */
  }
}

/**
 * Demande la confirmation de réservation UNIQUEMENT quand le joueur revient dans GolFissa après être resté
 * au moins une minute sur le site / moteur du club (même règle sur le site web et dans l'app iPhone),
 * et au plus une fois par golf et par jour. L'invitation des amis n'est proposée que s'il confirme.
 */
export function BookingReturnPrompt() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [pending, setPending] = useState<PendingBooking | null>(() => readPendingBooking());
  const [visible, setVisible] = useState(false);
  const [confirmed, setConfirmed] = useState<{
    attemptId: string | null;
    golfId: string;
    golfName: string;
    playDate: string | null;
    timeFrom: string | null;
    players: number | null;
  } | null>(null);

  const leftSinceRef = useRef<number | null>(null);

  useEffect(() => {
    return subscribePendingBooking((p) => {
      setPending(p);
      if (p) {
        leftSinceRef.current = null;
        setVisible(false);
        setConfirmed(null);
      }
    });
  }, []);

  useEffect(() => {
    if (!pending) return;

    const markLeft = () => {
      leftSinceRef.current = Date.now();
    };
    // since : début de l'absence (départ de l'onglet / de l'app, ou ouverture de la fenêtre Safari intégrée)
    const onReturn = (since: number | null = leftSinceRef.current) => {
      const cur = readPendingBooking();
      leftSinceRef.current = null;
      if (!cur || since == null) return;
      if (Date.now() - since < MIN_AWAY_MS) return; // simple consultation du tarif : pas de question
      // Déjà demandé aujourd'hui pour ce golf (ou question déjà affichée) : ne rien redemander
      if (alreadyAskedToday(cur.golfId)) return;
      markAsked(cur.golfId);
      setPending(cur);
      setVisible(true);
    };

    const onVis = () => {
      if (document.visibilityState === 'hidden') markLeft();
      else if (document.visibilityState === 'visible') onReturn();
    };
    const onFocus = () => onReturn();
    window.addEventListener('blur', markLeft);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);

    const removers: (() => void)[] = [];
    if (isNative()) {
      import('@capacitor/app')
        .then(({ App }) =>
          App.addListener('appStateChange', ({ isActive }) => {
            if (!isActive) markLeft();
            else onReturn();
          }),
        )
        .then((handle) => removers.push(() => void handle.remove()))
        .catch(() => undefined);
      // iPhone : le site du club s'ouvre dans la fenêtre Safari intégrée, l'app reste active ;
      // on mesure donc le temps entre l'ouverture du lien et la fermeture de cette fenêtre
      import('@capacitor/browser')
        .then(({ Browser }) =>
          Browser.addListener('browserFinished', () => {
            const cur = readPendingBooking();
            if (cur) onReturn(leftSinceRef.current ?? cur.startedAt);
          }),
        )
        .then((handle) => removers.push(() => void handle.remove()))
        .catch(() => undefined);
    }

    return () => {
      window.removeEventListener('blur', markLeft);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
      for (const r of removers) r();
    };
  }, [pending?.startedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = confirmed ?? (visible && pending ? pending : null);
  if (!active) return null;

  const niceDate = active.playDate
    ? new Date(`${active.playDate}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })
    : null;

  const handleConfirmYes = async () => {
    if (!pending) return;
    haptic(20);
    const snap = { ...pending };
    const attemptId = await resolvePendingBooking('confirmed');
    qc.invalidateQueries({ queryKey: ['my-bookings'] });
    setVisible(false);
    setConfirmed({
      attemptId,
      golfId: snap.golfId,
      golfName: snap.golfName,
      playDate: snap.playDate,
      timeFrom: snap.timeFrom,
      players: snap.players,
    });
  };

  const handleConfirmNo = async () => {
    haptic();
    await resolvePendingBooking('not_booked');
    setVisible(false);
    setConfirmed(null);
  };

  const handleDismiss = () => {
    if (confirmed) {
      setConfirmed(null);
      return;
    }
    clearPendingBooking();
    setVisible(false);
  };

  const handleInvite = () => {
    if (!confirmed) return;
    haptic();
    const params = new URLSearchParams();
    if (confirmed.attemptId) params.set('booking', confirmed.attemptId);
    if (confirmed.playDate) params.set('date', confirmed.playDate);
    if (confirmed.timeFrom) params.set('time', confirmed.timeFrom);
    if (confirmed.players) params.set('players', String(confirmed.players));
    const qs = params.toString();
    const target = `/inviter/${encodeURIComponent(confirmed.golfId)}${qs ? `?${qs}` : ''}`;
    setConfirmed(null);
    navigate(target, { viewTransition: true });
  };

  return (
    <Dialog open onClose={handleDismiss} title={active.golfName || t('card.unnamed')}>
      {confirmed ? (
        <div className="space-y-4 py-2 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950">
            <Check className="size-6" aria-hidden />
          </span>
          <div className="space-y-1">
            <p className="text-lg font-semibold">{t('book.confirmedTitle')}</p>
            {(niceDate || confirmed.timeFrom) && (
              <p className="text-sm text-muted tabular-nums">
                {[niceDate, confirmed.timeFrom].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <button type="button" onClick={handleInvite} className={cx(buttonClass('primary'), 'h-13 w-full text-base')}>
            <Flag className="size-4" aria-hidden /> {t('detail.invite')}
          </button>
          <button type="button" onClick={() => setConfirmed(null)} className="text-sm font-medium text-muted hover:text-ink">
            {t('book.confirmedLater')}
          </button>
        </div>
      ) : (
        <div className="space-y-4 py-2 text-center">
          <div className="space-y-1">
            <p className="text-lg font-semibold">{t('book.confirmTitle')}</p>
            {(niceDate || active.timeFrom) && (
              <p className="text-sm text-muted tabular-nums">
                {[niceDate, active.timeFrom].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <div className="space-y-2.5">
            <button type="button" onClick={() => void handleConfirmYes()} className={cx(buttonClass('primary'), 'h-13 w-full text-base')}>
              <Check className="size-4" aria-hidden /> {t('book.confirmYes')}
            </button>
            <button type="button" onClick={() => void handleConfirmNo()} className={cx(buttonClass('secondary'), 'h-12 w-full text-sm')}>
              <X className="size-4" aria-hidden /> {t('book.confirmNo')}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
