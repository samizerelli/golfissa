/**
 * Relevé d'une région (usage admin, hors production) : liste les golfs OpenStreetMap d'une zone, puis lit
 * le site officiel de chacun (robots.txt respecté, User-Agent identifiable) et enregistre les montants trouvés
 * avec leur contexte, pour une relecture humaine avant tout ajout aux fiches. Rien n'est publié.
 * Usage : tsx scripts/region-survey.mts <sortie.json> <sud> <ouest> <nord> <est>
 */
import { writeFileSync } from 'node:fs';
import { config } from '../server/config.ts';
import { isNonGolfVenue, latinName } from '../server/services/osm.ts';
import { extractFromSite } from '../server/services/siteExtract.ts';
import { CURATED_GOLFS } from '../server/db/curatedData.ts';

const [out, s, w, n, e] = process.argv.slice(2);
const q = `[out:json][timeout:60];(nwr["leisure"="golf_course"](${s},${w},${n},${e}););out center tags;`;
type El = { type: 'node' | 'way' | 'relation'; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };
let els: El[] = [];
for (const url of config.overpassUrls) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': config.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ data: q }) });
    if (!r.ok) throw new Error(String(r.status));
    els = ((await r.json()) as { elements: El[] }).elements;
    break;
  } catch (err) {
    console.error('overpass', url, (err as Error).message);
  }
}
const P = { node: 'n', way: 'w', relation: 'r' } as const;
const known = new Set(CURATED_GOLFS.map((g) => g.id));
const golfs = els
  .map((el) => {
    const t = el.tags ?? {};
    const name = latinName(t);
    const lat = el.center?.lat ?? el.lat;
    const lon = el.center?.lon ?? el.lon;
    if (!name || lat == null || lon == null || isNonGolfVenue(t, name)) return null;
    const site = t.website ?? t['contact:website'] ?? t.url ?? null;
    return { id: `osm-${P[el.type]}${el.id}`, name, lat, lon, holes: t.holes ?? null, website: site, phone: t.phone ?? t['contact:phone'] ?? null, curated: known.has(`osm-${P[el.type]}${el.id}`) };
  })
  .filter((g): g is NonNullable<typeof g> => !!g);
console.error(`${golfs.length} golfs (${golfs.filter((g) => g.website).length} avec site)`);
const results: unknown[] = [];
let i = 0;
async function worker() {
  while (i < golfs.length) {
    const g = golfs[i++];
    if (!g.website || g.curated) {
      results.push({ ...g, extraction: null });
      continue;
    }
    try {
      const site = /^https?:/i.test(g.website) ? g.website : `https://${g.website}`;
      let ex = await extractFromSite(site, 25000);
      // Adresse OSM périmée (page déplacée) : nouvel essai depuis la page d'accueil du site
      if (ex.pages.every((p) => p.status !== 'ok') && new URL(site).pathname.length > 1) ex = await extractFromSite(new URL(site).origin + '/', 25000);
      results.push({ ...g, extraction: ex });
      console.error(`✓ ${g.name}: ${ex.prices.filter((p) => p.suggested).length} prix`);
    } catch (err) {
      results.push({ ...g, extraction: { error: (err as Error).message } });
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
writeFileSync(out, JSON.stringify(results, null, 1));
