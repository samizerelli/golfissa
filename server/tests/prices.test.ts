import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GolfSummary, PriceRow } from '../../shared/types.ts';
import { applicablePrices, formatMonthDay, formatObservedDate, inDateRange, isOutsideDatedPrices, nearestDatedPrice, priceFor, priceRowMatchesDate } from '../../src/lib/prices.ts';

const row = (p: Partial<PriceRow> & Pick<PriceRow, 'amount'>): PriceRow => ({ category: 'green_fee_18', season: 'all', dayType: 'all', currency: 'EUR', ...p });
const d = (s: string) => new Date(`${s}T10:00:00`);

test('période datée, y compris à cheval sur le 1er janvier', () => {
  assert.equal(inDateRange({ fromDate: '09-28', toDate: '11-15' }, d('2026-10-20')), true);
  assert.equal(inDateRange({ fromDate: '09-28', toDate: '11-15' }, d('2026-11-16')), false);
  assert.equal(inDateRange({ fromDate: '12-01', toDate: '01-31' }, d('2027-01-10')), true);
  assert.equal(inDateRange({ fromDate: '12-01', toDate: '01-31' }, d('2026-06-10')), false);
});

test('le tarif de la période en cours est retenu, rien hors des périodes publiées', () => {
  const prices = [row({ amount: 139, fromDate: '05-14', toDate: '09-27' }), row({ amount: 177, fromDate: '09-28', toDate: '11-15' })];
  assert.equal(priceFor(prices, 'green_fee_18', [], d('2026-10-20'))?.amount, 177);
  assert.equal(priceFor(prices, 'green_fee_18', [], d('2026-07-01'))?.amount, 139);
  // Période non publiée : aucun tarif inventé
  assert.equal(priceFor(prices, 'green_fee_18', [], d('2026-03-01')), null);
});

test('plusieurs parcours au même moment : tous proposés, le moins cher en premier', () => {
  const prices = [row({ amount: 180, note: 'Sur' }), row({ amount: 115, note: 'Norte' })];
  assert.deepEqual(applicablePrices(prices, 'green_fee_18', [], d('2026-10-20')).map((p) => p.amount).sort(), [115, 180]);
  assert.equal(priceFor(prices, 'green_fee_18', [], d('2026-10-20'))?.amount, 115);
});

test('lien de réservation pré-rempli selon le moteur du golf', async () => {
  const { prefilledBookingUrl } = await import('../../src/lib/booking.ts');
  const p = { date: '2026-10-22', timeFrom: '08:00', timeTo: '12:00', players: 3 };
  const teeone = prefilledBookingUrl('https://open.teeone.golf/es/santamaria/disponibilidad', p);
  assert.equal(teeone.url, 'https://open.teeone.golf/es/santamaria/disponibilidad?fecha=20261022&numJug=3&hora=m');
  assert.equal(
    prefilledBookingUrl('https://open.teeone.golf/es/naranjos/disponibilidad', { date: '2026-11-30', timeFrom: '09:30', timeTo: '12:30', players: 2 }).url,
    'https://open.teeone.golf/es/naranjos/disponibilidad?fecha=20261130&numJug=2&hora=m',
  );
  // Plage à cheval sur midi : pas de filtre matin / après-midi ; 6 joueurs → départs à 4 places
  assert.equal(
    prefilledBookingUrl('https://open.teeone.golf/es/santamaria/disponibilidad', { ...p, timeTo: '18:00', players: 6 }).url,
    'https://open.teeone.golf/es/santamaria/disponibilidad?fecha=20261022&numJug=4',
  );
  assert.equal(prefilledBookingUrl('https://alhaurin.golfmanager.com/consumer/ebookings?i=1', p).url, 'https://alhaurin.golfmanager.com/consumer/ebookings?i=1&date=2026-10-22');
  assert.equal(prefilledBookingUrl('https://reservas-golf.rioreal.com/reserva', p).url, 'https://reservas-golf.rioreal.com/reserva/fecha:2026-10-22');
  assert.equal(prefilledBookingUrl('https://reservas72.miraflores-golf.com/', p).filled.date, false);
});

test('comparatif : priorité aux prix valables pour la date, badge « Le moins cher » uniquement entre prix valables', async () => {
  const { bookingChoices, cheaperElsewhere } = await import('../../src/lib/booking.ts');
  const golf = {
    id: 'g', name: 'Golf', lat: 0, lon: 0, holes: 18, par: 72, photo: null, phone: null, website: null,
    bookingUrl: 'https://open.teeone.golf/es/test/disponibilidad', pricingUrl: null, address: null, openingHours: null, rating: null,
    prices: [row({ amount: 139 })], priceReliability: 'indicative' as const, priceUpdatedAt: null, highSeasonMonths: [], services: {}, isDemo: false, curated: true,
    offers: [
      { platform: 'greenfee365' as const, ref: 'test-golf', amount: 104.38, currency: 'EUR' as const, observedFor: '2026-10-22', fromDate: '10-01', toDate: '10-31' },
      { platform: 'greenfee365' as const, ref: 'autre', amount: null, currency: 'EUR' as const, observedFor: null },
      { platform: 'club_online' as const, amount: 130, currency: 'EUR' as const, observedFor: '2026-10-20' },
    ],
  };
  const c = { date: '2026-10-24', timeFrom: '08:00', timeTo: '12:00', holes: 'any' as const, minRating: 0 as const, players: 2, hideUnknown: false };
  const list = bookingChoices(golf, c);
  // 24 oct. : greenfee365 (période 10-01..10-31 → date) bat le club (139 → date) ; club_online sans période reste indicatif (observed) en 3e position
  assert.deepEqual(list.map((x) => [x.kind, x.amount, x.basis]), [
    ['platform', 104.38, 'date'],
    ['club', 139, 'date'],
    ['club_online', 130, 'observed'],
    ['platform', null, 'none'],
  ]);
  assert.equal(list[0].cheapest, true);
  assert.equal(list[1].cheapest, false);
  assert.equal(list[2].cheapest, false);
  assert.equal(list[0].url, 'https://greenfee365.com/golf-course/test-golf?date=2026-10-24');
  assert.equal(cheaperElsewhere(golf, c)?.amount, 104.38);

  // 29 nov. : hors période 10-01..10-31 → greenfee365 redevient indicatif (observed), ne passe plus devant le club, aucun badge « Le moins cher »
  const later = bookingChoices(golf, { ...c, date: '2026-11-29' });
  assert.deepEqual(later.map((x) => [x.kind, x.amount, x.basis]), [
    ['club', 139, 'date'],
    ['platform', 104.38, 'observed'],
    ['club_online', 130, 'observed'],
    ['platform', null, 'none'],
  ]);
  assert.ok(later.every((x) => x.cheapest === false), 'Aucun badge « Le moins cher » quand une seule offre couvre la date');
  assert.equal(cheaperElsewhere(golf, { ...c, date: '2026-11-29' }), null);

  // Prix temps réel Golfmanager : prime sur la grille statique
  const live = bookingChoices(golf, { ...c, date: '2026-11-29' }, { status: 'available', source: 'golfmanager', count: 5, first: '08:20', minPrice: 92 });
  assert.equal(live.find((x) => x.kind === 'club')?.amount, 92);
  assert.equal(live.find((x) => x.kind === 'club')?.basis, 'date');
});

test('créneau par défaut = après le lever du soleil et jamais avant l’heure actuelle, filtres repris de l’adresse', async () => {
  const { defaultSlot, criteriaFromUrl } = await import('../../src/state/search.tsx');
  const { sunriseMinutes, firstMorningSlotMin } = await import('../../shared/sun.ts');
  const marbella = { lat: 36.5101, lon: -4.8824 };
  const geneva = { lat: 46.2044, lon: 6.1432 };

  // Lever du soleil NOAA (à ±2 min près) + premier créneau APRÈS le lever (arrondi demi-heure suivante)
  const srMarbellaNov = sunriseMinutes('2026-11-29', marbella.lat, marbella.lon, 60)!; // ~08:11 CET
  assert.ok(srMarbellaNov >= 8 * 60 + 9 && srMarbellaNov <= 8 * 60 + 14, `Marbella nov: ${srMarbellaNov}`);
  assert.equal(firstMorningSlotMin('2026-11-29', marbella, 60), 8 * 60 + 30); // 08:30

  const srGenevaNov = sunriseMinutes('2026-11-29', geneva.lat, geneva.lon, 60)!; // ~07:55 CET
  assert.ok(srGenevaNov >= 7 * 60 + 53 && srGenevaNov <= 7 * 60 + 58, `Genève nov: ${srGenevaNov}`);
  assert.equal(firstMorningSlotMin('2026-11-29', geneva, 60), 8 * 60); // 08:00

  const srMarbellaJun = sunriseMinutes('2026-06-21', marbella.lat, marbella.lon, 120)!; // ~07:03 CEST
  assert.ok(srMarbellaJun >= 7 * 60 + 1 && srMarbellaJun <= 7 * 60 + 6, `Marbella juin: ${srMarbellaJun}`);
  assert.equal(firstMorningSlotMin('2026-06-21', marbella, 120), 7 * 60 + 30); // 07:30

  const srGenevaJun = sunriseMinutes('2026-06-21', geneva.lat, geneva.lon, 120)!; // ~05:44 CEST
  assert.ok(srGenevaJun >= 5 * 60 + 42 && srGenevaJun <= 5 * 60 + 47, `Genève juin: ${srGenevaJun}`);
  assert.equal(firstMorningSlotMin('2026-06-21', geneva, 120), 6 * 60); // 06:00

  const at = (h: number, m: number) => new Date(2026, 9, 21, h, m);
  // Jamais antérieur à l'heure actuelle, et fin par défaut plafonnée à 16:00 (curseur libre jusqu'à 21:00)
  assert.deepEqual(defaultSlot(at(13, 0)), { date: '2026-10-21', timeFrom: '13:00', timeTo: '16:00' });
  assert.deepEqual(defaultSlot(at(13, 2)), { date: '2026-10-21', timeFrom: '13:30', timeTo: '16:00' });
  assert.deepEqual(defaultSlot(at(14, 30)), { date: '2026-10-21', timeFrom: '14:30', timeTo: '16:00' });
  assert.equal(defaultSlot(at(13, 20)).timeFrom, '13:30');
  assert.equal(defaultSlot(new Date(2026, 10, 29, 8, 40), marbella, 60).timeFrom, '09:00');
  // Trop tôt avant le lever du jour : démarre au premier créneau après le lever du soleil
  assert.equal(defaultSlot(at(5, 0)).timeFrom, '08:00');
  assert.deepEqual(defaultSlot(new Date(2026, 10, 29, 7, 9), marbella, 60), { date: '2026-11-29', timeFrom: '08:30', timeTo: '11:30' });
  assert.deepEqual(defaultSlot(new Date(2026, 10, 29, 7, 9), geneva, 60), { date: '2026-11-29', timeFrom: '08:00', timeTo: '11:00' });
  assert.deepEqual(defaultSlot(new Date(2026, 5, 21, 6, 42), marbella, 120), { date: '2026-06-21', timeFrom: '07:30', timeTo: '10:30' });
  assert.deepEqual(defaultSlot(new Date(2026, 5, 21, 6, 42), geneva, 120), { date: '2026-06-21', timeFrom: '07:00', timeTo: '10:00' });
  // À partir de 16:00 : lendemain matin après le lever du soleil
  assert.deepEqual(defaultSlot(at(16, 0)), { date: '2026-10-22', timeFrom: '08:00', timeTo: '11:00' });
  assert.deepEqual(defaultSlot(at(19, 40)), { date: '2026-10-22', timeFrom: '08:00', timeTo: '11:00' });
  assert.deepEqual(defaultSlot(new Date(2026, 5, 20, 18, 0), marbella, 120), { date: '2026-06-21', timeFrom: '07:30', timeTo: '10:30' });
  assert.deepEqual(defaultSlot(new Date(2026, 5, 20, 18, 0), geneva, 120), { date: '2026-06-21', timeFrom: '06:00', timeTo: '09:00' });
  // URL avec heure passée aujourd'hui (?from=06:00 à 07:09) : ignorée, on repart sur le défaut valide
  const staleUrl = criteriaFromUrl('?date=2026-11-29&from=06:00&to=09:00', new Date(2026, 10, 29, 7, 9));
  assert.equal(staleUrl.criteria.timeFrom, '08:00');
  assert.equal(staleUrl.hasExplicitSlot, false);
  const u = criteriaFromUrl('?date=2099-01-02&from=09:00&to=12:00&holes=18&players=3&radius=50&lat=1');
  assert.deepEqual([u.criteria.date, u.criteria.timeFrom, u.criteria.timeTo, u.criteria.holes, u.criteria.players, u.radius], ['2099-01-02', '09:00', '12:00', '18', 3, 50]);
  // Valeurs invalides ignorées
  const bad = criteriaFromUrl('?from=12:00&to=09:00&players=99&radius=7&holes=x');
  assert.equal(bad.radius, null);
  assert.equal(bad.criteria.players, 2);
  assert.equal(bad.criteria.holes, '18');
});

