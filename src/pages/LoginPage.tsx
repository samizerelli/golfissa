import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, Eye, EyeOff, Loader2, Mail } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BackLink } from '../components/BackLink';
import { GlassButton, GlassCard } from '../components/glass';
import { Logo } from '../components/Logo';
import { Button, cx, Notice } from '../components/ui';
import { useI18n } from '../i18n';
import type { DictKey } from '../i18n/fr';
import { api, ApiError, auth } from '../lib/api';
import { useAuth } from '../lib/auth';
import { clearJoinCode, pendingJoinCode, rememberJoinCode } from '../lib/joinCode';
import { isAndroid, isIOS, isNative, PUBLIC_ORIGIN } from '../lib/platform';

type Mode = 'login' | 'register' | 'forgot';
const input = 'frost mt-1.5 h-12 w-full rounded-[14px] px-4 text-base text-ink placeholder:text-muted';

const ERRORS: Record<string, DictKey> = {
  CredentialsSignin: 'auth.err.credentials',
  email_taken: 'auth.err.emailTaken',
  password_too_short: 'auth.err.passwordShort',
  password_too_weak: 'auth.err.passwordWeak',
  rate_limited: 'auth.err.rateLimited',
  inappropriate: 'error.inappropriate',
  Verification: 'auth.err.linkExpired',
  network: 'auth.err.network',
  apple: 'auth.err.apple',
  google: 'auth.err.google',
};

