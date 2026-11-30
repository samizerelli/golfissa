import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, buttonClass, cx, Notice } from '../../components/ui';
import { api } from '../../lib/api';

const CHANNEL_LABEL: Record<string, string> = {
  club_online: 'Moteur en ligne du club',
  greenfee365: 'Greenfee365',
  leadingcourses: 'Leading Courses',
  golfscape: 'Golfscape',
  golfnow: 'GolfNow',
  website: 'Site officiel du club',
  search: 'Recherche web',
  email: 'E-mail',
  whatsapp: 'WhatsApp',
  phone: 'Téléphone',
};

const STATUS_BADGE = {
  confirmed: { label: 'Confirmée', tone: 'green' as const },
  not_booked: { label: 'Non réservée', tone: 'red' as const },
  attempted: { label: 'Tentée', tone: 'neutral' as const },
};

const PERIODS: { value: '7' | '30' | '90' | 'all'; label: string }[] = [
  { value: '7', label: '7 jours' },
  { value: '30', label: '30 jours' },
  { value: '90', label: '90 jours' },
  { value: 'all', label: 'Tout' },
];

function Kpi({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="frost rounded-[20px] p-4">
      <p className="text-xs font-semibold tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
    </div>
  );
}

export function AdminStats() {
  const [days, setDays] = useState<'7' | '30' | '90' | 'all'>('30');
  const q = useQuery({
    queryKey: ['admin-booking-stats', days],
    queryFn: () => api.admin.bookingStats(days),
    staleTime: 15_000,
  });

  const d = q.data;
  const maxChannel = Math.max(1, ...(d?.byChannel.map((c) => c.attempts) ?? [1]));

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/admin" className={buttonClass('secondary', 'sm')}>
            <ArrowLeft className="size-4" aria-hidden /> Retour
          </Link>
          <h1 className="text-2xl font-semibold">Statistiques réservations</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="frost inline-flex rounded-full p-1">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setDays(p.value)}
                className={cx(
                  'rounded-full px-3 py-1.5 text-xs font-semibold transition-colors',
                  days === p.value ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'text-muted hover:text-ink',
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          <Button size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={cx('size-4', q.isFetching && 'animate-spin')} aria-hidden /> Actualiser
          </Button>
          <a href={api.admin.bookingStatsCsvUrl(days)} className={buttonClass('primary', 'sm')} download>
            <Download className="size-4" aria-hidden /> CSV
          </a>
        </div>
      </div>

      {q.isLoading && <div className="skeleton h-40 w-full rounded-[24px]" aria-hidden />}
      {q.error && <Notice tone="error">Impossible de charger les statistiques.</Notice>}

      {d && (
        <>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Kpi label="Tentatives" value={d.summary.totalAttempts} sub={`${d.summary.pending} en attente`} />
            <Kpi label="Confirmées" value={d.summary.confirmed} sub={`${d.summary.notBooked} non réservées`} />
            <Kpi label="Conversion" value={`${d.summary.conversionRate} %`} sub="Confirmées / tentatives" />
            <Kpi label="Invitations amis" value={d.summary.withInvites} sub="Parties créées après résa" />
            <Kpi label="Web / iOS" value={`${d.summary.webCount} / ${d.summary.iosCount}`} sub="Répartition plateforme" />
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="text-lg font-semibold">Par canal de réservation</h2>
              {!d.byChannel.length ? (
                <p className="text-sm text-muted">Aucune tentative enregistrée sur cette période.</p>
              ) : (
                <ul className="space-y-2.5">
                  {d.byChannel.map((c) => {
                    const pct = Math.round((c.attempts / maxChannel) * 100);
                    const conv = c.attempts ? Math.round((c.confirmed / c.attempts) * 100) : 0;
                    return (
                      <li key={c.channel} className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium">{CHANNEL_LABEL[c.channel] ?? c.channel}</span>
                          <span className="text-xs text-muted tabular-nums">
                            <strong className="text-ink">{c.confirmed}</strong> conf. / {c.attempts} tent. ({conv} %)
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-card-2">
                          <div className="h-full rounded-full bg-fairway-700 dark:bg-fairway-300" style={{ width: `${Math.max(4, pct)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="glass glass-rounded space-y-3 p-5">
              <h2 className="text-lg font-semibold">Top parcours</h2>
              {!d.topGolfs.length ? (
                <p className="text-sm text-muted">Aucun parcours cliqué sur cette période.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {d.topGolfs.map((g) => (
                    <li key={g.golfId} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <Link to={`/golf/${encodeURIComponent(g.golfId)}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                        {g.golfName}
                      </Link>
                      <span className="shrink-0 text-xs text-muted tabular-nums">
                        <strong className="text-fairway-700 dark:text-fairway-300">{g.confirmed}</strong> conf. · {g.attempts} clics
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="glass glass-rounded space-y-3 p-5">
            <h2 className="text-lg font-semibold">Journal des réservations récentes</h2>
            {!d.recent.length ? (
              <p className="text-sm text-muted">Aucun événement enregistré pour l’instant.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line text-xs text-muted uppercase">
                    <tr>
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Parcours</th>
                      <th className="py-2 pr-3">Départ</th>
                      <th className="py-2 pr-3">Canal</th>
                      <th className="py-2 pr-3">App</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2">Joueur / Invite</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {d.recent.map((r) => {
                      const st = STATUS_BADGE[r.status];
                      const created = new Date(r.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
                      return (
                        <tr key={r.id}>
                          <td className="py-2 pr-3 text-xs text-muted whitespace-nowrap tabular-nums">{created}</td>
                          <td className="max-w-[200px] truncate py-2 pr-3 font-medium">{r.golfName}</td>
                          <td className="py-2 pr-3 text-xs whitespace-nowrap tabular-nums">
                            {[r.playDate, r.timeFrom, r.players ? `${r.players}j` : null].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="py-2 pr-3 text-xs whitespace-nowrap">{CHANNEL_LABEL[r.channel] ?? r.channel}</td>
                          <td className="py-2 pr-3 text-xs uppercase">{r.platform}</td>
                          <td className="py-2 pr-3">
                            <Badge tone={st.tone}>{st.label}</Badge>
                          </td>
                          <td className="py-2 text-xs text-muted">
                            {r.userName || r.userEmail || 'Anonyme'}
                            {r.outingId && <span className="ml-1.5 font-semibold text-fairway-700 dark:text-fairway-300">· Amis invités</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
