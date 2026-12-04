/**
 * Enrichissement du répertoire mondial depuis les sites officiels des clubs (prix green-fee + moteur de réservation).
 *
 * - Ne lit que les golfs du/des pays demandés ayant un site, sans prix et sans moteur temps réel.
 * - extractFromSite respecte robots.txt page par page et s'identifie avec le User-Agent GolFissa (jamais usurpé).
 * - Aucun prix inventé : seuls les green-fees 18 trous / 9 trous / twilight reconnus, plausibles et dans la devise
 *   du pays du club sont retenus (un « € » sur un site britannique, par ex. un séjour à l'étranger, est ignoré).
 * - Reprise automatique : chaque site lu est ajouté au fichier de résultats (JSONL) ; une relance saute les déjà lus.
 *
 * Usage :
 *   npx tsx scripts/enrich-world.mts scan  <resultats.jsonl> US,GB,IE,AU,NZ,CA [parallélisme=24]
 *   npx tsx scripts/enrich-world.mts merge <resultats.jsonl>   (met à jour public/data/world-golfs.ndjson.gz)
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { isPlausiblePrice } from '../server/lib/priceBounds.ts';
import { extractFromSite, type PriceFinding } from '../server/services/siteExtract.ts';
import { isLiveBookingUrl } from '../shared/engines.ts';

const WORLD = 'public/data/world-golfs.ndjson.gz';
const [mode, outPath, countriesArg, parArg] = process.argv.slice(2);
if (!mode || !outPath) {
  console.error('Usage : enrich-world.mts scan|merge|clean <resultats.jsonl|-> [pays] [parallélisme]');
  process.exit(1);
}

const LOCAL_CURRENCY: Record<string, string> = { US: 'USD', GB: 'GBP', IE: 'EUR', AU: 'AUD', NZ: 'NZD', CA: 'CAD', IM: 'GBP', JE: 'GBP', GG: 'GBP' };

interface Price {
  category: string;
  season: string;
  dayType: string;
  amount: number;
  currency: string;
  note: string | null;
}
interface Result {
  id: string;
  at: string;
  prices: Price[];
  pricingUrl: string | null;
  bookingUrl: string | null;
  pages: number;
  blocked: number;
  errors: number;
}

const readWorld = () =>
  zlib
    .gunzipSync(fs.readFileSync(WORLD))
    .toString()
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

// Bornes plus strictes que l'app pour un relevé automatique de masse (un doute → pas de prix)
const BOUNDS: Record<string, [number, number]> = { USD: [15, 1000], GBP: [10, 450], EUR: [10, 500], AUD: [15, 600], NZD: [15, 700], CAD: [15, 600] };
/** Le libellé doit parler d'un green-fee / d'une partie */
const GOLF_LABEL = /hole|green|fee|visitor|round|guest|affiliate|non[- ]?member|standard|adult|weekday|weekend|twilight|rate|social|casual|public|resident|18|nine|eighteen/i;
/** Location de matériel, cotisations, cours, restauration… : jamais un green-fee */
const NOT_GREEN_FEE =
  /trundler|trolley|cart|buggy|hire|rental|locker|club(?:s)? hire|ball|range|lesson|coach|membership|subscription|annual|joining|levy|voucher|gift|food|drink|meal|lunch|dinner|bar\b|room|lodg|accommodation|stay|package|junior|student|tertiary|senior|pensioner|concession|disc golf|footgolf|foot golf|mini ?golf|rider|2nd 9|second (?:9|nine)|replay|child|kids|enthusiast|loyal|frequent|played here|seater|\bclubs?\b|\bGC\b|reciprocal|under \d|u\d\d\b|(?<!non[- ]?)affiliat|member(?!s? of the public)(?<!non[- ]?member)/i;
