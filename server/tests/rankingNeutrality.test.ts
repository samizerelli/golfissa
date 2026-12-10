/**
 * Test automatique de neutralité du classement GolFissa (exigence P1, section 4 de l'audit Kayak/Skyscanner).
 *
 * Garantit que le tri des résultats et des offres de réservation ne lit JAMAIS aucune donnée de rémunération
 * (CPC, CPA, commission, sponsor, partenariat payant, clics sortants) et classe exclusivement selon les critères
 * objectifs du golfeur (disponibilité, distance, prix public croissant, note).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sortBookingChoices, sortCoursesByCriteria, type RankableCourse, type RankableOffer } from '../../shared/ranking.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

const FORBIDDEN_MONETIZATION_RE =
  /\b(?:cpc|cpa|commission_?rate|commissionRate|payout|revenue|revshare|sponsored|isSponsored|promoted|partner_?fee|partnerFee|affiliate_?rate|affiliateRate|outbound_clicks|outboundClicks|click_?value|clickValue|monetiz)\b/i;

const RANKING_FILES = [
  'shared/ranking.ts',
  'src/lib/ranking.ts',
  'src/lib/useResults.ts',
  'src/lib/booking.ts',
  'src/pages/DestinationPage.tsx',
  'server/services/golfs.ts',
];

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

interface TestCourse extends RankableCourse {
  name: string;
  priceEur: number;
  cpc?: number;
  cpa?: number;
  commission?: number;
  sponsored?: boolean;
  partnerPriority?: number;
}

interface TestOffer extends RankableOffer {
  key: string;
  partner: string;
  cpc?: number;
  commission?: number;
  sponsored?: boolean;
}

test('neutralité statique : les modules de tri et de recherche ne lisent aucun champ de rémunération ni outbound_clicks', () => {
  for (const rel of RANKING_FILES) {
    const abs = path.join(REPO_ROOT, rel);
    const code = stripComments(fs.readFileSync(abs, 'utf8'));
    const match = code.match(FORBIDDEN_MONETIZATION_RE);
    assert.equal(match, null, `Référence interdite "${match?.[0]}" détectée dans ${rel}`);
  }
});

test('neutralité comportementale : sortCoursesByCriteria ignore toute propriété de rémunération / partenariat', () => {
  const golfA: TestCourse = {
    id: 'curated-a',
    name: 'Golf Proche Non Partenaire',
    distanceKm: 2.1,
    rating: { average: 4.2 },
    priceEur: 85,
    cpc: 0,
    cpa: 0,
    commission: 0,
    sponsored: false,
  };

  const golfB: TestCourse = {
    id: 'curated-b',
    name: 'Golf Loin Très Rémunéré',
    distanceKm: 12.4,
    rating: { average: 4.7 },
    priceEur: 125,
    cpc: 9.99,
    cpa: 50,
    commission: 0.25,
    sponsored: true,
    partnerPriority: 999,
  };

  const golfC: TestCourse = {
    id: 'curated-c',
    name: 'Golf Moyen Prix Bas',
    distanceKm: 6.5,
    rating: { average: 4.5 },
    priceEur: 75,
    cpc: 0,
    sponsored: false,
  };

  const list = [golfB, golfC, golfA];
  const section = () => 0;
  const price = (g: TestCourse) => g.priceEur;

  // Tri distance : A (2.1) < C (6.5) < B (12.4)
  assert.deepEqual(
    sortCoursesByCriteria(list, 'distance', section, price).map((g) => g.id),
    ['curated-a', 'curated-c', 'curated-b'],
  );

  // Tri prix : C (75 €) < A (85 €) < B (125 €)
  assert.deepEqual(
    sortCoursesByCriteria(list, 'price', section, price).map((g) => g.id),
    ['curated-c', 'curated-a', 'curated-b'],
  );

  // Tri note : B (4.7) > C (4.5) > A (4.2)
  assert.deepEqual(
    sortCoursesByCriteria(list, 'rating', section, price).map((g) => g.id),
    ['curated-b', 'curated-c', 'curated-a'],
  );

  // Invariance stricte : inverser les propriétés de rémunération entre A et B ne change AUCUN classement
  const swappedA: TestCourse = { ...golfA, cpc: 99, cpa: 200, commission: 0.5, sponsored: true };
  const swappedB: TestCourse = { ...golfB, cpc: 0, cpa: 0, commission: 0, sponsored: false };
  for (const mode of ['distance', 'price', 'rating'] as const) {
    assert.deepEqual(
      sortCoursesByCriteria([swappedB, golfC, swappedA], mode, section, price).map((g) => g.id),
      sortCoursesByCriteria(list, mode, section, price).map((g) => g.id),
      `le tri "${mode}" doit être strictement invariant aux champs de rémunération`,
    );
  }
});

test('neutralité du comparateur : sortBookingChoices classe toujours par prix croissant quelle que soit la plateforme ou rémunération', () => {
  const offers: TestOffer[] = [
    { key: 'greenfee365-0', partner: 'greenfee365', amount: 120, currency: 'EUR', cheapest: false, cpc: 1.5, sponsored: true },
    { key: 'club', partner: 'club_direct', amount: 110, currency: 'EUR', cheapest: false, cpc: 0, sponsored: false },
    { key: 'leadingcourses-1', partner: 'leadingcourses', amount: 95, currency: 'EUR', cheapest: false, cpc: 0, sponsored: false },
    { key: 'golfscape-2', partner: 'golfscape', amount: 105, currency: 'EUR', cheapest: false, cpc: 0.8 },
    { key: 'golfnow-3', partner: 'golfnow', amount: null, currency: 'EUR', cheapest: false, cpc: 5.0, sponsored: true },
  ];

  const ranked = sortBookingChoices(offers, (a) => a);
  assert.deepEqual(
    ranked.map((c) => c.amount),
    [95, 105, 110, 120, null],
  );
  assert.equal(ranked[0].partner, 'leadingcourses');
  assert.equal(ranked[0].cheapest, true);
  assert.ok(ranked.slice(1).every((c) => c.cheapest === false));

  // Si le club direct est moins cher que toutes les plateformes rémunérées, le club direct passe en premier
  const clubCheaper: TestOffer[] = [
    { key: 'greenfee365-0', partner: 'greenfee365', amount: 95, currency: 'EUR', cheapest: false, cpc: 3.0, sponsored: true },
    { key: 'club', partner: 'club_direct', amount: 80, currency: 'EUR', cheapest: false, cpc: 0, sponsored: false },
    { key: 'leadingcourses-1', partner: 'leadingcourses', amount: 90, currency: 'EUR', cheapest: false, cpc: 2.0 },
  ];
  const rankedClub = sortBookingChoices(clubCheaper, (a) => a);
  assert.equal(rankedClub[0].partner, 'club_direct');
  assert.equal(rankedClub[0].amount, 80);
  assert.equal(rankedClub[0].cheapest, true);

  // Un prix indicatif d'une autre date (basis='observed') ne bat jamais un prix valable pour la date, même avec CPC/sponsor élevé
  const mixedBasis: TestOffer[] = [
    { key: 'leadingcourses-0', partner: 'leadingcourses', amount: 112, currency: 'EUR', basis: 'observed', cheapest: false, cpc: 9.5, sponsored: true },
    { key: 'club', partner: 'club_direct', amount: 139, currency: 'EUR', basis: 'date', cheapest: false, cpc: 0, sponsored: false },
    { key: 'greenfee365-1', partner: 'greenfee365', amount: 177, currency: 'EUR', basis: 'observed', cheapest: false, cpc: 5.0, sponsored: true },
  ];
  const rankedMixed = sortBookingChoices(mixedBasis, (a) => a);
  assert.equal(rankedMixed[0].partner, 'club_direct');
  assert.ok(rankedMixed.every((c) => c.cheapest === false), 'Aucun badge cheapest quand un seul prix est valable pour la date');
});
