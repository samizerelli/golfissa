import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CalendarDays, Check, Heart, Mail, Settings, Users, X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { api, type Notification } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useMediaQuery } from '../lib/useMediaQuery';
import { clearJoinCode, pendingJoinCode } from '../lib/joinCode';
import { registerBackHandler } from '../lib/platform';
import { ContactBody, FavoritesBody, FriendsBody, NotificationsBody, OutingsBody, AccountBody, notifText } from './RailPanels';
import { buttonClass, cx, haptic } from './ui';

export type PanelKey = 'account' | 'favorites' | 'outings' | 'friends' | 'notifications' | 'contact';

const RailContext = createContext<{ open: PanelKey | null; setOpen: (k: PanelKey | null) => void } | null>(null);
export function RailProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<PanelKey | null>(null);
  return <RailContext.Provider value={{ open, setOpen }}>{children}</RailContext.Provider>;
}
export const useRail = () => {
  const c = useContext(RailContext);
  if (!c) throw new Error('useRail hors du RailProvider');
  return c;
};

const ITEMS: {
  key: PanelKey;
  Icon: typeof Bell;
  label: 'rail.account' | 'rail.favorites' | 'rail.outings' | 'rail.friends' | 'rail.notifications' | 'rail.contact';
  shortLabel: 'rail.short.account' | 'rail.short.favorites' | 'rail.short.outings' | 'rail.short.friends' | 'rail.short.notifications' | 'rail.short.contact';
  needsAuth: boolean;
}[] = [
  { key: 'account', Icon: Settings, label: 'rail.account', shortLabel: 'rail.short.account', needsAuth: false },
  { key: 'favorites', Icon: Heart, label: 'rail.favorites', shortLabel: 'rail.short.favorites', needsAuth: false },
  { key: 'outings', Icon: CalendarDays, label: 'rail.outings', shortLabel: 'rail.short.outings', needsAuth: true },
  { key: 'friends', Icon: Users, label: 'rail.friends', shortLabel: 'rail.short.friends', needsAuth: true },
  { key: 'notifications', Icon: Bell, label: 'rail.notifications', shortLabel: 'rail.short.notifications', needsAuth: true },
  { key: 'contact', Icon: Mail, label: 'rail.contact', shortLabel: 'rail.short.contact', needsAuth: false },
];

/** Panneau de verre ouvert depuis le menu (à gauche du menu sur ordinateur, tiroir plein écran sur mobile). */
function RailPanel({ k, onClose }: { k: PanelKey; onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const ref = useRef<HTMLDivElement>(null);
  const item = ITEMS.find((i) => i.key === k)!;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const unregBack = registerBackHandler(() => {
      onClose();
      return true;
    });
    ref.current?.querySelector<HTMLElement>('button, a, input')?.focus();
    return () => {
      unregBack();
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose, k]);

  const previewKey = k === 'outings' || k === 'friends' || k === 'notifications' ? k : null;
  const PreviewIcon = item.Icon;
  const body =
    item.needsAuth && !user && previewKey ? (
      <div className="frost space-y-4 rounded-[24px] p-5">
        <div className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-fairway-100 text-fairway-700 dark:bg-fairway-900/60 dark:text-fairway-300">
            <PreviewIcon className="size-5" aria-hidden />
          </span>
          <h3 className="text-base font-semibold">{t(`rail.preview.${previewKey}.title`)}</h3>
        </div>
        <ul className="space-y-2.5 text-sm text-muted">
          {(['p1', 'p2', 'p3'] as const).map((pt) => (
            <li key={pt} className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-fairway-700 dark:text-fairway-300" aria-hidden />
              <span>{t(`rail.preview.${previewKey}.${pt}`)}</span>
            </li>
          ))}
        </ul>
        <Link to="/connexion?mode=register" onClick={onClose} className={buttonClass('primary') + ' w-full'}>
          {t('auth.tabRegister')}
        </Link>
        <p className="text-center text-xs text-muted">
          {t('rail.haveAccount')}{' '}
          <Link to="/connexion" onClick={onClose} className="font-semibold text-link hover:underline">
            {t('auth.tabLogin')}
          </Link>
        </p>
      </div>
    ) : k === 'account' ? (
      <AccountBody onNavigate={onClose} />
    ) : k === 'favorites' ? (
      <FavoritesBody onNavigate={onClose} />
    ) : k === 'outings' ? (
      <OutingsBody />
    ) : k === 'friends' ? (
      <FriendsBody />
    ) : k === 'notifications' ? (
      <NotificationsBody />
    ) : (
      <ContactBody onNavigate={onClose} />
    );

  const panel = (
    <div
      ref={ref}
      role="dialog"
      aria-label={t(item.label)}
      className={cx(
        'glass glass-strong animate-rise flex flex-col',
        desktop ? 'fixed top-4 right-[92px] bottom-4 z-[1300] w-[380px] rounded-[28px]' : 'safe-x fixed bottom-0 z-[1600] max-h-[88dvh] rounded-t-[28px] pb-[var(--gf-safe-bottom)]',
      )}
    >
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 className="text-xl">{t(item.label)}</h2>
        <button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-full hover:bg-card-2" aria-label={t('rail.close')}>
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 pb-8">{body}</div>
    </div>
  );
  if (desktop) return panel;
  return createPortal(
    <>
      <div className="fixed inset-0 z-[1550] bg-[rgba(15,26,36,0.25)]" onClick={onClose} aria-hidden />
      {panel}
    </>,
    document.body,
  );
}

