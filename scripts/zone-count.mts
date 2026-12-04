/**
 * Compte les golfs OpenStreetMap de chaque zone suivie (même filtre que la carte : nom présent, practices et mini-golfs exclus).
 * Usage admin : tsx scripts/zone-count.mts → recopier les nombres dans ZONES (osmGolfs) de server/services/coverage.ts.
 */
import { config } from '../server/config.ts';
import { isNonGolfVenue, latinName } from '../server/services/osm.ts';
import { ZONES } from '../server/services/coverage.ts';

// Zones « pays entier » (sans rectangle) : comptées depuis le répertoire mondial, pas ici
for (const z of ZONES.filter((x): x is typeof x & { box: NonNullable<typeof x.box> } => !!x.box)) {
  const [s, n, w, e] = [z.box[0], z.box[1], z.box[2], z.box[3]];
  const q = `[out:json][timeout:90];nwr["leisure"="golf_course"](${s},${w},${n},${e});out center tags;`;
  type El = { tags?: Record<string, string>; lat?: number; lon?: number; center?: { lat: number; lon: number } };
  let els = null as El[] | null;
  for (const url of config.overpassUrls) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': config.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ data: q }) });
      if (!r.ok) throw new Error(String(r.status));
      els = ((await r.json()) as { elements: El[] }).elements;
      break;
    } catch {
      /* miroir suivant */
    }
  }
  if (!els) {
    console.log(`${z.name}\tERREUR`);
    continue;
  }
  // Seuls les golfs dont la zone est la première qui les contient (même règle que le rapport)
  const kept = (els as El[]).filter((el: El) => {
    const t = el.tags ?? {};
    const name = latinName(t);
    const lat = el.center?.lat ?? el.lat!;
    const lon = el.center?.lon ?? el.lon!;
    const first = ZONES.find((x) => x.box && lat >= x.box[0] && lat <= x.box[1] && lon >= x.box[2] && lon <= x.box[3]);
    return name && !isNonGolfVenue(t, name) && first?.name === z.name;
  });
  console.log(`${z.name}\t${kept.length}`);
  await new Promise((r) => setTimeout(r, 4000));
}