test('comparateur : chaque offre de plateforme des fiches vérifiées a un prix relevé (sauf clubs privés)', async () => {
  const { CURATED_GOLFS } = await import('../db/curatedData.ts');
  const missing = CURATED_GOLFS.filter((g) => g.access !== 'members').flatMap((g) =>
    (g.offers ?? []).filter((o) => o.platform !== 'club_online' && o.amount == null).map((o) => `${g.name} → ${o.platform}`),
  );
  assert.deepEqual(missing, [], `Offres sans prix : relever le prix ou retirer la plateforme si elle ne vend pas ce parcours`);
});

/** Fiche vérifiée telle que l'app la reçoit (mêmes valeurs par défaut que l'import curated.ts) */
async function curatedSummaries() {
  const { CURATED_GOLFS } = await import('../db/curatedData.ts');
  return CURATED_GOLFS.filter((g) => g.access !== 'members').map((g) => ({
    photo: null, phone: null, website: null, bookingUrl: null, pricingUrl: null, address: null, openingHours: null, rating: null,
    priceReliability: 'indicative' as const, priceUpdatedAt: null, highSeasonMonths: [], services: {}, isDemo: false, curated: true, holes: null, par: null,
    ...g,
    prices: (g.prices ?? []).map((p) => ({ currency: 'EUR' as const, season: 'all' as const, dayType: 'all' as const, ...p })),
    offers: (g.offers ?? []).map((o) => ({ currency: 'EUR' as const, amount: null, observedFor: null, ...o })),
  })) as unknown as GolfSummary[];
}

test('club avec moteur de réservation en ligne : jamais « Voir le prix » quand le moteur affiche ses tarifs', async () => {
  const { bookingChoices } = await import('../../src/lib/booking.ts');
  // Seuls les moteurs interrogés en temps réel (Golfmanager, TeeItUp, ClubV1) peuvent se passer d'un relevé
  const { isLiveBookingUrl } = await import('../services/availability.ts');
  const missing: string[] = [];
  for (const g of await curatedSummaries()) {
    if (!g.bookingUrl || isLiveBookingUrl(g.bookingUrl)) continue;
    for (const date of ['2026-02-10', '2026-07-15', '2026-12-02']) {
      if (isOutsideDatedPrices(g.prices, new Date(`${date}T12:00:00`))) continue;
      const c = { date, timeFrom: '08:30', timeTo: '13:30', holes: 'any' as const, minRating: 0 as const, players: 2, hideUnknown: false };
      const club = bookingChoices(g, c).find((x) => x.kind === 'club' || x.kind === 'club_online');
      if (!club || club.amount == null) missing.push(`${g.name} (${date})`);
    }
  }
  assert.deepEqual([...new Set(missing)], [], 'Relever le tarif affiché par le moteur du club (offre club_online datée) ou par sa grille officielle');
});

test('un relevé d’un seul jour n’est jamais présenté comme le tarif de toute l’année', async () => {
  const { CURATED_GOLFS } = await import('../db/curatedData.ts');
  const bad = CURATED_GOLFS.flatMap((g) =>
    (g.prices ?? []).filter((p) => !p.fromDate && /(réservation en ligne|relevé).*\d\d\/\d\d\/20\d\d/i.test(p.note ?? '')).map((p) => `${g.name} → ${p.amount}`),
  );
  assert.deepEqual(bad, [], 'Un prix vu pour une date précise va dans une offre club_online avec observedFor');
});

test('golfs à plusieurs parcours sur le même moteur TeeOne : le lien ouvre le bon parcours', async () => {
  const byClub = new Map<string, string[]>();
  for (const g of await curatedSummaries()) {
    if (!g.bookingUrl?.includes('open.teeone.golf')) continue;
    const u = new URL(g.bookingUrl);
    const key = u.pathname.split('/')[2];
    byClub.set(key, [...(byClub.get(key) ?? []), `${g.name}|${u.searchParams.get('rec') ?? ''}`]);
  }
  for (const [club, all] of byClub) {
    // Même parcours présent deux fois dans OSM (même nom) : un seul parcours
    const list = [...new Map(all.map((x) => [x.split('|')[0], x])).values()];
    if (list.length < 2) continue;
    const recs = list.map((x) => x.split('|')[1]);
    assert.ok(recs.every(Boolean) && new Set(recs).size === recs.length, `${club} : chaque parcours doit avoir son propre ?rec= (${list.join(', ')})`);
  }
  const { prefilledBookingUrl } = await import('../../src/lib/booking.ts');
  assert.equal(
    prefilledBookingUrl('https://open.teeone.golf/es/villapadierna/disponibilidad?rec=97', { date: '2026-12-02', timeFrom: '08:30', timeTo: '13:30', players: 2 }).url,
    'https://open.teeone.golf/es/villapadierna/disponibilidad?rec=97&fecha=20261202&numJug=2&hora=m',
  );
});

test('comparatif : pas de ligne « Voir le prix » en doublon ni pour un simple site vitrine', async () => {
  const { bookingChoices } = await import('../../src/lib/booking.ts');
  const base = {
    id: 'g', name: 'Golf', lat: 0, lon: 0, holes: 18, par: 72, photo: null, phone: null, website: 'https://golf.example', bookingUrl: null, pricingUrl: null,
    address: null, openingHours: null, rating: null, prices: [], priceReliability: 'indicative' as const, priceUpdatedAt: null, highSeasonMonths: [], services: {}, isDemo: false, curated: true,
    offers: [{ platform: 'greenfee365' as const, ref: 'g', amount: 90, currency: 'EUR' as const, observedFor: '2026-12-01' }],
  };
  const c = { date: '2026-12-02', timeFrom: '08:30', timeTo: '13:30', holes: 'any' as const, minRating: 0 as const, players: 2, hideUnknown: false };
  assert.deepEqual(bookingChoices(base, c).map((x) => x.kind), ['platform']);
  const engine = { ...base, bookingUrl: 'https://open.teeone.golf/es/test/disponibilidad', offers: [...base.offers, { platform: 'club_online' as const, amount: 129, currency: 'EUR' as const, observedFor: '2026-12-02' }] };
  assert.deepEqual(bookingChoices(engine, c).map((x) => [x.kind, x.amount]), [['platform', 90], ['club_online', 129]]);
});

test('devises : chaque tarif garde la devise publiée par le club (jamais converti)', async () => {
  const { CURATED_GOLFS } = await import('../db/curatedData.ts');
  // Aucune trace de conversion dans les fiches (ex. « ~650 AED » stocké en dollars)
  const converted = CURATED_GOLFS.flatMap((g) =>
    [...(g.prices ?? []), ...(g.offers ?? [])]
      .filter((p) => /~\s?\d[\d\s]*\s?(AED|CHF|USD|GBP|EUR|€|\$|£)|converti/i.test(p.note ?? ''))
      .map((p) => `${g.name} → ${p.amount} (${p.note})`),
  );
  assert.deepEqual(converted, [], 'Saisir le montant dans la devise affichée par le club');
  // Émirats : dirhams
  const uae = CURATED_GOLFS.filter((g) => g.lat != null && g.lat > 22 && g.lat < 27 && g.lon != null && g.lon > 51 && g.lon < 57);
  assert.ok(uae.length > 0);
  for (const g of uae) for (const p of g.prices ?? []) assert.equal(p.currency, 'AED', `${g.name} : tarif en ${p.currency}`);

  // Extraction automatique d'un site : montant et devise tels que publiés
  const { findPrices } = await import('../services/siteExtract.ts');
  const f = findPrices('Green fee 18 holes: AED 650 | Twilight 9 holes: CHF 60', 'https://example.test');
  assert.deepEqual(f.map((x) => [x.amount, x.currency]), [[650, 'AED'], [60, 'CHF']]);
});

