import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAllowed, parseRobots } from '../lib/robots.ts';
import { extractTablePrices, findPrices } from '../services/siteExtract.ts';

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

test('tarifs multi-devises mondiaux (SEK kr, ZAR R, JPY 円, DE 9/18-Loch) et filtrage anti-bruit', () => {
  const se = findPrices('Greenfee 18 hål vardag | 650 kr | 9 hål | 380 kr', 'https://brohofslott.se/greenfee').filter((x) => x.suggested);
  assert.deepEqual(se.map((x) => [x.category, x.amount, x.currency]), [['green_fee_18', 650, 'SEK'], ['green_fee_9', 380, 'SEK']]);

  const za = findPrices('Visitor Green Fee 18 Holes | R 750 | Reciprocal Green Fee | R 350', 'https://fancourt.co.za/rates').filter((x) => x.suggested);
  assert.deepEqual(za.map((x) => [x.category, x.amount, x.currency]), [['green_fee_18', 750, 'ZAR']]);

  const jp = findPrices('ビジター 平日 18H | 14,500円 | 土日祝 | 22,000円', 'https://example-golf.jp/fee').filter((x) => x.suggested);
  assert.equal(jp[0]?.currency, 'JPY');
  assert.equal(jp[0]?.amount, 14500);

  const de = findPrices('Greenfee 18-Loch Werktags: 85 € | Greenfee 9-Loch: 50 € | Turniergreenfee: 30 € | Putting Green: 15 €', 'https://gc-exemple.de/preise').filter((x) => x.suggested);
  assert.deepEqual(de.map((x) => [x.category, x.amount, x.currency]), [['green_fee_18', 85, 'EUR'], ['green_fee_9', 50, 'EUR']]);
});

test('tarifs : tableaux HTML multi-colonnes (60,- €, Visitor Summer/Winter, Member Guest/County Card/ジュニア exclus, $ par pays)', () => {
  const deHtml = `<h2>Greenfee</h2><table>
    <tr><th></th><th>Montag bis Freitag</th><th>Samstag und Sonntag</th></tr>
    <tr><td>Standardgreenfee</td><td>60,- €</td><td>70,- €</td></tr>
    <tr><td>Mitglieder aus dem Greenfeeverbund</td><td>30,- €</td><td>35,- €</td></tr>
    <tr><td>Driving Rangefee</td><td>5,- €</td><td>5,- €</td></tr>
  </table>`;
  const de = extractTablePrices(deHtml, 'https://gc-telgte.de/greenfee', 'DE').filter((x) => x.suggested);
  assert.deepEqual(
    de.map((x) => [x.category, x.dayType, x.amount, x.currency]),
    [
      ['green_fee_18', 'weekday', 60, 'EUR'],
      ['green_fee_18', 'weekend', 70, 'EUR'],
    ],
  );

  const ukHtml = `<h1>Visitor Green Fees</h1><table>
    <tr><th></th><th>Member Guest (Summer)</th><th>Visitor (Summer)</th><th>Visitor (Winter)</th></tr>
    <tr><td>Monday to Friday</td><td>&pound;40.00</td><td>&pound;75.00</td><td>&pound;55.00</td></tr>
    <tr><td>Saturday &amp; Sunday</td><td>&pound;40.00</td><td>&pound;90.00</td><td>&pound;60.00</td></tr>
    <tr><td>County Card - 18 holes</td><td>&pound;35.00</td><td>&pound;35.00</td><td>&pound;35.00</td></tr>
  </table>`;
  const uk = extractTablePrices(ukHtml, 'https://highwoods.co.uk/green-fees', 'GB').filter((x) => x.suggested);
  assert.deepEqual(
    uk.map((x) => [x.season, x.dayType, x.amount, x.currency]),
    [
      ['high', 'weekday', 75, 'GBP'],
      ['low', 'weekday', 55, 'GBP'],
      ['high', 'weekend', 90, 'GBP'],
      ['low', 'weekend', 60, 'GBP'],
    ],
  );

  const ca = findPrices('Green Fee 18 Holes | $65', 'https://example-canada-golf.com/rates', 'CA').filter((x) => x.suggested);
  assert.equal(ca[0]?.currency, 'CAD');
  const au = findPrices('Visitor 18 Holes | $80', 'https://example-aus-golf.com/rates', 'AU').filter((x) => x.suggested);
  assert.equal(au[0]?.currency, 'AUD');
  const nz = findPrices('Visitor 18 Holes | $95', 'https://example-nz-golf.com/rates', 'NZ').filter((x) => x.suggested);
  assert.equal(nz[0]?.currency, 'NZD');
});

