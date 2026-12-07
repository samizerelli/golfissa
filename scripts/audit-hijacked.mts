/**
 * Veille mensuelle : détecte les sites de golf rachetés (casino, jeux d'argent, paris, domaine à vendre ou parqué…)
 * dans le répertoire mondial et dans les fiches vérifiées.
 *
 * Usage :
 *   npx tsx scripts/audit-hijacked.mts scan  <rapport.jsonl> [parallélisme=24]
 *   npx tsx scripts/audit-hijacked.mts apply <ids.txt>        (retire le site des fiches listées, une id par ligne)
 *
 * Le scan ne modifie rien : il classe chaque site suspect en « sure » (titre de jeux d'argent ou de domaine à vendre,
 * hors liste blanche des vrais complexes golf + casino) ou « review » (à vérifier à la main).
 * Le retrait se fait par fiche (jamais par domaine), après relecture humaine du rapport.
 * robots.txt n'est pas consulté pour la seule page d'accueil (lecture équivalente à un clic sur le lien affiché),
 * User-Agent GolFissa/1.0 identifiable.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { CURATED_GOLFS } from '../server/db/curatedData.ts';
import { fetchText } from '../server/lib/fetchText.ts';

const WORLD = 'server/data/world-golfs.ndjson.gz';
const [mode, arg, parArg] = process.argv.slice(2);

/** Vocabulaire des pages de jeux d'argent / domaines à vendre (plusieurs langues, dont l'indonésien très fréquent) */
const GAMBLING =
  /betting|bookmaker|casino|kazino|казино|\bslots?\b|slot ?gacor|togel|\btoto\b|judi|gacor|maxwin|situs|daftar|bandar|poker|pokies|parlay|sbobet|sportsbook|wager|gamstop|gambling|aviator|bahis|deneme bonusu|paris sportif|plinko|crypto casino/i;
const PARKED = /for sale|domain (?:is )?for sale|buy this domain|dominio in vendita|domain kaufen|parked|hugedomains|sedo\.com|dan\.com|afternic|above\.com marketplace|registrant whois/i;
/** Vrais golfs liés à un casino ou à une ville nommée Casino */
const WHITELIST = /northernwaterscasino|baymillscasinos|risingstarcasino|dakotamagic|steugene\.ca|graceland\.co\.za|casinogolfclub\.com\.au|fantasyspringsresort/i;

interface Site {
  id: string;
  name: string;
  country: string | null;
  website: string;
  curated: boolean;
}

function sites(): Site[] {
  const out = new Map<string, Site>();
  const rows = zlib.gunzipSync(fs.readFileSync(WORLD)).toString().split('\n').filter(Boolean);
  for (const l of rows) {
    const r = JSON.parse(l) as { id: string; name: string; country?: string; website?: string | null };
    if (r.website) out.set(r.id, { id: r.id, name: r.name, country: r.country ?? null, website: r.website, curated: false });
  }
  for (const g of CURATED_GOLFS as { id: string; name: string; website?: string | null }[])
    if (g.website) out.set(g.id, { id: g.id, name: g.name, country: null, website: g.website, curated: true });
  return [...out.values()];
}

if (mode === 'scan') {
  const list = sites();
  const par = Number(parArg ?? 24);
  const found: string[] = [];
  let i = 0;
  let done = 0;
  const t0 = Date.now();
  const worker = async () => {
    while (i < list.length) {
      const s = list[i++];
      try {
        const { body } = await fetchText(s.website, { timeoutMs: 12_000 });
        const title = (/<title[^>]*>([^<]*)/i.exec(body)?.[1] ?? '').trim();
        const text = body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
        const hits = (text.match(new RegExp(GAMBLING.source, 'gi')) ?? []).length;
        const titleBad = GAMBLING.test(title) || PARKED.test(title);
        if ((titleBad || hits >= 3) && !WHITELIST.test(s.website))
          found.push(JSON.stringify({ ...s, title, hits, verdict: titleBad ? 'sure' : 'review' }));
      } catch {
        /* site injoignable : pas un rachat avéré, ignoré */
      }
      if (++done % 500 === 0) console.log(`… ${done}/${list.length} sites · ${found.length} suspects · ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  };
  await Promise.all(Array.from({ length: par }, worker));
  fs.writeFileSync(arg, found.join('\n') + (found.length ? '\n' : ''));
  const sure = found.filter((l) => l.includes('"verdict":"sure"')).length;
  console.log(`FIN ${list.length} sites · ${sure} rachats sûrs · ${found.length - sure} à vérifier → ${arg}`);
  process.exit(0);
}

if (mode === 'apply') {
  const ids = new Set(fs.readFileSync(arg, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean));
  const host = (u?: string | null) => {
    try {
      return u ? new URL(u).host.replace(/^www\./, '') : '';
    } catch {
      return '';
    }
  };
  const rows = zlib.gunzipSync(fs.readFileSync(WORLD)).toString().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let n = 0;
  for (const r of rows) {
    if (!ids.has(r.id) || !r.website) continue;
    const h = host(r.website);
    if (host(r.pricingUrl) === h) {
      r.prices = [];
      r.pricingUrl = null;
    }
    if (host(r.bookingUrl) === h) r.bookingUrl = null;
    r.website = null;
    n++;
  }
  fs.writeFileSync(WORLD, zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { level: 9 }));
  const curated = (CURATED_GOLFS as { id: string }[]).filter((g) => ids.has(g.id)).map((g) => g.id);
  console.log(`${n} sites retirés du répertoire mondial (incrémenter WORLD_DATA_VERSION).`);
  if (curated.length) console.log(`⚠ Fiches vérifiées à corriger à la main dans server/db/curated*.ts : ${curated.join(', ')}`);
  process.exit(0);
}

console.error('Usage : audit-hijacked.mts scan <rapport.jsonl> [parallélisme] | apply <ids.txt>');
process.exit(1);
