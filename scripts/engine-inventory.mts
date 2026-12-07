/**
 * Inventaire hors ligne des moteurs de réservation (« tee sheets ») par région :
 * - Liste les golfs OpenStreetMap dans chaque zone (ZONES de server/services/coverage.ts).
 * - Pour les golfs disposant d'un site officiel, lit la page d'accueil (+ 1 lien « Réserver » au besoin),
 *   en respectant strictement robots.txt et avec le User-Agent GolFissa.
 * - Détecte le moteur de réservation (Golfmanager, TeeOne, Chronogolf/Lightspeed, BRS Golf, iMaster,
 *   GolfBox, PC Caddie, Albatros, TeeItUp, foreUP, Quick18, CPS, GolfNow, IntelligentGolf, ClubV1, etc.).
 * - Pour tout nouveau club pointant vers *.golfmanager.com (hors eu./uk.), teste en direct l'API publique
 *   searchAvailability.api pour vérifier s'il publie des départs visiteurs + prix temps réel.
 *
 * Usage : tsx scripts/engine-inventory.mts <sortie.json> [maxParZone=60]
 */
import { writeFileSync } from 'node:fs';
import { config } from '../server/config.ts';
import { CURATED_GOLFS } from '../server/db/curatedData.ts';
import { fetchText } from '../server/lib/fetchText.ts';
import { robotsAllows } from '../server/lib/robots.ts';
import { isLiveGolfmanagerHost } from '../server/services/availability.ts';
import { ZONES } from '../server/services/coverage.ts';
import { isNonGolfVenue, latinName } from '../server/services/osm.ts';

const outPath = process.argv[2] ?? '/tmp/engine-inventory.json';
const maxPerZone = Number(process.argv[3] ?? 60);
const onlyZones = process.argv[4] ? process.argv[4].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : null;

const ENGINES: { id: string; label: string; match: (host: string, url: string) => boolean }[] = [
  { id: 'golfmanager_live', label: 'Golfmanager (temps réel)', match: (h) => isLiveGolfmanagerHost(h) },
  { id: 'golfmanager_eu', label: 'Golfmanager eu./uk. (robots interdits)', match: (h) => h === 'eu.golfmanager.com' || h === 'uk.golfmanager.com' },
  { id: 'teeone', label: 'TeeOne', match: (h) => h.endsWith('teeone.golf') },
  { id: 'imaster', label: 'iMaster', match: (h) => h.endsWith('imaster.golf') },
  { id: 'chronogolf', label: 'Chronogolf (Lightspeed)', match: (h) => /(^|\.)chronogolf\.(com|fr|ca|eu)$/.test(h) },
  { id: 'brs', label: 'BRS Golf', match: (h) => h.endsWith('brsgolf.com') },
  { id: 'intelligentgolf', label: 'IntelligentGolf', match: (h) => h.endsWith('intelligentgolf.co.uk') },
  { id: 'clubv1', label: 'ClubV1 / HowDidiDo', match: (h) => h.endsWith('clubv1.com') || h.endsWith('howdidido.com') },
  { id: 'golfbox', label: 'GolfBox', match: (h) => /(^|\.)golfbox\.(dk|net|no|se)$/.test(h) },
  { id: 'pccaddie', label: 'PC Caddie', match: (h) => h.endsWith('pccaddie.net') },
  { id: 'albatros', label: 'Albatros', match: (h) => h.endsWith('albatros.de') || h.endsWith('aws.albatros-data.de') },
  { id: 'igolf_be', label: 'i-Golf (Belgique)', match: (h) => h.endsWith('i-golf.be') },
  { id: 'teeitup', label: 'TeeItUp', match: (h) => /(^|\.)teeitup\.(com|golf)$/.test(h) },
  { id: 'foreup', label: 'foreUP', match: (h) => h.endsWith('foreupsoftware.com') },
  { id: 'quick18', label: 'Quick18', match: (h) => h.endsWith('quick18.com') },
  { id: 'cps', label: 'Club Prophet (CPS)', match: (h) => h.endsWith('cps.golf') },
  { id: 'ezlinks', label: 'EZLinks', match: (h) => h.endsWith('ezlinks.com') },
  { id: 'teesnap', label: 'TeeSnap', match: (h) => h.endsWith('teesnap.net') },
  { id: 'golfnow', label: 'GolfNow', match: (h) => h.endsWith('golfnow.com') || h.endsWith('golfnow.co.uk') },
  { id: 'golfswitch', label: 'GolfSwitch', match: (h) => h.endsWith('golfswitch.com') },
  { id: 'membersports', label: 'MemberSports', match: (h) => h.endsWith('membersports.com') },
  { id: 'tenfore', label: 'TenFore', match: (h) => h.endsWith('tenfore.golf') },
  { id: 'golfback', label: 'GolfBack', match: (h) => h.endsWith('golfback.com') },
  { id: 'viya', label: 'Viya Golf (UAE)', match: (h) => h.endsWith('viyagolf.com') },
  { id: 'teetime_de', label: 'TeeTime / Campo', match: (h) => h.endsWith('teetime.de') || h.endsWith('nexxchange.com') },
  { id: 'openbooking', label: 'OpenTee / Book.golf', match: (h) => h.endsWith('book.golf') || h.endsWith('golf18network.com') },
  { id: 'greenfee365', label: 'greenfee365 (plateforme)', match: (h) => h.endsWith('greenfee365.com') },
  { id: 'leadingcourses', label: 'Leading Courses (plateforme)', match: (h) => h.endsWith('leadingcourses.com') },
  { id: 'golfscape', label: 'Golfscape (plateforme)', match: (h) => h.endsWith('golfscape.com') },
  { id: 'golfbooking_sub', label: 'Sous-domaine réservation club', match: (h, u) => /^(book|booking|reservas?\d*|tee-?times?|teetimes?)\./.test(h) && !/facebook|instagram|twitter|google|youtube/.test(u) },
];

