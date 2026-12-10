import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, Eye, EyeOff, Loader2, Mail } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import type { DictKey } from '../i18n/fr';
import { api, ApiError, auth } from '../lib/api';
import { useAuth } from '../lib/auth';
import { clearJoinCode, pendingJoinCode, rememberJoinCode } from '../lib/joinCode';
import { isAndroid, isIOS, isNative, PUBLIC_ORIGIN } from '../lib/platform';
import { GlassButton } from './glass';
import { Button, Notice } from './ui';

export type AuthStep = 'identify' | 'login' | 'register' | 'social_only' | 'forgot';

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

function isDevPreviewIos() {
  if (!import.meta.env.DEV) return false;
  try {
    return new URLSearchParams(window.location.search).get('preview_ios') === '1' || sessionStorage.getItem('gf.devPreviewIos') === '1';
  } catch {
    return false;
  }
}

async function completePendingJoin() {
  const pending = pendingJoinCode();
  if (pending) {
    clearJoinCode();
    await api.joinByCode(pending).catch(() => undefined);
  }
}

export function SocialAuthButtons({
  onSuccess,
  compact = false,
  inviteCode = '',
  filterProviders,
  appleLabel = 'signin',
}: {
  onSuccess: (mode: 'oauth') => void;
  compact?: boolean;
  inviteCode?: string;
  filterProviders?: ('google' | 'apple')[];
  appleLabel?: 'signin' | 'continue';
}) {
  const { t, lang } = useI18n();
  const { refresh } = useAuth();
  const providers = useQuery({ queryKey: ['auth-providers'], queryFn: api.authProviders, staleTime: Infinity });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const errText = (code: string) => {
    const key = ERRORS[code];
    return key ? t(key) : t('auth.err.generic');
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
    await completePendingJoin();
    onSuccess('oauth');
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
    await completePendingJoin();
    onSuccess('oauth');
  };

  const p = providers.data;
  const devPreviewIos = isDevPreviewIos();
  const allowApple = !filterProviders || filterProviders.length === 0 || filterProviders.includes('apple');
  const allowGoogle = !filterProviders || filterProviders.length === 0 || filterProviders.includes('google');
  const showAppleNative = allowApple && (isIOS() || devPreviewIos);
  const showAppleWeb = allowApple && Boolean(p?.apple && !isAndroid() && !isIOS() && !devPreviewIos);
  const showGoogle = allowGoogle && (devPreviewIos ? true : p ? Boolean(p.google) : isNative());

  if (!showAppleNative && !showAppleWeb && !showGoogle) return null;

  const btnH = compact ? 'h-[40px]' : 'h-12';
  const radius = compact ? 'rounded-xl' : 'rounded-2xl';
  const textSz = compact ? 'text-[14px]' : 'text-[15px]';

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2.5'}>
      {(showAppleNative || showAppleWeb) && (
        <button
          type="button"
          disabled={busy}
          onClick={showAppleNative ? handleAppleNative : () => auth.oauth('apple')}
          className={`flex ${btnH} w-full items-center justify-center gap-2.5 ${radius} bg-black px-4 ${textSz} font-semibold text-white shadow-xs transition-transform active:scale-[0.99] disabled:opacity-50 dark:bg-white dark:text-black`}
        >
          <svg viewBox="0 0 17 20" className="size-[17px]" aria-hidden fill="currentColor">
            <path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3-.1 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.6-1-2.6-4.1zM11.6 3c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z" />
          </svg>
          {appleLabel === 'continue' ? t('auth.appleContinue') : showAppleNative ? t('auth.appleNative') : t('auth.apple')}
        </button>
      )}
      {showGoogle && (
        <button
          type="button"
          disabled={busy}
          onClick={handleGoogle}
          className={`flex ${btnH} w-full items-center justify-center gap-2.5 ${radius} border border-black/15 bg-white px-4 ${textSz} font-semibold text-[#1f1f1f] shadow-xs transition-colors hover:bg-neutral-50 active:scale-[0.99] disabled:opacity-50`}
        >
          <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" aria-hidden>
            <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z" />
            <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z" />
            <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z" />
            <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
          </svg>
          {t('auth.google')}
        </button>
      )}
      {error && <Notice tone="error">{errText(error)}</Notice>}
    </div>
  );
}

export interface AuthFormCardProps {
  /** Appelé une fois la connexion ou l'inscription réussie (Apple, Google ou E-mail). */
  onSuccess: (mode: 'login' | 'register' | 'oauth') => void;
  /** Informe le conteneur (Intro ou LoginPage) de l'étape active pour adapter l'en-tête. */
  onStepChange?: (step: AuthStep, sent: boolean) => void;
  /** Mode direct (depuis les 3 encadrés de l'écran d'ouverture) : ouvre directement connexion ou inscription sans écran intermédiaire. */
  directMode?: 'login' | 'register';
  /** Action du bouton Retour en mode direct. */
  onBack?: () => void;
  initialError?: string | null;
  initialSent?: boolean;
  compact?: boolean;
}