test('tarifs junior, étudiants, seniors : jamais proposés comme prix du parcours', async () => {
  const { findPrices } = await import('../services/siteExtract.ts');
  const page =
    'Green fee 18 hoyos: 95€ | Green fee 9 hoyos: 55€ | TARIFAS JUNIOR | 9 hoyos: 15€ | 18 hoyos: 25€ | ' +
    'Green fee 9 holes 20€ (juniors under 18) | Estudiantes 18 hoyos 40€ | Senior 18 holes 70€ | Green fee 18 trous enfant 30€';
  const ok = findPrices(page, 'https://example.test')
    .filter((p) => p.suggested)
    .map((p) => p.amount);
  assert.deepEqual(ok, [95, 55]);
});

test('prix en temps réel (Golfmanager) : jamais un tarif junior ni un pack, 18 trous par défaut', async () => {
  const { availability } = await import('../services/availability.ts');
  const { db } = await import('../db/index.ts');
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000111', 'Test GM', 36.5, -5, 'https://testgm.golfmanager.com/consumer/ebookings') ON CONFLICT (id) DO NOTHING`,
  );
  const slot = (time: string) => ({
    date: `2099-01-10T${time}:00+01:00`,
    slots: 4,
    types: [
      { name: 'Green Fee 9H Junior', tags: ['18holes'], price: 30, min: 1, max: 4 },
      { name: 'Green Fee 18H Junior', tags: ['18holes'], price: 40, min: 1, max: 4 },
      { name: 'PACK 2 GF 18H + BUGGY', tags: ['18holes'], price: 96, min: 2, max: 4, onlyPackage: false },
      { name: 'Green Fee 9H Buggy Incl.', tags: ['9holes'], price: 79, min: 1, max: 4 },
      { name: 'Green Fee 18H', tags: ['18holes'], price: 80, min: 1, max: 4 },
      { name: '26 GF Jnr 18 Holes - Online', tags: [], price: 27, min: 1, max: 4 },
    ],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    if (String(u).endsWith('/robots.txt')) return new Response('', { status: 404 });
    return new Response(JSON.stringify({ availability: [slot('09:00'), slot('10:00')] }));
  }) as typeof fetch;
  try {
    const r = await availability({ ids: ['osm-w999000111'], date: '2099-01-10', from: '08:00', to: '12:00', players: 2 });
    assert.equal(r['osm-w999000111'].status, 'available');
    assert.equal((r['osm-w999000111'] as { minPrice: number }).minPrice, 80);
    const r9 = await availability({ ids: ['osm-w999000111'], date: '2099-01-10', from: '08:00', to: '12:00', players: 2, holes: 9 });
    assert.equal((r9['osm-w999000111'] as { minPrice: number }).minPrice, 79);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('temps réel Golfmanager : un départ ne compte que si un tarif correspond au nombre de trous (El Higueral 9 trous)', async () => {
  const { availability } = await import('../services/availability.ts');
  const { db } = await import('../db/index.ts');
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999009001', 'Test 9H', 36.6, -4.7, 'https://test9h.golfmanager.com/consumer/ebookings') ON CONFLICT (id) DO NOTHING`,
  );
  const slot = (time: string, types: { name: string; price: number }[]) => ({
    date: `2099-01-10T${time}:00+01:00`,
    slots: 4,
    types: types.map((t) => ({ ...t, min: 1, max: 4 })),
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        availability: [
          slot('09:00', [{ name: 'GF 9H ONLINE', price: 35 }]),
          slot('10:00', [{ name: 'Green fee 9 hoyos', price: 35 }]),
          slot('11:00', [{ name: 'Twilight', price: 50 }, { name: 'GF 9H ONLINE', price: 35 }]),
        ],
      }),
    )) as typeof fetch;
  try {
    const at = (holes: 9 | 18 | null) => availability({ ids: ['osm-w999009001'], date: '2099-01-10', from: '08:00', to: '12:00', players: 2, holes });
    // 18 trous : seul le départ de 11:00 a un tarif sans nombre de trous (Twilight) → 1 départ, jamais un tarif 9 trous
    const r18gm = (await at(18))['osm-w999009001'];
    assert.equal(r18gm.status, 'available');
    if (r18gm.status === 'available') {
      assert.equal(r18gm.source, 'golfmanager');
      assert.equal(r18gm.count, 1);
      assert.equal(r18gm.first, '11:00');
      assert.equal(r18gm.minPrice, 50);
      assert.equal(r18gm.currency, 'EUR');
      assert.ok(r18gm.checkedAt && !Number.isNaN(Date.parse(r18gm.checkedAt)));
    }
    assert.equal(((await at(9))['osm-w999009001'] as { count: number }).count, 3);
    assert.equal(((await at(null))['osm-w999009001'] as { count: number }).count, 3);
  } finally {
    globalThis.fetch = realFetch;
  }
  globalThis.fetch = (async () => new Response(JSON.stringify({ availability: [slot('09:00', [{ name: 'GF 9H ONLINE', price: 35 }])] }))) as typeof fetch;
  try {
    const r = await availability({ ids: ['osm-w999009001'], date: '2099-01-11', from: '08:00', to: '12:00', players: 2, holes: 18 });
    assert.equal(r['osm-w999009001'].status, 'full');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('temps réel Golfmanager : « GF 09 Internet » est un 9 trous, heures UTC des clubs portugais converties, eu.golfmanager.com jamais interrogé', async () => {
  const { availability, isLiveGolfmanagerHost, localTime, timeZoneAt } = await import('../services/availability.ts');
  const { db } = await import('../db/index.ts');
  assert.equal(isLiveGolfmanagerHost('benamor.golfmanager.com'), true);
  assert.equal(isLiveGolfmanagerHost('eu.golfmanager.com'), false, 'robots.txt : Disallow /');
  assert.equal(isLiveGolfmanagerHost('uk.golfmanager.com'), false, 'robots.txt : Disallow /');
  assert.equal(timeZoneAt(37.05, -8.0), 'Europe/Lisbon');
  assert.equal(timeZoneAt(36.5, -4.9), 'Europe/Madrid');
  assert.equal(localTime('2027-07-10T08:00:00Z', 'Europe/Lisbon'), '09:00');
  assert.equal(localTime('2027-01-10T08:00:00Z', 'Europe/Lisbon'), '08:00');
  assert.equal(localTime('2027-07-10T08:00:00+02:00', 'Europe/Madrid'), '08:00');
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000222', 'Test PT', 37.13, -7.64, 'https://testpt.golfmanager.com/consumer/ebookings') ON CONFLICT (id) DO NOTHING`,
  );
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000333', 'Test EU', 37.03, -8.03, 'https://eu.golfmanager.com/testeu/consumer/book') ON CONFLICT (id) DO NOTHING`,
  );
  const calls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    const s = String(u);
    calls.push(s);
    if (s.endsWith('/robots.txt')) return new Response('', { status: 404 });
    // Été : 08:00 UTC = 09:00 à Lisbonne (dans le créneau 09:00–12:00) ; 07:00 UTC = 08:00 (hors créneau)
    const slot = (time: string) => ({ date: `2099-07-10T${time}:00Z`, slots: 4, types: [{ name: 'GF 09 Internet', price: 41, min: 1, max: 4 }, { name: 'GF 18 Internet', price: 73, min: 1, max: 4 }] });
    return new Response(JSON.stringify({ availability: [slot('07:00'), slot('08:00')] }));
  }) as typeof fetch;
  try {
    const r = await availability({ ids: ['osm-w999000222', 'osm-w999000333'], date: '2099-07-10', from: '09:00', to: '12:00', players: 2 });
    const pt = r['osm-w999000222'];
    assert.equal(pt.status, 'available');
    if (pt.status === 'available') {
      assert.equal(pt.source, 'golfmanager');
      assert.equal(pt.count, 1);
      assert.equal(pt.first, '09:00');
      assert.equal(pt.minPrice, 73);
      assert.equal(pt.currency, 'EUR');
      assert.ok(pt.checkedAt && !Number.isNaN(Date.parse(pt.checkedAt)));
    }
    assert.equal(r['osm-w999000333'].status, 'unknown');
    assert.ok(calls.every((u) => !u.includes('eu.golfmanager.com')));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('Golfmanager à plusieurs parcours : « #rt=N » ou « ?resourcetype=N » choisit le parcours, et le lien pré-rempli garde ce choix', async () => {
  const { golfmanagerResourceType } = await import('../services/availability.ts');
  const { prefilledBookingUrl } = await import('../../src/lib/booking.ts');
  assert.equal(golfmanagerResourceType('https://arabella.golfmanager.com/consumer/ebookings#rt=2'), 2);
  assert.equal(golfmanagerResourceType('https://northdownsgolfclub.golfmanager.com/consumer/ebookings?i=1&resourcetype=100038'), 100038);
  assert.equal(golfmanagerResourceType('https://benamor.golfmanager.com/consumer/ebookings'), 1);
  const p = { date: '2027-01-10', timeFrom: '09:00', timeTo: '12:00', players: 2 };
  assert.equal(prefilledBookingUrl('https://arabella.golfmanager.com/consumer/ebookings#rt=3', p).url, 'https://arabella.golfmanager.com/consumer/ebookings?date=2027-01-10#rt=3');
});

test('dirham marocain : « DH » sur un site .ma = MAD (jamais converti), « Dhs » ailleurs = AED', async () => {
  const { findPrices } = await import('../services/siteExtract.ts');
  const ma = findPrices('Green fee 18 trous : 900 DH | 9 trous : 550 Dhs', 'https://www.golf-exemple.ma/tarifs');
  assert.deepEqual(ma.map((x) => [x.amount, x.currency]), [[900, 'MAD'], [550, 'MAD']]);
  const ae = findPrices('Green fee 18 holes: 650 Dhs', 'https://www.golf-example.ae/rates');
  assert.deepEqual(ae.map((x) => [x.amount, x.currency]), [[650, 'AED']]);
  const { CURRENCIES } = await import('../../shared/types.ts');
  assert.ok((CURRENCIES as readonly string[]).includes('MAD'));
});

test('baht thaïlandais : « 2,500 THB » et « ฿1,800 » lus en THB, jamais convertis', async () => {
  const { findPrices } = await import('../services/siteExtract.ts');
  const f = findPrices('Green fee 18 holes: 2,500 THB | Twilight 9 holes: ฿1,200', 'https://www.golf-example.co.th/rates');
  assert.deepEqual(f.map((x) => [x.amount, x.currency]), [[2500, 'THB'], [1200, 'THB']]);
  const eur = findPrices('Green fee 18 trous : 45,50 €', 'https://example.test');
  assert.deepEqual(eur.map((x) => x.amount), [45.5]);
});

test('temps réel TeeItUp : devise native (CHF/USD), promotion prioritaire sur rack, 9/18 trous et pré-remplissage date', async () => {
  const { availability, teeitupAlias, teeitupRatePrice } = await import('../services/availability.ts');
  const { prefilledBookingUrl } = await import('../../src/lib/booking.ts');
  const { db } = await import('../db/index.ts');
  assert.equal(teeitupAlias('https://lavaux.book.teeitup.com/'), 'lavaux');
  assert.equal(teeitupAlias('https://coronado-golf-course.book-v2.teeitup.golf/'), 'coronado-golf-course');
  assert.equal(teeitupAlias('https://www.teeitup.com/'), null);
  assert.equal(teeitupRatePrice({ greenFeeWalking: 50000, promotion: { greenFeeWalking: 1500 } }), 15);
  assert.equal(teeitupRatePrice({ greenFeeCart: 9500 }), 95);
  assert.equal(
    prefilledBookingUrl('https://lavaux.book.teeitup.com/', { date: '2099-07-10', timeFrom: '09:00', timeTo: '12:00', players: 2 }).url,
    'https://lavaux.book.teeitup.com/?date=2099-07-10',
  );
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000444', 'Test TeeItUp', 46.51, 6.78, 'https://testtiu.book.teeitup.com/') ON CONFLICT (id) DO NOTHING`,
  );
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    const s = String(u);
    if (s.endsWith('/robots.txt')) {
      return new Response('User-agent: *\nAllow: /\n', { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    if (s.endsWith('/facilities')) {
      return new Response(JSON.stringify([{ id: 18914, name: 'Test CH', timeZone: 'Europe/Zurich', currency: 'CHF', isSimulator: false }]));
    }
    return new Response(
      JSON.stringify([
        {
          teetimes: [
            {
              // 08:00 UTC = 10:00 Europe/Zurich en juillet (dans 09:00–12:00)
              teetime: '2099-07-10T08:00:00.000Z',
              minPlayers: 1,
              maxPlayers: 4,
              rates: [
                { name: '18 Holes', holes: 18, allowedPlayers: [1, 2, 3, 4], greenFeeWalking: 5000 },
                { name: '9 Holes', holes: 9, allowedPlayers: [1, 2, 3, 4], greenFeeWalking: 3000 },
                { name: 'Junior 18', holes: 18, allowedPlayers: [1, 2, 3, 4], greenFeeWalking: 1500 },
              ],
            },
          ],
        },
      ]),
    );
  }) as typeof fetch;
  try {
    const r18 = await availability({ ids: ['osm-w999000444'], date: '2099-07-10', from: '09:00', to: '12:00', players: 2, holes: 18 });
    assert.equal(r18['osm-w999000444'].status, 'available');
    if (r18['osm-w999000444'].status === 'available') {
      assert.equal(r18['osm-w999000444'].source, 'teeitup');
      assert.equal(r18['osm-w999000444'].count, 1);
      assert.equal(r18['osm-w999000444'].first, '10:00');
      assert.equal(r18['osm-w999000444'].minPrice, 50);
      assert.equal(r18['osm-w999000444'].currency, 'CHF');
      assert.ok(r18['osm-w999000444'].checkedAt);
    }
    const r9 = await availability({ ids: ['osm-w999000444'], date: '2099-07-10', from: '09:00', to: '12:00', players: 2, holes: 9 });
    assert.equal(r9['osm-w999000444'].status, 'available');
    if (r9['osm-w999000444'].status === 'available') {
      assert.equal(r9['osm-w999000444'].minPrice, 30);
      assert.equal(r9['osm-w999000444'].currency, 'CHF');
      assert.ok(r9['osm-w999000444'].checkedAt);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('BRS Golf : lecture temps réel coupée (robots.txt Disallow: /api/*), zéro appel réseau', async () => {
  const { availability, brsFeePerPlayer, brsTarget, isLiveBookingUrl, teeitupAlias } = await import('../services/availability.ts');
  const { db } = await import('../db/index.ts');
  assert.equal(teeitupAlias('https://lakeview-golf-club.play.teeitup.com/'), 'lakeview-golf-club');
  assert.equal(teeitupAlias('https://delray-beach-golf-club.book-v2.teeitup.golf/'), 'delray-beach-golf-club');
  assert.deepEqual(brsTarget('https://visitors.brsgolf.com/musselburgh#/course/2'), { slug: 'musselburgh', courseId: 2 });
  assert.deepEqual(brsTarget('https://visitors.brsgolf.com/portmarnock'), { slug: 'portmarnock', courseId: 1 });
  assert.equal(brsTarget('https://members.brsgolf.com/portmarnock'), null);
  assert.equal(isLiveBookingUrl('https://visitors.brsgolf.com/portmarnock'), false);
  assert.equal(brsFeePerPlayer({ green_fee4_ball: '140.00' }, 4), 35);
  assert.equal(brsFeePerPlayer({ green_fee2_ball: '80.00' }, 2), 40);
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000555', 'Test BRS', 55.94, -3.04, 'https://visitors.brsgolf.com/testbrs#/course/1') ON CONFLICT (id) DO NOTHING`,
  );
  let called = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    called++;
    return new Response('should not be called', { status: 500 });
  }) as typeof fetch;
  try {
    const r2 = await availability({ ids: ['osm-w999000555'], date: '2099-07-10', from: '09:00', to: '12:00', players: 2, holes: 18 });
    assert.deepEqual(r2['osm-w999000555'], { status: 'unknown', source: null });
    assert.equal(called, 0, 'BRS Golf ne doit déclencher aucun appel HTTP');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('IntelligentGolf : lecture temps réel coupée (robots.txt Disallow: /visitorbooking/), zéro appel réseau', async () => {
  const { availability, intelligentGolfTarget, isLiveBookingUrl, parseIntelligentGolfHtml, igPricePerPlayer } = await import('../services/availability.ts');
  const { prefilledBookingUrl } = await import('../../src/lib/booking.ts');
  const { db } = await import('../db/index.ts');

  assert.deepEqual(intelligentGolfTarget('https://moorpark.intelligentgolf.co.uk/visitorbooking/'), { slug: 'moorpark', courseId: null });
  assert.deepEqual(intelligentGolfTarget('https://moorpark.intelligentgolf.co.uk/visitorbooking/?course=2'), { slug: 'moorpark', courseId: 2 });
  assert.equal(intelligentGolfTarget('https://romford.designmode.intelligentgolf.co.uk/visitorbooking/'), null);
  assert.equal(intelligentGolfTarget('https://www.intelligentgolf.co.uk/visitorbooking/'), null);
  assert.equal(isLiveBookingUrl('https://moorpark.intelligentgolf.co.uk/visitorbooking/'), false);

  const pre = prefilledBookingUrl('https://moorpark.intelligentgolf.co.uk/visitorbooking/', {
    date: '2026-12-09',
    timeFrom: '09:00',
    timeTo: '12:00',
    players: 2,
  });
  assert.equal(pre.url, 'https://moorpark.intelligentgolf.co.uk/visitorbooking/?date=09-12-2026');
  assert.equal(pre.filled.date, true);

  const sampleHtml = `
    <div class="teetimes-slot bookable:2 "><a href="?date=10-07-2099&book=09:30:00"><span class='slot-time'>09:30</span><span class='slot-price'>£90.00</span></a>
      <div class="tipForm"><input type="radio" name="numslots" value="1" /><span class="price">£90.00</span>
      <input type="radio" name="numslots" value="2" /><span class="price">£170.00</span></div>
    </div>
    <div class="teetimes-slot bookable:4 "><a href="?date=10-07-2099&book=10:10:00"><span class='slot-time'>10:10</span><span class='slot-price'>£90.00</span></a>
      <div class="tipForm"><input type="radio" name="numslots" value="1" /><span class="price">£90.00</span>
      <input type="radio" name="numslots" value="2" /><span class="price">£180.00</span>
      <input type="radio" name="numslots" value="4" /><span class="price">£320.00</span></div>
    </div>`;
  const parsed = parseIntelligentGolfHtml(sampleHtml);
  assert.equal(parsed.currency, 'GBP');
  assert.equal(parsed.teeTimes.length, 2);
  assert.equal(igPricePerPlayer(parsed.teeTimes[0], 2), 85);
  assert.equal(igPricePerPlayer(parsed.teeTimes[1], 4), 80);

  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000666', 'Test IG Club', 51.62, -0.43, 'https://testig.intelligentgolf.co.uk/visitorbooking/') ON CONFLICT (id) DO NOTHING`,
  );
  let called = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    called++;
    return new Response('should not be called', { status: 500 });
  }) as typeof fetch;
  try {
    const r2 = await availability({ ids: ['osm-w999000666'], date: '2099-07-10', from: '09:00', to: '12:00', players: 2, holes: 18 });
    assert.deepEqual(r2['osm-w999000666'], { status: 'unknown', source: null });
    assert.equal(called, 0, 'IntelligentGolf ne doit déclencher aucun appel HTTP');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('temps réel ClubV1 (5e moteur) : parsing créneaux, prix ball-1..4, exclusion crossover, pré-remplissage date', async () => {
  const { availability, parseClubV1Html, clubV1PricePerPlayer } = await import('../services/availability.ts');
  const { clubV1Target } = await import('../../shared/engines.ts');
  const { prefilledBookingUrl } = await import('../../src/lib/booking.ts');
  const { db } = await import('../db/index.ts');

  assert.deepEqual(clubV1Target('https://warkworth.hub.clubv1.com/visitors/booking'), { slug: 'warkworth', courseId: null });
  assert.deepEqual(clubV1Target('https://spanishpoint.hub.clubv1.com/visitors/TeeSheet?courseId=11945'), { slug: 'spanishpoint', courseId: 11945 });
  assert.equal(clubV1Target('https://www.hub.clubv1.com/visitors/booking'), null);

  const pre = prefilledBookingUrl('https://warkworth.hub.clubv1.com/visitors/booking', {
    date: '2026-12-10',
    timeFrom: '09:00',
    timeTo: '12:00',
    players: 2,
  });
  assert.equal(pre.url, 'https://warkworth.hub.clubv1.com/visitors/TeeSheet?date=2026-12-10');
  assert.equal(pre.filled.date, true);

  const sampleHtml = `
    <div class="tee available" data-teetime="2099-07-10 09:00"><div class="time">09:00</div>
      <div class="prices"><div class="price ball-1"><div class="value">40.00</div></div></div>
      <div class="controls"><p>Crossover time booked</p></div></div>
    <div class="tee available" data-teetime="2099-07-10 09:20"><div class="time">09:20</div>
      <div class="prices">
        <div class="price ball-1"><div class="value">35.00</div></div>
        <div class="price ball-2"><div class="value">66.00</div></div>
      </div>
      <div class="controls"><a data-book="1" href="/Visitors/BookingAdd?selectedHole=EighteenHoles">Book</a></div></div>
    <div class="tee available" data-teetime="2099-07-10 10:00"><div class="time">10:00</div>
      <div class="prices">
        <div class="price ball-1"><div class="value">35.00</div></div>
        <div class="price ball-2"><div class="value">70.00</div></div>
        <div class="price ball-3"><div class="value">105.00</div></div>
        <div class="price ball-4"><div class="value">120.00</div></div>
      </div>
      <div class="controls"><a data-book="1" href="/Visitors/BookingAdd?selectedHole=EighteenHoles">Book</a></div></div>`;
  const parsed = parseClubV1Html(sampleHtml);
  assert.equal(parsed.teeTimes.length, 2, 'crossover slot without Book link excluded');
  assert.equal(clubV1PricePerPlayer(parsed.teeTimes[0], 2), 33);
  assert.equal(clubV1PricePerPlayer(parsed.teeTimes[1], 4), 30);

  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000777', 'Test ClubV1 UK', 55.34, -1.61, 'https://testcv1.hub.clubv1.com/visitors/booking') ON CONFLICT (id) DO NOTHING`,
  );
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000778', 'Test ClubV1 IE', 52.84, -9.44, 'https://testcv1ie.hub.clubv1.com/visitors/booking') ON CONFLICT (id) DO NOTHING`,
  );
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    const s = String(u);
    if (s.endsWith('/robots.txt')) return new Response('Not found', { status: 404 });
    assert.ok(s.includes('/visitors/TeeSheet?date=2099-07-10'));
    return new Response(sampleHtml, { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof fetch;
  try {
    const r2 = await availability({ ids: ['osm-w999000777', 'osm-w999000778'], date: '2099-07-10', from: '09:00', to: '12:00', players: 2, holes: 18 });
    assert.equal(r2['osm-w999000777'].status, 'available');
    if (r2['osm-w999000777'].status === 'available') {
      const { checkedAt, ...rest } = r2['osm-w999000777'];
      assert.ok(checkedAt);
      assert.deepEqual(rest, { status: 'available', source: 'clubv1', count: 2, first: '09:20', minPrice: 33, currency: 'GBP' });
    }
    assert.equal(r2['osm-w999000778'].status, 'available');
    if (r2['osm-w999000778'].status === 'available') {
      const { checkedAt, ...rest } = r2['osm-w999000778'];
      assert.ok(checkedAt);
      assert.deepEqual(rest, { status: 'available', source: 'clubv1', count: 2, first: '09:20', minPrice: 33, currency: 'EUR' });
    }
    const r4 = await availability({ ids: ['osm-w999000777'], date: '2099-07-10', from: '09:00', to: '12:00', players: 4, holes: 18 });
    assert.equal(r4['osm-w999000777'].status, 'available');
    if (r4['osm-w999000777'].status === 'available') {
      const { checkedAt, ...rest } = r4['osm-w999000777'];
      assert.ok(checkedAt);
      assert.deepEqual(rest, { status: 'available', source: 'clubv1', count: 1, first: '10:00', minPrice: 30, currency: 'GBP' });
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('garde-fou robots.txt temps réel : un moteur qui ajoute Disallow: / est bloqué avant tout appel tee-sheet', async () => {
  const { availability } = await import('../services/availability.ts');
  const { db } = await import('../db/index.ts');
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000888', 'Blocked CV1', 55.34, -1.61, 'https://blockedcv1.hub.clubv1.com/visitors/booking') ON CONFLICT (id) DO NOTHING`,
  );
  let teesheetCalled = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    const s = String(u);
    if (s.endsWith('/robots.txt')) {
      return new Response('User-agent: *\nDisallow: /visitors/\n', { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    teesheetCalled++;
    return new Response('should not reach teesheet', { status: 500 });
  }) as typeof fetch;
  try {
    const res = await availability({ ids: ['osm-w999000888'], date: '2099-07-10', from: '09:00', to: '12:00', players: 2, holes: 18 });
    assert.deepEqual(res['osm-w999000888'], { status: 'unknown', source: null });
    assert.equal(teesheetCalled, 0, 'Le tee-sheet ne doit pas être appelé quand robots.txt l’interdit');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('GORA : ligne « Rakuten GORA » séparée, jamais présentée comme le prix du club', async () => {
  const { bookingChoices } = await import('../../src/lib/booking.ts');
  const golf = {
    id: 'g', name: 'Ome Golf Club', lat: 35.8, lon: 139.2, holes: 18, par: 72, photo: null, phone: null, website: 'https://ome-golf.example/',
    bookingUrl: null, pricingUrl: null, address: null, openingHours: null, rating: null,
    prices: [], priceReliability: 'unknown' as const, priceUpdatedAt: null, highSeasonMonths: [], services: {}, isDemo: false, curated: false, offers: [],
  };
  const c = { date: '2027-01-10', timeFrom: '06:00', timeTo: '17:00', holes: 'any' as const, minRating: 0 as const, players: 2, hideUnknown: false };
  const list = bookingChoices(golf as never, c, { status: 'available', source: 'gora', count: 3, first: '07:00', firstApprox: true, minPrice: 9800, currency: 'JPY', bookUrl: 'https://gora.golf.rakuten.co.jp/rsv/777' });
  const g = list.find((x) => x.key === 'gora');
  assert.equal(g?.name, 'Rakuten GORA');
  assert.equal(g?.url, 'https://gora.golf.rakuten.co.jp/rsv/777');
  assert.equal(g?.amount, 9800);
  assert.equal(list.find((x) => x.kind === 'club')?.amount ?? null, null);
});

test('dates hors grille : aucune fuite de tarif hors période (Portmarnock, Dooks) vs grille couverte (Connemara)', async () => {
  const { bookingChoices } = await import('../../src/lib/booking.ts');
  const portmarnockPrices = [
    row({ amount: 530, fromDate: '04-01', toDate: '09-30', note: 'Championship (fermé aux visiteurs d’octobre à mars)' }),
    row({ amount: 480, fromDate: '04-01', toDate: '09-30', note: '18 trous hors Championship' }),
  ];
  const dooksPrices = [
    row({ amount: 200, fromDate: '04-01', toDate: '04-19' }),
    row({ amount: 260, fromDate: '04-20', toDate: '10-19', dayType: 'weekday' }),
    row({ amount: 280, fromDate: '04-20', toDate: '10-19', dayType: 'weekend' }),
  ];
  const connemaraPrices = [
    row({ amount: 220, fromDate: '04-01', toDate: '10-31' }),
    row({ amount: 160, fromDate: '11-01', toDate: '03-31' }),
  ];
  assert.equal(isOutsideDatedPrices(portmarnockPrices, d('2026-12-05')), true);
  assert.equal(isOutsideDatedPrices(portmarnockPrices, d('2026-06-15')), false);
  assert.equal(isOutsideDatedPrices(dooksPrices, d('2026-12-05')), true);
  assert.equal(isOutsideDatedPrices(dooksPrices, d('2026-04-15')), false);
  assert.equal(isOutsideDatedPrices(connemaraPrices, d('2026-12-05')), false);
  assert.equal(isOutsideDatedPrices([row({ amount: 500, season: 'high' })], d('2026-12-05')), false);

  const portmarnockClosed = {
    id: 'osm-w28277942', name: 'Portmarnock Golf Club', lat: 53.4, lon: -6.12, holes: 27, par: 72, photo: null, phone: null,
    website: 'https://www.portmarnockgolfclub.ie/', bookingUrl: null, pricingUrl: null, address: null, openingHours: null, rating: null,
    prices: portmarnockPrices, priceReliability: 'indicative' as const, priceUpdatedAt: '2026-12-05', highSeasonMonths: [],
    visitorClosed: [{ fromDate: '10-01', toDate: '03-31', note: 'Membres uniquement' }],
    services: {}, isDemo: false, curated: true, offers: [],
  };
  const dooksOpen = {
    ...portmarnockClosed,
    id: 'osm-w28277943', name: 'Dooks Golf Club', prices: dooksPrices, visitorClosed: undefined,
  };
  const winter = { date: '2026-12-05', timeFrom: '09:00', timeTo: '12:00', holes: 'any' as const, minRating: 0 as const, players: 2, hideUnknown: false };
  const summer = { ...winter, date: '2026-06-15' };
  // Fermé aux visiteurs en hiver : aucun prix proposé
  assert.deepEqual(bookingChoices(portmarnockClosed as never, winter), []);
  assert.equal(bookingChoices(portmarnockClosed as never, summer).find((x) => x.kind === 'club')?.amount, 480);
  assert.equal(bookingChoices(portmarnockClosed as never, summer).find((x) => x.kind === 'club')?.basis, 'date');
  // Grille officielle hors période (sans fermeture visiteurs) : ligne « Site du club » toujours affichée en gris hors période (jamais `date`)
  const outOfPeriod = bookingChoices(dooksOpen as never, winter).find((x) => x.kind === 'club');
  assert.equal(outOfPeriod?.amount, 260);
  assert.equal(outOfPeriod?.basis, 'observed');
  assert.equal(outOfPeriod?.clubOutOfPeriod, true);
  assert.equal(outOfPeriod?.cheapest, false);
});

test('notes de prix lisibles : choiceNote conserve la note complète + priceUpdatedAt et aides de formatage', async () => {
  const { bookingChoices, choiceNote } = await import('../../src/lib/booking.ts');
  type K = Parameters<typeof choiceNote>[3];
  const t: K = (k, v) =>
    k === 'price.observed'
      ? `Tarif indicatif · relevé le ${v?.d ?? ''}`
      : k === 'price.officialClubObserved'
        ? `Tarif officiel du club · relevé le ${v?.d ?? ''}`
        : k === 'price.officialClubShort'
          ? 'Tarif officiel du club'
          : k === 'price.verifiedOn'
            ? `Tarif vérifié le ${v?.date ?? ''}`
            : k === 'price.verified'
              ? 'Tarif vérifié'
              : k === 'price.liveShort'
                ? 'En direct'
                : k === 'price.unverifiedSlot'
                  ? 'Prix indicatif, non vérifié pour ce créneau — voir le prix exact sur le site'
                  : k === 'price.nearestPeriod'
                    ? `Tarif du ${v?.from ?? ''} au ${v?.to ?? ''}`
                    : k === 'price.forDatePeriod'
                      ? `Pour votre date (${v?.from ?? ''} – ${v?.to ?? ''})`
                      : 'Tarif indicatif';
  const note = 'Visiteur international, été (membre Golf Ireland : €60)';
  const out = choiceNote({ amount: 180, live: false, note, observedFor: '2026-12-05' }, 'fr', 'fr-FR', t);
  assert.ok(out.includes(note), `note attendue dans "${out}"`);
  assert.ok(out.includes('05/12/2026'), `date de relevé attendue dans "${out}"`);
  assert.ok(out.includes('Tarif officiel du club'), `libellé officiel attendu dans "${out}"`);
  const verifiedOut = choiceNote({ amount: 140, live: false, verified: true, note: 'Tarif 2027', observedFor: '2026-12-05' }, 'fr', 'fr-FR', t);
  assert.equal(verifiedOut, 'Tarif 2027 · Tarif vérifié le 05/12/2026');
  const verifiedGolf = {
    id: 'osm-w1', name: 'Terme di Saturnia', lat: 42.65, lon: 11.51, holes: 18, par: 72, photo: null, phone: null,
    website: 'https://www.termedisaturnia.it/', bookingUrl: null, pricingUrl: null, address: null, openingHours: null, rating: null,
    prices: [row({ amount: 120, note: 'Confirmé par le club' })], priceReliability: 'verified' as const, priceUpdatedAt: '2026-12-05',
    highSeasonMonths: [], services: {}, isDemo: false, curated: true, offers: [],
  };
  const ch = bookingChoices(verifiedGolf as never, { date: '2026-12-10', timeFrom: '09:00', timeTo: '12:00', holes: 'any', minRating: 0, players: 2, hideUnknown: false });
  assert.equal(ch[0]?.verified, true);
  assert.equal(formatObservedDate('2026-12-05', 'fr-FR'), '05/12/2026');
  assert.match(formatMonthDay('04-01', 'fr-FR'), /1.*avr/i);
  assert.match(formatMonthDay('02-29', 'fr-FR'), /29.*f[eé]vr/i);
  assert.equal(priceRowMatchesDate(row({ amount: 260, fromDate: '04-20', toDate: '10-19', dayType: 'weekday' }), [], d('2026-07-15')), true);
  assert.equal(priceRowMatchesDate(row({ amount: 260, fromDate: '04-20', toDate: '10-19', dayType: 'weekday' }), [], d('2026-12-05')), false);

  // nearestDatedPrice : gère 02-29 sans dériver au 1er mars et précise la catégorie lors d'un repli 9 → 18 trous
  const only18 = [
    row({ amount: 95, fromDate: '11-01', toDate: '02-29' }),
    row({ amount: 135, fromDate: '05-01', toDate: '09-30' }),
  ];
  const near = nearestDatedPrice(only18, d('2026-03-10'), '9');
  assert.deepEqual(near, { min: 95, max: 95, currency: 'EUR', fromDate: '11-01', toDate: '02-29', category: 'green_fee_18' });

  // nearestDatedPrice avec tranches horaires : filtre sur la plage [timeFrom, timeTo) et replie sur toute la période sinon
  const timedOct = [
    row({ amount: 165, fromDate: '10-01', toDate: '10-31', fromTime: '08:00', toTime: '09:00' }),
    row({ amount: 172, fromDate: '10-01', toDate: '10-31', fromTime: '09:00', toTime: '11:00' }),
    row({ amount: 159, fromDate: '10-01', toDate: '10-31', fromTime: '11:00', toTime: '14:00' }),
    row({ amount: 153, fromDate: '10-01', toDate: '10-31', fromTime: '14:00', toTime: '16:00' }),
  ];
  assert.deepEqual(nearestDatedPrice(timedOct, d('2026-11-15'), '18', '08:00', '09:00'), {
    min: 165,
    max: 165,
    currency: 'EUR',
    fromDate: '10-01',
    toDate: '10-31',
    category: 'green_fee_18',
  });
  assert.deepEqual(nearestDatedPrice(timedOct, d('2026-11-15'), '18', '08:00', '11:00'), {
    min: 165,
    max: 172,
    currency: 'EUR',
    fromDate: '10-01',
    toDate: '10-31',
    category: 'green_fee_18',
  });
  // Hors tranches publiées (17:00–19:00) : repli sur toutes les tranches de la période la plus proche
  assert.deepEqual(nearestDatedPrice(timedOct, d('2026-11-15'), '18', '17:00', '19:00'), {
    min: 153,
    max: 172,
    currency: 'EUR',
    fromDate: '10-01',
    toDate: '10-31',
    category: 'green_fee_18',
  });
});

test('temps réel : quand le créneau demandé est complet, nextSlot renvoie le prochain départ libre du jour (zéro appel supplémentaire)', async () => {
  const { availability } = await import('../services/availability.ts');
  const { db } = await import('../db/index.ts');
  await db.run(
    `INSERT INTO golfs (id, name, lat, lon, booking_url) VALUES ('osm-w999000901', 'Test Cabopino Full', 36.49, -4.74, 'https://testfullgm.golfmanager.com/consumer/ebookings') ON CONFLICT (id) DO NOTHING`,
  );
  const slot = (time: string) => ({
    date: `2099-12-07T${time}:00+01:00`,
    slots: 4,
    types: [{ name: 'Green Fee 18H', tags: ['18holes'], price: 68, min: 1, max: 4 }],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    if (String(u).endsWith('/robots.txt')) return new Response('', { status: 404 });
    return new Response(JSON.stringify({ availability: [slot('12:20'), slot('13:00')] }));
  }) as typeof fetch;
  try {
    // 08:30–11:30 complet → prochain départ libre après la plage = 12:20
    const morning = await availability({ ids: ['osm-w999000901'], date: '2099-12-07', from: '08:30', to: '11:30', players: 2 });
    assert.deepEqual(morning['osm-w999000901'], { status: 'full', source: 'golfmanager', count: 0, nextSlot: '12:20' });
    // 14:00–17:00 complet → aucun départ après, mais 12:20 plus tôt dans la journée
    const afternoon = await availability({ ids: ['osm-w999000901'], date: '2099-12-07', from: '14:00', to: '17:00', players: 2 });
    assert.deepEqual(afternoon['osm-w999000901'], { status: 'full', source: 'golfmanager', count: 0, nextSlot: '12:20' });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('fiabilité des prix dans « Réserver » (règles ced6200) : Los Naranjos 9 déc. 08:30, badge « Le moins cher » et traduction des notes', async () => {
  const { bookingChoices, cheaperElsewhere, choiceNote } = await import('../../src/lib/booking.ts');
  const { translatePriceNote } = await import('../../src/lib/priceNote.ts');
  const { fr: FR } = await import('../../src/i18n/fr.ts');
  const { en: EN } = await import('../../src/i18n/en.ts');
  const { es: ES } = await import('../../src/i18n/es.ts');
  const { de: DE } = await import('../../src/i18n/de.ts');
  const { nl: NL } = await import('../../src/i18n/nl.ts');

  const makeT =
    (dict: Record<string, string>): Parameters<typeof choiceNote>[3] =>
    (k, v) =>
      (dict[k] ?? k).replace(/\{(\w+)\}/g, (_, name: string) => String((v as Record<string, string> | undefined)?.[name] ?? ''));

  const losNaranjos = (await curatedSummaries()).find((g) => g.id === 'osm-r3299800');
  assert.ok(losNaranjos, 'Los Naranjos doit exister dans CURATED_GOLFS');

  const dec9 = { date: '2026-12-09', timeFrom: '08:30', timeTo: '11:30', holes: '18' as const, minRating: 0 as const, players: 2, hideUnknown: false };
  const choices = bookingChoices(losNaranjos, dec9);

  // Règle 1 : seul le tarif du club (période 11-16..12-31) couvre le 9 déc. ; greenfee365 et Leading Courses sans période sont indicatifs (observed)
  assert.equal(choices[0]?.kind, 'club');
  assert.equal(choices[0]?.amount, 139);
  assert.equal(choices[0]?.basis, 'date');
  assert.equal(choices[0]?.fromDate, '11-16');
  assert.equal(choices[0]?.toDate, '12-31');

  const gf365 = choices.find((x) => x.name === 'greenfee365');
  const lc = choices.find((x) => x.name === 'Leading Courses');
  assert.equal(gf365?.basis, 'observed');
  assert.equal(lc?.basis, 'observed');

  // Règle 3 : badge « Le moins cher » uniquement entre prix valables pour la date → aucun badge ici, ni « moins cher ailleurs »
  assert.ok(choices.every((x) => x.cheapest === false), 'Aucun badge « Le moins cher » sur Los Naranjos le 9 déc.');
  assert.equal(cheaperElsewhere(losNaranjos, dec9), null);

  // Règle 2 : libellé explicite pour les offres non vérifiées pour ce créneau (FR + EN) sans fuite de l'ancien montant « 136 € l'après-midi »
  const gf365NoteFr = choiceNote(gf365!, 'fr', 'fr-FR', makeT(FR));
  assert.equal(gf365NoteFr, FR['price.unverifiedSlot']);
  assert.ok(!gf365NoteFr.includes('136'));
  const gf365NoteEn = choiceNote(gf365!, 'en', 'en-GB', makeT(EN));
  assert.equal(gf365NoteEn, EN['price.unverifiedSlot']);

  // Règle 3 (cas 2 offres valables pour la date) : si greenfee365 couvre 11-16..12-31 à 129 €, il obtient bien « Le moins cher »
  const withValidPlatform: GolfSummary = {
    ...losNaranjos,
    offers: [
      { platform: 'greenfee365', ref: 'los-naranjos-golf-club', amount: 129, currency: 'EUR', observedFor: '2026-12-09', fromDate: '11-16', toDate: '12-31' },
      ...losNaranjos.offers.filter((o) => o.platform !== 'greenfee365'),
    ],
  };
  const validChoices = bookingChoices(withValidPlatform, dec9);
  assert.equal(validChoices[0]?.name, 'greenfee365');
  assert.equal(validChoices[0]?.basis, 'date');
  assert.equal(validChoices[0]?.cheapest, true);
  assert.equal(validChoices[1]?.kind, 'club');
  assert.equal(validChoices[1]?.cheapest, false);
  // Leading Courses (112 €, observed) reste en 3e position et n'obtient PAS « Le moins cher »
  assert.equal(validChoices[2]?.name, 'Leading Courses');
  assert.equal(validChoices[2]?.basis, 'observed');
  assert.equal(validChoices[2]?.cheapest, false);

  // Règle 3 (égalité exacte entre 2 prix valables pour la date) : pas de badge « Le moins cher » arbitraire
  const tiedPlatform: GolfSummary = {
    ...losNaranjos,
    offers: [{ platform: 'greenfee365', ref: 'los-naranjos-golf-club', amount: 139, currency: 'EUR', observedFor: '2026-12-09', fromDate: '11-16', toDate: '12-31' }],
  };
  assert.ok(bookingChoices(tiedPlatform, dec9).every((x) => x.cheapest === false));

  // Offre explicitement marquée indicative=true par les données : reste observed même si fromDate/toDate couvre la date
  const forcedIndicative: GolfSummary = {
    ...losNaranjos,
    offers: [{ platform: 'greenfee365', ref: 'los-naranjos-golf-club', amount: 119, currency: 'EUR', observedFor: '2026-12-09', fromDate: '11-16', toDate: '12-31', indicative: true }],
  };
  const indChoices = bookingChoices(forcedIndicative, dec9);
  assert.equal(indChoices[0]?.kind, 'club');
  assert.equal(indChoices[1]?.basis, 'observed');
  assert.ok(indChoices.every((x) => x.cheapest === false));

  // Règle 4 : traduction des notes tarifaires dans les 5 langues (FR / EN / ES / DE / NL) et niveau ⚪ « Tarif officiel du club » (jamais « Indicatif »)
  const clubNoteEn = choiceNote(choices[0]!, 'en', 'en-GB', makeT(EN));
  assert.ok(clubNoteEn.includes('Buggy included'), `Attendu "Buggy included" dans "${clubNoteEn}"`);
  assert.ok(!/Buggy inclus/i.test(clubNoteEn));
  assert.ok(clubNoteEn.includes('For your date'), `Attendu "For your date" dans "${clubNoteEn}"`);
  assert.ok(clubNoteEn.includes('Official club rate'), `Attendu "Official club rate" dans "${clubNoteEn}"`);
  assert.ok(!/Indicative/i.test(clubNoteEn), `Ne doit plus afficher "Indicative" sur un tarif officiel valable : "${clubNoteEn}"`);
  const clubNoteFr = choiceNote(choices[0]!, 'fr', 'fr-FR', makeT(FR));
  assert.ok(clubNoteFr.includes('Tarif officiel du club'), `Attendu "Tarif officiel du club" dans "${clubNoteFr}"`);
  assert.ok(!/Indicatif/i.test(clubNoteFr), `Ne doit plus afficher "Indicatif" sur un tarif officiel valable : "${clubNoteFr}"`);

  assert.equal(translatePriceNote('Buggy inclus', 'en'), 'Buggy included');
  assert.equal(translatePriceNote('Buggy inclus', 'es'), 'Buggy incluido');
  assert.equal(translatePriceNote('Buggy inclus', 'de'), 'Buggy inklusive');
  assert.equal(translatePriceNote('Buggy inclus', 'nl'), 'Buggy inbegrepen');
  assert.equal(translatePriceNote('Haute saison', 'en'), 'High season');
  assert.equal(translatePriceNote('Haute saison', 'es'), 'Temporada alta');
  assert.equal(translatePriceNote('Haute saison', 'de'), 'Hauptsaison');
  assert.equal(translatePriceNote('Haute saison', 'nl'), 'Hoogseizoen');
  assert.equal(translatePriceNote('136 € l’après-midi (twilight)', 'en'), '136 € in the afternoon (twilight)');
  assert.equal(translatePriceNote('136 € l’après-midi (twilight)', 'es'), '136 € por la tarde (twilight)');
  assert.equal(translatePriceNote('136 € l’après-midi (twilight)', 'de'), '136 € nachmittags (Twilight)');
  assert.equal(translatePriceNote('136 € l’après-midi (twilight)', 'nl'), '136 € ’s middags (twilight)');
  assert.equal(translatePriceNote('18 trous non garantis', 'en'), '18 holes not guaranteed');
  assert.equal(translatePriceNote('Chariot manuel (électrique : 22 €)', 'en'), 'Pull trolley (electric: 22 €)');
  assert.equal(translatePriceNote('Visiteur international, été', 'en'), 'International visitor, summer');
  assert.equal(translatePriceNote('Membres uniquement', 'en'), 'Members only');
  assert.ok(makeT(ES)('price.unverifiedSlot').includes('orientativo'));
  assert.ok(makeT(DE)('price.unverifiedSlot').includes('Richtpreis'));
  assert.ok(makeT(NL)('price.unverifiedSlot').includes('Indicatieprijs'));

  // Décision Sami (ccc760f) : « NA » dans les 5 langues quand aucun tarif n'est publié par le club + infobulle d'accessibilité
  for (const dict of [FR, EN, ES, DE, NL]) {
    assert.equal(dict['price.onSite'], 'NA');
    assert.ok(dict['price.notPublishedByClub'].length >= 15);
  }
});

test('règle unique liste / fiche / tri Prix / badge (fd074eb) : La Quinta, Los Naranjos, Marbella Club', async () => {
  const { bookingChoices, resolveDisplayPrice } = await import('../../src/lib/booking.ts');
  const { formatShortObservedDate } = await import('../../src/lib/prices.ts');
  const { sortVisibleGolfs } = await import('../../src/lib/ranking.ts');

  const all = await curatedSummaries();
  const laQuinta = all.find((g) => g.id === 'osm-r3301126');
  const losNaranjos = all.find((g) => g.id === 'osm-r3299800');
  const marbellaClub = all.find((g) => g.id === 'osm-w139728266');
  const santaMaria = all.find((g) => g.name.includes('Santa María'));
  assert.ok(laQuinta && losNaranjos && marbellaClub && santaMaria, 'Les 4 clubs Costa del Sol doivent exister dans CURATED_GOLFS');

  const dec11Morning = {
    date: '2026-12-11',
    timeFrom: '08:30',
    timeTo: '11:30',
    holes: '18' as const,
    minRating: 0 as const,
    players: 2,
    hideUnknown: false,
  };
  const dec11Twilight = { ...dec11Morning, timeFrom: '15:00', timeTo: '18:00', twilight: true };
  const dec11Nine = { ...dec11Morning, holes: '9' as const };
  const eur = (a: number) => a;

  // 1. La Quinta : uniquement des offres « dès » de plateforme sans période → règle (2) indicatif gris en liste ET sur la fiche, jamais en prix du créneau
  const lqDisplay = resolveDisplayPrice(laQuinta, dec11Morning, undefined, eur);
  assert.equal(lqDisplay?.kind, 'indicative');
  assert.equal(lqDisplay?.amount, 98);
  assert.equal(lqDisplay?.observedFor, '2026-12-01');
  const lqChoices = bookingChoices(laQuinta, dec11Morning, undefined, eur);
  assert.equal(lqChoices.length, 2);
  assert.ok(lqChoices.every((c) => c.basis === 'observed' && c.cheapest === false));
  assert.equal(lqChoices[0]?.amount, 98);
  assert.equal(lqChoices[0]?.observedFor, '2026-12-01');
  assert.equal(formatShortObservedDate('2026-12-01', 'fr-FR'), '01/12');

  // 2. Marbella Club : uniquement des offres « dès » de plateforme (90 € greenfee365, 128 € Leading Courses) → règle (2) indicatif gris partout, aucun badge
  const mcDisplay = resolveDisplayPrice(marbellaClub, dec11Morning, undefined, eur);
  assert.equal(mcDisplay?.kind, 'indicative');
  assert.equal(mcDisplay?.amount, 90);
  assert.equal(mcDisplay?.observedFor, '2026-12-01');
  const mcChoices = bookingChoices(marbellaClub, dec11Morning, undefined, eur);
  assert.equal(mcChoices.length, 2);
  assert.ok(mcChoices.every((c) => c.basis === 'observed' && c.cheapest === false));
  assert.equal(mcChoices[0]?.amount, 90);

  // 3. Los Naranjos : tarif officiel du club couvrant 11-16..12-31 → règle (1) prix normal (139 € matin, 112 € twilight, 80 € 9 trous)
  const lnMorning = resolveDisplayPrice(losNaranjos, dec11Morning, undefined, eur);
  assert.equal(lnMorning?.kind, 'slot');
  assert.equal(lnMorning?.amount, 139);
  const lnTwilight = resolveDisplayPrice(losNaranjos, dec11Twilight, undefined, eur);
  assert.equal(lnTwilight?.kind, 'slot');
  assert.equal(lnTwilight?.amount, 112);
  const lnNine = resolveDisplayPrice(losNaranjos, dec11Nine, undefined, eur);
  assert.equal(lnNine?.kind, 'slot');
  assert.equal(lnNine?.amount, 80);
  const lnChoices = bookingChoices(losNaranjos, dec11Morning, undefined, eur);
  assert.equal(lnChoices[0]?.kind, 'club');
  assert.equal(lnChoices[0]?.basis, 'date');
  assert.equal(lnChoices[0]?.amount, 139);
  assert.ok(lnChoices.every((c) => c.cheapest === false), 'Aucun badge « Le moins cher » face à des prix plateforme indicatifs');

  // 4. Tri « Prix » : n'utilise QUE la règle (1). Santa Maria (75 € Early bird 08:00-09:00) et Los Naranjos (139 €)
  //    passent STRICTEMENT devant Marbella Club (≈ 90 € indicatif) et La Quinta (≈ 98 € indicatif), même plus proches !
  const pool: GolfSummary[] = [
    { ...marbellaClub, distanceKm: 1.0 },
    { ...laQuinta, distanceKm: 2.0 },
    { ...losNaranjos, distanceKm: 5.0 },
    { ...santaMaria, distanceKm: 12.0 },
  ];
  const byPrice = sortVisibleGolfs(pool, dec11Morning, 'price', undefined, eur);
  assert.deepEqual(
    byPrice.map((g) => g.id),
    [santaMaria.id, losNaranjos.id, marbellaClub.id, laQuinta.id],
    'Le tri Prix classe d’abord les tarifs officiels/temps réel du créneau (75 €, 139 €), jamais les prix « dès » de plateforme devant eux',
  );

  // 5. Règle (3) : club sans aucun prix → null (affiché « Prix sur le site »)
  const noPriceClub: GolfSummary = { ...laQuinta, id: 'test-noprice', prices: [], offers: [], website: 'https://club.example/' };
  assert.equal(resolveDisplayPrice(noPriceClub, dec11Morning, undefined, eur), null);

  // 6. Grilles v24 (Santana, Los Arqueros, Azata) : normal dans la période/plage, gris « tarif du club hors période » sinon
  const santana = all.find((g) => g.id === 'osm-w171834521');
  const losArqueros = all.find((g) => g.id === 'osm-w1586170252');
  const azata = all.find((g) => g.id === 'osm-w1155438104');
  assert.ok(santana && losArqueros && azata, 'Santana, Los Arqueros et Azata doivent exister dans CURATED_GOLFS');
  const santanaClubMorning = bookingChoices(santana, dec11Morning, undefined, eur).find((c) => c.kind === 'club');
  assert.equal(santanaClubMorning?.amount, 95);
  assert.equal(santanaClubMorning?.basis, 'date');
  assert.equal(santanaClubMorning?.clubOutOfPeriod, false);
  const losArquerosClub = bookingChoices(losArqueros, dec11Morning, undefined, eur).find((c) => c.kind === 'club');
  assert.equal(losArquerosClub?.amount, 90);
  assert.equal(losArquerosClub?.basis, 'date');
  const azataMorning = bookingChoices(azata, dec11Morning, undefined, eur).find((c) => c.kind === 'club');
  assert.equal(azataMorning?.amount, 84);
  assert.equal(azataMorning?.basis, 'date');
  // Hors plage horaire (Azata 18:30–20:00, créneaux publiés 08:00–13:50 et 14:00–18:00) → toujours affiché en gris « tarif du club hors période »
  const azataLate = bookingChoices(azata, { ...dec11Morning, timeFrom: '18:30', timeTo: '20:00' }, undefined, eur).find((c) => c.kind === 'club');
  assert.equal(azataLate?.amount, 84);
  assert.equal(azataLate?.basis, 'observed');
  assert.equal(azataLate?.clubOutOfPeriod, true);
  assert.equal(azataLate?.cheapest, false);
  // Hors période datée (Santana 21 mai, carottage, même avec option chariot sans date) → toujours affiché en gris « tarif du club hors période »
  assert.equal(isOutsideDatedPrices(santana.prices, new Date('2026-05-21T12:00:00')), true);
  const santanaMay21 = bookingChoices(santana, { ...dec11Morning, date: '2026-05-21' }, undefined, eur).find((c) => c.kind === 'club');
  assert.ok(santanaMay21 && santanaMay21.amount != null && santanaMay21.amount > 0);
  assert.equal(santanaMay21?.basis, 'observed');
  assert.equal(santanaMay21?.clubOutOfPeriod, true);
  assert.equal(santanaMay21?.cheapest, false);

  // Dédoublonnage club_online : sur Santana & Los Arqueros, une seule ligne « Site du club » quand la grille officielle couvre la date
  assert.equal(bookingChoices(santana, dec11Morning, undefined, eur).filter((c) => c.kind !== 'platform').length, 1);
  assert.equal(bookingChoices(losArqueros, dec11Morning, undefined, eur).filter((c) => c.kind !== 'platform').length, 1);

  // Traductions enrichies v24 (Santana / Los Arqueros)
  const { translatePriceNote } = await import('../../src/lib/priceNote.ts');
  assert.equal(
    translatePriceNote('Été et Noël — toute la journée, sans buggy (buggy partagé 30 €)', 'en'),
    'Summer & Christmas — all day, without buggy (shared buggy 30 €)',
  );
  assert.equal(
    translatePriceNote('Saison moyenne — sans buggy (jusqu’à -20 % en ligne)', 'en'),
    'Mid season — without buggy (up to -20 % online)',
  );
});

test('connecteur Golfmanager PRIX-FIABLES : exclusion onlyMembers/onlyPackage/0 €, cache 15 min, délai > 3 s, devise club, espacement hôte et libellé HH:MM', async () => {
  const { availability, AVAILABILITY_CACHE_TTL_MS, GOLFMANAGER_TIMEOUT_MS } = await import('../services/availability.ts');
  const { choiceNote } = await import('../../src/lib/booking.ts');
  const { fr: FR } = await import('../../src/i18n/fr.ts');
  const { en: EN } = await import('../../src/i18n/en.ts');
  const { db } = await import('../db/index.ts');

  assert.equal(AVAILABILITY_CACHE_TTL_MS, 15 * 60_000);
  assert.equal(GOLFMANAGER_TIMEOUT_MS, 3000);

  await db.run(
    `INSERT INTO world_golfs (id, name, lat, lon, country, booking_url, prices) VALUES
     ('osm-w999100001', 'UK GM Club', 51.3, -0.4, 'GB', 'https://ukgmtest.golfmanager.com/consumer/ebookings#rt=1', '[]'),
     ('osm-w999100002', 'UK GM Course 2', 51.3, -0.4, 'GB', 'https://ukgmtest.golfmanager.com/consumer/ebookings#rt=2', '[]'),
     ('osm-w999100003', 'Slow GM Club', 36.5, -4.8, 'ES', 'https://slowgmtest.golfmanager.com/consumer/ebookings', '[]')
     ON CONFLICT (id) DO NOTHING`,
  );

  let gmHits = 0;
  const hitTimes: number[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL, init?: RequestInit) => {
    const s = String(u);
    if (s.endsWith('/robots.txt')) return new Response('', { status: 404 });
    if (s.includes('slowgmtest.golfmanager.com')) {
      return await new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Timeout', 'TimeoutError')));
      });
    }
    gmHits += 1;
    hitTimes.push(Date.now());
    const slot = {
      date: '2099-05-10T09:00:00+01:00',
      slots: 4,
      types: [
        { name: 'Member Rate 18H', price: 0, onlyMembers: true, min: 1, max: 4 },
        { name: 'Member Paid 18H', price: 25, onlyMembers: true, min: 1, max: 4 },
        { name: 'Hotel Package 18H', price: 40, onlyPackage: true, min: 1, max: 4 },
        { name: 'Zero Glitch 18H', price: 0, min: 1, max: 4 },
        { name: 'Visitor 18 Holes', price: 65, min: 1, max: 4 },
      ],
    };
    return new Response(JSON.stringify({ availability: [slot] }));
  }) as typeof fetch;

  try {
    // 1. Deux parcours sur le même hôte : espacés (hostGapMs), devise native GBP, onlyMembers/onlyPackage/0 € exclus
    const res1 = await availability({
      ids: ['osm-w999100001', 'osm-w999100002'],
      date: '2099-05-10',
      from: '08:00',
      to: '12:00',
      players: 2,
      hostGapMs: 60,
    });
    const c1 = res1['osm-w999100001'];
    assert.equal(c1.status, 'available');
    if (c1.status === 'available') {
      assert.equal(c1.minPrice, 65, 'onlyMembers (0/25), onlyPackage (40) et 0 € doivent être strictement exclus');
      assert.equal(c1.currency, 'GBP', 'Devise native du club (GB → GBP), jamais EUR');
      assert.ok(c1.checkedAt);
    }
    assert.equal(gmHits, 2);
    assert.ok(hitTimes[1] - hitTimes[0] >= 45, `Appels sur même hôte doivent être espacés (${hitTimes[1] - hitTimes[0]} ms)`);

    // 2. Cache 15 min : second appel → 0 requête réseau supplémentaire et même checkedAt
    const res2 = await availability({
      ids: ['osm-w999100001'],
      date: '2099-05-10',
      from: '08:00',
      to: '12:00',
      players: 2,
      hostGapMs: 60,
    });
    assert.equal(gmHits, 2, 'Le cache 15 min doit absorber le second appel');
    if (c1.status === 'available' && res2['osm-w999100001'].status === 'available') {
      assert.equal(res2['osm-w999100001'].checkedAt, c1.checkedAt);
    }

    // 3. Délai dépassé (> timeout) : repli silencieux vers unknown sans bloquer
    const slow = await availability({
      ids: ['osm-w999100003'],
      date: '2099-05-10',
      from: '08:00',
      to: '12:00',
      players: 2,
      timeoutMs: 60,
      hostGapMs: 0,
    });
    assert.deepEqual(slow['osm-w999100003'], { status: 'unknown', source: null });

    // 4. Libellé « vérifié à HH:MM sur le site du club » en FR et EN
    const makeT =
      (dict: Record<string, string>): Parameters<typeof choiceNote>[3] =>
      (k, v) =>
        (dict[k] ?? k).replace(/\{(\w+)\}/g, (_, name: string) => String((v as Record<string, string> | undefined)?.[name] ?? ''));
    const liveFr = choiceNote(
      { amount: 72, live: true, checkedAt: '2026-12-11T08:42:00.000Z', kind: 'club', verified: false, note: null, observedFor: null },
      'fr',
      'fr-FR',
      makeT(FR),
    );
    assert.match(liveFr, /^vérifié à \d{2}:\d{2} sur le site du club$/);
    const liveEn = choiceNote(
      { amount: 72, live: true, checkedAt: '2026-12-11T08:42:00.000Z', kind: 'club', verified: false, note: null, observedFor: null },
      'en',
      'en-GB',
      makeT(EN),
    );
    assert.match(liveEn, /^verified at \d{2}:\d{2} on club site$/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