const BOOK_LINK_RE = /(tee[-_ ]?time|book|booking|reserv|green[-_ ]?fee|visitor|visiteur)/i;
const URL_RE = /(?:href|src)=["']([^"'#\s]+)["']|https?:\/\/[a-z0-9.-]+\.(?:golfmanager\.com|teeone\.golf|imaster\.golf|chronogolf\.(?:com|fr|ca|eu)|brsgolf\.com|golfbox\.(?:dk|net)|pccaddie\.net|albatros\.de|teeitup\.(?:com|golf)|foreupsoftware\.com|quick18\.com|cps\.golf|ezlinks\.com|teesnap\.net|golfnow\.com|viyagolf\.com|i-golf\.be)[^\s"'<>)]*/gi;

function detectEngine(html: string, baseUrl: string): { engine: string; bookingUrl: string } | null {
  const found: { engine: string; bookingUrl: string; rank: number }[] = [];
  for (const m of html.matchAll(URL_RE)) {
    const raw = m[1] ?? m[0];
    if (!raw || raw.startsWith('mailto:') || raw.startsWith('tel:') || raw.startsWith('javascript:')) continue;
    let u: URL;
    try {
      u = new URL(raw, baseUrl);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
    const h = u.hostname.toLowerCase();
    for (let i = 0; i < ENGINES.length; i++) {
      if (ENGINES[i].match(h, u.href)) {
        found.push({ engine: ENGINES[i].id, bookingUrl: u.href, rank: i });
        break;
      }
    }
  }
  found.sort((a, b) => a.rank - b.rank);
  return found[0] ? { engine: found[0].engine, bookingUrl: found[0].bookingUrl } : null;
}

function findBookingSubpage(html: string, baseUrl: string): string | null {
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return null;
  }
  const re = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    const href = m[1].trim();
    const label = m[2].replace(/<[^>]+>/g, ' ').trim();
    if (!BOOK_LINK_RE.test(href) && !BOOK_LINK_RE.test(label)) continue;
    try {
      const u = new URL(href, baseUrl);
      if (u.origin !== origin || u.href === baseUrl) continue;
      if (/\.(pdf|jpg|jpeg|png|webp|svg|zip)$/i.test(u.pathname)) continue;
      return u.href;
    } catch {
      continue;
    }
  }
  return null;
}

async function scanSite(rawSite: string): Promise<{ engine: string; bookingUrl: string | null; status: string }> {
  const site = /^https?:/i.test(rawSite) ? rawSite : `https://${rawSite}`;
  let u: URL;
  try {
    u = new URL(site);
  } catch {
    return { engine: 'fetch_error', bookingUrl: null, status: 'error' };
  }
  try {
    if (!(await robotsAllows(u))) return { engine: 'robots_blocked', bookingUrl: null, status: 'blocked' };
    const { body: html, finalUrl } = await fetchText(u.href, { timeoutMs: 5500, maxBytes: 400_000 });
    const hit1 = detectEngine(html, finalUrl);
    if (hit1) return { engine: hit1.engine, bookingUrl: hit1.bookingUrl, status: 'ok' };
    const sub = findBookingSubpage(html, finalUrl);
    if (sub && (await robotsAllows(new URL(sub)))) {
      try {
        const { body: subHtml, finalUrl: subFinal } = await fetchText(sub, { timeoutMs: 4500, maxBytes: 400_000 });
        const hit2 = detectEngine(subHtml, subFinal);
        if (hit2) return { engine: hit2.engine, bookingUrl: hit2.bookingUrl, status: 'ok' };
      } catch {
        /* ignore subpage failure */
      }
    }
    return { engine: 'none_detected', bookingUrl: null, status: 'ok' };
  } catch {
    return { engine: 'fetch_error', bookingUrl: null, status: 'error' };
  }
}

