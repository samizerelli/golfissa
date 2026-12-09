import { Camera, Check, Download, Eye, EyeOff, KeyRound, Loader2, LogOut, MonitorSmartphone, Pencil, Trash2, UserRound } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n';
import { api, ApiError, auth } from '../lib/api';
import { compressAvatar, useAuth } from '../lib/auth';
import { Button, buttonClass, Dialog, Notice } from './ui';
import { isNative } from '../lib/platform';

const input = 'frost mt-1.5 h-12 w-full rounded-[16px] px-4 text-base text-ink';

/** Adresse relais « Masquer mon adresse e-mail » d'Apple (les messages sont transférés vers la vraie boîte) */
export function isAppleRelay(email: string | null | undefined) {
  return /@privaterelay\.appleid\.com$/i.test(email ?? '');
}

export function Avatar({ src, name, size = 56 }: { src: string | null; name: string | null; size?: number }) {
  return src ? (
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="grid shrink-0 place-items-center rounded-full bg-glacier-200 font-semibold text-glacier-700 dark:bg-white/10 dark:text-glacier-300" style={{ width: size, height: size, fontSize: size / 2.6 }} aria-hidden>
      {name?.trim()[0]?.toUpperCase() ?? <UserRound className="size-1/2" />}
    </span>
  );
}

/** Carte invitée : incitation à se connecter (la recherche reste possible sans compte). */
function GuestCard() {
  const { t } = useI18n();
  return (
    <div className="frost space-y-3 rounded-[24px] p-5">
      <div className="flex items-center gap-3">
        <Avatar src={null} name={null} />
        <h2 className="text-lg">{t('auth.guestTitle')}</h2>
      </div>
      <Link to="/connexion" className={buttonClass('primary') + ' w-full'}>
        {t('auth.cta')}
      </Link>
    </div>
  );
}

