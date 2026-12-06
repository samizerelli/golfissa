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
import { config } from '../config.ts';
import { fetchText } from '../lib/fetchText.ts';
import { extractPdfText } from '../lib/pdfText.ts';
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

const PRICE_LINK = /(green[-_ ]?fee|tarif|precio|rate|price|fees|preis|prijzen|tarieven|visitor|visiteur|guest|gasten|gäste|gaeste|料金|ビジター|그린피|요금|果岭费|果嶺費|价格|收费|harga|bảng[-_ ]?giá|bang[-_ ]?gia|pris|priser|avgift|hinnasto|hinnat|ceník|cenik|cennik|ceny|árak|prezzi|tariff|preço|preco|precios|tarifas|greenfee)/i;
const BAD_PRICE_LINK = /(facebook\.com|instagram\.com|twitter\.com|x\.com|youtube\.com|linkedin\.com|birdie[-_ ]?book|greenkeeping|gastronomie|restaurant|proshop|pro-shop|membership|subscription|join[-_ ]?us|societ|corporate|wedding|function|event|news|blog|trophy|trophee|tournoi|turnier|competition|privacy|cookie|contact|impressum|datenschutz|careers|jobs|login|account|member[-_ ]?area)/i;
const HOURS_LINK = /(horaire|horario|opening|hours|contact|contacto|öffnungs)/i;
const BOOKING_HOST =
  /(^|\.)(golfmanager\.com|chronogolf\.(com|eu|ca|fr)|viyagolf\.com|pccaddie\.net|albatros\.(de|eu)|golfbox\.(dk|net)|i-golf\.be|book\.golf|foreupsoftware\.com|teesnap\.net|teeitup\.(com|golf)|brsgolf\.com|intelligentgolf\.co\.uk|hub\.clubv1\.com|golfback\.com|imaster\.golf|teeone\.golf|cps\.golf|membersports\.com|tenfore\.golf|golf18network\.com|quick18\.com|ezlinks\.com|clubcaddie\.com|miclub\.com\.au|sweetspot\.io|nexxchange\.com|golfswitch\.com|primagolf\.fr|netgolf\.fr|ontee\.com|ciogolf\.com|tee-on\.com|dotgolf\.co\.nz|onegolf\.com\.au|e-golf4u\.nl|intogolf\.se|nexgolf\.fi|chelseareservations\.com|teetime\.cz|deemples\.com|clubmaster\.co\.za|handicaps\.co\.za|teeoff\.co\.za|golflan\.com|bookmytee\.com|smartscore\.kr|xgolf\.com|golfisto\.pl|gora\.golf\.rakuten\.co\.jp|reserve\.golfdigest\.co\.jp)$/i;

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
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    // Lettres accentuées en entités nommées (&Uacute;, &aacute;, &ntilde;, &ccedil;…) : sinon « J&Uacute;NIOR » échappe aux filtres
    .replace(/&([a-zA-Z])(acute|grave|circ|uml|tilde|cedil|ring|caron);/g, (_, c: string, k: string) =>
      `${c}${{ acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327', ring: '\u030a', caron: '\u030c' }[k]}`.normalize('NFC'),
    )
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
  'kč': 'CZK',
  czk: 'CZK',
  'zł': 'PLN',
  pln: 'PLN',
  ft: 'HUF',
  huf: 'HUF',
  cny: 'CNY',
  rmb: 'CNY',
  '元': 'CNY',
  inr: 'INR',
  '₹': 'INR',
  idr: 'IDR',
  rp: 'IDR',
  'rp.': 'IDR',
  myr: 'MYR',
  php: 'PHP',
  '₱': 'PHP',
  vnd: 'VND',
  'vnđ': 'VND',
  '₫': 'VND',
  'đ': 'VND',
  twd: 'TWD',
  'nt$': 'TWD',
  brl: 'BRL',
  'r$': 'BRL',
  ars: 'ARS',
  clp: 'CLP',
};