async function testLiveGolfmanager(bookingUrl: string): Promise<{ ok: boolean; host: string; slots: number; minPrice: number | null; currency?: string }> {
  let host = '';
  try {
    host = new URL(bookingUrl).hostname.toLowerCase();
  } catch {
    return { ok: false, host: '', slots: 0, minPrice: null };
  }
  const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  try {
    const res = await fetch(`https://${host}/ebookings/searchAvailability.api?idResourceType=1&start=${tomorrow}`, {
      headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { ok: false, host, slots: 0, minPrice: null };
    const data = (await res.json()) as { availability?: { slots: number; types?: { price?: number; onlyMembers?: boolean; onlyPackage?: boolean }[] }[] };
    if (!Array.isArray(data.availability)) return { ok: false, host, slots: 0, minPrice: null };
    const open = data.availability.filter((s) => s.slots >= 2);
    const prices = open
      .flatMap((s) => (s.types ?? []).filter((t) => !t.onlyMembers && !t.onlyPackage && typeof t.price === 'number' && t.price > 5).map((t) => t.price!));
    return { ok: open.length > 0, host, slots: open.length, minPrice: prices.length ? Math.min(...prices) : null };
  } catch {
    return { ok: false, host, slots: 0, minPrice: null };
  }
}

type OsmEl = { type: 'node' | 'way' | 'relation'; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };
const P = { node: 'n', way: 'w', relation: 'r' } as const;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let mirrorIdx = 0;

async function fetchOsmBox(box: [number, number, number, number]): Promise<OsmEl[]> {
  const [s, n, w, e] = box;
  const q = `[out:json][timeout:30];(nwr["leisure"="golf_course"](${s},${w},${n},${e}););out center tags;`;
  for (let attempt = 0; attempt < config.overpassUrls.length * 2; attempt++) {
    const url = config.overpassUrls[(mirrorIdx + attempt) % config.overpassUrls.length];
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': config.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: q }),
        signal: AbortSignal.timeout(25_000),
      });
      if (r.ok) {
        mirrorIdx = (mirrorIdx + attempt + 1) % config.overpassUrls.length;
        return ((await r.json()) as { elements: OsmEl[] }).elements ?? [];
      }
      if (r.status === 429 || r.status >= 500) await sleep(2000);
    } catch {
      await sleep(1000);
    }
  }
  return [];
}

const curatedIds = new Set(CURATED_GOLFS.map((g) => g.id));
const curatedHosts = new Set(
  CURATED_GOLFS.map((g) => {
    try {
      return g.bookingUrl ? new URL(g.bookingUrl).hostname.toLowerCase() : '';
    } catch {
      return '';
    }
  }).filter(Boolean),
);

const globalCounts: Record<string, number> = {};
const byZone: Record<string, { totalOsm: number; withWebsite: number; scanned: number; engines: Record<string, number> }> = {};
const discoveredClubs: {
  zone: string;
  country: string;
  engine: string;
  id: string;
  name: string;
  lat: number;
  lon: number;
  holes: number | null;
  website: string;
  phone: string | null;
  bookingUrl: string;
}[] = [];
const newLiveGolfmanager: {
  zone: string;
  id: string;
  name: string;
  lat: number;
  lon: number;
  holes: number | null;
  website: string;
  phone: string | null;
  bookingUrl: string;
  liveSlots: number;
  minPrice: number | null;
}[] = [];

// On balaie les zones ciblées (ou le filtre passé en 4e argument)
const targetZones = onlyZones
  ? ZONES.filter((z) => onlyZones.some((f) => z.name.toLowerCase().includes(f)))
  : ZONES.filter((z) =>
      [
        'Costa del Sol / Andalousie',
        'Algarve',
        'Majorque',
        'Costa Blanca',
        'Genève / Léman / Annecy',
        'Gand / Flandres',
        'Maroc',
        'Belek',
        'Île Maurice',
        'Dubaï / Sharjah',
        'Abu Dhabi',
        'Irlande (île entière)',
        'Écosse',
        'Floride',
        'Arizona',
        'Thaïlande',
      ].includes(z.name),
    );

