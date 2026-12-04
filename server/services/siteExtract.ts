/**
 * Extraction de données factuelles depuis le site officiel d'un golf (tarifs, horaires, coordonnées).
 *
 * Règles :
 * - respect de robots.txt, User-Agent identifiable, 4 pages au maximum par site, ~9 s au total ;
 * - seules des données factuelles sont relevées (montants, horaires, téléphone, e-mail) — jamais les photos ni les textes ;
 * - rien n'est publié automatiquement : les propositions sont validées par un administrateur (une page peut
 *   mélanger green fees, abonnements et cours, l'attribution d'un montant peut être ambiguë).
 */
import type { Currency, PriceCategory, Season, DayType } from '../../shared/types.ts';
import { fetchText } from '../lib/fetchText.ts';
import { robotsAllows } from '../lib/robots.ts';

export interface PriceFinding {
  amount: number;
  currency: Currency;
  label: string;
  context: string;
  category: PriceCategory | 'other';
  season: Season;
  dayType: DayType;
  /** Proposé coché par défaut (catégorie reconnue et pas un tarif spécial : junior, abonnement…) */
  suggested: boolean;
  sourceUrl: string;
}

export interface Extraction {
  site: string;
  scannedAt: string;
  pages: { url: string; status: 'ok' | 'blocked' | 'error'; note?: string }[];
  prices: PriceFinding[];
  holes: number | null;
  phones: string[];
  emails: string[];
  openingHours: string | null;
  pricingUrl: string | null;
  bookingUrl: string | null;
}

const PRICE_LINK = /(tarif|precio|rate|price|green[-_ ]?fee|fees|preise|prijzen|tarieven|visitor|visiteur|guest|gasten|tee[-_ ]?time|book|booking|reserv)/i;
const HOURS_LINK = /(horaire|horario|opening|hours|contact|contacto|öffnungs)/i;
const BOOKING_HOST =
  /(^|\.)(golfmanager\.com|chronogolf\.(com|eu|ca|fr)|viyagolf\.com|pccaddie\.net|albatros\.de|golfbox\.(dk|net)|i-golf\.be|book\.golf|foreupsoftware\.com|teesnap\.net|teeitup\.(com|golf)|brsgolf\.com|intelligentgolf\.co\.uk|hub\.clubv1\.com|golfback\.com|imaster\.golf|teeone\.golf|cps\.golf|membersports\.com|tenfore\.golf|golf18network\.com|quick18\.com|ezlinks\.com)$/i;

const NON_BOOKING_HOST = /^(?:cdn\d*\.|members\.brsgolf\.com$|default\.hub\.clubv1\.com$|[^.]+\.designmode\.intelligentgolf\.co\.uk$)/i;
const NON_BOOKING_PATH = /(\.(?:jpe?g|png|gif|webp|svg|ico|css|js|pdf|woff2?)(?:$|\?)|^\/(?:widgets?(?:\/|$)|images\/|assets\/|static\/|login(?:\/|$)|account(?:\/|$)|opens(?:\/|$))|\/(?:members_home|opens_home)\.php|\/giftvouchers(?:\/|$)|\/widget(?:$|\?))/i;

