import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronDown, Eye, EyeOff, Loader2, Mail } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BackLink } from '../components/BackLink';
import { GlassButton, GlassCard } from '../components/glass';
import { Logo } from '../components/Logo';
import { Button, Notice } from '../components/ui';
import { useI18n } from '../i18n';
import type { DictKey } from '../i18n/fr';
import { api, ApiError, auth } from '../lib/api';
import { useAuth } from '../lib/auth';
import { clearJoinCode, pendingJoinCode, rememberJoinCode } from '../lib/joinCode';
import { isAndroid, isIOS, isNative, PUBLIC_ORIGIN } from '../lib/platform';

type Step = 'identify' | 'login' | 'register' | 'social_only' | 'forgot';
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
  const [params] = useSearchParams();
  const providers = useQuery({ queryKey: ['auth-providers'], queryFn: api.authProviders, staleTime: Infinity });
  const [step, setStep] = useState<Step>('identify');
  const [email, setEmail] = useState('');
  const [emailProviders, setEmailProviders] = useState<('google' | 'apple')[]>([]);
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

  const errText = (code: string) => t(ERRORS[code] ?? 'auth.err.generic');

  const backToIdentify = () => {
    setStep('identify');
    setPassword('');
    setError(null);
    setSent(false);
  };

  const submitIdentify = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return setError('emailRequired');
    setEmail(cleanEmail);
    setBusy(true);
    setError(null);
    try {
      const r = await api.checkEmail(cleanEmail);
      if (!r.exists) {
        setEmailProviders([]);
        setStep('register');
      } else if (r.hasPassword) {
        setEmailProviders(r.providers);
        setStep('login');
      } else {
        setEmailProviders(r.providers);
        setStep('social_only');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.status === 429 ? 'rate_limited' : err.status === 0 || err.status >= 500 ? 'network' : err.code);
      } else {
        setError('network');
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (step === 'forgot') {
        const origin = isNative() ? PUBLIC_ORIGIN : location.origin;
        const r = await auth.sendMagicLink(email, `${origin}/profil?motdepasse=1`, { lang, next: 'password' });
        if (!r.ok) setError(r.error ?? 'generic');
        else setSent(true);
        return;
      }
      if (step === 'register') {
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
      navigate(step === 'register' && after === '/' ? '/profil' : after, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.code : 'generic');
    } finally {
      setBusy(false);
    }
  };

  const magic = async () => {
    if (!email) return setError('emailRequired');
    setBusy(true);
    setError(null);
    const origin = isNative() ? PUBLIC_ORIGIN : location.origin;
    const r = await auth.sendMagicLink(email, `${origin}/profil`, { lang, next: 'profil' });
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
  const devPreviewIos =
    import.meta.env.DEV &&
    (() => {
      try {
        return new URLSearchParams(window.location.search).get('preview_ios') === '1' || sessionStorage.getItem('gf.devPreviewIos') === '1';
      } catch {
        return false;
      }
    })();
  const showAppleNative = isIOS() || devPreviewIos;
  const showAppleWeb = Boolean(p?.apple && !isAndroid() && !isIOS() && !devPreviewIos);
  const showGoogle = devPreviewIos ? true : p ? Boolean(p.google) : isNative();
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

  const appleBtn = (native: boolean) => (
    <button
      type="button"
      disabled={busy}
      onClick={native ? handleAppleNative : () => auth.oauth('apple')}
      className="flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-black px-4 text-[16px] font-semibold text-white shadow-xs transition-transform active:scale-[0.99] disabled:opacity-50 dark:bg-white dark:text-black"
    >
      <svg viewBox="0 0 17 20" className="size-[18px]" aria-hidden fill="currentColor">
        <path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3-.1 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.6-1-2.6-4.1zM11.6 3c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z" />
      </svg>
      {native ? t('auth.appleNative') : t('auth.apple')}
    </button>
  );

  const googleBtn = (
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
  );

  const heading =
    step === 'identify'
      ? t('auth.unifiedTitle')
      : step === 'register'
        ? t('auth.tabRegister')
        : step === 'forgot'
          ? t('auth.forgot')
          : t('auth.tabLogin');

  const subtitle =
    step === 'identify'
      ? t('auth.unifiedSubtitle')
      : step === 'register'
        ? t('auth.newAccountIntro')
        : step === 'login'
          ? t('auth.welcomeBack')
          : null;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-md space-y-4 px-4 pt-[max(1.25rem,var(--gf-safe-top))] pb-28">
        <BackLink />

        <header className="flex items-center gap-3">
          <Logo className="size-11 shrink-0" />
          <div className="min-w-0">
            <h1 className="text-[24px] leading-tight font-bold">{heading}</h1>
            {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
          </div>
        </header>

        <GlassCard className="space-y-4 p-5">
          {sent ? (
            <div className="space-y-4">
              <Notice>
                <p className="flex items-start gap-2">
                  <Mail className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {t('auth.magicSent')}
                </p>
              </Notice>
              <button type="button" className="inline-flex h-10 items-center gap-1.5 text-sm font-medium text-link hover:underline" onClick={backToIdentify}>
                <ArrowLeft className="size-4" aria-hidden />
                {t('auth.changeEmail')}
              </button>
            </div>
          ) : step === 'identify' ? (
            <>
              {/* ÉTAPE 1 UNIQUE : Apple + Google tout en haut, puis 1 champ e-mail + Continuer */}
              {hasSocial && (
                <div className="space-y-2.5">
                  {showAppleNative && appleBtn(true)}
                  {showAppleWeb && appleBtn(false)}
                  {showGoogle && googleBtn}
                  <p className="text-center text-xs text-muted">{t('auth.socialTerms')}</p>
                  <p className="flex items-center gap-3 pt-1 text-xs font-medium text-muted before:h-px before:flex-1 before:bg-[var(--line)] after:h-px after:flex-1 after:bg-[var(--line)]">
                    {t('auth.orEmail')}
                  </p>
                </div>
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

              <form onSubmit={submitIdentify} className="space-y-3.5">
                <label className="block text-[15px] font-medium">
                  {t('auth.email')}
                  <input
                    className={input}
                    type="email"
                    required
                    autoComplete="email"
                    inputMode="email"
                    placeholder="prenom@exemple.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                {error && <Notice tone="error">{error === 'emailRequired' ? t('auth.err.emailRequired') : errText(error)}</Notice>}
                <Button type="submit" variant="primary" disabled={busy} className="h-12 w-full rounded-2xl text-base font-semibold">
                  {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {t('auth.continue')}
                </Button>
              </form>
            </>
          ) : (
            <>
              {/* ÉTAPE 2 : rappel clair de l'e-mail + bouton Modifier */}
              {step !== 'forgot' && (
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-black/[0.03] px-3.5 py-2.5 text-sm dark:bg-white/10">
                  <span className="min-w-0 truncate font-medium text-ink">{email}</span>
                  <button
                    type="button"
                    onClick={backToIdentify}
                    className="shrink-0 text-xs font-semibold text-link hover:underline"
                  >
                    {t('auth.changeEmail')}
                  </button>
                </div>
              )}

              {step === 'social_only' ? (
                <div className="space-y-3">
                  <Notice tone="info">{t('auth.socialOnlyHint')}</Notice>
                  {showAppleNative && (emailProviders.includes('apple') || emailProviders.length === 0) && appleBtn(true)}
                  {showAppleWeb && (emailProviders.includes('apple') || emailProviders.length === 0) && appleBtn(false)}
                  {showGoogle && (emailProviders.includes('google') || emailProviders.length === 0) && googleBtn}
                  {emailLinkEnabled && (
                    <GlassButton className="h-12 w-full rounded-2xl text-sm" onClick={magic} disabled={busy}>
                      <Mail className="size-4" aria-hidden /> {t('auth.magic')}
                    </GlassButton>
                  )}
                  {error && <Notice tone="error">{errText(error)}</Notice>}
                </div>
              ) : (
                <form onSubmit={submit} className="space-y-3.5">
                  {step === 'forgot' && (
                    <label className="block text-[15px] font-medium">
                      {t('auth.email')}
                      <input
                        className={input}
                        type="email"
                        required
                        autoComplete="email"
                        inputMode="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                    </label>
                  )}

                  {step === 'register' && (
                    <label className="block text-[15px] font-medium">
                      {t('auth.name')}
                      <input
                        className={input}
                        required
                        autoFocus
                        maxLength={60}
                        autoComplete="given-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                  )}

                  {step !== 'forgot' && (
                    <label className="block text-[15px] font-medium">
                      {t('auth.password')}
                      <span className="relative mt-1.5 block">
                        <input
                          className={input + ' mt-0 pr-12'}
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoFocus={step === 'login'}
                          minLength={8}
                          autoComplete={step === 'register' ? 'new-password' : 'current-password'}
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
                      {step === 'register' && <span className="mt-1 block text-xs font-normal text-muted">{t('auth.passwordHint')}</span>}
                    </label>
                  )}

                  {step === 'register' && (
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

                  {step === 'register' && (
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

                  {step === 'forgot' && <p className="text-sm text-muted">{emailLinkEnabled ? t('auth.forgotHelp') : t('auth.forgotNoEmail')}</p>}
                  {error && <Notice tone="error">{error === 'emailRequired' ? t('auth.err.emailRequired') : errText(error)}</Notice>}
                  {(step !== 'forgot' || emailLinkEnabled) && (
                    <Button type="submit" variant="primary" disabled={busy} className="h-12 w-full rounded-2xl text-base font-semibold">
                      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                      {step === 'login' ? t('auth.submitLogin') : step === 'register' ? t('auth.submitRegister') : t('auth.magic')}
                    </Button>
                  )}
                </form>
              )}

              {step === 'login' && (
                <div className="space-y-2 pt-1">
                  <div className="flex justify-center">
                    <button
                      type="button"
                      className="h-10 text-sm font-medium text-link underline-offset-2 hover:underline"
                      onClick={() => {
                        setError(null);
                        setStep('forgot');
                      }}
                    >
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

              {step === 'forgot' && (
                <button
                  type="button"
                  className="inline-flex h-11 items-center gap-1.5 text-sm font-medium text-link hover:underline"
                  onClick={() => {
                    setError(null);
                    setStep(email ? 'login' : 'identify');
                  }}
                >
                  <ArrowLeft className="size-4" aria-hidden />
                  {t('nav.back')}
                </button>
              )}
            </>
          )}
        </GlassCard>

        <p className="px-1 text-center text-xs leading-relaxed text-muted">{t('auth.guestNote')}</p>
      </div>
    </div>
  );
}
