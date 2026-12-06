import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { EyeOff } from 'lucide-react';
import { Badge, Button, cx } from '../../components/ui';
import { api } from '../../lib/api';
import { markOwnerDevice } from '../../lib/analytics';

const PLATFORM_LABEL: Record<string, string> = { web: 'Navigateur', ios: 'App iPhone', android: 'App Android' };

/**
 * Les appareils du propriétaire ne comptent pas dans les statistiques :
 * celui qui ouvre l'admin est exclu automatiquement, les autres (iPhone…) se choisissent dans la liste.
 */
export function OwnerDevices() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [thisDevice, setThisDevice] = useState<string | null>(null);
  const devicesQ = useQuery({ queryKey: ['admin-devices'], queryFn: () => api.admin.devices(), staleTime: 30_000 });

  // Cet appareil (celui qui ouvre l'admin) : plus aucune mesure envoyée, et son historique retiré des rapports
  useEffect(() => {
    const installId = markOwnerDevice();
    setThisDevice(installId);
    let bookingSession: string | null = null;
    try {
      bookingSession = localStorage.getItem('gf.sid');
    } catch {
      bookingSession = null;
    }
    void api.admin
      .excludeDevice(installId, bookingSession, 'Appareil de l’admin')
      .then(() => {
        void qc.invalidateQueries({ queryKey: ['admin-devices'] });
        void qc.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
        void qc.invalidateQueries({ queryKey: ['admin-booking-stats'] });
      })
      .catch(() => undefined);
  }, [qc]);

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: ['admin-devices'] });
    void qc.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
    void qc.invalidateQueries({ queryKey: ['admin-booking-stats'] });
  };
  const toggle = async (installId: string, excluded: boolean) => {
    if (excluded) await api.admin.includeDevice(installId);
    else await api.admin.excludeDevice(installId, null, 'Choisi dans la liste');
    refreshAll();
  };

  const devices = devicesQ.data ?? [];
  const excludedCount = devices.filter((d) => d.excluded).length;

  return (
    <section className="frost rounded-[20px] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm">
          <EyeOff className="size-4 text-muted" aria-hidden />
          <span>
            <strong>Vos visites ne sont pas comptées.</strong>{' '}
            <span className="text-muted">
              {excludedCount} appareil{excludedCount > 1 ? 's' : ''} exclu{excludedCount > 1 ? 's' : ''} des statistiques, historique compris.
            </span>
          </span>
        </p>
        <Button size="sm" variant="secondary" onClick={() => setOpen((v) => !v)}>
          {open ? 'Fermer' : 'Mes appareils'}
        </Button>
      </div>
      {open && (
        <div className="mt-3 space-y-2">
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
                        <Button size="sm" variant="secondary" onClick={() => void toggle(d.installId, d.excluded)}>
                          {d.excluded ? 'Recompter' : 'C’est moi'}
                        </Button>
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
    </section>
  );
}
