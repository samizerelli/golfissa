import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeDimReasons, resolveRatingAttribution } from '../../shared/golfDisplay.ts';

test('rating attribution : n’attribue jamais les avis Google ou externes à GolFissa', () => {
  // Cas réel signalé par Sami : 273 avis Google (rating.source = 'Google')
  assert.deepEqual(resolveRatingAttribution({ average: 4.5, count: 273, source: 'Google' }), {
    kind: 'externalCount',
    count: 273,
    source: 'Google',
  });
  // Note web sans nombre d'avis (ex. Leading Courses)
  assert.deepEqual(resolveRatingAttribution({ average: 4.1, count: 0, source: 'Leading Courses' }), {
    kind: 'externalOnly',
    source: 'Leading Courses',
  });
  // Vrais avis GolFissa (pas de source externe)
  assert.deepEqual(resolveRatingAttribution({ average: 4.8, count: 12 }), {
    kind: 'golfissa',
    count: 12,
  });
  assert.deepEqual(resolveRatingAttribution({ average: 4.8, count: 3, source: 'GolFissa' }), {
    kind: 'golfissa',
    count: 3,
  });
});

test('section grisée « Autres parcours » : explique toujours la raison exacte (ex. Escuela de golf Elche)', () => {
  // Cas réel signalé par Sami : Escuela de golf Elche (holes = null, filtre 18 trous, sans tarif publié)
  const elche = computeDimReasons({
    status: 'noPrice',
    holesFilter: '18',
    minRating: 0,
    match: { openInSlot: true, holesOk: null, ratingOk: true },
    hasDisplayPrice: false,
    hasAnyPrice: false,
    visitorClosed: false,
    outsideDated: false,
  });
  assert.deepEqual(elche.section, ['holesUnknown', 'noPrice']);
  assert.deepEqual(elche.card, ['holesUnknown', 'noPrice']);

  // Filtre 18 trous non satisfait (ex. recherche par nom sur un 9 trous fermé sur le créneau)
  const mismatch = computeDimReasons({
    status: 'primary',
    holesFilter: '18',
    minRating: 4,
    match: { openInSlot: false, holesOk: false, ratingOk: false },
    hasDisplayPrice: true,
    hasAnyPrice: true,
    visitorClosed: false,
    outsideDated: false,
  });
  assert.deepEqual(mismatch.card, ['wrongHoles', 'closedSlot', 'lowRating']);
  assert.deepEqual(mismatch.section, ['wrongHoles', 'closedSlot', 'lowRating']);

  // Complet / privé : en tête de section sans dupliquer le badge déjà affiché sur la carte
  const full = computeDimReasons({
    status: 'full',
    holesFilter: 'any',
    minRating: 0,
    match: { openInSlot: true, holesOk: true, ratingOk: true },
    hasDisplayPrice: true,
    hasAnyPrice: true,
    visitorClosed: false,
    outsideDated: false,
  });
  assert.deepEqual(full.section, ['full']);
  assert.deepEqual(full.card, []);

  // Sans résa en ligne + sans tarif : carte et section cohérentes
  const noOnline = computeDimReasons({
    status: 'noOnline',
    holesFilter: 'any',
    minRating: 0,
    match: { openInSlot: true, holesOk: true, ratingOk: true },
    hasDisplayPrice: false,
    hasAnyPrice: false,
    visitorClosed: false,
    outsideDated: false,
  });
  assert.deepEqual(noOnline.section, ['noPrice', 'noOnline']);
  assert.deepEqual(noOnline.card, ['noPrice']);
});
