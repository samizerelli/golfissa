import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, Copy, ExternalLink, Link2, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, buttonClass, Notice } from '../../components/ui';
import { api } from '../../lib/api';

type LinkFilter = 'all' | 'active' | 'used' | 'expired';

/**
 * Cockpit Portail Club : recherche instantanée parmi les 29 800+ golfs mondiaux pour générer
 * en 1 clic un lien privé gratuit (30 jours), suivi des liens actifs/utilisés/expirés et historique
 * des mises à jour soumises par les clubs.
 */
export function AdminClubPortal() {
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LinkFilter>('all');
  const [generated, setGenerated] = useState<{
    golfId: string;
    golfName: string;
    url: string;
    expiresAt: string;
    ttlDays: number;
    copied: boolean;
  } | null>(null);

  const overview = useQuery({
    queryKey: ['admin-club-portal-overview'],
    queryFn: api.admin.clubPortalOverview,
  });

  const search = useQuery({
    queryKey: ['admin-golfs-search', query.trim()],
    queryFn: () => api.admin.searchGolfs(query.trim()),
    enabled: query.trim().length >= 2,
    staleTime: 30_000,
  });

  const createLink = useMutation({
    mutationFn: (g: { id: string; name: string; email?: string | null }) =>
      api.admin.createClubPortalLink(g.id, { email: g.email || undefined, ttlDays: 30 }).then((r) => ({ ...r, fallbackName: g.name })),
    onSuccess: (res) => {
      let copied = false;
      navigator.clipboard?.writeText(res.url).then(
        () => setGenerated((cur) => (cur && cur.url === res.url ? { ...cur, copied: true } : cur)),
        () => {},
      );
      setGenerated({
        golfId: res.golfId,
        golfName: res.golfName || res.fallbackName,
        url: res.url,
        expiresAt: res.expiresAt,
        ttlDays: res.ttlDays,
        copied,
      });
      qc.invalidateQueries({ queryKey: ['admin-club-portal-overview'] });
    },
  });

  const revoke = useMutation({
    mutationFn: (hash: string) => api.admin.revokeClubPortalLink(hash),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-club-portal-overview'] }),
  });

  const handleUpdate = useMutation({
    mutationFn: (id: number) => api.admin.messageHandled(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-club-portal-overview'] }),
  });

  const summary = overview.data?.summary;
  const links = (overview.data?.links ?? []).filter((l) => filter === 'all' || l.status === filter);
  const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
  const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link to="/admin" className="text-sm text-muted underline underline-offset-2">
            ← Administration
          </Link>
          <h1 className="flex items-center gap-2 text-3xl font-semibold">
            <Building2 className="size-7 text-fairway-700 dark:text-fairway-300" aria-hidden /> Portail Clubs
          </h1>
          <p className="text-sm text-muted">
            Générez en 1 clic un lien privé gratuit (30 jours, accès direct sans vérification d’e-mail) :{' '}
            <strong className="text-ink">à remettre en main propre uniquement</strong> au contact rencontré. Par e-mail, utiliser le lien normal{' '}
            <code className="font-mono">/gerer/…</code>.
          </p>
        </div>
      </div>

      {/* KPIs */}
      {summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="glass glass-rounded p-4">
            <p className="text-xs text-muted">Liens actifs</p>
            <p className="text-2xl font-semibold tabular-nums text-fairway-700 dark:text-fairway-300">{summary.activeLinks}</p>
          </div>
          <div className="glass glass-rounded p-4">
            <p className="text-xs text-muted">Utilisés (tarifs reçus)</p>
            <p className="text-2xl font-semibold tabular-nums">{summary.usedLinks}</p>
          </div>
          <div className="glass glass-rounded p-4">
            <p className="text-xs text-muted">Expirés</p>
            <p className="text-2xl font-semibold tabular-nums text-muted">{summary.expiredLinks}</p>
          </div>
          <div className="glass glass-rounded p-4">
            <p className="text-xs text-muted">Clubs confirmés (vérifiés)</p>
            <p className="flex items-center gap-1.5 text-2xl font-semibold tabular-nums text-fairway-700 dark:text-fairway-300">
              <ShieldCheck className="size-5" aria-hidden /> {summary.verifiedClubs}
            </p>
          </div>
        </div>
      )}

      {/* Lien fraîchement généré */}
      {generated && (
        <section className="space-y-2 rounded-2xl border border-fairway-500/40 bg-fairway-50/80 p-4 dark:bg-fairway-900/35">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-fairway-900 dark:text-fairway-100">
              Lien privé prêt pour <strong>{generated.golfName}</strong> ({generated.golfId})
            </p>
            <span className="text-xs text-muted">Valable jusqu’au {fmtDate(generated.expiresAt)} · usage unique</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={generated.url}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Lien privé Portail Club généré"
              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-white px-3 font-mono text-xs text-ink dark:bg-white/10"
            />
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                navigator.clipboard?.writeText(generated.url).then(
                  () => setGenerated((cur) => (cur ? { ...cur, copied: true } : cur)),
                  () => {},
                );
              }}
            >
              {generated.copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              {generated.copied ? 'Copié' : 'Copier'}
            </Button>
            <a href={generated.url} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'sm')}>
              Tester <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </div>
          <p className="text-xs text-muted">
            ⚠️ Accès direct sans vérification d’e-mail : à remettre en main propre uniquement ; par e-mail, préférer{' '}
            <code className="font-mono">/gerer/{generated.golfId}</code>.
          </p>
        </section>
      )}

      {/* Recherche rapide parmi les 29 800+ golfs */}
      <section className="glass glass-rounded space-y-3 p-5">
        <h2 className="text-lg font-semibold">Générer un lien privé (recherche parmi les 29 800+ golfs)</h2>
        <label className="flex h-11 items-center gap-2 rounded-xl border border-line bg-white/80 px-3 dark:bg-white/10">
          <Search className="size-4 shrink-0 text-muted" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nom du golf ou ID (ex. Waterville, Adare Manor, osm-w28277942)…"
            className="min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
          />
        </label>
        {createLink.error && <Notice tone="error">Impossible de générer le lien privé pour ce parcours.</Notice>}
        {search.isFetching && <p className="text-xs text-muted">Recherche en cours…</p>}
        {search.data && search.data.length === 0 && query.trim().length >= 2 && (
          <p className="text-sm text-muted">Aucun golf trouvé pour « {query.trim()} ».</p>
        )}
        {search.data && search.data.length > 0 && (
          <ul className="divide-y divide-[var(--line)]">
            {search.data.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link to={`/admin/golf/${encodeURIComponent(g.id)}`} className="font-medium underline underline-offset-2">
                      {g.name}
                    </Link>
                    {g.country && <Badge>{g.country}</Badge>}
                    {g.priceReliability === 'verified' && <Badge tone="green">Confirmé</Badge>}
                    {g.priceCount > 0 && g.priceReliability !== 'verified' && <Badge>{g.priceCount} tarif(s)</Badge>}
                  </div>
                  <p className="truncate text-xs text-muted">
                    {g.id}
                    {g.website ? ` · ${g.website}` : ''}
                    {g.email ? ` · ${g.email}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={createLink.isPending}
                    onClick={() => createLink.mutate(g)}
                  >
                    <Link2 className="size-4" aria-hidden /> Lien privé (30 j)
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Suivi des liens générés */}
      <section className="glass glass-rounded space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Liens Portail Club ({links.length})</h2>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'Tous'],
                ['active', 'Actifs'],
                ['used', 'Utilisés'],
                ['expired', 'Expirés'],
              ] as [LinkFilter, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={
                  filter === k
                    ? 'h-8 rounded-full bg-fairway-700 px-3 text-xs font-semibold text-white dark:bg-fairway-300 dark:text-fairway-950'
                    : 'h-8 rounded-full border border-line px-3 text-xs font-medium text-muted hover:text-ink'
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {overview.isLoading && <p className="text-sm text-muted">Chargement…</p>}
        {overview.data && links.length === 0 && <p className="text-sm text-muted">Aucun lien dans cette catégorie.</p>}
        {links.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="py-2 font-normal">Golf</th>
                  <th className="py-2 font-normal">Destinataire</th>
                  <th className="py-2 font-normal">Statut</th>
                  <th className="py-2 font-normal">Créé / Expire</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {links.map((l) => (
                  <tr key={l.tokenHash} className="border-b border-line/60">
                    <td className="py-2 pr-2">
                      <Link to={`/admin/golf/${encodeURIComponent(l.golfId)}`} className="font-medium underline underline-offset-2">
                        {l.golfName || l.golfId}
                      </Link>
                      <span className="block text-xs text-muted">{l.golfId}</span>
                    </td>
                    <td className="py-2 pr-2 text-xs">
                      {l.isAdminInvite ? <span className="text-muted">Invitation admin ({l.domain})</span> : <span>{l.email}</span>}
                    </td>
                    <td className="py-2 pr-2">
                      {l.status === 'active' && <Badge tone="green">Actif</Badge>}
                      {l.status === 'used' && <Badge tone="green">Utilisé le {fmtDate(l.usedAt)}</Badge>}
                      {l.status === 'expired' && <Badge>Expiré</Badge>}
                    </td>
                    <td className="py-2 pr-2 text-xs text-muted tabular-nums">
                      {fmtDateTime(l.createdAt)} → {fmtDate(l.expiresAt)}
                    </td>
                    <td className="py-2 text-right">
                      {l.status === 'active' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={revoke.isPending}
                          onClick={() => confirm(`Révoquer ce lien actif pour ${l.golfName || l.golfId} ?`) && revoke.mutate(l.tokenHash)}
                        >
                          <Trash2 className="size-3.5" aria-hidden /> Révoquer
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Mises à jour soumises par les clubs */}
      <section className="glass glass-rounded space-y-3 p-5">
        <h2 className="text-lg font-semibold">Dernières mises à jour soumises par les clubs ({overview.data?.updates.length ?? 0})</h2>
        {overview.data?.updates.length === 0 && <p className="text-sm text-muted">Aucune soumission Portail Club pour le moment.</p>}
        <ul className="divide-y divide-[var(--line)]">
          {overview.data?.updates.map((u) => (
            <li key={u.id} className="space-y-1.5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>
                  <strong className="text-ink">{u.email}</strong> · {fmtDateTime(u.createdAt)}
                </span>
                {u.handledAt ? (
                  <Badge tone="green">Vu le {fmtDate(u.handledAt)}</Badge>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => handleUpdate.mutate(u.id)}>
                    <Check className="size-3.5" aria-hidden /> Marquer vu
                  </Button>
                )}
              </div>
              <p className="text-xs whitespace-pre-line text-ink/90">{u.message}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
