import assert from 'node:assert/strict';
import { test } from 'node:test';
import { engineOf, zoneOf } from '../services/coverage.ts';
import { CURATED_GOLFS } from '../db/curatedData.ts';

test('couverture : chaque golf relevé tombe dans une région suivie', () => {
  const missing = CURATED_GOLFS.filter((g) => !zoneOf(g.lat, g.lon)).map((g) => g.name);
  assert.deepEqual(missing, []);
});

test('couverture : moteurs de réservation reconnus', () => {
  assert.equal(engineOf('https://cabopino.golfmanager.com/consumer/ebookings'), 'golfmanager');
  assert.equal(engineOf('https://open.teeone.golf/es/arqueros/disponibilidad?rec=54'), 'teeone');
  assert.equal(engineOf('https://evil.golfmanager.com.example.org/'), 'website');
  assert.equal(engineOf('https://eu.golfmanager.com/quintadolago/consumer/book'), 'golfmanager_eu');
  assert.equal(engineOf('https://open.imaster.golf/es/alcaidesa'), 'imaster');
  assert.equal(engineOf('https://book.pestanagolf.com/golf'), 'club_engine');
  assert.equal(engineOf('https://desert-hills-golf-course.book.teeitup.golf/'), 'teeitup');
  assert.equal(engineOf('https://moorpark.intelligentgolf.co.uk/visitorbooking/'), 'intelligentgolf');
  assert.equal(engineOf('https://warkworth.hub.clubv1.com/visitors/booking'), 'clubv1');
  assert.equal(engineOf('https://www.pccaddie.net/clubs/0498892/app.php?cat=tt_timetable_course'), 'pccaddie');
  assert.equal(engineOf('https://golfmustangcreek.teesnap.net/'), 'teesnap');
  assert.equal(engineOf('https://apimanager-cc11.clubcaddie.com/webapi/view/cbfdabab'), 'clubcaddie');
  assert.equal(engineOf('https://maroondah.miclub.com.au/cms/public-bookings/'), 'miclub');
  assert.equal(engineOf('https://app.membersports.com/tee-times/3707/4774/0/0/0'), 'membersports');
  assert.equal(engineOf('https://fox.tenfore.golf/carsonvalley/'), 'tenfore');
  assert.equal(engineOf('https://book.sweetspot.io/clubs/alvarado'), 'sweetspot');
  assert.equal(engineOf('https://legolfparc.reservations-golf.fr/'), 'netgolf');
  assert.equal(engineOf('https://app.prima.golf/club/test'), 'primagolf');
  assert.equal(engineOf('https://rosenhof4u.cio.golf/'), 'ciogolf');
  assert.equal(engineOf('https://www.tee-on.com/PubGolf/servlet/com.teeon.teesheet.servlets.all.Home'), 'teeon');
  assert.equal(engineOf('https://www.teetime.cz/en/courses/albatross'), 'teetime_cz');
  assert.equal(engineOf('https://www.deemples.com/course/klgcc'), 'deemples');
  assert.equal(engineOf('https://bookings.clubmaster.co.za/fancourt'), 'clubmaster');
  assert.equal(engineOf('https://www.teeoff.co.za/club/peARL'), 'clubmaster');
  assert.equal(engineOf('https://book.golflan.com/delhi-golf-club'), 'golflan');
  assert.equal(engineOf('https://www.smartscore.kr/club/123'), 'smartscore');
  assert.equal(engineOf('https://www.golfisto.pl/club/sand-valley'), 'golfisto');
  assert.equal(engineOf('https://evilteetime.cz/club'), 'website');
  assert.equal(engineOf('https://www.golfgeneve.ch/'), 'website');
  assert.equal(engineOf(null), 'none');
});

