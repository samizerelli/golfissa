/**
 * Rappel la veille d'une partie : notification (dans l'app et push) à l'organisateur et aux invités
 * qui ont répondu « Partant » ou « Peut-être ». Lancé toutes les 2 heures (netlify/functions/reminders.mts)
 * afin que chaque fuseau horaire du monde reçoive le rappel vers 17 h–19 h heure locale la veille.
 * Chaque partie n'est rappelée qu'une seule fois (verrou atomique sur reminded_at).
 */
import { db } from '../db/index.ts';
import { timeZoneForCoords } from '../lib/timezone.ts';
import { notify } from '../routes/social.ts';

/** Date du lendemain (AAAA-MM-JJ) dans le fuseau horaire donné. */
export function tomorrowIn(timeZone: string, now = new Date()) {
  return new Date(now.getTime() + 24 * 3600_000).toLocaleDateString('en-CA', { timeZone });
}

/** Heure locale (0..23) dans un fuseau donné. */
function localHourIn(timeZone: string, now = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  return Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
}

export async function sendDayBeforeReminders(now = new Date()) {
  // Fenêtre UTC large (J, J+1, J+2) pour couvrir le « demain » de tous les fuseaux horaires du monde
  const day = (deltaDays: number) => new Date(now.getTime() + deltaDays * 86_400_000).toISOString().slice(0, 10);
  const candidates = await db.all<{
    id: string;
    organizer_id: string;
    golf_name: string;
    date: string;
    time_from: string;
    lat: number | null;
    lon: number | null;
  }>(
    `SELECT o.id, o.organizer_id, o.golf_name, o.date, o.time_from,
            COALESCE(o.golf_lat, g.lat, w.lat) AS lat,
            COALESCE(o.golf_lon, g.lon, w.lon) AS lon
     FROM outings o
     LEFT JOIN golfs g ON g.id = o.golf_id
     LEFT JOIN world_golfs w ON w.id = o.golf_id
     WHERE o.status = 'active' AND o.reminded_at IS NULL AND o.date IN (?, ?, ?)`,
    day(0),
    day(1),
    day(2),
  );

  // Déclenché dès 17 h heure locale du parcours, la veille de la partie
  const due = candidates.filter((o) => {
    const tz = timeZoneForCoords(o.lat, o.lon, 'Europe/Madrid');
    return o.date === tomorrowIn(tz, now) && localHourIn(tz, now) >= 17;
  });

  let sent = 0;
  for (const o of due) {
    // Réservation atomique du rappel : une seule exécution l'envoie
    const claimed = await db.get<{ id: string }>('UPDATE outings SET reminded_at = now() WHERE id = ? AND reminded_at IS NULL RETURNING id', o.id);
    if (!claimed) continue;
    const guests = await db.all<{ user_id: string }>(
      "SELECT user_id FROM outing_guests WHERE outing_id = ? AND user_id IS NOT NULL AND response IN ('yes','maybe')",
      o.id,
    );
    const payload = { outingId: o.id, golf: o.golf_name, date: o.date, timeFrom: o.time_from };
    for (const uid of new Set([o.organizer_id, ...guests.map((g) => g.user_id)])) {
      await notify(uid, 'outing_reminder', payload);
      sent++;
    }
  }
  return { date: tomorrowIn('Europe/Madrid', now), outings: due.length, sent };
}
