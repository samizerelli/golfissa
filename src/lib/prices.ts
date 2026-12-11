import type { Currency, DayType, GolfSummary, PriceCategory, PriceRow, Season, VisitorClosure } from '../../shared/types';

export function seasonFor(highSeasonMonths: number[], date: Date): Exclude<Season, 'all'> | null {
  if (!highSeasonMonths.length) return null;
  return highSeasonMonths.includes(date.getMonth() + 1) ? 'high' : 'low';
}

export function dayTypeFor(date: Date): Exclude<DayType, 'all'> {
  const d = date.getDay();
  return d === 0 || d === 6 ? 'weekend' : 'weekday';
}

/** Catégorie de green fee principale : 18 trous si disponible, sinon 9 trous */
export function mainCategory(prices: PriceRow[]): PriceCategory | null {
  if (prices.some((p) => p.category === 'green_fee_18')) return 'green_fee_18';
  if (prices.some((p) => p.category === 'green_fee_9')) return 'green_fee_9';
  return null;
}

/** La date tombe-t-elle dans la période MM-JJ → MM-JJ de la ligne (période pouvant chevaucher le 1er janvier) ? */
export function inDateRange(p: Pick<PriceRow, 'fromDate' | 'toDate'>, date: Date) {
  if (!p.fromDate && !p.toDate) return true;
  const pad = (n: number) => String(n).padStart(2, '0');
  const d = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const a = p.fromDate ?? '01-01';
  const b = p.toDate ?? '12-31';
  return a <= b ? d >= a && d <= b : d >= a || d <= b;
}

const GREEN_FEE_CATEGORIES: ReadonlySet<PriceCategory> = new Set(['green_fee_18', 'green_fee_9', 'twilight']);

/**
 * Vrai lorsque tous les green fees publiés portent une période datée (fromDate / toDate)
 * et qu'aucun ne couvre la date cherchée (ex. Portmarnock fermé aux visiteurs d'octobre à mars,
 * Dooks réservé aux membres de mi-octobre à fin mars ; les options buggy/chariot sans date sont ignorées).
 */
export function isOutsideDatedPrices(prices: PriceRow[], date: Date): boolean {
  const positive = prices.filter((p) => p.amount > 0 && GREEN_FEE_CATEGORIES.has(p.category));
  if (!positive.length) return false;
  if (!positive.every((p) => Boolean(p.fromDate || p.toDate))) return false;
  return !positive.some((p) => inDateRange(p, date));
}

/** Fermeture saisonnière aux visiteurs qui couvre la date (site officiel du club), sinon null. */
export function visitorClosureOn(closures: VisitorClosure[] | undefined, date: Date): VisitorClosure | null {
  return closures?.find((c) => inDateRange(c, date)) ?? null;
}

/**
 * Quand aucun tarif ne couvre la date (voir isOutsideDatedPrices) : la période tarifée la plus proche de cette date,
 * avec la fourchette de ses green fees (9 ou 18 trous selon le filtre). Sert à afficher « tarif connu le plus proche »
 * clairement présenté comme valable pour une autre période : rien n'est extrapolé ni inventé.
 */
export function nearestDatedPrice(
  prices: PriceRow[],
  date: Date,
  holes: 'any' | '9' | '18',
  timeFrom?: string,
  timeTo?: string,
): { min: number; max: number; currency: Currency; fromDate: string; toDate: string; category: 'green_fee_18' | 'green_fee_9' } | null {
  const positive = prices.filter((p) => p.amount > 0 && p.fromDate && p.toDate);
  const wanted: PriceCategory = holes === '9' ? 'green_fee_9' : 'green_fee_18';
  let rows = positive.filter((p) => p.category === wanted);
  if (!rows.length) rows = positive.filter((p) => p.category === 'green_fee_18' || p.category === 'green_fee_9');
  if (!rows.length) rows = positive.filter((p) => p.category === 'twilight');
  if (!rows.length) return null;
  // Année bissextile (2024) pour que le 29 février (02-29) ne bascule pas au 1er mars
  const dayOfYear = (md: string) => {
    const [m, d] = md.split('-').map(Number);
    return Math.round((Date.UTC(2024, m - 1, d) - Date.UTC(2024, 0, 1)) / 86_400_000);
  };
  const target = Math.round((Date.UTC(2024, date.getMonth(), date.getDate()) - Date.UTC(2024, 0, 1)) / 86_400_000);
  const gap = (a: number, b: number) => Math.min(Math.abs(a - b), 366 - Math.abs(a - b));
  const distance = (p: PriceRow) => Math.min(gap(target, dayOfYear(p.fromDate!)), gap(target, dayOfYear(p.toDate!)));
  const best = rows.reduce((a, b) => (distance(b) < distance(a) ? b : a));
  const same = rows.filter((p) => p.fromDate === best.fromDate && p.toDate === best.toDate && p.currency === best.currency && p.category === best.category);
  // Si la période la plus proche a des tranches horaires, ne garder que celles qui recoupent la plage choisie (repli sur toutes si aucune ne recoupe)
  let pool = same;
  if (timeFrom && /^\d{1,2}:\d{2}$/.test(timeFrom)) {
    const toMin = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return h * 60 + m;
    };
    const s = toMin(timeFrom);
    const e = timeTo && /^\d{1,2}:\d{2}$/.test(timeTo) ? toMin(timeTo) : s;
    const timed = same.filter((p) => {
      if (!p.fromTime && !p.toTime) return true;
      const a = p.fromTime ? toMin(p.fromTime) : 0;
      const b = p.toTime ? toMin(p.toTime) : 24 * 60;
      return e > s ? a < e && b > s : a <= s && b > s;
    });
    if (timed.length) pool = timed;
  }
  const amounts = pool.map((p) => p.amount);
  return {
    min: Math.min(...amounts),
    max: Math.max(...amounts),
    currency: best.currency,
    fromDate: best.fromDate!,
    toDate: best.toDate!,
    category: best.category === 'green_fee_9' ? 'green_fee_9' : 'green_fee_18',
  };
}