function isBookingEngineUrl(u: URL): boolean {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  if (NON_BOOKING_HOST.test(u.hostname)) return false;
  if (NON_BOOKING_PATH.test(u.pathname + u.search)) return false;
  if (BOOKING_HOST.test(u.hostname)) return true;
  if (/(^|\.)golfnow\.com$/i.test(u.hostname) && /\/tee-times\/facility\//i.test(u.pathname)) return true;
  return false;
}

function htmlToText(html: string) {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|td|th|h\d)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&euro;/gi, '€')
    .replace(/&pound;/gi, '£')
    .replace(/&amp;/gi, '&')
    .replace(/&ndash;|&mdash;/gi, '–')
    .replace(/&rsquo;|&lsquo;|&#8217;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&oslash;/g, 'ø')
    .replace(/&Oslash;/g, 'Ø')
    .replace(/&aring;/g, 'å')
    .replace(/&Aring;/g, 'Å')
    .replace(/&aelig;/g, 'æ')
    .replace(/&AElig;/g, 'Æ')
    .replace(/&uuml;/g, 'ü')
    .replace(/&ouml;/g, 'ö')
    .replace(/&auml;/g, 'ä')
    .replace(/&szlig;/g, 'ß')
    .replace(/&eacute;/g, 'é')
    .replace(/&egrave;/g, 'è')
    .replace(/&ecirc;/g, 'ê')
    .replace(/&agrave;/g, 'à')
    .replace(/&ccedil;/g, 'ç')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

const CURRENCY: Record<string, Currency> = {
  '€': 'EUR',
  eur: 'EUR',
  euros: 'EUR',
  chf: 'CHF',
  'fr.': 'CHF',
  $: 'USD',
  usd: 'USD',
  cad: 'CAD',
  aud: 'AUD',
  nzd: 'NZD',
  '£': 'GBP',
  gbp: 'GBP',
  sek: 'SEK',
  nok: 'NOK',
  dkk: 'DKK',
  zar: 'ZAR',
  r: 'ZAR',
  jpy: 'JPY',
  '¥': 'JPY',
  '￥': 'JPY',
  '円': 'JPY',
  krw: 'KRW',
  '₩': 'KRW',
  '원': 'KRW',
  mxn: 'MXN',
  aed: 'AED',
  dhs: 'AED',
  mad: 'MAD',
  thb: 'THB',
  mur: 'MUR',
  '฿': 'THB',
  baht: 'THB',
};

/** Résout les symboles régionaux ambigus (« DH/Dhs » → MAD/AED, « kr » → SEK/NOK/DKK selon le TLD). */
function regionalCurrency(raw: string, sourceUrl: string): Currency | null {
  const r = raw.toLowerCase().replace(/\.$/, '');
  if (r === 'mad') return 'MAD';
  let host = '';
  try {
    host = new URL(sourceUrl).hostname.toLowerCase();
  } catch {
    host = '';
  }
  if (r === 'dhs' || r === 'dh') {
    return host.endsWith('.ma') ? 'MAD' : r === 'dhs' ? 'AED' : null;
  }
  if (r === 'kr' || r === 'sek' || r === 'nok' || r === 'dkk') {
    if (r === 'sek' || host.endsWith('.se')) return 'SEK';
    if (r === 'nok' || host.endsWith('.no')) return 'NOK';
    if (r === 'dkk' || host.endsWith('.dk')) return 'DKK';
    return null;
  }
  if (r === 'r') {
    return host.endsWith('.za') ? 'ZAR' : null;
  }
  return null;
}

/** Montant plausible pour un green fee dans la devise publiée */
const RANGE: Partial<Record<Currency, [number, number]>> = {
  AED: [40, 4000],
  MAD: [50, 10000],
  THB: [300, 20000],
  MUR: [500, 40000],
  SEK: [150, 10000],
  NOK: [150, 10000],
  DKK: [100, 7000],
  ZAR: [150, 15000],
  JPY: [2000, 150000],
  KRW: [20000, 1200000],
  MXN: [200, 20000],
};


/** Détecte le nombre de trous principal mentionné sur le site (36, 27, 18 ou 9). */
export function findHoles(text: string): number | null {
  const counts = new Map<number, number>();
  for (const m of text.matchAll(/\b(36|27|18|9)[\s-]*(?:holes?|trous?|hoyos?|löcher|loch|baans?)\b/gi)) {
    const n = Number(m[1]);
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  if (!counts.size) return null;
  for (const n of [36, 27, 18, 9]) {
    if ((counts.get(n) ?? 0) >= 2) return n;
  }
  for (const n of [18, 27, 36, 9]) {
    if (counts.has(n)) return n;
  }
  return null;
}

/**
 * Tarifs réservés à une catégorie de joueurs (juniors, étudiants, seniors, membres…) ou forfaits : jamais proposés
 * comme green fee, sinon un « 9 trous junior » à 15 € s'afficherait comme le prix du parcours.
 */
export const SPECIAL_RATE =
  /(junior|\bjn?r\b|juvenil|j[oó]venes|jeunes?\b|youth|jugend|kinder|kids?\b|niñ|nino|infantil|menores|enfant|child|cadete|alevin|benjam|jeugd|student|estudiant|étudiant|[eé]tudiant|universit|intermediate|sub-?\s?\d{2}|under\s?\d{2}|u\s?-?1[0-9]\b|moins de \d{2}|menos de \d{2}|[-<]\s?\d{2}\s?(?:años|ans|years)|senior|pro\b|profesional|socio|member|mitglied|medlem|aksjonær|aksjonaer|lid\b|abonn|abono|\babo\b|monat|annual|anual|bono|block|ticket|carnet|forfait|pack\b|pass\b|greenfeepas|strippenkaart|rittenkaart|torneo|tournament|turnier|reciprocal|partnerclub|verbund|kooperation|begleitung|golfamore|golfh[äa]ftet|county\s+card|putting\s+green|alquiler de taquilla|locker|residen|federad|affiliated|replay|extra\s+9|additional\s+9|two\s+rounds|36[\s-]*(?:holes?|trous?|loch)|military|veteran|-\s?\d{2}\s?%|\([2-9]\d?\s?x\)|\b(?:5|10|20)\s*(?:x\b|er\b|green\s?fee|keer|carnet|round|play))/;

/** Fin de la dernière occurrence d'un motif dans un texte (-1 si absent) */
function lastMatch(re: RegExp, text: string) {
  let at = -1;
  for (const m of text.matchAll(new RegExp(re.source, 'g'))) at = m.index! + m[0].length;
  return at;
}

/**
 * Ligne d'un tableau placée sous un titre « JUNIOR », « Estudiantes »… : le titre s'applique jusqu'au prochain
 * libellé de tarif général (green fee, visiteurs, adultes).
 */
function inSpecialSection(before: string) {
  const zone = before.slice(-200).toLowerCase();
  return lastMatch(SPECIAL_RATE, zone) > lastMatch(/green\s?-?fee|visit(?:or|ante|eur)|adult|general|público|public/, zone);
}

function classify(label: string, before: string, near = ''): Pick<PriceFinding, 'category' | 'season' | 'dayType' | 'suggested'> {
  const l = label.toLowerCase();
  const b = before.toLowerCase();
  // Libellé + texte juste autour du montant (titre de la ligne ou du tableau, précision après le prix)
  const special = SPECIAL_RATE.test(`${l} ${near.toLowerCase()}`);
  let category: PriceFinding['category'] = 'other';
  if (/twilight|crepuscul|tarde|afternoon|après-midi|avond/.test(l)) category = 'twilight';
  else if (/alquiler de palos|club hire|club rental|location de clubs|rental clubs|palos/.test(l)) category = 'club_rental';
  else if (/buggy|voiturette|cart\b|coche/.test(l) && !/green/.test(l)) category = 'buggy';
  else if (/trolley|carrito|chariot/.test(l)) category = 'trolley';
  else if (/bolas|range balls|balles|bucket|cubo/.test(l)) category = 'range_balls';
  else if (/clase|lesson|cours|lección/.test(l)) category = 'lesson';
  else if (/\b9[\s-]*(?:hoyos?|holes?|trous?|löcher|loch|buche|buracos?|hål|hull|banen|h\b)/i.test(l) && !/\b18\b/.test(l)) category = 'green_fee_9';
  else if (/green\s?-?fee|\b18[\s-]*(?:hoyos?|holes?|trous?|löcher|loch|buche|buracos?|hål|hull|banen|h\b)|ビジター|プレー料金|그린피|비회원|walking|riding|\bgreen\b/i.test(l)) category = 'green_fee_18';
  const ctx = `${b} ${l}`;
  const season: Season = /(temporada alta|high season|haute saison|peak|hochsaison|zomer)/.test(ctx)
    ? 'high'
    : /(temporada baja|low season|basse saison|off.?peak|nebensaison|winter|hiver)/.test(ctx)
      ? 'low'
      : 'all';
  const dayType: DayType = /(fin de semana|weekend|week-end|wochenende|feiertag|sábado|samedi|saturday|fri\s?[-–]\s?sun|sat\s?[-–]\s?sun|festivo|feestdag|helg|土日|週末|주말)/i.test(l)
    ? 'weekend'
    : /(laborable|weekday|semaine|werktag|mo\s?[-–]\s?fr|mon\s?[-–]\s?thu|mon\s?[-–]\s?fri|weekdag|lunes a viernes|monday to friday|entre semana|feriale|vardag|平日|주중)/i.test(l)
      ? 'weekday'
      : 'all';
  return { category, season, dayType, suggested: category !== 'other' && !special };
}

/** Montants avec devise + libellé qui les précède (« Greenfee 18 hoyos + buggy: 139€ »). */
export function findPrices(text: string, sourceUrl: string): PriceFinding[] {
  const out: PriceFinding[] = [];
  const re = /(?:(€|£|\$|฿|¥|￥|₩|CHF|EUR|USD|CAD|AUD|NZD|GBP|SEK|NOK|DKK|ZAR|JPY|KRW|MXN|AED|DHS|MAD|THB|MUR|kr\.?|\bR)\s?(\d{1,3},\d{3}|\d{1,6}(?:[.,]\d{1,2})?))|(?:(\d{1,3},\d{3}|\d{1,6}(?:[.,]\d{1,2})?)\s?(€|£|\$|฿|¥|￥|円|₩|원|CHF|EUR|USD|CAD|AUD|NZD|GBP|SEK|NOK|DKK|ZAR|JPY|KRW|MXN|AED|DHS|MAD|THB|MUR|kr\.?|baht|DH\b|euros|Fr\.))/gi;
  for (const m of text.matchAll(re)) {
    // « 2,500 » / « 12,000 » : séparateur de milliers, « 45,50 » : décimales
    const rawNum = m[2] ?? m[3];
    const num = /^\d{1,3},\d{3}$/.test(rawNum) ? rawNum.replace(',', '') : rawNum.replace(',', '.');
    const sym = m[1] ?? m[4];
    const regional = regionalCurrency(sym, sourceUrl);
    if (!regional && /^(?:dh|kr\.?|r)$/i.test(sym)) continue;
    const rawCur = regional ?? CURRENCY[sym.toLowerCase()] ?? 'EUR';
    let amount = Number(num);
    let cur: PriceFinding['currency'];
    // Montant gardé dans la devise publiée par le club (jamais converti)
    const range = RANGE[rawCur];
    if (range) {
      if (!Number.isFinite(amount) || amount < range[0] || amount > range[1]) continue;
      cur = rawCur;
    } else {
      if (!Number.isFinite(amount) || amount < 5 || amount > 2000) continue;
      cur = rawCur;
    }
    const start = m.index!;
    // Libellé : texte depuis le dernier séparateur (« | », montant précédent) jusqu'au montant.
    // Dans un tableau HTML (« <td>18 Holes</td><td>£65</td> » → « 18 Holes | £65 »), la cellule juste avant le prix est vide :
    // on remonte d'une cellule uniquement si le séparateur juste avant était « | » (jamais après un autre prix).
    const before = text.slice(Math.max(0, start - 300), start);
    const sepRe = /\||\d+(?:[.,]\d+)?\s?(?:€|£|\$|CHF|EUR|USD|GBP|AED|DHS)|(?:€|£|\$|AED)\s?\d+/;
    const segs = before.split(sepRe);
    let seg = (segs[segs.length - 1] ?? '').trim();
    let prevSeg = (segs[segs.length - 2] ?? '').slice(-80);
    if (seg.replace(/[:\-–—\s]/g, '').length < 3 && /\|\s*$/.test(before.slice(-10)) && prevSeg.trim().length >= 3) {
      seg = prevSeg.trim();
      prevSeg = (segs[segs.length - 3] ?? '').slice(-80);
    }
    const label = seg.replace(/[:\-–—]\s*$/, '').trim().slice(-90);
    if (!label || label.length < 3) continue;
    const after = text.slice(start + m[0].length, start + m[0].length + 40).split(sepRe)[0];
    out.push({
      amount,
      currency: cur,
      label,
      context: text.slice(Math.max(0, start - 120), start + m[0].length + 40).trim(),
      sourceUrl,
      ...classify(label, before, `${prevSeg} ${after}${inSpecialSection(before) ? ' junior' : ''}`),
    });
  }
  // Doublons exacts (même libellé, même montant)
  const seen = new Set<string>();
  return out.filter((p) => {
    const k = `${p.label}|${p.amount}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const DAYS: Record<string, string> = { monday: 'Mo', tuesday: 'Tu', wednesday: 'We', thursday: 'Th', friday: 'Fr', saturday: 'Sa', sunday: 'Su' };

/** Horaires depuis les données structurées schema.org (format compatible OSM opening_hours). */
function hoursFromJsonLd(nodes: Record<string, unknown>[]): string | null {
  for (const n of nodes) {
    if (typeof n.openingHours === 'string') return n.openingHours;
    if (Array.isArray(n.openingHours)) return n.openingHours.join('; ');
    const spec = n.openingHoursSpecification;
    if (Array.isArray(spec) && spec.length) {
      const parts = spec
        .map((s: Record<string, unknown>) => {
          const days = ([] as string[])
            .concat((s.dayOfWeek as string | string[]) ?? [])
            .map((d) => DAYS[String(d).split('/').pop()!.toLowerCase()])
            .filter(Boolean);
          const o = String(s.opens ?? '').slice(0, 5);
          const c = String(s.closes ?? '').slice(0, 5);
          return days.length && /^\d\d:\d\d$/.test(o) && /^\d\d:\d\d$/.test(c) ? `${days.join(',')} ${o}-${c}` : null;
        })
        .filter(Boolean);
      if (parts.length) return parts.join('; ');
    }
  }
  return null;
}

function jsonLdNodes(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const d = JSON.parse(m[1]);
      const walk = (x: unknown) => {
        if (Array.isArray(x)) x.forEach(walk);
        else if (x && typeof x === 'object') {
          nodes.push(x as Record<string, unknown>);
          if ('@graph' in (x as object)) walk((x as { '@graph': unknown })['@graph']);
        }
      };
      walk(d);
    } catch {
      /* JSON-LD invalide : ignoré */
    }
  }
  return nodes;
}

function pricesFromJsonLd(nodes: Record<string, unknown>[], sourceUrl: string): PriceFinding[] {
  const out: PriceFinding[] = [];
  for (const n of nodes) {
    const offers = ([] as unknown[]).concat(n.offers ?? []);
    for (const o of offers) {
      if (!o || typeof o !== 'object') continue;
      const rec = o as Record<string, unknown>;
      const rawVal = rec.price ?? rec.lowPrice;
      const rawCur = String(rec.priceCurrency ?? '').toLowerCase();
      const mapped: Currency | null | undefined = regionalCurrency(rawCur, sourceUrl) ?? CURRENCY[rawCur];
      let amount = Number(rawVal);
      if (!mapped || !Number.isFinite(amount)) continue;
      let currency: PriceFinding['currency'];
      const range = RANGE[mapped];
      if (range) {
        if (amount < range[0] || amount > range[1]) continue;
        currency = mapped;
      } else {
        if (amount < 10 || amount > 1000) continue;
        currency = mapped;
      }
      const label = String(rec.name ?? n.name ?? 'Green fee').trim().slice(0, 90);
      const cls = classify(label, 'green fee');
      out.push({
        amount,
        currency,
        label,
        context: label,
        sourceUrl,
        ...cls,
        category: cls.category === 'other' ? 'green_fee_18' : cls.category,
        suggested: cls.category === 'other' ? true : cls.suggested,
      });
    }
  }
  return out;
}

function findBookingUrlInHtml(html: string, base: URL): string | null {
  for (const m of html.matchAll(/(?:href|src)="([^"#]+)"/gi)) {
    try {
      const u = new URL(m[1], base);
      if (isBookingEngineUrl(u)) return u.href;
    } catch {
      /* ignore invalid URL */
    }
  }
  return null;
}

export async function extractFromSite(siteUrl: string, budgetMs = 9000): Promise<Extraction> {
  const started = Date.now();
  const left = () => budgetMs - (Date.now() - started);
  const result: Extraction = { site: siteUrl, scannedAt: new Date().toISOString(), pages: [], prices: [], holes: null, phones: [], emails: [], openingHours: null, pricingUrl: null, bookingUrl: null };
  const phones = new Set<string>();
  const emails = new Set<string>();

  const scan = async (url: string) => {
    const u = new URL(url);
    if (!(await robotsAllows(u))) {
      result.pages.push({ url, status: 'blocked', note: 'robots.txt' });
      return null;
    }
    try {
      const { body, finalUrl } = await fetchText(url, { timeoutMs: Math.min(4000, Math.max(1000, left())) });
      result.pages.push({ url: finalUrl, status: 'ok' });
      const base = new URL(finalUrl);
      result.bookingUrl ??= findBookingUrlInHtml(body, base);
      for (const m of body.matchAll(/href="tel:([+\d\s().-]{6,25})"/gi)) phones.add(m[1].trim());
      for (const m of body.matchAll(/href="mailto:([^"?]+@[^"?]+)"/gi)) emails.add(decodeURIComponent(m[1]).trim().toLowerCase());
      const nodes = jsonLdNodes(body);
      for (const n of nodes) {
        if (typeof n.telephone === 'string') phones.add(n.telephone);
        if (typeof n.email === 'string') emails.add(n.email.replace(/^mailto:/, '').toLowerCase());
      }
      result.openingHours ??= hoursFromJsonLd(nodes);
      const plain = htmlToText(body);
      result.holes ??= findHoles(plain);
      const prices = [...findPrices(plain, finalUrl), ...pricesFromJsonLd(nodes, finalUrl)];
      if (prices.some((p) => p.suggested) && !result.pricingUrl) result.pricingUrl = finalUrl;
      result.prices.push(...prices);
      return { body, finalUrl };
    } catch (e) {
      result.pages.push({ url, status: 'error', note: (e as Error).message });
      return null;
    }
  };

  const home = await scan(siteUrl);
  if (home) {
    const base = new URL(home.finalUrl);
    const anchors = [...home.body.matchAll(/<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi)]
      .map((m) => {
        try {
          return { url: new URL(m[1], base), text: m[2].replace(/<[^>]+>/g, ' ').trim() };
        } catch {
          return null;
        }
      })
      .filter((a): a is { url: URL; text: string } => !!a);
    const sameHost = anchors.filter(
      (a) => a.url.hostname.replace(/^www\./, '') === base.hostname.replace(/^www\./, '') && !/\.(pdf|jpe?g|png|webp|zip)$/i.test(a.url.pathname),
    );
    const unique = [...new Map(sameHost.map((a) => [a.url.origin + a.url.pathname, a])).values()];
    const priceLinks = unique.filter((a) => PRICE_LINK.test(a.url.pathname) || PRICE_LINK.test(a.text)).slice(0, 3);
    const hourLinks = unique.filter((a) => (HOURS_LINK.test(a.url.pathname) || HOURS_LINK.test(a.text)) && !priceLinks.includes(a)).slice(0, 1);
    for (const a of [...priceLinks, ...hourLinks]) {
      if (left() < 1200) break;
      await new Promise((r) => setTimeout(r, 150)); // politesse entre deux pages du même site
      await scan(a.url.href);
    }
  }
  result.phones = [...phones].slice(0, 3);
  result.emails = [...emails].filter((e) => !/example|wixpress|sentry/.test(e)).slice(0, 3);
  result.prices = result.prices.slice(0, 40);
  return result;
}
