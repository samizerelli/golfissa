/**
 * Tâche planifiée Netlify : rappel la veille des parties (voir server/services/reminders.ts).
 * Tourne toutes les 2 heures afin que chaque fuseau horaire du monde reçoive son rappel vers 17 h–19 h heure locale.
 */
export default async () => {
  process.env.NODE_ENV ??= 'production';
  const { sendDayBeforeReminders } = await import('../../server/services/reminders.ts');
  const { purgeExpiredAnalytics } = await import('../../server/lib/analytics.ts');
  const { OUTBOUND_CLICKS_RETENTION_DAYS } = await import('../../server/lib/outbound.ts');
  const r = await sendDayBeforeReminders();
  const purged = await purgeExpiredAnalytics(13, OUTBOUND_CLICKS_RETENTION_DAYS).catch(() => null);
  console.log(`[rappels] ${r.date} : ${r.outings} partie(s), ${r.sent} notification(s)`, purged ? `· purge 13m/${OUTBOUND_CLICKS_RETENTION_DAYS}j=${JSON.stringify(purged)}` : '');
  return new Response(JSON.stringify({ ...r, purged }), { headers: { 'content-type': 'application/json' } });
};

export const config = { schedule: '0 */2 * * *' };