test('couverture : rapport calculé sur la base (fiches relevées importées)', async () => {
  process.env.AUTH_SECRET ??= 'secret-de-test-uniquement-0123456789';
  const { createApp } = await import('../app.ts');
  const { importCurated } = await import('../db/curated.ts');
  const { coverageReport } = await import('../services/coverage.ts');
  createApp();
  await importCurated();
  const r = await coverageReport();
  assert.equal(r.totals.golfs, CURATED_GOLFS.length);
  assert.equal(r.regions.find((x) => !x.country), undefined);
  assert.ok(r.totals.live >= 1);
  assert.ok(r.totals.withPrice <= r.totals.golfs);
  // Entonnoir : connus ≥ joignables ≥ avec infos de réservation ≥ avec tarif
  assert.ok(r.contactable >= r.totals.golfs);
  assert.ok(r.regions.every((x) => (x.osmGolfs ?? 0) >= x.contactable && x.contactable >= x.golfs));
  assert.ok(r.regions.every((x) => typeof x.osmGolfs === 'number' && x.osmGolfs >= x.golfs));
  const tracked = r.regions.filter((x) => x.country);
  for (let i = 1; i < tracked.length; i++) {
    assert.ok((tracked[i - 1].osmGolfs ?? 0) >= (tracked[i].osmGolfs ?? 0));
  }
  // KPI hebdomadaire « prix fiables » (🟢 en direct + ⚪ tarif officiel du club) par zone emboîtée + persistance hebdo
  const { assertPriceReliabilityInvariants, isoWeekStartUtc } = await import('../lib/priceReliability.ts');
  assert.ok(r.priceReliability, 'priceReliability doit être inclus dans coverageReport');
  assert.deepEqual(
    r.priceReliability.byZone.map((z) => z.id),
    ['marbella', 'costa-del-sol', 'espagne', 'monde'],
  );
  assertPriceReliabilityInvariants(r.priceReliability.byZone);
  const mb = r.priceReliability.byZone.find((z) => z.id === 'marbella')!;
  assert.ok(mb.liveGolfmanager >= 5, `Attendu ≥ 5 clubs Golfmanager à Marbella, reçu ${mb.liveGolfmanager}`);
  assert.ok(mb.official >= 1, 'Attendu des grilles officielles valables à Marbella');
  assert.equal(r.priceReliability.currentWeek, isoWeekStartUtc());
  assert.ok(
    r.priceReliability.weeklyHistory.some((h) => h.weekStart === r.priceReliability.currentWeek && h.zone === 'marbella'),
    'La semaine en cours doit être persistée dans weeklyHistory',
  );

  // Onglet Évolution : photo horodatée réelle enregistrée dans funnel_snapshots (zéro historique inventé avant)
  const { FUNNEL_ALL_REGION, getFunnelHistory } = await import('../lib/funnelHistory.ts');
  const histAll = await getFunnelHistory({ days: 1, region: FUNNEL_ALL_REGION });
  assert.equal(histAll.points.length, 1, 'Une seule photo réelle enregistrée, aucun point inventé avant');
  assert.equal(histAll.points[0].knownGolfs, Math.max(r.world.golfs, r.contactable, r.totals.golfs));
  assert.equal(histAll.points[0].bookableOrPriced, r.totals.golfs);
  assert.equal(histAll.points[0].live, r.totals.live);
  assert.ok(histAll.points[0].reliablePct != null);
  assert.ok(histAll.regions.includes('Costa del Sol / Andalousie'));
  const histCds = await getFunnelHistory({ days: 30, region: 'Costa del Sol / Andalousie' });
  assert.equal(histCds.points.length, 1);
  assert.ok(histCds.points[0].bookableOrPriced >= 20);
});

test('zones pays entiers : Japon, Afrique du Sud, Corée… suivis, et un rectangle ne déborde pas sur le pays voisin', async () => {
  const { zoneOf } = await import('../services/coverage.ts');
  assert.equal(zoneOf(35.68, 139.69, 'JP')?.name, 'Japon');
  assert.equal(zoneOf(-33.92, 18.42, 'ZA')?.name, 'Afrique du Sud');
  assert.equal(zoneOf(37.56, 126.97, 'KR')?.name, 'Corée du Sud');
  // Golf allemand près de Sarrebruck, dans le rectangle « France » : compté pour l'Allemagne
  assert.equal(zoneOf(49.23, 6.99, 'DE')?.name, 'Allemagne');
  // Zone transfrontalière : un golf d'Annecy (FR) reste dans « Genève / Léman / Annecy »
  assert.equal(zoneOf(45.9, 6.13, 'FR')?.name, 'Genève / Léman / Annecy');
});
