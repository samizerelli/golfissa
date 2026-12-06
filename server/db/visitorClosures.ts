import type { VisitorClosure } from '../../shared/types.ts';
import { CURATED_GOLFS } from './curatedData.ts';

/** Fermetures saisonnières aux visiteurs des fiches vérifiées, par identifiant de golf (site officiel du club). */
export const VISITOR_CLOSURES: ReadonlyMap<string, VisitorClosure[]> = new Map(
  CURATED_GOLFS.filter((g) => g.visitorClosed?.length).map((g) => [g.id, g.visitorClosed!]),
);
