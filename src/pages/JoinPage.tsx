import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Smartphone, UserPlus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useRail } from '../components/ActionRail';
import { Logo } from '../components/Logo';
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
    <div className="mx-auto w-full max-w-md space-y-5 overflow-y-auto p-5 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <Logo />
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
            <div className="space-y-1.5">
              <a href={APP_STORE_URL} className={buttonClass('primary')} target="_blank" rel="noopener noreferrer">
                <Smartphone className="size-4" aria-hidden /> {t('join.app')}
              </a>
              {name && <p className="text-xs text-muted">{t('join.appHint', { name })}</p>}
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
