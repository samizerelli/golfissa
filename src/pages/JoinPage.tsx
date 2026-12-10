import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Smartphone, UserPlus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useRail } from '../components/ActionRail';
import { HomeButton } from '../components/BackLink';
import { BrandLogo } from '../components/Logo';
import { APP_STORE_URL } from '../components/RailPanels';
import { buttonClass, Notice } from '../components/ui';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { isNative } from '../lib/platform';
import { rememberJoinCode } from '../lib/joinCode';

/**
 * Lien d'invitation personnel (golfissa.com/rejoindre/<code>), envoyé par e-mail, SMS ou WhatsApp :
 * installer l'app iPhone ou créer un compte sur le site. Une fois connecté, le nouveau membre devient ami
 * de l'invitant, qui est prévenu aussitôt.
 */
export function JoinPage() {
  const { code = '' } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { setOpen } = useRail();
  const info = useQuery({ queryKey: ['invite-info', code], queryFn: () => api.inviteInfo(code), retry: false });
  const [joined, setJoined] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const name = info.data?.name ?? '';

  // Code gardé sur l'appareil : il sera utilisé juste après l'inscription (site ou app)
  useEffect(() => {
    if (code) rememberJoinCode(code);
  }, [code]);
  // Déjà connecté : on relie tout de suite
  useEffect(() => {
    if (!user || !info.data) return;
    void api
      .joinByCode(code)
      .then(() => {
        setJoined(name);
        void qc.invalidateQueries({ queryKey: ['friends'] });
      })
      .catch(() => undefined);
  }, [user, info.data, code, name, qc]);

  const back = `/rejoindre/${encodeURIComponent(code)}`;
  return (
    <div className="mx-auto w-full max-w-md space-y-5 overflow-y-auto p-5 pt-[max(1.5rem,var(--gf-safe-top))]">
      <div className="flex items-center justify-between gap-2">
        <BrandLogo size="sm" />
        <HomeButton />
      </div>
      {info.isError ? (
        <Notice tone="error">{t('join.invalid')}</Notice>
      ) : joined !== null ? (
        <div className="glass glass-rounded space-y-3 p-5">
          <h1 className="text-xl font-semibold">{t('join.done', { name: joined || '—' })}</h1>
          <button
            type="button"
            onClick={() => {
              navigate('/');
              setOpen('friends');
            }}
            className={buttonClass('primary')}
          >
            <Users className="size-4" aria-hidden /> {t('join.openFriends')}
          </button>
        </div>
      ) : (
        <div className="glass glass-rounded space-y-4 p-5">
          <h1 className="text-2xl font-semibold">{name ? t('join.title', { name }) : t('join.titleAnon')}</h1>
          <p className="text-sm text-muted">{t('join.pitch')}</p>
          {!isNative() && (
            <div className="space-y-2">
              <a href={APP_STORE_URL} className={buttonClass('primary')} target="_blank" rel="noopener noreferrer">
                <Smartphone className="size-4" aria-hidden /> {t('join.app')}
              </a>
              {name && <p className="text-xs text-muted">{t('join.appHint', { name })}</p>}
              {code && (
                <div className="frost flex items-center justify-between gap-2 rounded-[14px] px-3 py-2 text-xs">
                  <span className="text-muted">
                    {t('join.codeLabel')} <strong className="font-mono text-ink select-all">{code}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(code).catch(() => undefined);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-card-2 px-2.5 py-1 font-semibold text-ink hover:opacity-80"
                  >
                    {copied ? <Check className="size-3.5 text-fairway-700" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                    {copied ? t('join.codeCopied') : t('join.copyCode')}
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Link to={`/connexion?mode=register&retour=${encodeURIComponent(back)}`} className={buttonClass(isNative() ? 'primary' : 'secondary')}>
              <UserPlus className="size-4" aria-hidden /> {t('join.web')}
            </Link>
            <Link to={`/connexion?retour=${encodeURIComponent(back)}`} className={buttonClass('secondary')}>
              {t('join.login')}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
