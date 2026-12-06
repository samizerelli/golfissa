import { SEO_DESTINATIONS, type SeoDestination } from '../../shared/destinations.ts';
import { db } from '../db/index.ts';
import { cached } from './cache.ts';

/**
 * Ordre des destinations de la page /golfs selon les recherches réelles des visiteurs.
 *
 * Les coordonnées des recherches ne sont jamais conservées (anonymat) : on rapproche donc le libellé du lieu
 * cherché (« Marbella, Spain », « Genève, Suisse »…) des noms de chaque destination, en français, anglais et espagnol.
 * Appareils du propriétaire exclus ; 12 derniers mois. À égalité (ou sans aucune recherche), l'ordre d'origine
 * du fichier shared/destinations.ts est conservé.
 * Seul l'ordre est rendu public, jamais les chiffres.
 */

const norm = (s: string) =>
  ` ${s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

/** Précisions géographiques trop larges pour désigner une destination (« Orlando (Floride) » ≠ toute la Floride). */
const TOO_BROAD = new Set(
  [
    'florida', 'floride', 'arizona', 'nevada', 'canada', 'canada', 'australia', 'australie', 'japan', 'japon', 'japon',
    'south africa', 'afrique du sud', 'sudafrica', 'turkey', 'turquie', 'turquia', 'south carolina', 'caroline du sud',
    'carolina del sur', 'thailand', 'thailande', 'tailandia', 'tri state', 'ontario',
  ].map((k) => norm(k).trim()),
);

export function destinationKeywords(d: SeoDestination): string[] {
  const out = new Set<string>();
  for (const name of [d.name.fr, d.name.en, d.name.es]) {
    for (const part of name.split(/[&,()/]| y | e | et /)) {
      const k = norm(part).trim();
      if (k.length >= 3 && !TOO_BROAD.has(k)) out.add(k);
    }
  }
  return [...out];
}

const KEYWORDS = SEO_DESTINATIONS.map((d) => ({ slug: d.slug, kws: destinationKeywords(d).map((k) => ` ${k} `) }));

/** Nombre de recherches par destination, à partir des libellés cherchés et de leur nombre. */
export function countByDestination(labels: { label: string; n: number }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { label, n } of labels) {
    const l = norm(label);
    for (const { slug, kws } of KEYWORDS) {
      if (kws.some((k) => l.includes(k))) counts.set(slug, (counts.get(slug) ?? 0) + n);
    }
  }
  return counts;
}

/** Slugs triés par recherches décroissantes, ordre d'origine à égalité. */
export function orderFromCounts(counts: Map<string, number>): string[] {
  return SEO_DESTINATIONS.map((d, i) => ({ slug: d.slug, i, n: counts.get(d.slug) ?? 0 }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => x.slug);
}

export async function destinationOrder(): Promise<string[]> {
  const { value } = await cached(
    'dest-order:v1',
    async () => {
      const rows = await db.all<{ label: string; n: number }>(
        `SELECT e.search_label AS label, COUNT(*)::int AS n
         FROM analytics_events e
         WHERE e.event_type = 'search' AND e.search_label IS NOT NULL AND e.search_label <> ''
           AND e.created_at >= now() - interval '365 days'
           AND e.install_id NOT IN (SELECT install_id FROM analytics_excluded_devices)
         GROUP BY e.search_label`,
      );
      return orderFromCounts(countByDestination(rows));
    },
    60 * 60 * 1000,
  );
  return value;
}