export function AccountPanel() {
  const { t } = useI18n();
  const { user, loading, refresh, signOut } = useAuth();
  const [params] = useSearchParams();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [hcp, setHcp] = useState('');
  const [saved, setSaved] = useState(false);
  // Prénom et handicap : en lecture une fois enregistrés, « Modifier » rouvre le formulaire
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [pwOpen, setPwOpen] = useState(params.get('motdepasse') === '1');
  const [delOpen, setDelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const emailParam = params.get('email');
  const [resent, setResent] = useState(false);

  useEffect(() => {
    if (user) {
      setName(user.name ?? '');
      setHcp(user.handicapIndex?.toString() ?? '');
      if (!user.name) setEditing(true);
    }
  }, [user]);

  if (loading) return <div className="skeleton h-40 w-full rounded-[28px]" aria-hidden />;
  if (!user)
    return (
      <>
        {/* Lien de confirmation ouvert sur un appareil où l'on n'est pas connecté (ex. e-mail lu sur l'ordinateur) */}
        {emailParam === 'confirme' && <Notice tone="info">✅ {t('verify.done')}</Notice>}
        {emailParam === 'expire' && <Notice tone="error">{t('verify.expired')}</Notice>}
        <GuestCard />
      </>
    );

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const h = hcp.trim() === '' ? null : Number(hcp.replace(',', '.'));
    if (h !== null && (!Number.isFinite(h) || h < -10 || h > 54)) return setMsg({ tone: 'error', text: t('account.hcpInvalid') });
    await api.updateMe({ name: name.trim(), handicapIndex: h });
    await refresh();
    setMsg(null);
    setEditing(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  const onPhoto = async (f: File | undefined) => {
    if (!f) return;
    try {
      await api.setAvatar(await compressAvatar(f));
      await refresh();
    } catch {
      setMsg({ tone: 'error', text: t('account.photoError') });
    }
  };

  return (
    <>
      <div className="frost space-y-4 rounded-[24px] p-5">
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => fileRef.current?.click()} className="group relative shrink-0 rounded-full" aria-label={t('account.photo')}>
            <Avatar src={user.image} name={user.name} size={64} />
            <span className="glass absolute -right-1 -bottom-1 grid size-8 place-items-center rounded-full">
              <Camera className="size-4" aria-hidden />
            </span>
          </button>
          <input ref={fileRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} onChange={(e) => onPhoto(e.target.files?.[0])} />
          <div className="min-w-0">
            <h2 className="truncate text-xl">{user.name || t('account.title')}</h2>
            {/* « Se connecter avec Apple » avec e-mail masqué : adresse relais illisible, remplacée par une mention claire */}
            <p className="truncate text-sm text-muted" title={user.email}>
              {isAppleRelay(user.email) ? t('account.appleHiddenEmail') : user.email}
            </p>
          </div>
        </div>
        {emailParam === 'confirme' && user.emailVerified && <Notice tone="info">✅ {t('verify.done')}</Notice>}
        {emailParam === 'expire' && !user.emailVerified && <Notice tone="error">{t('verify.expired')}</Notice>}
        {/* Compte e-mail + mot de passe pas encore confirmé : rappel discret et renvoi du lien */}
        {user.hasPassword && !user.emailVerified && (
          <Notice
            tone="info"
            action={
              resent ? undefined : (
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.resendVerification();
                      setResent(true);
                    } catch {
                      setMsg({ tone: 'error', text: t('verify.resendError') });
                    }
                  }}
                >
                  {t('verify.resend')}
                </Button>
              )
            }
          >
            {resent ? t('verify.sent', { email: user.email }) : t('verify.pending', { email: user.email })}
          </Notice>
        )}
        {user.image && (
          <button type="button" className="h-11 text-sm text-muted hover:text-ink" onClick={async () => (await api.setAvatar(null), refresh())}>
            {t('account.removePhoto')}
          </button>
        )}
        <form onSubmit={save} className="space-y-3">
          <label className="block text-sm font-medium">
            {t('auth.name')}
            <input className={input + (editing ? '' : ' opacity-70')} required maxLength={60} readOnly={!editing} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block text-sm font-medium">
            {t('account.handicap')}
            <input className={input + (editing ? '' : ' opacity-70')} inputMode="decimal" placeholder="—" readOnly={!editing} value={hcp} onChange={(e) => setHcp(e.target.value)} />
          </label>
          {editing ? (
            <Button type="submit" variant="primary">
              {t('account.save')}
            </Button>
          ) : (
            <div className="flex items-center gap-3">
              <Button
                onClick={() => {
                  setSaved(false);
                  setEditing(true);
                }}
              >
                <Pencil className="size-4" aria-hidden /> {t('account.edit')}
              </Button>
              {saved && (
                <span className="flex items-center gap-1 text-sm text-muted" role="status">
                  <Check className="size-4" aria-hidden /> {t('account.saved')}
                </span>
              )}
            </div>
          )}
        </form>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      </div>

      <div className="frost overflow-hidden rounded-[24px]">
        <h2 className="px-5 pt-4 pb-1 text-sm font-semibold tracking-wide text-muted uppercase">{t('account.security')}</h2>
        {[
          { icon: KeyRound, label: user.hasPassword ? t('account.changePassword') : t('account.setPassword'), onClick: () => setPwOpen(true) },
          {
            icon: MonitorSmartphone,
            label: t('account.logoutAll'),
            onClick: async () => {
              await api.logoutAll();
              await refresh();
            },
          },
          { icon: LogOut, label: t('account.logout'), onClick: signOut },
        ].map(({ icon: Icon, label, onClick }) => (
          <button key={label} type="button" onClick={onClick} className="flex min-h-14 w-full items-center gap-3 px-5 py-3 text-left hover:bg-white/30 dark:hover:bg-white/5">
            <Icon className="size-5 text-muted" aria-hidden />
            <span className="font-medium">{label}</span>
          </button>
        ))}
        <h2 className="px-5 pt-3 pb-1 text-sm font-semibold tracking-wide text-muted uppercase">{t('account.data')}</h2>
        <a
          href={api.exportUrl()}
          onClick={async (e) => {
            // App iOS : pas de cookie de session → lien temporaire ouvert dans Safari intégré (enregistrer ou partager)
            if (!isNative()) return;
            e.preventDefault();
            const { url } = await api.exportLink();
            const { Browser } = await import('@capacitor/browser');
            await Browser.open({ url });
          }}
          className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-white/30 dark:hover:bg-white/5"
        >
          <Download className="size-5 text-muted" aria-hidden />
          <span className="font-medium">{t('account.export')}</span>
        </a>
        <button type="button" onClick={() => setDelOpen(true)} className="flex min-h-14 w-full items-center gap-3 px-5 py-3 text-left text-red-700 hover:bg-red-50/50 dark:text-red-300 dark:hover:bg-red-950/30">
          <Trash2 className="size-5" aria-hidden />
          <span className="font-medium">{t('account.delete')}</span>
        </button>
      </div>

      <PasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} needsCurrent={user.hasPassword && !params.get('motdepasse')} />
      <DeleteDialog open={delOpen} onClose={() => setDelOpen(false)} email={user.email} busy={busy} setBusy={setBusy} />
    </>
  );
}