test('relevé automatique : location de matériel, disc golf, 2e tour et pages piratées ne deviennent jamais un green-fee', async () => {
  const { selectAutoPrices } = await import('../services/golfs.ts');
  const f = (label: string, amount: number, category = 'green_fee_18', context = '') =>
    ({ amount, currency: 'NZD', label, context, category, season: 'all', dayType: 'all', suggested: true, sourceUrl: 'https://x.nz/' }) as never;
  assert.deepEqual(selectAutoPrices([f('Disc golf green fee is', 15), f('Pull Buggies — 9 Holes', 5, 'green_fee_9'), f('Rider for 9 Holes', 10, 'green_fee_9'), f('Weekday golf (Adults) — 2nd 9 Holes', 12, 'green_fee_9')]), []);
  assert.equal(selectAutoPrices([f('18 Holes Visitor', 60)])[0]?.amount, 60);
  assert.deepEqual(selectAutoPrices([f('18 Holes Visitor', 60), f('Casoola Casino — Bonus', 1000, 'other', 'casino bonus')]), []);
});

test('devises d\'Europe centrale et milliers séparés par une espace ou un point', async () => {
  const { findPrices, joinThousands } = await import('../services/siteExtract.ts');
  assert.equal(joinThousands('Green fee 18 jamek 1 500 Kč'), 'Green fee 18 jamek 1500 Kč');
  assert.equal(joinThousands('Greenfee 18 hål 1.200 kr'), 'Greenfee 18 hål 1200 kr');
  assert.equal(joinThousands('18 holes 45 €'), '18 holes 45 €');
  const cz = findPrices('Ceník | Green fee 18 jamek | 1 500 Kč | Green fee 9 jamek | 900 Kč', 'https://golf.cz/cenik', 'CZ');
  assert.ok(cz.some((p) => p.currency === 'CZK' && p.amount === 1500 && p.category === 'green_fee_18'));
  assert.ok(cz.some((p) => p.currency === 'CZK' && p.amount === 900 && p.category === 'green_fee_9'));
  const hu = findPrices('Green fee 18 lyuk 25.000 Ft', 'https://golf.hu/arak', 'HU');
  assert.ok(hu.some((p) => p.currency === 'HUF' && p.amount === 25000));
});

test('relevé automatique : âges, voiturettes, cartes de réduction et clients d’hôtel ne sont pas des green-fees', async () => {
  const { isDoubtfulGreenFeeLabel } = await import('../lib/greenFeeLabel.ts');
  for (const l of ['No abonado menor de 21, laborable', 'Young Golfer (aged 17 or younger)', 'Voiture pour 18 trous', 'Golf Car — Tarif', 'Riding Fees — 18 Holes', "Player's Card Holder — Weekday", 'GOLFY PLATINE — 9 Trous', 'Hotel Guest — 18 Holes', 'Nombre de jetons 3', 'Ecole de Golf (9 trous)'])
    assert.ok(isDoubtfulGreenFeeLabel(l), l);
  for (const l of ['18 Holes Weekdays', 'Green Fee 18 hoyos — Laborable', '18 trous public', 'Visitor after 4pm — Weekday']) assert.ok(!isDoubtfulGreenFeeLabel(l), l);
});
