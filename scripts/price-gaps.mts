/**
 * Vérification mensuelle : clubs vérifiés sans tarif (ni fermeture connue) pour un jour des 60 prochains jours.
 * Usage : npx tsx scripts/price-gaps.mts [jours]   → liste à relever sur les sites officiels.
 */
import { priceGaps } from '../server/lib/priceGaps.ts';

const horizon = Number(process.argv[2]) || 60;
const gaps = priceGaps(new Date(), horizon);
console.log(`${gaps.length} club(s) vérifié(s) sans tarif pour au moins un jour des ${horizon} prochains jours :`);
for (const g of gaps) console.log(`- ${g.name} (${g.id}) · dès le ${g.firstGap} · ${g.gapDays} j · relevé ${g.priceUpdatedAt ?? '?'} · ${g.url ?? 'pas de page'}`);