/** Site piraté ou publicité (casino, paris…) : aucun prix de ce site n'est retenu */
const SPAM = /casino|slot|betting|poker|jackpot|bonus|viagra|crypto|loan/i;
/** Parcours de 3, 6, 11, 12… trous, ou « back 9 » : ni un 18 ni un 9 trous classique ; repas inclus : pas un green-fee seul */
const ODD_HOLES = /\b(?:3|6|11|12|27|36)[- ]?holes?\b|\b(?:back|front)\s?(?:9|nine)\b|sandwich|breakfast|\btea\b|coffee|bacon/i;
/** Revérifie un prix déjà retenu à partir de son libellé (filtres ajoutés après une lecture) */
const keepNote = (p: Price) => !p.note || (!NOT_GREEN_FEE.test(p.note) && !ODD_HOLES.test(p.note));

function selectPrices(findings: PriceFinding[], country: string): Price[] {
  const want = LOCAL_CURRENCY[country];
  if (findings.some((f) => SPAM.test(`${f.label} ${f.context}`))) return [];
  const buckets = new Map<string, Price>();
  for (const f of findings) {
    if (!f.suggested) continue;
    if (f.category !== 'green_fee_18' && f.category !== 'green_fee_9' && f.category !== 'twilight') continue;
    if (want && f.currency !== want) continue;
    if (!isPlausiblePrice(f.amount, f.currency, f.category)) continue;
    const [lo, hi] = BOUNDS[f.currency] ?? [10, 1000];
    if (f.amount < lo || f.amount > hi) continue;
    const label = f.label ?? '';
    if (!GOLF_LABEL.test(label) || NOT_GREEN_FEE.test(label) || ODD_HOLES.test(label)) continue;
    // Le libellé cite un autre montant que celui relevé (ex. « $50 — 9 Hole » relevé à 30) : ambigu, ignoré
    const other = [...label.matchAll(/[$£€]\s?(\d{1,4})(?:\.\d{2})?|(\d{1,4})(?:\.\d{2})?\s?(?:USD|GBP|EUR|AUD|NZD|CAD)\b/g)].map((m) => Number(m[1] ?? m[2]));
    if (other.some((v) => Math.round(v) !== Math.round(f.amount))) continue;
    const key = `${f.category}|${f.dayType}|${f.season}`;
    const prev = buckets.get(key);
    if (!prev || f.amount < prev.amount)
      buckets.set(key, { category: f.category, season: f.season, dayType: f.dayType, amount: Math.round(f.amount), currency: f.currency, note: f.label?.slice(0, 120) || null });
  }
  const out = [...buckets.values()];
  // Cohérence : un 9 trous plus cher que le 18 trous le moins cher du même club est une erreur de lecture
  const min18 = Math.min(...out.filter((p) => p.category === 'green_fee_18').map((p) => p.amount));
  return out.filter((p) => !(p.category === 'green_fee_9' && p.amount > min18)).slice(0, 4);
}

