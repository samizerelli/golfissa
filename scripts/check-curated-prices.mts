/**
 * Veille mensuelle : vérifie que les prix des fiches vérifiées (server/db/curated*.ts) figurent toujours sur la page
 * tarifs officielle du club (pricingUrl). Ne modifie rien : produit un rapport à relire.
 *
 * Usage : npx tsx scripts/check-curated-prices.mts <rapport.json> [parallélisme=12]
 *
 * Statuts : ok (tous les montants retrouvés) · changed (au moins un montant introuvable : grille probablement mise à jour)
 * · unreachable (page injoignable) · robots (lecture interdite par robots.txt) · no-url (pas de page tarifs).
 * Toute mise à jour de prix se fait ensuite à la main, depuis la page officielle, jamais en devinant.
 */
import fs from 'node:fs';
import { CURATED_GOLFS } from '../server/db/curatedData.ts';
import { fetchText } from '../server/lib/fetchText.ts';
import { robotsAllows } from '../server/lib/robots.ts';

const [outPath, parArg] = process.argv.slice(2);
if (!outPath) {
  console.error('Usage : check-curated-prices.mts <rapport.json> [parallélisme]');
  process.exit(1);
}

interface Row {
  id: string;
  name: string;
  pricingUrl?: string | null;
  priceUpdatedAt?: string | null;
  prices?: { amount: number; currency: string }[];
}

/** « 1 500 », « 1.500 », « 1,500 », « 1500,00 » → toutes les écritures d'un montant entier */
const variants = (n: number) => {
  const s = String(n);
  const grouped = (sep: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  return [...new Set([s, grouped(' '), grouped(' '), grouped('.'), grouped(','), grouped("'")])];
};
const present = (text: string, n: number) =>
  variants(n).some((v) => new RegExp(`(?<![\\d.,])${v.replace(/[.']/g, '\\$&')}(?:[.,]00?|[.,]-|,-)?(?![\\d])`).test(text));

const golfs = (CURATED_GOLFS as Row[]).filter((g) => (g.prices ?? []).length);
const report: Record<string, unknown>[] = [];
let i = 0;
const worker = async () => {
  while (i < golfs.length) {
    const g = golfs[i++];
    const base = { id: g.id, name: g.name, pricingUrl: g.pricingUrl ?? null, priceUpdatedAt: g.priceUpdatedAt ?? null };
    if (!g.pricingUrl) {
      report.push({ ...base, status: 'no-url' });
      continue;
    }
    try {
      if (!(await robotsAllows(new URL(g.pricingUrl)))) {
        report.push({ ...base, status: 'robots' });
        continue;
      }
      const { body } = await fetchText(g.pricingUrl, { timeoutMs: 15_000 });
      const text = body
        .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ');
      const amounts = [...new Set((g.prices ?? []).map((p) => p.amount))];
      const missing = amounts.filter((a) => !present(text, a));
      report.push({ ...base, status: missing.length ? 'changed' : 'ok', missing });
    } catch (e) {
      report.push({ ...base, status: 'unreachable', error: (e as Error).message });
    }
  }
};
await Promise.all(Array.from({ length: Number(parArg ?? 12) }, worker));
const count = (s: string) => report.filter((r) => r.status === s).length;
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(
  `FIN ${report.length} fiches · ok ${count('ok')} · changed ${count('changed')} · unreachable ${count('unreachable')} · robots ${count('robots')} · no-url ${count('no-url')} → ${outPath}`,
);
