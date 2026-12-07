import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../db/index.ts';
import { hasWorldGolfs, importWorldBatch, pruneWorldGolfs, pruneWorldGolfsDetailed, searchGolfsByName, worldGolfById, worldSummary } from '../db/worldGolfs.ts';
import { availability } from '../services/availability.ts';
import { coverageReport } from '../services/coverage.ts';
import { getGolf, searchGolfs } from '../services/golfs.ts';

test('répertoire mondial (world_golfs) : import idempotent, recherche instantanée sans Overpass, fusion fiches vérifiées et tableau par pays', async () => {
  await db.ready();

  // Import d'échantillons multi-pays (Japon, Afrique du Sud, Allemagne avec moteur temps réel + tarif officiel)
  const sample = [
    {
      id: 'osm-w90000001',
      name: 'Kasumigaseki Country Club',
      localName: '霞ヶ関カンツリー倶楽部',
      lat: 35.9102,
      lon: 139.4021,
      country: 'JP',
      holes: 36,
      par: 72,
      phone: '+81 49-231-2181',
      email: null,
      website: 'https://www.kasumigasekicc.or.jp/',
      bookingUrl: null,
      pricingUrl: 'https://www.kasumigasekicc.or.jp/rates',
      priceUpdatedAt: '2026-12-04',
      prices: [{ category: 'green_fee_18' as const, season: 'all' as const, dayType: 'all' as const, amount: 180, currency: 'EUR' as const, note: '18 trous' }],
      address: 'Kawagoe, Saitama',
      openingHours: null,
      photo: null,
    },
    {
      id: 'osm-w90000002',
      name: 'Leopard Creek Country Club',
      lat: -25.4478,
      lon: 31.5453,
      country: 'ZA',
      holes: 18,
      par: 72,
      phone: null,
      email: null,
      website: 'https://www.leopardcreek.co.za/',
      bookingUrl: null,
      pricingUrl: null,
      priceUpdatedAt: null,
      prices: [],
      address: 'Malelane',
      openingHours: null,
      photo: null,
    },
    {
      id: 'osm-w90000003',
      name: 'Golf Club St. Leon-Rot',
      lat: 49.2615,
      lon: 8.6345,
      country: 'DE',
      holes: 36,
      par: 72,
      phone: null,
      email: null,
      website: 'https://www.gc-slr.de/',
      bookingUrl: 'https://stleonrot-test.book.teeitup.com/',
      pricingUrl: null,
      priceUpdatedAt: null,
      prices: [],
      address: 'St. Leon-Rot',
      openingHours: null,
      photo: null,
    },
  ];

  // Double import = idempotent
  assert.equal(await importWorldBatch(sample), 3);
  assert.equal(await importWorldBatch(sample), 3);
  assert.equal(await hasWorldGolfs(), true);

  const summary = await worldSummary();
  assert.ok(summary.golfs >= 3);
  assert.ok(summary.countries >= 3);

  // Lecture directe par ID sans Overpass (inclut bookingUrl et prices enrichis)
  const single = await worldGolfById('osm-w90000001');
  assert.equal(single?.name, 'Kasumigaseki Country Club');
  assert.equal(single?.osmUrl, 'https://www.openstreetmap.org/way/90000001');
  assert.equal(single?.prices?.[0]?.amount, 180);

  // Recherche géographique autour de Tokyo : aucun appel réseau Overpass requis + prix world_golfs restitué
  const realFetch = globalThis.fetch;
  let overpassCalled = false;
  globalThis.fetch = (async (u: string | URL) => {
    const s = String(u);
    if (s.includes('overpass')) overpassCalled = true;
    if (s.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
    if (s.endsWith('/facilities')) {
      return new Response(JSON.stringify([{ id: 77711, name: 'St Leon', timeZone: 'Europe/Berlin', currency: 'EUR', isSimulator: false }]));
    }
    if (s.includes('/v2/tee-times')) {
      return new Response(
        JSON.stringify([
          {
            teetimes: [
              {
                teetime: '2099-07-10T08:00:00.000Z',
                minPlayers: 1,
                maxPlayers: 4,
                rates: [{ name: '18 Holes', holes: 18, allowedPlayers: [1, 2, 3, 4], greenFeeWalking: 9500 }],
              },
            ],
          },
        ]),
      );
    }
    throw new Error('offline in test');
  }) as typeof fetch;
  try {
    const res = await searchGolfs(35.91, 139.4, 25);
    assert.equal(overpassCalled, false, 'searchGolfs ne doit pas appeler Overpass quand world_golfs est chargé');
    const kasumi = res.golfs.find((g) => g.id === 'osm-w90000001');
    assert.equal(kasumi?.name, 'Kasumigaseki Country Club');
    assert.equal(kasumi?.prices[0]?.amount, 180);

    const detail = await getGolf('osm-w90000002');
    assert.equal(detail?.name, 'Leopard Creek Country Club');
    assert.equal(overpassCalled, false, 'getGolf ne doit pas appeler Overpass pour un parcours présent dans world_golfs');

    // Temps réel branché directement depuis world_golfs.booking_url !
    const avail = await availability({ ids: ['osm-w90000003'], date: '2099-07-10', from: '08:00', to: '12:00', players: 2, holes: 18 });
    assert.equal(avail['osm-w90000003'].status, 'available');
    assert.equal((avail['osm-w90000003'] as { minPrice: number }).minPrice, 95);
  } finally {
    globalThis.fetch = realFetch;
  }

  // Autocomplétion mondiale par nom (latin + local_name japonais dès 2 caractères CJK)
  const hits = await searchGolfsByName('kasumigaseki', 'fr', 5);
  assert.ok(hits.some((h) => h.label === 'Kasumigaseki Country Club' && h.kind === 'golf_course'));
  const jpHits = await searchGolfsByName('霞ヶ', 'fr', 5);
  assert.ok(jpHits.some((h) => h.label === 'Kasumigaseki Country Club' && h.sublabel.includes('霞ヶ関カンツリー倶楽部')));
  assert.deepEqual(await searchGolfsByName('ka', 'fr', 5), []);

  // Garde-fou pruneWorldGolfs : ne supprime rien si le jeu passé fait < 20 000 fiches et renvoie la raison
  assert.equal(await pruneWorldGolfs(sample), 0);
  const pr = await pruneWorldGolfsDetailed(sample);
  assert.equal(pr.removed, 0);
  assert.ok(pr.inDb >= 3);
  assert.match(pr.skipped ?? '', /incomplet/);
  assert.ok(await worldGolfById('osm-w90000001'));

  // Rapport de couverture par pays (inclut les golfs enrichis de world_golfs : prix + live)
  const rep = await coverageReport();
  assert.ok(rep.world.golfs >= 3);
  const jp = rep.countries.find((c) => c.country === 'JP');
  const de = rep.countries.find((c) => c.country === 'DE');
  const za = rep.countries.find((c) => c.country === 'ZA');
  assert.ok(jp && jp.worldGolfs >= 1 && jp.withPrice >= 1);
  assert.ok(de && de.worldGolfs >= 1 && de.live >= 1 && de.withPrice >= 1);
  assert.ok(za && za.worldGolfs >= 1);

  // Nettoyage pour ne pas polluer d'éventuels tests suivants dans le même processus
  await db.run("DELETE FROM world_golfs WHERE id IN ('osm-w90000001', 'osm-w90000002', 'osm-w90000003')");
});

test('dédoublonnage fiche vérifiée (curated-*) vs contour OSM distant de 1,5–5 km (ex. Golf Club de Genève)', async () => {
  await db.ready();
  const { importCurated } = await import('../db/curated.ts');
  await importCurated();
  await importWorldBatch([
    {
      id: 'osm-w46121768',
      name: 'Golf Club de Genève',
      lat: 46.22366,
      lon: 6.1946,
      country: 'CH',
      holes: null,
      par: null,
      phone: '+41 22 707 48 00',
      email: 'secretariat@golfgeneve.ch',
      website: 'https://www.golfgeneve.ch/',
      bookingUrl: null,
      pricingUrl: 'https://golfgeneve.ch/fr/conditions-d-acces',
      priceUpdatedAt: '2026-12-04',
      prices: [{ category: 'green_fee_18', season: 'all', dayType: 'all', amount: 280, currency: 'CHF', note: 'Green-fee' }],
      address: '70 Route de La-Capite, 1253 Vandoeuvres',
      openingHours: null,
      photo: null,
    },
  ]);
  const res = await searchGolfs(46.2044, 6.1432, 25);
  const geneve = res.golfs.filter((g) => /gen[eè]ve/i.test(g.name));
  assert.equal(geneve.length, 1);
  assert.equal(geneve[0].id, 'curated-golf-club-geneve');
  assert.equal(geneve[0].email, 'secretariat@golfgeneve.ch');
  await db.run("DELETE FROM world_golfs WHERE id = 'osm-w46121768'");
});
