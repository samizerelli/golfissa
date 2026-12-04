import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAllowed, parseRobots } from '../lib/robots.ts';
import { findPrices } from '../services/siteExtract.ts';

test('robots.txt : Disallow et Allow les plus précis l’emportent', () => {
  const rules = parseRobots('User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n\nUser-agent: BadBot\nDisallow: /');
  assert.equal(isAllowed(rules, '/tarifas/'), true);
  assert.equal(isAllowed(rules, '/wp-admin/options.php'), false);
  assert.equal(isAllowed(rules, '/wp-admin/admin-ajax.php'), true);
});

test('robots.txt : un groupe dédié à GolFissa prime sur *', () => {
  const rules = parseRobots('User-agent: *\nDisallow:\n\nUser-agent: GolFissa\nDisallow: /');
  assert.equal(isAllowed(rules, '/tarifs'), false);
});

test('robots.txt : moteurs temps réel — BRS Golf (/api/*) et IntelligentGolf (/visitorbooking/) refusés, TeeItUp autorisé', async () => {
  const { isLiveBookingUrl } = await import('../../shared/engines.ts');
  // Forme réelle du robots.txt de visitors.brsgolf.com (bloc Allow: / en haut + Disallow: /api/* en bas)
  const brsRules = parseRobots('User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n\nUser-Agent: *\nDisallow: /api/*');
  assert.equal(isAllowed(brsRules, '/api/casualBooking/teesheet'), false);
  assert.equal(isLiveBookingUrl('https://visitors.brsgolf.com/portmarnock'), false);

  // Forme réelle du robots.txt IntelligentGolf
  const igRules = parseRobots('User-agent: *\nDisallow: /visitorbooking\nDisallow: /visitorbooking/\n');
  assert.equal(isAllowed(igRules, '/visitorbooking/'), false);
  assert.equal(isLiveBookingUrl('https://moorpark.intelligentgolf.co.uk/visitorbooking/'), false);

  // Golfmanager eu./eu2./uk. exclus
  assert.equal(isLiveBookingUrl('https://eu.golfmanager.com/quintadolago/consumer/book'), false);
  assert.equal(isLiveBookingUrl('https://eu2.golfmanager.com/club/consumer/book'), false);
  assert.equal(isLiveBookingUrl('https://uk.golfmanager.com/club/consumer/book'), false);

  // Moteurs conformes actifs : Golfmanager club, TeeItUp, ClubV1
  const tiuRules = parseRobots('User-agent: *\nContent-Signal: search=yes,ai-train=no\nAllow: /\n');
  assert.equal(isAllowed(tiuRules, '/v2/tee-times'), true);
  assert.equal(isLiveBookingUrl('https://cabopino.golfmanager.com/consumer/ebookings'), true);
  assert.equal(isLiveBookingUrl('https://lavaux.book.teeitup.com/'), true);
  assert.equal(isLiveBookingUrl('https://warkworth.hub.clubv1.com/visitors/booking'), true);
});

test('tarifs : libellé, montant, catégorie et saison', () => {
  const text = 'TEMPORADA BAJA | Greenfee 18 hoyos + buggy: 139€ | Greenfee 9 hoyos: 80€ | Twilight: 118€ | Junior 18 hoyos: 74€ | Block 10 tickets: 1.265€';
  const p = findPrices(text, 'https://exemple.golf/tarifas/');
  const byLabel = Object.fromEntries(p.map((x) => [x.label, x]));
  assert.equal(byLabel['Greenfee 18 hoyos + buggy'].amount, 139);
  assert.equal(byLabel['Greenfee 18 hoyos + buggy'].category, 'green_fee_18');
  assert.equal(byLabel['Greenfee 18 hoyos + buggy'].season, 'low');
  assert.equal(byLabel['Greenfee 9 hoyos'].category, 'green_fee_9');
  assert.equal(byLabel['Twilight'].category, 'twilight');
  // Les tarifs spéciaux sont relevés mais jamais proposés cochés
  assert.equal(byLabel['Junior 18 hoyos'].suggested, false);
});

test('tarifs : montants hors plage ou sans libellé ignorés', () => {
  assert.equal(findPrices('€ 2 | 25000 €', 'https://x.golf/').length, 0);
});

test('tarifs : tableaux HTML (<td>Libellé</td><td>Prix</td> séparés par |)', () => {
  const tableText = 'Visitor Green Fees | 18 Holes Weekday | £65 | 9 Holes Weekday | £38 | Junior 18 Holes | £20';
  const found = findPrices(tableText, 'https://example-club.co.uk/green-fees');
  const suggested = found.filter((x) => x.suggested);
  assert.deepEqual(
    suggested.map((x) => [x.category, x.amount, x.currency]),
    [
      ['green_fee_18', 65, 'GBP'],
      ['green_fee_9', 38, 'GBP'],
    ],
  );
  assert.equal(found.find((x) => x.amount === 20)?.suggested, false);
});