export function LoginPage() {
  const { t, lang } = useI18n();
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const providers = useQuery({ queryKey: ['auth-providers'], queryFn: api.authProviders, staleTime: Infinity });
  const [mode, setMode] = useState<Mode>(params.get('mode') === 'register' ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');
  const [inviteCode, setInviteCode] = useState(() => pendingJoinCode() ?? '');
  const [showInvite, setShowInvite] = useState(() => Boolean(pendingJoinCode()));
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(params.get('error'));
  const [sent, setSent] = useState(params.get('envoye') === '1');
  const [resetPassword, setResetPassword] = useState('');
  const [resetDone, setResetDone] = useState(false);

  // Flux OAuth Google mobile exécuté dans le navigateur système (Safari intégré / Chrome Custom Tabs)
  const mobileGoogle = !isNative() ? params.get('mobile_google') : null;
  const mobileDone = !isNative() ? params.get('mobile_done') : null;
  const mobileMagic = params.get('mobile_magic');
  const mobileStarted = useRef(false);
  const magicConsumed = useRef(false);

  // Après connexion : retour à la page d'origine (ex. lien d'invitation), sinon à l'accueil
  const retour = params.get('retour');
  const after = retour && /^\/(?![/\\])[^\\\s]*$/.test(retour) ? retour : '/';
  useEffect(() => {
    if (user && !mobileGoogle && !mobileDone && !mobileMagic) navigate(after, { replace: true });
  }, [user, navigate, after, mobileGoogle, mobileDone, mobileMagic]);

  // Synchronise le mode quand l'URL change (?mode=register vs ?mode=login)
  useEffect(() => {
    const qm = params.get('mode');
    if (qm === 'register' && mode !== 'register') setMode('register');
    else if (qm === 'login' && mode !== 'login') setMode('login');
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lien magique mobile ouvert dans l'app iOS / Android (Universal Link / App Link) : échange du jeton
  useEffect(() => {
    if (!mobileMagic || !isNative() || magicConsumed.current) return;
    magicConsumed.current = true;
    setBusy(true);
    setError(null);
    void auth
      .verifyMobileMagicLink(mobileMagic)
      .then(async (r) => {
        if (!r.ok) {
          setError(r.error ?? 'Verification');
          setBusy(false);
          return;
        }
        await refresh();
        const pending = pendingJoinCode();
        if (pending) {
          clearJoinCode();
          await api.joinByCode(pending).catch(() => undefined);
        }
        navigate(r.next ?? '/profil', { replace: true });
      })
      .catch(() => {
        setError('generic');
        setBusy(false);
      });
  }, [mobileMagic, navigate, refresh]);

  // Navigateur système ouvert depuis l'app mobile : préparer le cookie anti-CSRF puis lancer Google OAuth
  useEffect(() => {
    if (!mobileGoogle || mobileStarted.current) return;
    if (!/^[A-Za-z0-9_-]{12,80}$/.test(mobileGoogle)) {
      setError('generic');
      return;
    }
    mobileStarted.current = true;
    void auth
      .prepareMobileOAuth(mobileGoogle)
      .then((ok) => {
        if (!ok) {
          setError('generic');
          return;
        }
        return auth.oauth('google', `${location.origin}/api/mobile/oauth/complete?ticket=${encodeURIComponent(mobileGoogle)}`);
      })
      .catch(() => setError('generic'));
  }, [mobileGoogle]);

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
    setSent(false);
    const next = new URLSearchParams(params);
    if (m === 'register') next.set('mode', 'register');
    else next.delete('mode');
    setParams(next, { replace: true });
  };

  const errText = (code: string) => t(ERRORS[code] ?? 'auth.err.generic');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'forgot') {
        const r = await auth.sendMagicLink(email, `${PUBLIC_ORIGIN}/profil?motdepasse=1`, { lang, next: 'password' });
        if (!r.ok) setError(r.error ?? 'generic');
        else setSent(true);
        return;
      }
      if (mode === 'register') {
        const cleanCode = inviteCode.trim();
        if (cleanCode) rememberJoinCode(cleanCode);
        await api.register({ email, password, name, lang, terms: true });
      }
      const r = await auth.signInPassword(email, password);
      if (!r.ok) return setError(r.error ?? 'generic');
      await refresh();
      const pending = pendingJoinCode();
      if (pending) {
        clearJoinCode();
        await api.joinByCode(pending).catch(() => undefined);
      }
      navigate(mode === 'register' && after === '/' ? '/profil' : after, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.code : 'generic');
    } finally {
      setBusy(false);
    }
  };

  const magic = async () => {
    if (!email) return setError('emailRequired');
    setBusy(true);
    const r = await auth.sendMagicLink(email, `${PUBLIC_ORIGIN}/profil`, { lang, next: 'profil' });
    setBusy(false);
    if (!r.ok) setError(r.error ?? 'generic');
    else setSent(true);
  };

  const handleGoogle = async () => {
    const cleanCode = inviteCode.trim();
    if (cleanCode) rememberJoinCode(cleanCode);
    if (!isNative()) return void auth.oauth('google');
    setError(null);
    setBusy(true);
    const r = await auth.signInGoogleNative(lang);
    setBusy(false);
    if (!r.ok) return r.error === 'cancelled' ? undefined : setError(r.error ?? 'generic');
    await refresh();
    const pending = pendingJoinCode();
    if (pending) {
      clearJoinCode();
      await api.joinByCode(pending).catch(() => undefined);
    }
    navigate(after, { replace: true });
  };

  const handleAppleNative = async () => {
    const cleanCode = inviteCode.trim();
    if (cleanCode) rememberJoinCode(cleanCode);
    setError(null);
    setBusy(true);
    const r = await auth.signInAppleNative(lang);
    setBusy(false);
    if (!r.ok) return r.error === 'cancelled' ? undefined : setError(r.error ?? 'generic');
    await refresh();
    const pending = pendingJoinCode();
    if (pending) {
      clearJoinCode();
      await api.joinByCode(pending).catch(() => undefined);
    }
    navigate(after, { replace: true });
  };

  const p = providers.data;
  const showAppleNative = isIOS();
  const showAppleWeb = Boolean(p?.apple && !isAndroid() && !isIOS());
  // Sur iOS/Android natif, Google est affiché immédiatement (masqué uniquement si le serveur répond explicitement google: false)
  const showGoogle = p ? Boolean(p.google) : isNative();
  const hasSocial = showAppleNative || showAppleWeb || showGoogle;
  const emailLinkEnabled = p ? Boolean(p.email) : true;

  // Lien magique mobile ouvert (dans l'app via Universal Link, ou dans Safari/navigateur pour réinitialiser le mot de passe)
  if (mobileMagic) {
    const submitWebReset = async (e: FormEvent) => {
      e.preventDefault();
      setBusy(true);
      setError(null);
      const r = await auth.resetMobileMagicPassword(mobileMagic, resetPassword);
      setBusy(false);
      if (!r.ok) setError(r.error ?? 'Verification');
      else setResetDone(true);
    };
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-md space-y-4 px-4 pt-[max(2rem,var(--gf-safe-top))] pb-24">
          <BackLink />
          <header className="flex items-center gap-3">
            <Logo className="size-11" />
            <h1 className="text-[26px] leading-tight font-bold">{isNative() ? t('auth.title') : t('auth.resetTitle')}</h1>
          </header>
          <GlassCard className="space-y-4 p-6">
            {isNative() ? (
              error ? (
                <div className="space-y-3 text-center">
                  <Notice tone="error">{errText(error)}</Notice>
                  <Link to="/connexion" className="inline-block text-sm font-medium text-link underline">
                    {t('auth.tabLogin')}
                  </Link>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3 py-4">
                  <Loader2 className="size-7 animate-spin text-fairway-700 dark:text-fairway-300" aria-hidden />
                  <p className="text-sm font-medium">{t('auth.mobileRedirect')}</p>
                </div>
              )
            ) : resetDone ? (
              <div className="space-y-4 text-center">
                <span className="mx-auto grid size-12 place-items-center rounded-full bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950">
                  <Check className="size-6" aria-hidden />
                </span>
                <p className="text-sm font-medium">{t('auth.resetDone')}</p>
                <Link
                  to="/connexion"
                  className="inline-flex h-12 w-full items-center justify-center rounded-2xl bg-fairway-700 px-5 text-base font-semibold text-white dark:bg-fairway-300 dark:text-fairway-950"
                >
                  {t('auth.tabLogin')}
                </Link>
              </div>
            ) : (
              <form onSubmit={submitWebReset} className="space-y-4">
                <label className="block text-[15px] font-medium">
                  {t('account.newPassword')}
                  <span className="relative mt-1.5 block">
                    <input
                      className={input + ' mt-0 pr-12'}
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={resetPassword}
                      onChange={(e) => setResetPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                      className="absolute top-1/2 right-1 grid size-10 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-ink"
                    >
                      {showPassword ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                    </button>
                  </span>
                  <span className="mt-1 block text-xs font-normal text-muted">{t('auth.passwordHint')}</span>
                </label>
                {error && <Notice tone="error">{errText(error)}</Notice>}
                <Button type="submit" variant="primary" disabled={busy} className="h-12 w-full rounded-2xl text-base font-semibold">
                  {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {t('account.save')}
                </Button>
              </form>
            )}
          </GlassCard>
        </div>
      </div>
    );
  }

  // Écran intermédiaire navigateur système pendant Google OAuth mobile
  if (mobileGoogle || mobileDone) {
    const failed = mobileDone === 'error' || !!error;
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-md space-y-4 px-4 pt-[max(2rem,var(--gf-safe-top))] pb-24">
          <header className="flex items-center gap-3">
            <Logo className="size-11" />
            <h1 className="text-[26px] leading-tight">{t('auth.title')}</h1>
          </header>
          <GlassCard className="space-y-4 p-6 text-center">
            {failed ? (
              <>
                <Notice tone="error">{t('auth.err.generic')}</Notice>
                <p className="text-sm text-muted">{t('auth.mobileCloseTab')}</p>
              </>
            ) : mobileDone ? (
              <>
                <span className="mx-auto grid size-12 place-items-center rounded-full bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950">
                  <Check className="size-6" aria-hidden />
                </span>
                <p className="text-lg font-semibold">{t('auth.mobileDoneTitle')}</p>
                <p className="text-sm text-muted">{t('auth.mobileDoneBody')}</p>
              </>
            ) : (
              <div className="flex flex-col items-center gap-3 py-4">
                <Loader2 className="size-7 animate-spin text-fairway-700 dark:text-fairway-300" aria-hidden />
                <p className="text-sm font-medium">{t('auth.mobileRedirect')}</p>
              </div>
            )}
          </GlassCard>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-md space-y-4 px-4 pt-[max(1.25rem,var(--gf-safe-top))] pb-28">
        <BackLink />

        <header className="flex items-center gap-3">
          <Logo className="size-11 shrink-0" />
          <div className="min-w-0">
            <h1 className="text-[26px] leading-tight font-bold">
              {mode === 'register' ? t('auth.tabRegister') : mode === 'forgot' ? t('auth.forgot') : t('auth.tabLogin')}
            </h1>
            {mode !== 'forgot' && (
              <p className="mt-0.5 text-sm text-muted">
                {mode === 'register' ? t('auth.registerSubtitle') : t('auth.loginSubtitle')}
              </p>
            )}
          </div>
        </header>

        <GlassCard className="space-y-4 p-5">
          {/* Gros onglets très lisibles : Se connecter | Créer un compte */}
          {mode !== 'forgot' && (
            <div
              role="tablist"
              aria-label={t('auth.title')}
              className="grid grid-cols-2 gap-1.5 rounded-2xl bg-black/[0.06] p-1 dark:bg-white/10"
            >
              {(['login', 'register'] as const).map((tab) => {
                const active = mode === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => switchMode(tab)}
                    className={cx(
                      'flex min-h-[44px] items-center justify-center rounded-xl px-2 py-1.5 text-center text-[14px] leading-tight font-semibold transition-colors',
                      active
                        ? 'bg-fairway-700 text-white shadow-sm dark:bg-fairway-300 dark:text-fairway-950'
                        : 'text-ink/80 hover:bg-white/60 dark:hover:bg-white/10',
                    )}
                  >
                    {tab === 'login' ? t('auth.tabLogin') : t('auth.tabRegister')}
                  </button>
                );
              })}
            </div>
          )}

          {/* ACCÈS RAPIDE EN HAUT : Apple et Google visibles immédiatement sans scroller (Sign in ET Sign up) */}
          {mode !== 'forgot' && !sent && hasSocial && (
            <div className="space-y-2.5">
              {showAppleNative && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleAppleNative}
                  className="flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-black px-4 text-[16px] font-semibold text-white shadow-xs transition-transform active:scale-[0.99] disabled:opacity-50 dark:bg-white dark:text-black"
                >
                  <svg viewBox="0 0 17 20" className="size-[18px]" aria-hidden fill="currentColor">
                    <path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3-.1 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.6-1-2.6-4.1zM11.6 3c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z" />
                  </svg>
                  {t('auth.appleNative')}
                </button>
              )}

              {showAppleWeb && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => auth.oauth('apple')}
                  className="flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-black px-4 text-[16px] font-semibold text-white shadow-xs transition-transform active:scale-[0.99] disabled:opacity-50 dark:bg-white dark:text-black"
                >
                  <svg viewBox="0 0 17 20" className="size-[18px]" aria-hidden fill="currentColor">
                    <path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3-.1 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.6-1-2.6-4.1zM11.6 3c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z" />
                  </svg>
                  {t('auth.apple')}
                </button>
              )}

              {showGoogle && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogle}
                  className="flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl border border-black/15 bg-white px-4 text-[16px] font-semibold text-[#1f1f1f] shadow-xs transition-colors hover:bg-neutral-50 active:scale-[0.99] disabled:opacity-50"
                >
                  <svg viewBox="0 0 24 24" className="size-5 shrink-0" aria-hidden>
                    <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z" />
                    <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z" />
                    <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z" />
                    <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
                  </svg>
                  {t('auth.google')}
                </button>
              )}

              {mode === 'register' && <p className="text-center text-xs text-muted">{t('auth.socialTerms')}</p>}

              <p className="flex items-center gap-3 pt-1 text-xs font-medium text-muted before:h-px before:flex-1 before:bg-[var(--line)] after:h-px after:flex-1 after:bg-[var(--line)]">
                {t('auth.orEmail')}
              </p>
            </div>
          )}

          {sent ? (
            <Notice>
              <p className="flex items-start gap-2">
                <Mail className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t('auth.magicSent')}
              </p>
            </Notice>
          ) : (
            <form onSubmit={submit} className="space-y-3.5">
              {mode === 'register' && (
                <label className="block text-[15px] font-medium">
                  {t('auth.name')}
                  <input className={input} required maxLength={60} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />
                </label>
              )}
              <label className="block text-[15px] font-medium">
                {t('auth.email')}
                <input className={input} type="email" required autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              {mode !== 'forgot' && (
                <label className="block text-[15px] font-medium">
                  {t('auth.password')}
                  <span className="relative mt-1.5 block">
                    <input
                      className={input + ' mt-0 pr-12'}
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                      className="absolute top-1/2 right-1 grid size-10 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-ink"
                    >
                      {showPassword ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                    </button>
                  </span>
                  {mode === 'register' && <span className="mt-1 block text-xs font-normal text-muted">{t('auth.passwordHint')}</span>}
                </label>
              )}

              {mode === 'register' && (
                <div>
                  {!showInvite ? (
                    <button
                      type="button"
                      onClick={() => setShowInvite(true)}
                      className="inline-flex h-9 items-center gap-1 text-sm font-medium text-link hover:underline"
                    >
                      <ChevronDown className="size-4" aria-hidden />
                      {t('auth.haveInviteCode')}
                    </button>
                  ) : (
                    <label className="block text-sm font-medium">
                      {t('join.codeOptional')}
                      <input
                        className={input}
                        maxLength={32}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder={t('join.codePlaceholder')}
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                      />
                    </label>
                  )}
                </div>
              )}

              {mode === 'register' && (
                <label className="flex items-start gap-3 text-sm leading-snug">
                  <input type="checkbox" required checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-fairway-700" />
                  <span>
                    {t('auth.terms')}{' '}
                    <Link to="/conditions" className="text-link underline underline-offset-2">
                      {t('nav.terms')}
                    </Link>{' '}
                    {t('auth.termsAnd')}{' '}
                    <Link to="/confidentialite" className="text-link underline underline-offset-2">
                      {t('auth.privacyPolicy')}
                    </Link>
                  </span>
                </label>
              )}

              {providers.isError && (
                <Notice
                  tone="error"
                  action={
                    <Button size="sm" onClick={() => void providers.refetch()}>
                      {t('results.retry')}
                    </Button>
                  }
                >
                  {t('auth.err.network')}
                </Notice>
              )}

              {mode === 'forgot' && <p className="text-sm text-muted">{emailLinkEnabled ? t('auth.forgotHelp') : t('auth.forgotNoEmail')}</p>}
              {error && <Notice tone="error">{error === 'emailRequired' ? t('auth.err.emailRequired') : errText(error)}</Notice>}
              {(mode !== 'forgot' || emailLinkEnabled) && (
                <Button type="submit" variant="primary" disabled={busy} className="h-12 w-full rounded-2xl text-base font-semibold">
                  {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {mode === 'login' ? t('auth.submitLogin') : mode === 'register' ? t('auth.submitRegister') : t('auth.magic')}
                </Button>
              )}
            </form>
          )}

          {mode === 'login' && !sent && (
            <div className="space-y-2 pt-1">
              <div className="flex justify-center">
                <button type="button" className="h-10 text-sm font-medium text-link underline-offset-2 hover:underline" onClick={() => switchMode('forgot')}>
                  {t('auth.forgot')}
                </button>
              </div>
              {emailLinkEnabled && (
                <GlassButton className="h-11 w-full rounded-2xl text-sm" onClick={magic} disabled={busy}>
                  <Mail className="size-4" aria-hidden /> {t('auth.magic')}
                </GlassButton>
              )}
            </div>
          )}

          {mode === 'forgot' && (
            <button type="button" className="h-11 text-sm font-medium text-link hover:underline" onClick={() => switchMode('login')}>
              ← {t('auth.tabLogin')}
            </button>
          )}

          {/* Bascule rapide en bas de carte */}
          {mode !== 'forgot' && !sent && (
            <p className="border-t border-[var(--line)] pt-3 text-center text-sm text-muted">
              {mode === 'login' ? (
                <>
                  {t('auth.noAccount')}{' '}
                  <button type="button" onClick={() => switchMode('register')} className="font-semibold text-link hover:underline">
                    {t('auth.tabRegister')}
                  </button>
                </>
              ) : (
                <>
                  {t('rail.haveAccount')}{' '}
                  <button type="button" onClick={() => switchMode('login')} className="font-semibold text-link hover:underline">
                    {t('auth.tabLogin')}
                  </button>
                </>
              )}
            </p>
          )}
        </GlassCard>

        <p className="px-1 text-center text-xs leading-relaxed text-muted">{t('auth.guestNote')}</p>
      </div>
    </div>
  );
}
