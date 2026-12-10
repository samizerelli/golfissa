import { Check, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthFormCard, type AuthStep } from '../components/AuthFormCard';
import { BackLink } from '../components/BackLink';
import { GlassCard } from '../components/glass';
import { Logo } from '../components/Logo';
import { Button, Notice } from '../components/ui';
import { useI18n } from '../i18n';
import type { DictKey } from '../i18n/fr';
import { api, auth } from '../lib/api';
import { useAuth } from '../lib/auth';
import { clearJoinCode, pendingJoinCode } from '../lib/joinCode';
import { isNative } from '../lib/platform';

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
  const { t } = useI18n();
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [step, setStep] = useState<AuthStep>('identify');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(params.get('error'));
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
        navigate(r.next === 'password' ? '/profil?motdepasse=1' : r.next === 'profil' ? '/profil' : after, { replace: true });
      })
      .catch(() => {
        setError('Verification');
        setBusy(false);
      });
  }, [mobileMagic, refresh, navigate, after]);

  // Démarrage immédiat de Google OAuth dans le navigateur système, avec retour vers l'app via Universal Link / App Link
  useEffect(() => {
    if (!mobileGoogle || mobileStarted.current) return;
    mobileStarted.current = true;
    const pRaw = params.get('platform');
    const platform = pRaw === 'ios' || pRaw === 'android' ? pRaw : 'android';
    const cb = `${location.origin}/api/mobile/oauth/google/finish?ticket=${encodeURIComponent(mobileGoogle)}&platform=${platform}`;
    void auth.oauth('google', cb).catch(() => setError('generic'));
  }, [mobileGoogle, params]);

  const errText = (code: string) => {
    const key = ERRORS[code];
    return key ? t(key) : t('auth.err.generic');
  };

  const handleSuccess = useCallback(
    (mode: 'login' | 'register' | 'oauth') => {
      navigate(mode === 'register' && after === '/' ? '/profil' : after, { replace: true });
    },
    [navigate, after],
  );

  const handleStepChange = useCallback((nextStep: AuthStep) => {
    setStep(nextStep);
  }, []);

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

        <GlassCard className="p-5">
          <AuthFormCard
            onSuccess={handleSuccess}
            onStepChange={handleStepChange}
            initialError={params.get('error')}
            initialSent={params.get('envoye') === '1'}
          />
        </GlassCard>

        <div className="space-y-1.5 px-1 text-center">
          <p className="text-xs leading-relaxed text-muted">{t('auth.guestNote')}</p>
          <Link
            to="/"
            className="inline-flex h-9 items-center justify-center gap-1 text-sm font-semibold text-fairway-700 underline-offset-2 hover:underline dark:text-fairway-300"
          >
            {t('auth.backToSearch')} →
          </Link>
        </div>
      </div>
    </div>
  );
}
