/** Vérifie les fiches relevées : horaires valides, formats de dates et d'heures, montants plausibles. */
import { CURATED_GOLFS } from '../server/db/curatedData.ts';
import { isValidOpeningHours } from '../server/lib/validate.ts';

let errors = 0;
const fail = (id: string, m: string) => (errors++, console.error(`✗ ${id} : ${m}`));
// Montant plausible dans la devise publiée par le club (le dirham vaut environ 4 fois moins que l'euro)
const MAX: Record<string, number> = { AED: 4000, MAD: 10000, THB: 20000, MUR: 40000 };
const plausible = (amount: number, currency = 'EUR') => amount > 0 && amount < (MAX[currency] ?? 1000);
for (const g of CURATED_GOLFS) {
  if (g.openingHours && !isValidOpeningHours(g.openingHours)) fail(g.id, `horaires invalides « ${g.openingHours} »`);
  for (const p of g.prices ?? []) {
    if (!plausible(p.amount, p.currency)) fail(g.id, `montant ${p.amount} ${p.currency ?? 'EUR'}`);
    for (const d of [p.fromDate, p.toDate]) if (d && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d)) fail(g.id, `date ${d}`);
    for (const t of [p.fromTime, p.toTime]) if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) fail(g.id, `heure ${t}`);
  }
  for (const o of g.offers ?? []) {
    if (o.platform === 'greenfee365' && !/^[a-z0-9-]+$/.test(o.ref ?? '')) fail(g.id, `référence greenfee365 « ${o.ref} »`);
    if (o.amount != null && !plausible(o.amount, o.currency)) fail(g.id, `offre ${o.amount} ${o.currency ?? 'EUR'}`);
    // Un prix d'offre doit toujours dire pour quelle date il a été relevé
    if (o.amount != null && !/^\d{4}-\d{2}-\d{2}$/.test(o.observedFor ?? '')) fail(g.id, `offre sans date de relevé`);
  }
}
console.log(errors ? `${errors} erreur(s)` : `✓ ${CURATED_GOLFS.length} fiches valides`);
process.exit(errors ? 1 : 0);
