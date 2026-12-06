import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SEO_DESTINATIONS } from '../../shared/destinations.ts';
import { countByDestination, destinationKeywords, orderFromCounts } from '../lib/destinationOrder.ts';

const kw = (slug: string) => destinationKeywords(SEO_DESTINATIONS.find((d) => d.slug === slug)!);

test('destinations /golfs : rapprochement des lieux cherchés et tri par recherches', () => {
  // Mots-clés tirés des noms FR/EN/ES, sans les précisions trop larges
  assert.ok(kw('marbella').includes('marbella'));
  assert.ok(kw('marbella').includes('costa del sol'));
  assert.ok(!SEO_DESTINATIONS.some((d) => destinationKeywords(d).includes('florida')));

  const counts = countByDestination([
    { label: 'Marbella, Spain', n: 5 },
    { label: 'Genève, Suisse', n: 3 },
    { label: 'Dublin, Ireland', n: 2 },
    { label: 'Palmas, Gran Canaria', n: 1 },
    { label: 'Orlando, Florida, United States', n: 4 },
    { label: 'Fort Myers, Florida', n: 9 }, // Floride sans Miami ni Orlando : aucune destination
    { label: 'Parisot, France', n: 7 }, // pas « Paris »
  ]);
  assert.equal(counts.get('marbella'), 5);
  assert.equal(counts.get('geneve'), 3);
  assert.equal(counts.get('irlande'), 2);
  assert.equal(counts.get('orlando'), 4);
  assert.equal(counts.get('miami') ?? 0, 0);
  assert.equal(counts.get('paris') ?? 0, 0);

  const order = orderFromCounts(counts);
  assert.equal(order.length, SEO_DESTINATIONS.length);
  assert.deepEqual(order.slice(0, 3), ['marbella', 'orlando', 'geneve']);
  // Sans recherches : ordre d'origine conservé
  assert.deepEqual(orderFromCounts(new Map()), SEO_DESTINATIONS.map((d) => d.slug));
});