/**
 * Formulaire d'authentification partagé entre l'écran d'ouverture (`Intro`) et `/connexion`.
 * - Mode par défaut (`identify`, utilisé sur `/connexion`) : Option B unifiée (Apple + Google + E-mail + Continuer).
 * - Mode `directMode="login"` ou `"register"` (utilisé depuis les 3 encadrés de `Intro`) : formulaire direct avec retour vers les 3 choix.
 */
export function AuthFormCard({
  onSuccess,
  onStepChange,
  directMode,
  onBack,
  initialError = null,
  initialSent = false,
  compact = false,
}: AuthFormCardProps) {
  const { t, lang } = useI18n();
  const { refresh } = useAuth();
  const providers = useQuery({ queryKey: ['auth-providers'], queryFn: api.authProviders, staleTime: Infinity });

  const [step, setStep] = useState<AuthStep>(directMode ?? 'identify');
  const [email, setEmail] = useState('');
  const [emailProviders, setEmailProviders] = useState<('google' | 'apple')[]>([]);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');
  const [inviteCode, setInviteCode] = useState(() => pendingJoinCode() ?? '');
  const [showInvite, setShowInvite] = useState(() => Boolean(pendingJoinCode()));
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [sent, setSent] = useState(initialSent);

  useEffect(() => {
    onStepChange?.(step, sent);
  }, [step, sent, onStepChange]);

  const errText = (code: string) => {
    const key = ERRORS[code];
    return key ? t(key) : t('auth.err.generic');
  };

  const backToIdentify = () => {
    if (directMode && onBack) {
      onBack();
      return;
    }
    setStep('identify');
    setPassword('');
    setError(null);
    setSent(false);
  };

  const submitIdentify = async (e: FormEvent) => {
    e.preventDefault();
    const clean = email.trim();
    if (!clean) return setError('emailRequired');
    setBusy(true);
    setError(null);
    try {
      const res = await api.checkEmail(clean);
      setEmail(clean);
      setEmailProviders(res.providers);
      if (!res.exists) setStep('register');
      else if (res.hasPassword) setStep('login');
      else setStep('social_only');
    } catch (err) {
      setError(err instanceof ApiError ? err.code : 'network');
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
      await completePendingJoin();
      onSuccess(step === 'register' ? 'register' : 'login');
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

  const p = providers.data;
  const devPreviewIos = isDevPreviewIos();
  const hasSocial = isIOS() || devPreviewIos || Boolean(p?.apple && !isAndroid()) || (p ? Boolean(p.google) : isNative());
  const emailLinkEnabled = p ? Boolean(p.email) : true;

  const btnH = compact ? 'h-[46px]' : 'h-12';
  const inputCls = `frost mt-1.5 ${btnH} w-full rounded-[14px] px-4 text-base text-ink placeholder:text-muted`;
  const emailPlaceholder = lang === 'fr' ? 'prenom@exemple.com' : 'name@example.com';

  if (sent) {
    return (
      <div className="space-y-4">
        <Notice>
          <p className="flex items-start gap-2">
            <Mail className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('auth.magicSent')}
          </p>
        </Notice>
        <button type="button" className="inline-flex h-10 items-center gap-1.5 text-sm font-medium text-link hover:underline" onClick={backToIdentify}>
          <ArrowLeft className="size-4" aria-hidden />
          {directMode ? t('nav.back') : t('auth.changeEmail')}
        </button>
      </div>
    );
  }

  if (step === 'identify') {
    return (
      <div className={compact ? 'space-y-3' : 'space-y-4'}>
        {hasSocial && (
          <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
            <SocialAuthButtons onSuccess={onSuccess} compact={compact} inviteCode={inviteCode} />
            <p className="text-center text-[11px] leading-snug text-muted">{t('auth.socialTerms')}</p>
            <p className="flex items-center gap-3 pt-0.5 text-xs font-medium text-muted before:h-px before:flex-1 before:bg-[var(--line)] after:h-px after:flex-1 after:bg-[var(--line)]">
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

        <form onSubmit={submitIdentify} className={compact ? 'space-y-2.5' : 'space-y-3.5'}>
          <label className="block text-[14px] font-medium text-ink">
            {t('auth.email')}
            <input
              className={inputCls}
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              placeholder={emailPlaceholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {error && <Notice tone="error">{error === 'emailRequired' ? t('auth.err.emailRequired') : errText(error)}</Notice>}
          <Button type="submit" variant="primary" disabled={busy} className={`${btnH} w-full rounded-2xl text-[15px] font-semibold`}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t('auth.continue')}
          </Button>
        </form>
      </div>
    );
  }

  // En mode direct (depuis les 3 encadrés de l'écran d'ouverture), l'e-mail est saisi directement dans le formulaire
  const showEmailInput = step === 'forgot' || Boolean(directMode);

  return (
    <div className="space-y-3.5">
      {directMode && onBack && step !== 'forgot' && (
        <button type="button" onClick={onBack} className="inline-flex h-8 items-center gap-1.5 text-sm font-medium text-link hover:underline">
          <ArrowLeft className="size-4" aria-hidden />
          {t('nav.back')}
        </button>
      )}

      {!directMode && step !== 'forgot' && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-black/[0.03] px-3.5 py-2.5 text-sm dark:bg-white/10">
          <span className="min-w-0 truncate font-medium text-ink">{email}</span>
          <button type="button" onClick={backToIdentify} className="shrink-0 text-xs font-semibold text-link hover:underline">
            {t('auth.changeEmail')}
          </button>
        </div>
      )}

      {step === 'social_only' ? (
        <div className="space-y-3">
          <Notice tone="info">{t('auth.socialOnlyHint')}</Notice>
          <SocialAuthButtons onSuccess={onSuccess} compact={compact} filterProviders={emailProviders} />
          {emailLinkEnabled && (
            <GlassButton className="h-12 w-full rounded-2xl text-sm" onClick={magic} disabled={busy}>
              <Mail className="size-4" aria-hidden /> {t('auth.magic')}
            </GlassButton>
          )}
          {error && <Notice tone="error">{errText(error)}</Notice>}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          {step === 'register' && (
            <label className="block text-[14.5px] font-medium text-ink">
              {t('auth.name')}
              <input
                className={inputCls}
                required
                autoFocus
                maxLength={60}
                autoComplete="given-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}

          {showEmailInput && (
            <label className="block text-[14.5px] font-medium text-ink">
              {t('auth.email')}
              <input
                className={inputCls}
                type="email"
                required
                autoFocus={step === 'login' || step === 'forgot'}
                autoComplete="email"
                inputMode="email"
                placeholder={emailPlaceholder}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          )}

          {step !== 'forgot' && (
            <label className="block text-[14.5px] font-medium text-ink">
              {t('auth.password')}
              <span className="relative mt-1.5 block">
                <input
                  className={inputCls + ' mt-0 pr-12'}
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoFocus={step === 'login' && !showEmailInput}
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
                  className="inline-flex h-8 items-center gap-1 text-sm font-medium text-link hover:underline"
                >
                  <ChevronDown className="size-4" aria-hidden />
                  {t('auth.haveInviteCode')}
                </button>
              ) : (
                <label className="block text-sm font-medium text-ink">
                  {t('join.codeOptional')}
                  <input
                    className={inputCls}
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
            <label className="flex items-start gap-3 text-xs leading-snug text-ink sm:text-sm">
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
            <Button type="submit" variant="primary" disabled={busy} className={`${btnH} w-full rounded-2xl text-[15px] font-semibold`}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {step === 'login' ? t('intro.loginBtn') : step === 'register' ? t('auth.submitRegister') : t('auth.magic')}
            </Button>
          )}
        </form>
      )}

      {step === 'login' && (
        <div className="space-y-2.5 pt-0.5">
          <div className="flex justify-center">
            <button
              type="button"
              className="h-9 text-sm font-medium text-link underline-offset-2 hover:underline"
              onClick={() => {
                setError(null);
                setStep('forgot');
              }}
            >
              {t('auth.forgot')}
            </button>
          </div>
          {emailLinkEnabled && (
            <GlassButton className="h-10 w-full rounded-xl text-sm" onClick={magic} disabled={busy}>
              <Mail className="size-4" aria-hidden /> {t('auth.magic')}
            </GlassButton>
          )}
          {directMode === 'login' && hasSocial && (
            <div className="space-y-2 pt-1">
              <p className="flex items-center gap-3 text-xs font-medium text-muted before:h-px before:flex-1 before:bg-[var(--line)] after:h-px after:flex-1 after:bg-[var(--line)]">
                {t('auth.or')}
              </p>
              <SocialAuthButtons onSuccess={onSuccess} compact />
            </div>
          )}
        </div>
      )}

      {step === 'forgot' && (
        <button
          type="button"
          className="inline-flex h-10 items-center gap-1.5 text-sm font-medium text-link hover:underline"
          onClick={() => {
            setError(null);
            setStep(directMode ?? (email ? 'login' : 'identify'));
          }}
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t('nav.back')}
        </button>
      )}
    </div>
  );
}
