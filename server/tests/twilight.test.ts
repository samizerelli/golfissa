import assert from 'node:assert/strict';
import test from 'node:test';
import { sunriseMinutes, sunsetMinutes, twilightSlotMin } from '../../shared/sun.js';

test('twilight : calcule la plage horaire selon le coucher du soleil (lieu et saison)', () => {
  const marbella = { lat: 36.51, lon: -4.88 };
  const geneva = { lat: 46.2044, lon: 6.1432 };

  // Marbella en hiver (CET +60 min) : coucher ~18:04 → plage 15:00–18:00
  const ssMarbellaWinter = sunsetMinutes('2026-12-10', marbella.lat, marbella.lon, 60);
  assert.ok(ssMarbellaWinter != null && ssMarbellaWinter >= 17 * 60 + 55 && ssMarbellaWinter <= 18 * 60 + 15);
  assert.deepEqual(twilightSlotMin('2026-12-10', marbella, 60), { from: 15 * 60, to: 18 * 60 });

  // Marbella en été (CEST +120 min) : coucher ~21:38 → plafonné à 21:00 → 18:00–21:00
  const ssMarbellaSummer = sunsetMinutes('2026-07-15', marbella.lat, marbella.lon, 120);
  assert.ok(ssMarbellaSummer != null && ssMarbellaSummer >= 21 * 60 + 25 && ssMarbellaSummer <= 21 * 60 + 50);
  assert.deepEqual(twilightSlotMin('2026-07-15', marbella, 120), { from: 18 * 60, to: 21 * 60 });

  // Genève en hiver (CET +60 min) : coucher ~16:48 → plage 14:00–17:00 (plus tôt qu'à Marbella)
  const srGenevaWinter = sunriseMinutes('2026-12-10', geneva.lat, geneva.lon, 60);
  const ssGenevaWinter = sunsetMinutes('2026-12-10', geneva.lat, geneva.lon, 60);
  assert.ok(srGenevaWinter != null && srGenevaWinter >= 8 * 60 && srGenevaWinter <= 8 * 60 + 20);
  assert.ok(ssGenevaWinter != null && ssGenevaWinter >= 16 * 60 + 40 && ssGenevaWinter <= 17 * 60);
  assert.deepEqual(twilightSlotMin('2026-12-10', geneva, 60), { from: 14 * 60, to: 17 * 60 });

  // Sans coordonnées : repli standard 15:00–18:00
  assert.deepEqual(twilightSlotMin('2026-12-10', null), { from: 15 * 60, to: 18 * 60 });
});
