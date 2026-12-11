/**
 * Tâche planifiée Netlify : rappel la veille des parties (voir server/services/reminders.ts).
 * Tourne toutes les 2 heures afin que chaque fuseau horaire du monde reçoive son rappel vers 17 h–19 h heure locale.
 */
export default async () => {
  process.env.NODE_ENV ??= 'production';
  const { sendDayBeforeReminders } = await import('../../server/services/reminders.ts');
  const { purgeExpiredAnalytics } = await import('../../server/lib/analytics.ts');
  const { OUTBOUND_CLICKS_RETENTION_DAYS } = await import('../../server/lib/outbound.ts');
  const { db } = await import('../../server/db/index.ts');
  const { hourBucketUtc } = await import('../../server/lib/funnelHistory.ts');
  const { coverageReport } = await import('../../server/services/coverage.ts');
  const r = await sendDayBeforeReminders();
  const purged = await purgeExpiredAnalytics(13, OUTBOUND_CLICKS_RETENTION_DAYS).catch(() => null);
  let snapshotCaptured = false;
  try {
    const bucket = hourBucketUtc();
    const existing = await db.get<{ ok: number }>('SELECT 1 AS ok FROM funnel_snapshots WHERE hour_bucket = ? LIMIT 1', bucket);
    if (!existing) {
      // Enregistre à la fois la photo horodatée de l'entonnoir (toutes les 2 h) et le cliché hebdomadaire « prix fiables »
      await coverageReport({ recordSnapshot: 'scheduled' });
      snapshotCaptured = true;
    }
  } catch {
    /* non bloquant */
  }
  console.log(`[rappels] ${r.date} : ${r.outings} partie(s), ${r.sent} notification(s)`, purged ? `· purge 13m/${OUTBOUND_CLICKS_RETENTION_DAYS}j=${JSON.stringify(purged)}` : '', snapshotCaptured ? '· photo entonnoir + KPI prix fiables enregistrée' : '');
  return new Response(JSON.stringify({ ...r, purged, snapshotCaptured }), { headers: { 'content-type': 'application/json' } });
};

export const config = { schedule: '0 */2 * * *' };