for (const zone of targetZones) {
  if (!zone.box) continue; // zone « pays entier » : pas de rectangle à interroger
  console.error(`\n=== ${zone.name} (${zone.country}) ===`);
  const els = await fetchOsmBox(zone.box);
  await sleep(2500);
  const seenName = new Set<string>();
  const clubs = els
    .map((el) => {
      const t = el.tags ?? {};
      const name = latinName(t);
      const lat = el.center?.lat ?? el.lat;
      const lon = el.center?.lon ?? el.lon;
      if (!name || lat == null || lon == null || isNonGolfVenue(t, name)) return null;
      const norm = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (seenName.has(norm)) return null;
      seenName.add(norm);
      const website = t.website ?? t['contact:website'] ?? t.url ?? null;
      const phone = t.phone ?? t['contact:phone'] ?? null;
      const holes = t.holes ? Number(t.holes) || null : null;
      return { id: `osm-${P[el.type]}${el.id}`, name, lat, lon, holes, website, phone };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);

  const withSite = clubs.filter((c) => !!c.website);
  const sample = withSite.slice(0, maxPerZone);
  const zCounts: Record<string, number> = {};
  let idx = 0;

  async function worker() {
    while (idx < sample.length) {
      const c = sample[idx++];
      const res = await scanSite(c.website!);
      zCounts[res.engine] = (zCounts[res.engine] ?? 0) + 1;
      globalCounts[res.engine] = (globalCounts[res.engine] ?? 0) + 1;
      if (res.bookingUrl && ['brs', 'teeitup', 'golfmanager_live'].includes(res.engine)) {
        discoveredClubs.push({
          zone: zone.name,
          country: zone.country,
          engine: res.engine,
          id: c.id,
          name: c.name,
          lat: Math.round(c.lat * 1e5) / 1e5,
          lon: Math.round(c.lon * 1e5) / 1e5,
          holes: c.holes,
          website: /^https?:/i.test(c.website!) ? c.website! : `https://${c.website}`,
          phone: c.phone,
          bookingUrl: res.bookingUrl,
        });
      }

      if (res.engine === 'golfmanager_live' && res.bookingUrl && !curatedIds.has(c.id)) {
        const host = new URL(res.bookingUrl).hostname.toLowerCase();
        if (!curatedHosts.has(host)) {
          const live = await testLiveGolfmanager(res.bookingUrl);
          if (live.ok) {
            curatedHosts.add(host);
            newLiveGolfmanager.push({
              zone: zone.name,
              id: c.id,
              name: c.name,
              lat: Math.round(c.lat * 1e5) / 1e5,
              lon: Math.round(c.lon * 1e5) / 1e5,
              holes: c.holes,
              website: /^https?:/i.test(c.website!) ? c.website! : `https://${c.website}`,
              phone: c.phone,
              bookingUrl: `https://${host}/consumer/ebookings`,
              liveSlots: live.slots,
              minPrice: live.minPrice,
            });
            console.error(`  ⚡ NEW LIVE GOLFMANAGER: ${c.name} (${host}) -> ${live.slots} slots, min=${live.minPrice}`);
          }
        }
      }
    }
  }

  await Promise.all(Array.from({ length: 10 }, worker));
  byZone[zone.name] = { totalOsm: clubs.length, withWebsite: withSite.length, scanned: sample.length, engines: zCounts };
  const top = Object.entries(zCounts)
    .filter(([k]) => !['none_detected', 'fetch_error', 'robots_blocked'].includes(k))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k, v]) => `${k}:${v}`)
    .join(', ');
  console.error(`  scanned ${sample.length}/${withSite.length} (${clubs.length} OSM) -> ${top || 'aucun moteur détecté'}`);
}

const report = {
  generatedAt: new Date().toISOString(),
  maxPerZone,
  globalCounts: Object.fromEntries(Object.entries(globalCounts).sort((a, b) => b[1] - a[1])),
  byZone,
  discoveredClubs,
  newLiveGolfmanager,
};

writeFileSync(outPath, JSON.stringify(report, null, 2));
console.error(`\n✓ Rapport écrit dans ${outPath} (${newLiveGolfmanager.length} nouveaux clubs Golfmanager temps réel vérifiés !)`);
