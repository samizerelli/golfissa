import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rateHoles } from '../services/availability.ts';

test('disponibilités : nombre de trous lu dans le nom du tarif (El Higueral, Alhaurín…)', () => {
  assert.equal(rateHoles('GF 9H ONLINE'), 9);
  assert.equal(rateHoles('GF 18H ONLINE'), 18);
  assert.equal(rateHoles('Green fee 9 hoyos'), 9);
  assert.equal(rateHoles('18 holes twilight'), 18);
  assert.equal(rateHoles('Greenfee + Buggy 26'), null);
  assert.equal(rateHoles('2 Greenfee + Buggy 26'), null);
  assert.equal(rateHoles('Asia 3 Course Pass'), null);
  assert.equal(rateHoles(undefined), null);
});
