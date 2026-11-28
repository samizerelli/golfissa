import { buildIcs, googleCalendarUrl, type CalendarEvent } from '../../shared/calendar';

export { buildIcs, googleCalendarUrl, type CalendarEvent };

export function downloadIcs(ev: CalendarEvent, filename = 'golfissa-partie.ics') {
  const blob = new Blob([buildIcs(ev)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
