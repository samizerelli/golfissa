/**
 * Tâche planifiée Netlify : pré-chauffe le cache OSM des golfs de Suisse et zones frontalières
 * chaque lundi à 03:00 UTC afin que les recherches des utilisateurs soient instantanées.
 */
export default async () => {
  process.env.NODE_ENV ??= 'production';
  const { prewarmSwissCache } = await import('../../server/services/prewarm.ts');
  const r = await prewarmSwissCache();
  console.log(`[prewarm] ${r.ok}/${r.hubs} zones pré-chauffées (${r.total} parcours cumulés)`);
  return new Response(JSON.stringify(r), { headers: { 'content-type': 'application/json' } });
};

export const config = { schedule: '0 3 * * 1' };
