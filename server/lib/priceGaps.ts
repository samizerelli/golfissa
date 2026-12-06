import { CURATED_GOLFS } from '../db/curatedData.ts';

/** Un club vérifié dont les tarifs datés ne couvrent pas tous les jours à venir (ni prix, ni fermeture connue). */
export interface PriceGap {
  id: string;
  name: string;
  /** Page où relever les tarifs (sinon site du club) */
  url: string | null;
  priceUpdatedAt: string | null;
  /** Premier jour sans tarif ni fermeture connue (AAAA-MM-JJ) */
  firstGap: string;
  /** Nombre de jours sans tarif dans l'horizon */
  gapDays: number;
}

type Period = { fromDate?: string | null; toDate?: string | null };
const md = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
const covers = (p: Period, day: string) => {
  if (!p.fromDate && !p.toDate) return true;
  const a = p.fromDate ?? '01-01';
  const b = p.toDate ?? '12-31';
  return a <= b ? day >= a && day <= b : day >= a || day <= b;
};

/**
 * Clubs vérifiés dont au moins un jour des `horizonDays` prochains jours n'a ni tarif publié ni fermeture aux visiteurs
 * connue : à relever de nouveau sur le site du club (vérification mensuelle). Les clubs sans aucun tarif sont exclus.
 */
export function priceGaps(today = new Date(), horizonDays = 60): PriceGap[] {
  const out: PriceGap[] = [];
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  for (const g of CURATED_GOLFS) {
    const priced = (g.prices ?? []).filter((p) => p.amount > 0);
    if (!priced.length || g.access === 'members') continue;
    let firstGap: string | null = null;
    let gapDays = 0;
    for (let i = 0; i < horizonDays; i++) {
      const d = new Date(start + i * 86_400_000);
      const day = md(d);
      if (priced.some((p) => covers(p, day)) || (g.visitorClosed ?? []).some((c) => covers(c, day))) continue;
      gapDays++;
      firstGap ??= d.toISOString().slice(0, 10);
    }
    if (firstGap) out.push({ id: g.id, name: g.name, url: g.pricingUrl ?? g.website ?? null, priceUpdatedAt: g.priceUpdatedAt ?? null, firstGap, gapDays });
  }
  return out.sort((a, b) => a.firstGap.localeCompare(b.firstGap) || b.gapDays - a.gapDays);
}
