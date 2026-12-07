import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../db/index.ts';
import { config } from '../config.ts';
import { goraAvailability, matchCourses, tokyoToWgs, wgsToTokyo } from '../services/gora.ts';

test('GORA : conversion Tokyo Datum ↔ WGS84 (≈ 400 m de décalage à Tokyo, aller-retour exact au mètre près)', () => {
  const t = wgsToTokyo(35.68, 139.69);
  assert.ok(Math.abs(t.lat - 35.68) > 0.002 && Math.abs(t.lon - 139.69) > 0.002, 'décalage attendu');
  const back = tokyoToWgs(t.lat, t.lon);
  assert.ok(Math.abs(back.lat - 35.68) < 0.00002 && Math.abs(back.lon - 139.69) < 0.00002);
});

test('GORA : rapprochement au plus proche voisin mutuel à moins de 1,5 km', () => {
  const golfs = [
    { id: 'a', lat: 35.0, lon: 139.0 },
    { id: 'b', lat: 35.005, lon: 139.0 }, // 550 m de a : le parcours GORA ne peut aller qu'à l'un des deux
    { id: 'c', lat: 36.0, lon: 139.0 }, // aucun parcours GORA proche
  ];
  const courses = [{ goraId: 1, name: 'A', lat: 35.0004, lon: 139.0 }];
  const m = matchCourses(golfs, courses);
  assert.equal(m.get('a'), 1);
  assert.equal(m.has('b'), false);
  assert.equal(m.has('c'), false);
});

test('GORA : prix du jour, lien de réservation GORA, plans compétition / leçon / liste d’attente exclus', async () => {
  await db.ready();
  const prevId = config.rakutenAppId;
  (config as { rakutenAppId: string | null }).rakutenAppId = 'test-app';
  const realFetch = globalThis.fetch;
  const t = wgsToTokyo(35.7, 139.3);
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input);
    assert.ok(url.includes('applicationId=test-app'));
    const body = url.includes('GoraGolfCourseSearch')
      ? { pageCount: 1, Items: [{ golfCourseId: 777, golfCourseName: 'テストCC', latitude: t.lat, longitude: t.lon }] }
      : {
          Items: [
            {
              golfCourseId: 777,
              planInfo: [
                { price: 9800, round: 1, playerNumMin: 2, playerNumMax: 4, startTimeZone: '7時台', callInfo: { playDate: '2027-01-10', stockStatus: 1, stockCount: 3, reservePageUrlPC: 'https://gora.golf.rakuten.co.jp/rsv/777' } },
                { price: 5000, round: 1, playerNumMin: 2, playerNumMax: 4, planOpenCompe: 1, startTimeZone: '8時台', callInfo: { playDate: '2027-01-10', stockStatus: 1, stockCount: 9 } },
                { price: 6000, round: 1, playerNumMin: 2, playerNumMax: 4, startTimeZone: '9時台', callInfo: { playDate: '2027-01-10', stockStatus: 6, stockCount: 1 } },
                { price: 4000, round: 0.5, playerNumMin: 1, playerNumMax: 4, startTimeZone: '10時台', callInfo: { playDate: '2027-01-10', stockStatus: 1, stockCount: 2 } },
              ],
            },
          ],
        };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const out = await goraAvailability([{ id: 'osm-test-jp', lat: 35.7, lon: 139.3 }], { date: '2027-01-10', from: '06:00', to: '17:00', players: 2, holes: 18 });
    const a = out['osm-test-jp'];
    assert.equal(a?.status, 'available');
    if (a?.status !== 'available') return;
    assert.equal(a.source, 'gora');
    assert.equal(a.minPrice, 9800);
    assert.equal(a.currency, 'JPY');
    assert.equal(a.first, '07:00');
    assert.equal(a.firstApprox, true);
    assert.equal(a.bookUrl, 'https://gora.golf.rakuten.co.jp/rsv/777');
  } finally {
    globalThis.fetch = realFetch;
    (config as { rakutenAppId: string | null }).rakutenAppId = prevId;
  }
});