/**
 * Menu vertical d'actions (en verre, collé au bord droit). Libellés au survol / au focus sur ordinateur.
 * Sur mobile : barre verticale compacte en haut à droite, toujours accessible au pouce.
 */
export function ActionRail() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { open, setOpen } = useRail();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const qc = useQueryClient();
  // Notifications vérifiées toutes les 60 s quand l'onglet est actif (et en instantané au retour sur l'app ou sur push APNs)
  const notifs = useQuery({
    queryKey: ['notifications'],
    queryFn: api.notifications,
    enabled: !!user,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });
  const unread = notifs.data?.unread ?? 0;
  const lastTop = useRef<number | null>(null);
  const [toast, setToast] = useState<Notification | null>(null);
  useEffect(() => {
    const items = notifs.data?.items;
    if (!items) return;
    const top = items[0]?.id ?? 0;
    const prev = lastTop.current;
    lastTop.current = top;
    if (prev === null || top <= prev) return;
    void qc.invalidateQueries({ queryKey: ['friends'] });
    void qc.invalidateQueries({ queryKey: ['outings'] });
    const fresh = items.find((i) => !i.readAt && i.id > prev);
    if (fresh) {
      haptic(12);
      setToast(fresh);
    }
  }, [notifs.data, qc]);
  useEffect(() => {
    if (!user) return;
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['friends'] });
    };
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    window.addEventListener('gf:push', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('gf:push', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user, qc]);
  // Inscrit après avoir ouvert un lien d'invitation (site ou app) : on relie le nouveau membre à son invitant
  useEffect(() => {
    const code = user ? pendingJoinCode() : null;
    if (!code) return;
    clearJoinCode();
    void api
      .joinByCode(code)
      .then(() => qc.invalidateQueries({ queryKey: ['friends'] }))
      .catch(() => undefined);
  }, [user, qc]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(id);
  }, [toast]);

  return (
    <>
      {/* Nouvelle notification (demande d'ami, acceptation, réponse à une partie) : bandeau en haut, ouvre le bon panneau */}
      {toast && (
        <button
          type="button"
          role="status"
          onClick={() => {
            haptic();
            setOpen(toast.type.startsWith('friend_') ? 'friends' : 'outings');
            setToast(null);
          }}
          className="glass fixed top-[max(0.75rem,var(--gf-safe-top))] left-1/2 z-[1400] flex w-[min(92vw,420px)] -translate-x-1/2 items-center gap-2 rounded-[18px] px-4 py-3 text-left text-sm font-semibold shadow-lg"
        >
          <Bell className="size-4 shrink-0 text-fairway-700 dark:text-fairway-300" aria-hidden />
          <span className="min-w-0 flex-1">{notifText(toast, t, locale)}</span>
        </button>
      )}
      <nav
        aria-label={t('rail.menu')}
        className={cx(
          'glass glass-refract fixed z-[1250] flex rounded-full p-1.5',
          desktop
            ? 'top-1/2 right-4 -translate-y-1/2 flex-col gap-1'
            : 'rail-mobile bottom-[max(0.75rem,var(--gf-safe-bottom))] max-w-[calc(100vw-16px)] -translate-x-1/2 flex-row gap-0.5',
        )}
      >
        {ITEMS.map(({ key, Icon, label, shortLabel }) => {
          const active = open === key;
          return (
            <div key={key} className="group relative">
              <button
                type="button"
                onClick={() => {
                  haptic();
                  setOpen(active ? null : key);
                }}
                aria-pressed={active}
                aria-label={t(label)}
                className={cx(
                  'relative transition-[background-color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95',
                  desktop
                    ? 'grid size-12 place-items-center rounded-full'
                    : 'flex min-h-12 min-w-[46px] flex-col items-center justify-center gap-0.5 rounded-full px-1 py-1',
                  active ? 'bg-white/85 shadow-[0_4px_14px_rgba(31,70,110,0.18)] dark:bg-white/15' : 'hover:bg-white/40 dark:hover:bg-white/10',
                )}
              >
                <Icon className={desktop ? 'size-[21px]' : 'size-[19px]'} aria-hidden />
                {!desktop && <span className="text-[10px] leading-none font-medium tracking-tight">{t(shortLabel)}</span>}
                {key === 'notifications' && unread > 0 && (
                  <span
                    className={cx(
                      'absolute grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white',
                      desktop ? 'top-1 right-1' : 'top-0.5 right-1.5',
                    )}
                    aria-label={`${unread}`}
                  >
                    {unread > 9 ? '9+' : unread}
                  </span>
                )}
              </button>
              {/* Libellé au survol / au focus (ordinateur) */}
              {desktop && (
                <span className="glass glass-strong pointer-events-none absolute top-1/2 right-[calc(100%+10px)] -translate-y-1/2 rounded-full px-3 py-1.5 text-[13px] font-semibold whitespace-nowrap opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100" aria-hidden>
                  {t(label)}
                </span>
              )}
            </div>
          );
        })}
      </nav>
      {open && <RailPanel k={open} onClose={() => setOpen(null)} />}
    </>
  );
}
