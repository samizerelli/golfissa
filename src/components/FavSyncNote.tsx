import { Cloud, Smartphone } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useFavorites } from '../lib/favorites';
import { isAppleRelay } from './AccountPanel';

/** Où sont enregistrés les favoris : dans le compte (app + site) ou seulement sur cet appareil. */
export function FavSyncNote({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const { synced, refresh } = useFavorites();
  // Ouverture de l'écran Favoris : liste du compte rechargée tout de suite
  useEffect(() => {
    if (user) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  if (user) {
    return (
      <p className="flex items-center gap-2 px-1 text-sm text-muted">
        <Cloud className="size-4 shrink-0" aria-hidden />
        {synced ? t('fav.synced', { email: isAppleRelay(user.email) ? (user.name ?? t('account.appleHiddenEmail')) : user.email }) : t('fav.syncPending')}
      </p>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-sm text-muted">
      <Smartphone className="size-4 shrink-0" aria-hidden />
      <span>{t('fav.local')}</span>
      <Link to="/connexion?retour=/favoris" onClick={onNavigate} className="font-semibold text-link hover:underline">
        {t('fav.signIn')}
      </Link>
    </p>
  );
}