/**
 * Toutes les lignes applicables à une date avec la meilleure spécificité (période datée, saison, type de jour).
 * Plusieurs lignes = plusieurs parcours ou formules au même moment (ex. Campo Norte / Campo Sur).
 */
export function applicablePrices(prices: PriceRow[], category: PriceCategory, highSeasonMonths: number[], date: Date): PriceRow[] {
  const season = seasonFor(highSeasonMonths, date);
  const day = dayTypeFor(date);
  const dated = prices.some((p) => p.category === category && (p.fromDate || p.toDate));
  const candidates = prices
    .filter((p) => p.category === category)
    .filter((p) => inDateRange(p, date))
    // Avec des périodes datées, la saison est déjà portée par la date
    .filter((p) => dated || p.season === 'all' || season === null || p.season === season)
    .filter((p) => p.dayType === 'all' || p.dayType === day)
    .map((p) => ({ p, score: (p.fromDate || p.toDate ? 4 : 0) + (p.season !== 'all' && p.season === season ? 2 : 0) + (p.dayType === day ? 1 : 0) }))
    .sort((a, b) => b.score - a.score);
  // Sans saison définie et avec des lignes saisonnières, on ne peut pas trancher : toutes sont possibles
  if (!dated && season === null && candidates.some((c) => c.p.season !== 'all')) return candidates.map((c) => c.p);
  const best = candidates[0]?.score;
  return candidates.filter((c) => c.score === best).map((c) => c.p);
}

/** Tarif applicable à une date : le moins cher parmi les lignes les plus spécifiques. */
export function priceFor(prices: PriceRow[], category: PriceCategory, highSeasonMonths: number[], date: Date) {
  return applicablePrices(prices, category, highSeasonMonths, date).sort((a, b) => a.amount - b.amount)[0] ?? null;
}

export function priceMatrix(prices: PriceRow[], category: PriceCategory) {
  const get = (season: Season, day: DayType) =>
    prices.find((p) => p.category === category && p.season === season && p.dayType === day) ??
    prices.find((p) => p.category === category && p.season === season && p.dayType === 'all') ??
    prices.find((p) => p.category === category && p.season === 'all' && p.dayType === day) ??
    prices.find((p) => p.category === category && p.season === 'all' && p.dayType === 'all') ??
    null;
  const seasonal = prices.some((p) => p.category === category && p.season !== 'all');
  const daily = prices.some((p) => p.category === category && p.dayType !== 'all');
  return {
    seasonal,
    daily,
    rows: (seasonal ? (['low', 'high'] as const) : (['all'] as const)).map((s) => ({
      season: s as Season,
      weekday: get(s, daily ? 'weekday' : 'all'),
      weekend: daily ? get(s, 'weekend') : null,
    })),
  };
}

/** Ligne de green fee la moins chère (pour « à partir de »), comparée en EUR */
export function cheapestGreenFee(g: GolfSummary, convert: (a: number, from: Currency, to?: Currency) => number | null) {
  const cat = mainCategory(g.prices) ?? (g.prices.some((p) => p.category === 'twilight' && p.amount > 0) ? 'twilight' : null);
  if (!cat) return null;
  const eur = (p: PriceRow) => convert(p.amount, p.currency, 'EUR') ?? p.amount;
  return g.prices.filter((p) => p.category === cat && p.amount > 0).sort((a, b) => eur(a) - eur(b))[0] ?? null;
}

/** Formate une date `MM-JJ` en date lisible courte (ex. `04-01` → `1 avr.`, `02-29` → `29 févr.`). */
export function formatMonthDay(mmdd: string, locale: string): string {
  const m = mmdd.match(/^(\d{2})-(\d{2})$/);
  if (!m) return mmdd;
  const d = new Date(`2024-${m[1]}-${m[2]}T12:00:00`);
  if (Number.isNaN(d.getTime())) return mmdd;
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

/** Formate une date ISO `AAAA-MM-JJ` (ex. `priceUpdatedAt`) selon la locale (ex. `05/12/2026`). */
export function formatObservedDate(isoDate: string, locale: string): string {
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate.slice(0, 10);
  return d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Formate une date ISO `AAAA-MM-JJ` en format court `JJ/MM` selon la locale (ex. `01/12`). */
export function formatShortObservedDate(isoDate: string, locale: string): string {
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate.slice(5, 10);
  return d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
}

/** Formate un horodatage ISO de vérification temps réel en heure locale `HH:MM` (ex. `09:42`). */
export function formatCheckedTime(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

/** Vrai si une ligne de prix correspond à la date cherchée (période datée, type de jour, saison). */
export function priceRowMatchesDate(p: PriceRow, highSeasonMonths: number[], date: Date): boolean {
  if (!inDateRange(p, date)) return false;
  if (p.dayType !== 'all' && p.dayType !== dayTypeFor(date)) return false;
  if (!p.fromDate && !p.toDate && p.season !== 'all') {
    const s = seasonFor(highSeasonMonths, date);
    if (s !== null && p.season !== s) return false;
  }
  return true;
}
