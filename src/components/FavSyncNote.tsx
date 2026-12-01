import { Cloud, Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { useFavorites } from '../lib/favorites';

/** Où sont enregistrés les favoris : dans le compte (app + site) ou seulement sur cet appareil. */
export function FavSyncNote({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const { synced } = useFavorites();
  if (user) {
    return (
      <p className="flex items-center gap-2 px-1 text-sm text-muted">
        <Cloud className="size-4 shrink-0" aria-hidden />
        {synced ? t('fav.synced', { email: user.email }) : t('fav.syncPending')}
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