function PasswordDialog({ open, onClose, needsCurrent }: { open: boolean; onClose: () => void; needsCurrent: boolean }) {
  const { t } = useI18n();
  const { refresh } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'done' | string>('idle');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('busy');
    try {
      await api.changePassword({ current: needsCurrent ? current : undefined, next });
      setState('done');
    } catch (err) {
      setState(err instanceof ApiError ? err.code : 'error');
    }
  };
  const closeDialog = () => {
    if (state === 'done') void refresh();
    onClose();
  };
  const errKey = { wrong_password: 'account.wrongPassword', password_too_short: 'auth.err.passwordShort', password_too_weak: 'auth.err.passwordWeak' } as const;
  return (
    <Dialog open={open} onClose={closeDialog} title={t('account.changePassword')}>
      {state === 'done' ? (
        <div className="space-y-3 pb-2">
          <Notice>{t('account.passwordChanged')}</Notice>
          <Button variant="primary" className="w-full" onClick={closeDialog}>
            {t('auth.tabLogin')}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3 pb-2">
          {needsCurrent && (
            <label className="block text-sm font-medium">
              {t('account.currentPassword')}
              <span className="relative mt-1.5 block">
                <input className={input + ' mt-0 pr-12'} type={showCurrent ? 'text' : 'password'} required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
                <button
                  type="button"
                  onClick={() => setShowCurrent((v) => !v)}
                  aria-label={showCurrent ? t('auth.hidePassword') : t('auth.showPassword')}
                  className="absolute top-1/2 right-1 grid size-10 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-ink"
                >
                  {showCurrent ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                </button>
              </span>
            </label>
          )}
          <label className="block text-sm font-medium">
            {t('account.newPassword')}
            <span className="relative mt-1.5 block">
              <input className={input + ' mt-0 pr-12'} type={showNext ? 'text' : 'password'} required minLength={8} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
              <button
                type="button"
                onClick={() => setShowNext((v) => !v)}
                aria-label={showNext ? t('auth.hidePassword') : t('auth.showPassword')}
                className="absolute top-1/2 right-1 grid size-10 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-ink"
              >
                {showNext ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
              </button>
            </span>
            <span className="mt-1 block text-xs font-normal text-muted">{t('auth.passwordHint')}</span>
          </label>
          {!['idle', 'busy'].includes(state) && <Notice tone="error">{t(errKey[state as keyof typeof errKey] ?? 'auth.err.generic')}</Notice>}
          <Button type="submit" variant="primary" disabled={state === 'busy'}>
            {state === 'busy' && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t('account.save')}
          </Button>
        </form>
      )}
    </Dialog>
  );
}

function DeleteDialog({ open, onClose, email, busy, setBusy }: { open: boolean; onClose: () => void; email: string; busy: boolean; setBusy: (b: boolean) => void }) {
  const { t } = useI18n();
  const { refresh } = useAuth();
  const [confirm, setConfirm] = useState('');
  const [failed, setFailed] = useState(false);
  return (
    <Dialog open={open} onClose={onClose} title={t('account.delete')}>
      <form
        className="space-y-3 pb-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setFailed(false);
          try {
            await api.deleteMe(confirm);
            // App iOS : oublie aussi le jeton de connexion conservé dans le trousseau
            if (isNative()) await auth.signOut();
            await refresh();
            onClose();
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="text-sm">{t('account.deleteConfirm')}</p>
        {/* Compte Apple sans e-mail : confirmation par le mot DELETE */}
        <input
          className={input}
          type={email ? 'email' : 'text'}
          placeholder={email || 'DELETE'}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          aria-label={email ? t('auth.email') : t('account.deleteTypeWord')}
        />
        {failed && <Notice tone="error">{t('auth.err.generic')}</Notice>}
        <Button type="submit" disabled={busy || confirm.trim().toLowerCase() !== (email || 'delete').toLowerCase()} className="w-full !bg-red-700 !text-white">
          {t('account.deleteButton')}
        </Button>
      </form>
    </Dialog>
  );
}
