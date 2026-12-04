import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../db/index.ts';
import { hasWorldGolfs, importWorldBatch, searchGolfsByName, worldGolfById, worldSummary } from '../db/worldGolfs.ts';
import { coverageReport } from '../services/coverage.ts';
import { getGolf, searchGolfs } from '../services/golfs.ts';

test('répertoire mondial (world_golfs) : import idempotent, recherche instantanée sans Overpass, fusion fiches vérifiées et tableau par pays', async () => {
  await db.ready();

  // Import d'échantillons multi-pays (Japon, Afrique du Sud, Allemagne, Corée du Sud)
  const sample = [
    {
      id: 'osm-w90000001',
      name: 'Kasumigaseki Country Club',
      lat: 35.9102,
      lon: 139.4021,
      country: 'JP',
      holes: 36,
      par: 72,
      phone: '+81 49-231-2181',
      email: null,
      website: 'https://www.kasumigasekicc.or.jp/',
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

  // Lecture directe par ID sans Overpass
  const single = await worldGolfById('osm-w90000001');
  assert.equal(single?.name, 'Kasumigaseki Country Club');
  assert.equal(single?.osmUrl, 'https://www.openstreetmap.org/way/90000001');

  // Recherche géographique autour de Tokyo : aucun appel réseau Overpass requis
  const realFetch = globalThis.fetch;
  let overpassCalled = false;
  globalThis.fetch = (async (u: string | URL) => {
    if (String(u).includes('overpass')) overpassCalled = true;
    throw new Error('offline in test');
  }) as typeof fetch;
  try {
    const res = await searchGolfs(35.91, 139.4, 25);
    assert.equal(overpassCalled, false, 'searchGolfs ne doit pas appeler Overpass quand world_golfs est chargé');
    assert.ok(res.golfs.some((g) => g.id === 'osm-w90000001' && g.name === 'Kasumigaseki Country Club'));
    const detail = await getGolf('osm-w90000002');
    assert.equal(detail?.name, 'Leopard Creek Country Club');
    assert.equal(overpassCalled, false, 'getGolf ne doit pas appeler Overpass pour un parcours présent dans world_golfs');
  } finally {
    globalThis.fetch = realFetch;
  }

  // Autocomplétion mondiale par nom
  const hits = await searchGolfsByName('kasumigaseki', 'fr', 5);
  assert.ok(hits.some((h) => h.label === 'Kasumigaseki Country Club' && h.kind === 'golf_course'));

  // Rapport de couverture par pays
  const rep = await coverageReport();
  assert.ok(rep.world.golfs >= 3);
  const jp = rep.countries.find((c) => c.country === 'JP');
  const za = rep.countries.find((c) => c.country === 'ZA');
  assert.ok(jp && jp.worldGolfs >= 1);
  assert.ok(za && za.worldGolfs >= 1);

  // Nettoyage pour ne pas polluer d'éventuels tests suivants dans le même processus
  await db.run("DELETE FROM world_golfs WHERE id IN ('osm-w90000001', 'osm-w90000002', 'osm-w90000003')");
});
