/**
 * Helpers purs (sans DOM ni dépendance externe) pour :
 * 1. L'attribution exacte de la source des avis (ex. Google vs GolFissa vs Leading Courses).
 * 2. Les raisons précises pour lesquelles un parcours apparaît dans la section grisée « Autres parcours ».
 */

export interface RatingLike {
  average: number;
  count: number;
  source?: string | null;
}

export type RatingAttribution =
  | { kind: 'golfissa'; count: number }
  | { kind: 'externalCount'; count: number; source: string }
  | { kind: 'externalOnly'; source: string };

/** Détermine comment libeller le nombre d'avis sans jamais attribuer des avis externes (ex. Google) à GolFissa. */
export function resolveRatingAttribution(rating: RatingLike): RatingAttribution {
  const source = rating.source?.trim() || '';
  const isExternal = Boolean(source && source.toLowerCase() !== 'golfissa');
  if (rating.count > 0) {
    return isExternal ? { kind: 'externalCount', count: rating.count, source } : { kind: 'golfissa', count: rating.count };
  }
  return { kind: 'externalOnly', source: source || 'Web' };
}

export type DimReasonCode =
  | 'wrongHoles'
  | 'holesUnknown'
  | 'closedSlot'
  | 'lowRating'
  | 'members'
  | 'full'
  | 'visitorClosed'
  | 'outsideDated'
  | 'noOnline'
  | 'noPriceForSlot'
  | 'noPrice';

export interface DimReasonInput {
  status: 'primary' | 'noPrice' | 'full' | 'noOnline' | 'unknown' | 'members';
  holesFilter: 'any' | '9' | '18';
  minRating: number;
  match?: { openInSlot: boolean | null; holesOk: boolean | null; ratingOk: boolean };
  hasDisplayPrice: boolean;
  hasAnyPrice: boolean;
  visitorClosed: boolean;
  outsideDated: boolean;
}

/**
 * Calcule les raisons exactes (ordonnées par pertinence) pour lesquelles un parcours est grisé / hors section principale :
 * - `section`: toutes les raisons à résumer en tête de la section « Autres parcours »
 * - `card`: raisons à afficher sous la ligne de distance sur la carte (sans dupliquer les badges déjà affichés à droite)
 */
export function computeDimReasons(input: DimReasonInput): { section: DimReasonCode[]; card: DimReasonCode[] } {
  const section: DimReasonCode[] = [];
  const card: DimReasonCode[] = [];
  const addBoth = (r: DimReasonCode) => {
    section.push(r);
    card.push(r);
  };

  if (input.holesFilter !== 'any') {
    if (input.match?.holesOk === false) addBoth('wrongHoles');
    else if (input.match?.holesOk === null) addBoth('holesUnknown');
  }
  if (input.match?.openInSlot === false) addBoth('closedSlot');
  if (input.minRating > 0 && input.match?.ratingOk === false) addBoth('lowRating');

  if (input.status === 'members') {
    section.push('members');
    return { section, card };
  }
  if (input.status === 'full') {
    section.push('full');
    return { section, card };
  }
  if (input.visitorClosed) {
    section.push('visitorClosed');
    if (input.status === 'noOnline') section.push('noOnline');
    return { section, card };
  }
  if (input.outsideDated) {
    section.push('outsideDated');
    if (input.status === 'noOnline') section.push('noOnline');
    return { section, card };
  }
  if (!input.hasDisplayPrice) {
    addBoth(input.hasAnyPrice ? 'noPriceForSlot' : 'noPrice');
  }
  if (input.status === 'noOnline') {
    section.push('noOnline');
  }
  return { section, card };
}
