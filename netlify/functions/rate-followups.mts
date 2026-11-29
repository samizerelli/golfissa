/**
 * Tâche planifiée Netlify (toutes les 30 minutes) : envoie l'e-mail de notation en 1 clic (★★★★★)
 * aux joueurs 5 heures après le début de leur partie (ex. départ 09:00 → e-mail dès 14:00).
 */
export default async () => {
  process.env.NODE_ENV ??= 'production';
  const { sendPostRoundRatingEmails } = await import('../../server/services/postRoundRating.ts');
  const r = await sendPostRoundRatingEmails();
  console.log(`[notation +5h] ${r.outings} partie(s), ${r.sent} e-mail(s)`);
  return new Response(JSON.stringify(r), { headers: { 'content-type': 'application/json' } });
};

export const config = { schedule: '*/30 * * * *' };