/** Résout les symboles régionaux ambigus (« $ » → CAD/AUD/NZD/MXN/ARS/CLP/TWD/USD, « ¥ » → CNY/JPY, « Rs » → INR/MUR, « RM » → MYR, « DH/Dhs » → MAD/AED, « kr » → SEK/NOK/DKK, « R » → ZAR). */
function regionalCurrency(raw: string, sourceUrl: string, countryHint?: string | null): Currency | null {
  const r = raw.toLowerCase().replace(/\.$/, '');
  const cc = countryHint?.toUpperCase() ?? '';
  if (r === 'mad') return 'MAD';
  let host = '';
  try {
    host = new URL(sourceUrl).hostname.toLowerCase();
  } catch {
    host = '';
  }
  if (r === '$') {
    if (cc === 'CA' || host.endsWith('.ca')) return 'CAD';
    if (cc === 'AU' || host.endsWith('.au')) return 'AUD';
    if (cc === 'NZ' || host.endsWith('.nz')) return 'NZD';
    if (cc === 'MX' || host.endsWith('.mx')) return 'MXN';
    if (cc === 'AR' || host.endsWith('.ar')) return 'ARS';
    if (cc === 'CL' || host.endsWith('.cl')) return 'CLP';
    if (cc === 'TW' || host.endsWith('.tw')) return 'TWD';
    return 'USD';
  }
  if (r === '¥' || r === '￥') {
    return cc === 'CN' || host.endsWith('.cn') ? 'CNY' : 'JPY';
  }
  if (r === 'rs') {
    if (cc === 'MU' || host.endsWith('.mu')) return 'MUR';
    if (cc === 'IN' || host.endsWith('.in')) return 'INR';
    return null;
  }
  if (r === 'rm') {
    return cc === 'MY' || host.endsWith('.my') ? 'MYR' : null;
  }
  if (r === 'dhs' || r === 'dh') {
    return cc === 'MA' || host.endsWith('.ma') ? 'MAD' : r === 'dhs' || cc === 'AE' || host.endsWith('.ae') ? 'AED' : null;
  }
  if (r === 'kr' || r === 'sek' || r === 'nok' || r === 'dkk') {
    if (r === 'sek' || cc === 'SE' || host.endsWith('.se')) return 'SEK';
    if (r === 'nok' || cc === 'NO' || host.endsWith('.no')) return 'NOK';
    if (r === 'dkk' || cc === 'DK' || host.endsWith('.dk')) return 'DKK';
    return null;
  }
  if (r === 'r') {
    return cc === 'ZA' || host.endsWith('.za') ? 'ZAR' : null;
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
  CZK: [300, 25000],
  PLN: [50, 4000],
  HUF: [4000, 400000],
  CNY: [100, 10000],
  INR: [500, 100000],
  IDR: [100000, 20000000],
  MYR: [40, 5000],
  PHP: [500, 60000],
  VND: [300000, 30000000],
  TWD: [400, 35000],
  BRL: [50, 8000],
  ARS: [5000, 2000000],
  CLP: [5000, 1500000],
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
  /(junior|\bjn?r\b|juvenil|j[oó]venes|jeunes?\b|youth|jugend|kinder|kids?\b|niñ|nino|infantil|menores|enfant|child|cadete|alevin|benjam|jeugd|student|studierende|sch[üu]ler|azubi|estudiant|étudiant|[eé]tudiant|universit|intermediate|sub-?\s?\d{2}|under\s?\d{2}|u\s?-?1[0-9]\b|moins de \d{2}|menos de \d{2}|[-<]\s?\d{2}\s?(?:años|ans|years)|senior|pro\b|profesional|socio|member|mitglied|medlem|aksjonær|aksjonaer|lid\b|abonn|abono|\babo\b|monat|annual|anual|bono|block|ticket|carnet|forfait|pack\b|pass\b|greenfeepas|strippenkaart|rittenkaart|torneo|tournament|turnier|league\s+rate|reciprocal|partnerclub|verbund|kooperation|begleitung|golfamore|golfh[äa]ftet|county\s+card|putting\s+green|driving\s*range|range\s*-?fee|temporary\s+green|temp\s+green|alquiler de taquilla|locker|residen|federad|affiliated|replay|extra\s+9|additional\s+9|two\s+rounds|36[\s-]*(?:holes?|trous?|loch)|military|veteran|ジュニア|シニア|メンバー|会員|学生|회원|주니어|青少年|会员|會員|-\s?\d{2}\s?%|\([2-9]\d?\s?x\)|\b(?:5|10|20)\s*(?:x\b|er\b|green\s?fee|keer|carnet|round|play))/;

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
  else if (/\b9[\s-]*(?:hoyos?|holes?|trous?|löcher|loch|buche|buracos?|hål|hull|huller|banen|jamek|jamky|dołk[óo]w|lyuk|reikää|reiän|h\b|t\b)|9洞|9홀/i.test(l) && !/\b18\b|18洞|18홀/.test(l)) category = 'green_fee_9';
  else if (/green\s?-?fee|\b18[\s-]*(?:hoyos?|holes?|trous?|löcher|loch|buche|buracos?|hål|hull|huller|banen|jamek|jamky|dołk[óo]w|lyuk|reikää|reiän|h\b|t\b)|18洞|18홀|ビジター|プレー料金|그린피|비회원|果岭费|果嶺費|打球费|球费|walking|riding/i.test(l)) category = 'green_fee_18';
  const highRe = /(temporada alta|high season|haute saison|peak|hochsaison|zomer|\bsummer\b|\bsommer\b|\bété\b|verano|estate)/;
  const lowRe = /(temporada baja|low season|basse saison|off.?peak|nebensaison|\bwinter\b|\bhiver\b|invierno|inverno)/;
  const season: Season = lowRe.test(l)
    ? 'low'
    : highRe.test(l)
      ? 'high'
      : highRe.test(b) && !lowRe.test(b)
        ? 'high'
        : lowRe.test(b) && !highRe.test(b)
          ? 'low'
          : 'all';
  const dayType: DayType = /(mon(?:day)?\s*(?:to|[-–])\s*sun(?:day)?|7\s*days|everyday|daily|tous les jours|täglich)/i.test(l)
    ? 'all'
    : /(fin de semana|weekend|week-end|wochenende|feiertag|samstag|sonntag|sábado|samedi|dimanche|saturday|sunday|bank\s*holiday|\bbh\b|fri\s?[-–]\s?sun|sat\s?[-–]\s?sun|sat\s*[,&/]\s*sun|festivo|feestdag|helg|土日|週末|周末|假日|주말|공휴일|akhir pekan|cuối tuần)/i.test(l)
      ? 'weekend'
      : /(laborable|weekday|semaine|werktag|montag|lundi|monday|mo\s?[-–]\s?fr|mon\s?[-–]\s?thu|mon\s?[-–]\s?fri|mon\s?[-–]\s?wed|weekdag|lunes a viernes|monday to friday|entre semana|feriale|vardag|平日|周中|주중|평일|hari kerja|ngày thường)/i.test(l)
        ? 'weekday'
        : 'all';
  return { category, season, dayType, suggested: category !== 'other' && !special };
}

function parseAmount(rawNum: string): number {
  const clean = rawNum.replace(/[.,][-–—]$/, '');
  const normalized = /^\d{1,3}(?:,\d{3}){1,2}$/.test(clean) ? clean.replace(/,/g, '') : clean.replace(',', '.');
  return Number(normalized);
}

function inCurrencyRange(amount: number, cur: Currency): boolean {
  if (!Number.isFinite(amount)) return false;
  const range = RANGE[cur];
  return range ? amount >= range[0] && amount <= range[1] : amount >= 5 && amount <= 2000;
}

const PRICE_TOKEN_RE =
  /(?:(€|£|NT\$|R\$|\$|฿|¥|￥|₩|₹|₱|₫|(?<![A-Za-z])(?:CHF|EUR|USD|CAD|AUD|NZD|GBP|SEK|NOK|DKK|ZAR|JPY|KRW|MXN|AED|DHS|MAD|THB|MUR|CZK|PLN|HUF|CNY|RMB|INR|IDR|MYR|PHP|VND|VNĐ|TWD|BRL|ARS|CLP|Rp\.?|Rs\.?|RM|kr\.?|R))\s?(\d{1,3}(?:,\d{3}){1,2}|\d{1,8}(?:[.,]\d{1,2}|[.,][-–—])?))|(?:(\d{1,3}(?:,\d{3}){1,2}|\d{1,8}(?:[.,]\d{1,2}|[.,][-–—])?)\s?(€|£|NT\$|R\$|\$|฿|¥|￥|円|元|₩|원|₹|₱|₫|(?:CHF|EUR|USD|CAD|AUD|NZD|GBP|SEK|NOK|DKK|ZAR|JPY|KRW|MXN|AED|DHS|MAD|THB|MUR|CZK|PLN|HUF|CNY|RMB|INR|IDR|MYR|PHP|VND|VNĐ|TWD|BRL|ARS|CLP|Kč|zł|Ft|kr\.?|baht|DH|euros|Fr\.|đ)(?![A-Za-z])))/gi;

/**
 * Normalise les formats numériques locaux avant extraction :
 * - coréen « 18만원 » / « 23.5만원 » → « 180000 KRW » / « 235000 KRW » ;
 * - milliers séparés par une espace ou un point devant une devise suffixe (« 1 500 Kč », « 2.500.000 ₫ », « 15 000 円 »)
 *   ou après une devise préfixe (« Rp 1.500.000 », « R$ 1.200 », « $ 85.000 », « ₹ 12.500 »).
 */
export function joinThousands(text: string): string {
  return text
    .replace(/(?<![\d.,])(\d{1,3}(?:[.,]\d)?)\s*만\s*원/g, (_, n: string) => `${Math.round(Number(n.replace(',', '.')) * 10000)} KRW`)
    .replace(
      /(?<![\d.,])(\d{1,3})(?:[ \u00a0\u202f.](\d{3}))(?:[ \u00a0\u202f.](\d{3}))?(?=(?:,-|,00)?\s?(?:Kč|CZK|zł|PLN|Ft\b|HUF|kr\b|kr\.|SEK|NOK|DKK|円|元|원|JPY|KRW|CNY|RMB|INR|₹|IDR|VND|VNĐ|₫|đ(?![A-Za-z])|PHP|₱|TWD|MYR|BRL|ARS|CLP))/g,
      (_, a, b, c) => `${a}${b}${c ?? ''}`,
    )
    .replace(
      /((?<![A-Za-z])(?:Rp\.?|IDR|VND|VNĐ|INR|Rs\.?|CLP|ARS|BRL|TWD|KRW|CNY|RMB)|R\$|NT\$|₹|₩)\s?(\d{1,3})(?:[ \u00a0\u202f.](\d{3}))(?:[ \u00a0\u202f.](\d{3}))?(?!\d)/gi,
      (_, cur, a, b, c) => `${cur} ${a}${b}${c ?? ''}`,
    )
    .replace(/(\$\s?)(\d{1,3})\.(\d{3})(?:\.(\d{3}))?(?!\d)/g, (_, cur, a, b, c) => `${cur}${a}${b}${c ?? ''}`);
}

export function extractTablePrices(rawHtml: string, sourceUrl: string, countryHint?: string | null): PriceFinding[] {
  const html = joinThousands(rawHtml);
  const out: PriceFinding[] = [];
  const BAD_TABLE = /(membership|subscription|annual\s+fee|cotisation|mitgliedschaft|society\s+pack|societies|buggy\s+hire|trolley|pro\s*shop|restaurant|dining|wine\s+list|menu\b|wedding|function\s+room|handicap\s+table|slope\s+rating|course\s+rating|scorecard|par\s+and\s+yardage)/i;
  const GF_TABLE_HINT = /(green\s?-?fee|visitor|visiteur|gäste|gaeste|gasten|tarif|preis|pris|cen[íi]k|hinnasto|18[\s-]*(?:holes?|trous?|loch|buche|hål|hull|jamek|hoyos|buracos)|9[\s-]*(?:holes?|trous?|loch|buche|hål|hull|jamek|hoyos|buracos)|twilight|weekday|weekend|ビジター|プレー料金|料金|그린피|果岭费|果嶺費|价格|harga|giá|bảng giá)/i;

  for (const tm of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const tableHtml = tm[1];
    const startIdx = tm.index ?? 0;
    const headingBefore = htmlToText(html.slice(Math.max(0, startIdx - 500), startIdx)).slice(-220);
    if (BAD_TABLE.test(headingBefore) && !/green\s?-?fee|visitor/i.test(headingBefore)) continue;

    // Extraire les lignes et cellules (en respectant colspan)
    const rows: { isHeader: boolean; cells: string[] }[] = [];
    for (const rm of tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells: string[] = [];
      let thCount = 0;
      let cellCount = 0;
      for (const cm of rm[1].matchAll(/<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
        cellCount++;
        if (cm[1].toLowerCase() === 'th') thCount++;
        const spanMatch = /colspan=["']?(\d+)/i.exec(cm[2]);
        const span = Math.min(6, Math.max(1, spanMatch ? Number(spanMatch[1]) : 1));
        const txt = htmlToText(cm[3]).replace(/\s*\|\s*/g, ' ').trim();
        cells.push(txt);
        for (let k = 1; k < span; k++) cells.push('');
      }
      if (cellCount >= 2 && cellCount <= 12) {
        rows.push({ isHeader: thCount > 0 && thCount >= cellCount / 2, cells });
      }
      if (rows.length > 60) break;
    }
    if (rows.length < 2) continue;

    // Identifier la ligne d'en-tête de colonnes
    const hasPrice = (s: string) => {
      PRICE_TOKEN_RE.lastIndex = 0;
      return PRICE_TOKEN_RE.test(s);
    };
    let headerIdx = -1;
    if (rows[0].isHeader || (!rows[0].cells.some(hasPrice) && rows[0].cells.filter(Boolean).length >= 2)) {
      headerIdx = 0;
    }
    const headers = headerIdx >= 0 ? rows[headerIdx].cells : [];
    const tableHeaderText = `${headingBefore} ${headers.join(' ')}`;
    if (BAD_TABLE.test(tableHeaderText) && !/green\s?-?fee|visitor/i.test(tableHeaderText)) continue;
    const isGfTable = GF_TABLE_HINT.test(tableHeaderText);

    // Devise explicite dans l'en-tête du tableau (ex. « Greenfee (€) ») pour les cellules numériques sans symbole
    let tableCur: Currency | null = null;
    const curHintMatch = /\((€|£|\$|EUR|GBP|USD|CAD|AUD|NZD|CHF|SEK|NOK|DKK|kr|ZAR|JPY|円|KRW|원|CNY|RMB|元|INR|₹|IDR|Rp|MYR|RM|PHP|₱|VND|₫|TWD|NT\$|BRL|R\$|ARS|CLP|CZK|Kč|PLN|zł|HUF|Ft)\)|\bin\s+(EUR|GBP|USD|CAD|AUD|NZD|CHF|SEK|NOK|DKK|ZAR|JPY|KRW|CNY|INR|IDR|MYR|PHP|VND|TWD|BRL|ARS|CLP|CZK|PLN|HUF)\b/i.exec(tableHeaderText);
    if (curHintMatch) {
      const sym = (curHintMatch[1] ?? curHintMatch[2]).trim();
      tableCur = regionalCurrency(sym, sourceUrl, countryHint) ?? CURRENCY[sym.toLowerCase()] ?? null;
    }

    for (let r = headerIdx + 1; r < rows.length; r++) {
      const cells = rows[r].cells;
      const rowLabel = cells[0] ?? '';
      if (!rowLabel && !headers.some(Boolean)) continue;
      if (SPECIAL_RATE.test(rowLabel.toLowerCase())) continue;

      for (let c = 1; c < cells.length; c++) {
        const cell = cells[c];
        if (!cell) continue;
        const colHeader = headers[c] ?? '';
        if (SPECIAL_RATE.test(colHeader.toLowerCase())) continue;

        const combinedLabel = [rowLabel, colHeader].filter(Boolean).join(' — ').slice(0, 90);
        if (!combinedLabel || combinedLabel.length < 3) continue;

        PRICE_TOKEN_RE.lastIndex = 0;
        const matches = [...cell.matchAll(PRICE_TOKEN_RE)];
        if (matches.length === 1) {
          const m = matches[0];
          const sym = m[1] ?? m[4];
          const regional = regionalCurrency(sym, sourceUrl, countryHint);
          if (!regional && /^(?:dh|kr\.?|r|rs\.?|rm)$/i.test(sym)) continue;
          const cur = regional ?? CURRENCY[sym.toLowerCase()] ?? 'EUR';
          const amount = parseAmount(m[2] ?? m[3]);
          if (!inCurrencyRange(amount, cur)) continue;
          const cls = classify(combinedLabel, tableHeaderText, combinedLabel);
          const category = cls.category === 'other' && isGfTable && !SPECIAL_RATE.test(combinedLabel.toLowerCase()) ? 'green_fee_18' : cls.category;
          const suggested = category !== 'other' && !SPECIAL_RATE.test(combinedLabel.toLowerCase());
          out.push({
            amount,
            currency: cur,
            label: combinedLabel,
            context: `${combinedLabel}: ${cell}`.slice(0, 160),
            sourceUrl,
            category,
            season: cls.season,
            dayType: cls.dayType,
            suggested,
          });
        } else if (matches.length === 0 && tableCur && isGfTable) {
          const bare = /^\s*(\d{1,3}(?:[ ,.\u00a0\u202f]\d{3}){1,2}|\d{2,8}(?:[.,]\d{1,2}|[.,][-–—])?)\s*$/.exec(cell);
          if (!bare) continue;
          const bareRaw = /^\d{1,3}(?:[ ,.\u00a0\u202f]\d{3}){1,2}$/.test(bare[1]) ? bare[1].replace(/[ ,.\u00a0\u202f]/g, '') : bare[1];
          const amount = parseAmount(bareRaw);
          if (!inCurrencyRange(amount, tableCur)) continue;
          const cls = classify(combinedLabel, tableHeaderText, combinedLabel);
          const category = cls.category === 'other' && !SPECIAL_RATE.test(combinedLabel.toLowerCase()) ? 'green_fee_18' : cls.category;
          if (category === 'other') continue;
          out.push({
            amount,
            currency: tableCur,
            label: combinedLabel,
            context: `${combinedLabel}: ${cell} ${tableCur}`.slice(0, 160),
            sourceUrl,
            category,
            season: cls.season,
            dayType: cls.dayType,
            suggested: !SPECIAL_RATE.test(combinedLabel.toLowerCase()),
          });
        }
      }
    }
  }
  const seen = new Set<string>();
  return out.filter((p) => {
    const k = `${p.label}|${p.amount}|${p.currency}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Montants avec devise + libellé qui les précède (« Greenfee 18 hoyos + buggy: 139€ »). */
export function findPrices(rawText: string, sourceUrl: string, countryHint?: string | null): PriceFinding[] {
  const text = joinThousands(rawText);
  const out: PriceFinding[] = [];
  const re = new RegExp(PRICE_TOKEN_RE.source, 'gi');
  for (const m of text.matchAll(re)) {
    // « 2,500 » / « 12,000 » : séparateur de milliers, « 45,50 » : décimales, « 60,- » : entier DE/NL/Nordic
    const rawNum = m[2] ?? m[3];
    const sym = m[1] ?? m[4];
    const regional = regionalCurrency(sym, sourceUrl, countryHint);
    if (!regional && /^(?:dh|kr\.?|r|rs\.?|rm)$/i.test(sym)) continue;
    const rawCur = regional ?? CURRENCY[sym.toLowerCase()] ?? 'EUR';
    const amount = parseAmount(rawNum);
    if (!inCurrencyRange(amount, rawCur)) continue;
    const cur = rawCur;
    const start = m.index!;
    // Libellé : texte depuis le dernier séparateur (« | », montant précédent) jusqu'au montant.
    // Dans un tableau HTML (« <td>18 Holes</td><td>£65</td> » → « 18 Holes | £65 »), la cellule juste avant le prix est vide :
    // on remonte d'une cellule uniquement si le séparateur juste avant était « | » (jamais après un autre prix).
    const before = text.slice(Math.max(0, start - 300), start);
    const sepRe =
      /\||(?:\d{1,3}(?:,\d{3}){1,2}|\d+(?:[.,]\d+|[.,][-–—])?)\s?(?:€|£|NT\$|R\$|\$|฿|¥|￥|円|元|₩|원|₹|₱|₫|(?:CHF|EUR|USD|CAD|AUD|NZD|GBP|SEK|NOK|DKK|ZAR|JPY|KRW|MXN|AED|DHS|MAD|THB|MUR|CZK|PLN|HUF|CNY|RMB|INR|IDR|MYR|PHP|VND|VNĐ|TWD|BRL|ARS|CLP|Kč|zł|Ft|kr\.?|baht|DH|euros|Fr\.|đ)(?![A-Za-z]))|(?:€|£|NT\$|R\$|\$|฿|¥|￥|₩|₹|₱|₫|(?<![A-Za-z])(?:CHF|EUR|USD|CAD|AUD|NZD|GBP|SEK|NOK|DKK|ZAR|JPY|KRW|MXN|AED|DHS|MAD|THB|MUR|CZK|PLN|HUF|CNY|RMB|INR|IDR|MYR|PHP|VND|VNĐ|TWD|BRL|ARS|CLP|Rp\.?|Rs\.?|RM|kr\.?|R))\s?\d+/i;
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

/** countryHint : pays du golf (ISO-2), pour lever l'ambiguïté des symboles régionaux (« $ » → AUD au lieu de USD, etc.) */
export async function extractFromSite(siteUrl: string, budgetMs = 9000, countryHint?: string | null): Promise<Extraction> {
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
      const tablePrices = extractTablePrices(body, finalUrl, countryHint);
      const prices = [...tablePrices, ...(tablePrices.some((p) => p.suggested) ? [] : findPrices(plain, finalUrl, countryHint)), ...pricesFromJsonLd(nodes, finalUrl)];
      if (prices.some((p) => p.suggested) && !result.pricingUrl) result.pricingUrl = finalUrl;
      result.prices.push(...prices);
      return { body, finalUrl };
    } catch (e) {
      result.pages.push({ url, status: 'error', note: (e as Error).message });
      return null;
    }
  };

  const scanPdf = async (url: string) => {
    const u = new URL(url);
    if (!(await robotsAllows(u))) {
      result.pages.push({ url, status: 'blocked', note: 'robots.txt' });
      return;
    }
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': config.userAgent, Accept: 'application/pdf,*/*;q=0.5' },
        signal: AbortSignal.timeout(Math.min(4000, Math.max(1200, left()))),
      });
      if (!res.ok) {
        result.pages.push({ url, status: 'error', note: `HTTP ${res.status}` });
        return;
      }
      const cl = Number(res.headers.get('content-length') ?? 0);
      if (cl > 3_000_000) {
        result.pages.push({ url, status: 'error', note: 'PDF > 3 Mo' });
        return;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 3_000_000) {
        result.pages.push({ url, status: 'error', note: 'PDF > 3 Mo' });
        return;
      }
      const plain = extractPdfText(buf);
      result.pages.push({ url: res.url || url, status: 'ok', note: 'PDF' });
      if (!plain) return;
      result.holes ??= findHoles(plain);
      const prices = findPrices(plain, res.url || url, countryHint);
      if (prices.some((p) => p.suggested) && !result.pricingUrl) result.pricingUrl = res.url || url;
      result.prices.push(...prices);
    } catch (e) {
      result.pages.push({ url, status: 'error', note: (e as Error).message });
    }
  };

  const pdfCandidates = new Map<string, { url: URL; text: string }>();
  const collectPdfs = (html: string, baseUrl: string) => {
    const b = new URL(baseUrl);
    for (const m of html.matchAll(/<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      try {
        const u = new URL(m[1], b);
        const txt = m[2].replace(/<[^>]+>/g, ' ').trim();
        if (!/\.pdf$/i.test(u.pathname)) continue;
        if (BAD_PRICE_LINK.test(u.href) || BAD_PRICE_LINK.test(txt)) continue;
        if (PRICE_LINK.test(u.pathname) || PRICE_LINK.test(txt)) {
          pdfCandidates.set(u.href, { url: u, text: txt });
        }
      } catch {
        /* ignore invalid URL */
      }
    }
  };

  const home = await scan(siteUrl);
  if (home) {
    collectPdfs(home.body, home.finalUrl);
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
    const priceLinks = unique
      .filter((a) => !BAD_PRICE_LINK.test(a.url.href) && !BAD_PRICE_LINK.test(a.text) && (PRICE_LINK.test(a.url.pathname) || PRICE_LINK.test(a.text)))
      .sort((a, b) => {
        const score = (x: { url: URL; text: string }) =>
          (/(green[-_ ]?fee|tarif|preis|rate|price|料金|그린피)/i.test(x.url.pathname) ? 10 : 0) +
          (/(green[-_ ]?fee|tarif|preis|rate|price|料金|그린피)/i.test(x.text) ? 5 : 0);
        return score(b) - score(a);
      })
      .slice(0, 3);
    const hourLinks = unique.filter((a) => (HOURS_LINK.test(a.url.pathname) || HOURS_LINK.test(a.text)) && !priceLinks.includes(a)).slice(0, 1);
    for (const a of [...priceLinks, ...hourLinks]) {
      if (left() < 1200) break;
      await new Promise((r) => setTimeout(r, 150)); // politesse entre deux pages du même site
      const sub = await scan(a.url.href);
      if (sub) collectPdfs(sub.body, sub.finalUrl);
    }
    // Si aucune grille suggérée en HTML (ou PDF dédié aux green fees repéré), on lit le meilleur PDF tarifaire
    if (!result.prices.some((p) => p.suggested) && pdfCandidates.size > 0 && left() >= 1500) {
      const bestPdf = [...pdfCandidates.values()].sort((a, b) => {
        const sc = (x: { url: URL; text: string }) =>
          (/(2026|2027)/i.test(x.url.pathname + ' ' + x.text) ? 8 : 0) +
          (/(green[-_ ]?fee|tarif|rate|precio)/i.test(x.url.pathname) ? 6 : 0);
        return sc(b) - sc(a);
      })[0];
      if (bestPdf) await scanPdf(bestPdf.url.href);
    }
  }
  result.phones = [...phones].slice(0, 3);
  result.emails = [...emails].filter((e) => !/example|wixpress|sentry/.test(e)).slice(0, 3);
  result.prices = result.prices.slice(0, 40);
  return result;
}
