/**
 * Export d'une partie de golf vers le calendrier (fichier .ics standard RFC 5545 et lien Google Calendar).
 * Module pur partagé client / serveur / tests.
 */
export interface CalendarEvent {
  title: string;
  date: string; // YYYY-MM-DD
  timeFrom: string; // HH:MM
  timeTo: string; // HH:MM
  location?: string | null;
  description?: string | null;
  lat?: number | null;
  lon?: number | null;
}

function toIcsLocal(date: string, hhmm: string) {
  const [y, m, d] = date.split('-');
  const [h, min] = hhmm.split(':');
  return `${y}${m}${d}T${h.padStart(2, '0')}${min.padStart(2, '0')}00`;
}

function escIcs(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

export function buildIcs(ev: CalendarEvent): string {
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const uid = `${ev.date}-${ev.timeFrom.replace(':', '')}-${Math.random().toString(36).slice(2, 8)}@golfissa.com`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GolFissa//www.golfissa.com//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${now}`,
    `DTSTART:${toIcsLocal(ev.date, ev.timeFrom)}`,
    `DTEND:${toIcsLocal(ev.date, ev.timeTo)}`,
    `SUMMARY:${escIcs(ev.title)}`,
  ];
  if (ev.location) lines.push(`LOCATION:${escIcs(ev.location)}`);
  if (ev.description) lines.push(`DESCRIPTION:${escIcs(ev.description)}`);
  if (ev.lat != null && ev.lon != null) lines.push(`GEO:${ev.lat};${ev.lon}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

export function googleCalendarUrl(ev: CalendarEvent): string {
  const dates = `${toIcsLocal(ev.date, ev.timeFrom)}/${toIcsLocal(ev.date, ev.timeTo)}`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title,
    dates,
  });
  if (ev.location) params.set('location', ev.location);
  if (ev.description) params.set('details', ev.description);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
