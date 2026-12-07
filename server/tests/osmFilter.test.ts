import assert from 'node:assert/strict';
import test from 'node:test';
import { areaBbox, areaCell, isNonGolfVenue } from '../services/osm.ts';
import { buildIcs, googleCalendarUrl } from '../../shared/calendar.ts';

test('OSM : exclut footgolf, minigolf, disc-golf, practice et simulateurs', () => {
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', name: 'Footgolf des Evaux' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', sport: 'footgolf', name: 'Parc des Evaux' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'miniature_golf', name: 'Mini-Golf du Lac' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', sport: 'disc_golf', name: 'Parcours Forêt' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', golf: 'driving_range', name: 'Practice Genève' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', indoor: 'yes', name: 'Golf Indoor' }), true);
  assert.equal(isNonGolfVenue({}, 'Swin-Golf de la Vallée'), true);
});

test('OSM : conserve les vrais parcours de golf', () => {
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', name: 'Golf Club de Genève' }), false);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', sport: 'golf', name: 'Golf de Mornex' }), false);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', holes: '18', name: 'Crans-sur-Sierre Golf Club' }), false);
  assert.equal(isNonGolfVenue({}, 'Golf de Lavaux'), false);
});

test('OSM : maille géographique stable pour le cache', () => {
  const c = areaCell(46.2044, 6.1432);
  assert.deepEqual(c, { cLat: 46.25, cLon: 6.15 });
});

test('OSM : boîte englobante 100 km autour de Marbella couvre Estepona, Sotogrande et Málaga', () => {
  const { cLat, cLon } = areaCell(36.51, -4.885);
  const bb = areaBbox(cLat, cLon, 100);
  const inside = (lat: number, lon: number) => lat >= bb.south && lat <= bb.north && lon >= bb.west && lon <= bb.east;
  // Estepona Golf
  assert.equal(inside(36.418, -5.207), true);
  // Real Club Valderrama (Sotogrande)
  assert.equal(inside(36.283, -5.327), true);
  // El Candado / Añoreta (Málaga Est)
  assert.equal(inside(36.718, -4.349), true);
  assert.equal(inside(36.718, -4.236), true);
});

test('Calendrier : génère un fichier .ics valide et un lien Google Calendar', () => {
  const ev = {
    title: 'Golf · Golf de Mornex',
    date: '2026-11-28',
    timeFrom: '10:30',
    timeTo: '13:30',
    location: 'Golf de Mornex',
    description: 'Départ 18 trous\n3 joueurs',
    lat: 46.16,
    lon: 6.22,
  };
  const ics = buildIcs(ev);
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /DTSTART:20261128T103000/);
  assert.match(ics, /DTEND:20261128T133000/);
  assert.match(ics, /SUMMARY:Golf · Golf de Mornex/);
  assert.match(ics, /GEO:46\.16;6\.22/);
  assert.match(ics, /END:VCALENDAR/);

  const gcal = googleCalendarUrl(ev);
  assert.ok(gcal.startsWith('https://calendar.google.com/calendar/render?'));
  assert.ok(gcal.includes('dates=20261128T103000%2F20261128T133000'));
});

test('noms en caractères latins : name:en préféré au nom local non latin, practices reconnus par leur nom anglais', async () => {
  const { latinName, isLatin, isNonGolfVenue } = await import('../services/osm.ts');
  assert.equal(latinName({ name: 'สนามกอล์ฟราชพฤกษ์', 'name:en': 'Rajpruek Golf Course' }), 'Rajpruek Golf Course');
  assert.equal(latinName({ name: 'Golf Club de Genève', 'name:en': 'Geneva Golf Club' }), 'Golf Club de Genève');
  assert.equal(latinName({ name: 'نادي دبي للغولف', 'name:fr': 'Club de golf de Dubaï' }), 'Club de golf de Dubaï');
  assert.equal(isLatin('Flora Ville Golf Course'), true);
  assert.equal(isLatin('สนามกอล์ฟ 42'), false);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', name: 'สนามไดร์ฟกอล์ฟ 42 ทีออฟ', 'name:en': '42 Tee-Off Driving Range' }), true);
  // Romaji OSM (name:ja-Latn / name:ja_rm) et exclusion du park golf japonais sans toucher aux « Park Golf Club » anglophones
  assert.equal(latinName({ name: '神戸ゴルフ倶楽部', 'name:ja-Latn': 'Kobe Golf Club' }), 'Kobe Golf Club');
  assert.equal(latinName({ name: '西那須野カントリー倶楽部', 'name:ja_rm': 'Nishinasuno Country Club' }), 'Nishinasuno Country Club');
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', name: '札幌パークゴルフ場' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', name: '浜坂多目的公園グラウンドゴルフ場' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', name: '長野マレットゴルフ場' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', name: 'ターゲットバードゴルフ場' }), true);
  assert.equal(isNonGolfVenue({ leisure: 'golf_course', name: 'Deer Park Golf Club' }), false);
});

test('translittération lisible en dernier recours : termes de golf en anglais, nom latin inchangé', async () => {
  const { toLatinName } = await import('../lib/latin.ts');
  assert.equal(toLatinName('Golf Club de Genève'), 'Golf Club de Genève');
  assert.match(toLatinName('สนามกอล์ฟกานตรัตน์'), /^[A-Za-z ]+ Golf Course$/);
  assert.match(toLatinName('東京ゴルフ倶楽部'), /^[A-Za-z ]+ Golf Club$/);
  assert.match(toLatinName('نادي دبي للغولف'), /Golf Club$/);
});
