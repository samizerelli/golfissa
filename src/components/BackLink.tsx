import { ArrowLeft, Home } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';

/**
 * Une page de l'app précède celle-ci dans l'historique (react-router numérote les entrées : idx > 0).
 * window.history.length ne suffit pas : dans l'app iOS il compte aussi les entrées hors de l'app
 * (ouverture par notification ou par lien), et « Précédent » ne mène alors nulle part.
 */
export const hasAppHistory = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

/** Bouton Accueil (icône maison → carte « / »), accessible sur toutes les pages hors carte (web et app mobile). */
export function HomeButton({ to = '/', className }: { to?: string; className?: string }) {
  const { t } = useI18n();
  return (
    <Link
      to={to}
      aria-label={t('nav.home')}
      title={t('nav.home')}
      className={
        className ??
        'glass glass-interactive inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink'
      }
    >
      <Home className="size-5" aria-hidden />
    </Link>
  );
}

/**
 * Barre retour + accueil des pages hors carte (profil, favoris, aide, pages légales). Indispensable dans l'app iOS,
 * qui n'a ni barre d'adresse ni bouton « Précédent ».
 * - home : retour direct à la carte (pages principales : évite les allers-retours profil ↔ connexion)
 * - sinon : page d'avant (`navigate(-1)`), ou la carte si l'app a été ouverte directement sur cette page
 */
export function BackLink({
  home = false,
  showHome = true,
  to = '/',
  className,
}: {
  home?: boolean;
  showHome?: boolean;
  to?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  // react-router numérote les entrées de l'historique : idx > 0 = une page de l'app précède celle-ci
  const canGoBack = !home && hasAppHistory();
  const backEl = (
    <Link
      to={to}
      onClick={(e) => {
        if (!canGoBack) return;
        e.preventDefault();
        navigate(-1);
      }}
      className={className ?? 'inline-flex h-11 items-center gap-1.5 text-sm font-medium text-muted hover:text-ink'}
    >
      <ArrowLeft className="size-4" aria-hidden /> {t('nav.back')}
    </Link>
  );
  if (!showHome) return backEl;
  return (
    <div className="flex items-center justify-between gap-2">
      {backEl}
      <HomeButton to={to} />
    </div>
  );
}
