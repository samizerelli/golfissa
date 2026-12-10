import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { EyeOff } from 'lucide-react';
import { Badge, cx } from '../../components/ui';
import { api } from '../../lib/api';
import { markOwnerDevice } from '../../lib/analytics';

const PLATFORM_LABEL: Record<string, string> = { web: 'Navigateur', ios: 'App iPhone', android: 'App Android' };

/**
 * Les appareils du propriétaire ne comptent pas dans les statistiques :
 * celui qui ouvre l'admin est exclu automatiquement par AdminApp, les autres (iPhone, Android…) se choisissent ici.
 */
export function OwnerDevices() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [thisDevice] = useState<string>(() => markOwnerDevice());
  const devicesQ = useQuery({ queryKey: ['admin-devices'], queryFn: () => api.admin.devices(), staleTime: 30_000 });

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: ['admin-devices'] });
    void qc.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
    void qc.invalidateQueries({ queryKey: ['admin-booking-stats'] });
    void qc.invalidateQueries({ queryKey: ['admin-loyalty'] });
    void qc.invalidateQueries({ queryKey: ['admin-series'] });
  };
  const toggle = async (installId: string, excluded: boolean) => {
    if (excluded) await api.admin.includeDevice(installId);
    else await api.admin.excludeDevice(installId, null, 'Choisi dans la liste');
    refreshAll();
  };

  const devices = devicesQ.data ?? [];
  const excludedCount = devices.filter((d) => d.excluded).length;

  return (
    <div className="relative">
      {/* Pastille compacte dans la barre des rapports ; la liste s'ouvre par-dessus, sans pousser le rapport */}
      <button
        type="button"
        aria-expanded={open}
        title={`Vos visites ne sont pas comptées : ${excludedCount} appareil${excludedCount > 1 ? 's' : ''} exclu${excludedCount > 1 ? 's' : ''} des statistiques, historique compris.`}
        className={cx(
          'inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold',
          open ? 'bg-fairway-700 text-white dark:bg-fairway-300 dark:text-fairway-950' : 'frost text-ink hover:bg-card-2',
        )}
        onClick={() => setOpen((v) => !v)}
      >
        <EyeOff className="size-3.5" aria-hidden /> Mes appareils · {excludedCount} exclu{excludedCount > 1 ? 's' : ''}
      </button>
      {open && (
        <div className="fixed inset-x-2 top-[calc(var(--gf-safe-top)+3.5rem)] z-40 space-y-2 rounded-[14px] border border-line bg-[var(--card-solid)] p-3 shadow-xl sm:absolute sm:inset-x-auto sm:top-9 sm:right-0 sm:w-[min(680px,94vw)]">
          <p className="text-xs">
            <strong>Vos visites ne sont pas comptées.</strong>{' '}
            <span className="text-muted">
              {excludedCount} appareil{excludedCount > 1 ? 's' : ''} exclu{excludedCount > 1 ? 's' : ''} des statistiques, historique compris.
            </span>
          </p>
          <p className="text-xs text-muted">
            Cet ordinateur est exclu automatiquement. Pour votre iPhone ou votre téléphone Android : ouvrez l’app GolFissa, faites une recherche, puis revenez ici et
            cliquez sur « C’est moi » à côté de l’appareil qui vient d’être vu (même type d’app, même ville, à l’heure de votre recherche).
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="py-1.5 pr-3">Appareil</th>
                  <th className="px-2 py-1.5">Lieu</th>
                  <th className="px-2 py-1.5">Vu pour la dernière fois</th>
                  <th className="px-2 py-1.5 text-right">Sessions</th>
                  <th className="py-1.5 pl-2 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums">
                {devices.map((d) => (
                  <tr key={d.installId} className={cx(d.excluded && 'text-muted')}>
                    <td className="py-2 pr-3">
                      <span className="font-medium">{PLATFORM_LABEL[d.platform] ?? d.platform}</span>{' '}
                      {d.installId === thisDevice && <Badge tone="green">cet appareil</Badge>}
                      {d.excluded && d.installId !== thisDevice && <Badge tone="neutral">exclu</Badge>}
                    </td>
                    <td className="px-2 py-2 text-xs">{[d.city, d.country].filter(Boolean).join(', ') || '—'}</td>
                    <td className="px-2 py-2 text-xs whitespace-nowrap">
                      {new Date(d.lastSeenAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="px-2 py-2 text-right">{d.sessions}</td>
                    <td className="py-2 pl-2 text-right">
                      {d.installId !== thisDevice && (
                        <button type="button" className="frost inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold text-ink hover:bg-card-2" onClick={() => void toggle(d.installId, d.excluded)}>
                          {d.excluded ? 'Recompter' : 'C’est moi'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!devices.length && (
                  <tr>
                    <td colSpan={5} className="py-2 text-sm text-muted">
                      Aucun appareil vu ces 30 derniers jours.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