if (mode === 'scan') {
  const countries = new Set((countriesArg ?? 'US,GB,IE,AU,NZ,CA').split(',').map((s) => s.trim().toUpperCase()));
  const par = Number(parArg ?? 24);
  const done = new Set<string>(
    fs.existsSync(outPath)
      ? fs
          .readFileSync(outPath, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l).id)
      : [],
  );
  const todo = readWorld().filter(
    (w) => countries.has(w.country) && w.website && !(w.prices?.length) && !isLiveBookingUrl(w.bookingUrl) && !done.has(w.id),
  );
  // Alternance des pays pour que les premiers résultats soient représentatifs
  todo.sort((a, b) => (a.id < b.id ? -1 : 1));
  console.log(`${todo.length} sites à lire (${done.size} déjà lus) · parallélisme ${par}`);
  const out = fs.createWriteStream(outPath, { flags: 'a' });
  let i = 0;
  let n = 0;
  let priced = 0;
  let booking = 0;
  const t0 = Date.now();
  const worker = async () => {
    while (i < todo.length) {
      const w = todo[i++];
      let r: Result;
      try {
        const ex = await extractFromSite(w.website, 9000, w.country);
        r = {
          id: w.id,
          at: new Date().toISOString().slice(0, 10),
          prices: selectPrices(ex.prices, w.country),
          pricingUrl: ex.pricingUrl,
          bookingUrl: ex.bookingUrl,
          pages: ex.pages.filter((p) => p.status === 'ok').length,
          blocked: ex.pages.filter((p) => p.status === 'blocked').length,
          errors: ex.pages.filter((p) => p.status === 'error').length,
        };
      } catch {
        r = { id: w.id, at: new Date().toISOString().slice(0, 10), prices: [], pricingUrl: null, bookingUrl: null, pages: 0, blocked: 0, errors: 1 };
      }
      out.write(JSON.stringify(r) + '\n');
      n++;
      if (r.prices.length) priced++;
      if (r.bookingUrl) booking++;
      if (n % 100 === 0) console.log(`${n}/${todo.length} · ${priced} avec prix · ${booking} liens de réservation · ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  };
  await Promise.all(Array.from({ length: par }, worker));
  out.end();
  console.log(`FIN ${n} sites · ${priced} avec prix · ${booking} liens de réservation`);
  process.exit(0);
}

if (mode === 'merge') {
  const results = new Map<string, Result>();
  for (const l of fs.readFileSync(outPath, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(l) as Result;
    results.set(r.id, r);
  }
  const world = readWorld();
  let addedPrices = 0;
  let addedLive = 0;
  let addedLinks = 0;
  for (const w of world) {
    const r = results.get(w.id);
    if (!r) continue;
    r.prices = r.prices.filter(keepNote);
    if (r.prices.length && !(w.prices?.length)) {
      w.prices = r.prices;
      w.pricingUrl = r.pricingUrl ?? w.website;
      w.priceUpdatedAt = r.at;
      addedPrices++;
    }
    if (r.bookingUrl && !w.bookingUrl) {
      w.bookingUrl = r.bookingUrl;
      addedLinks++;
      if (isLiveBookingUrl(r.bookingUrl)) addedLive++;
    }
  }
  fs.writeFileSync(WORLD, zlib.gzipSync(world.map((w) => JSON.stringify(w)).join('\n') + '\n', { level: 9 }));
  console.log(`Fusion : +${addedPrices} golfs avec prix · +${addedLinks} liens de réservation (dont ${addedLive} temps réel)`);
  process.exit(0);
}

// Nettoyage : réapplique les filtres de libellé, de devise et de bornes à tous les prix déjà présents dans le répertoire
if (mode === 'clean') {
  const world = readWorld();
  let removedPrices = 0;
  let lostAll = 0;
  for (const w of world) {
    // Filtres de libellé rédigés en anglais : uniquement les pays anglophones
    if (!w.prices?.length || !LOCAL_CURRENCY[w.country]) continue;
    const want = LOCAL_CURRENCY[w.country];
    const before = w.prices.length;
    let kept: Price[] = w.prices.filter((p: Price) => {
      if (!['green_fee_18', 'green_fee_9', 'twilight'].includes(p.category)) return true;
      const [lo, hi] = BOUNDS[p.currency] ?? [0, Infinity];
      if (p.amount < lo || p.amount > hi) return false;
      if (want && p.currency !== want) return false;
      return keepNote(p) && !SPAM.test(p.note ?? '');
    });
    const min18 = Math.min(...kept.filter((p) => p.category === 'green_fee_18').map((p) => p.amount));
    kept = kept.filter((p) => !(p.category === 'green_fee_9' && p.amount > min18));
    removedPrices += before - kept.length;
    if (!kept.some((p) => ['green_fee_18', 'green_fee_9', 'twilight'].includes(p.category))) {
      lostAll++;
      w.prices = [];
      w.pricingUrl = null;
      w.priceUpdatedAt = null;
    } else w.prices = kept;
  }
  fs.writeFileSync(WORLD, zlib.gzipSync(world.map((w) => JSON.stringify(w)).join('\n') + '\n', { level: 9 }));
  console.log(`Nettoyage : ${removedPrices} prix douteux retirés · ${lostAll} golfs n'ont plus aucun prix fiable`);
  process.exit(0);
}
