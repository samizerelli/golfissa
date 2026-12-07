import type { CommunityPrice, Currency } from '../../shared/types.ts';
import { CURRENCIES } from '../../shared/types.ts';
import { db } from '../db/index.ts';
import { isPlausiblePrice } from '../lib/priceBounds.ts';

const MAX_AGE_DAYS = 180;
const MEDIAN_WINDOW_DAYS = 90;

const inList = (ids: string[]) => ids.map(() => '?').join(',');

interface PaidPriceRow {
  golf_id: string;
  amount: number;
  currency: string;
  holes: number;
  played_on: string;
  created_at: string;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function isValidPlayedOn(playedOn: string, now = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(playedOn)) return false;
  const t = Date.parse(`${playedOn}T12:00:00Z`);
  if (!Number.isFinite(t)) return false;
  // Autorise jusqu'à demain (décalage horaire) et jusqu'à 180 jours dans le passé
  const maxFuture = now.getTime() + 36 * 3600_000;
  const minPast = now.getTime() - MAX_AGE_DAYS * 86_400_000;
  return t <= maxFuture && t >= minPast;
}

/** Agrège les prix payés récents (< 180 j) par golf : préfère le 18 trous si disponible, et applique la médiane dès 3 retours. */
export async function latestCommunityPrices(golfIds: string[]): Promise<Map<string, CommunityPrice>> {
  const out = new Map<string, CommunityPrice>();
  if (!golfIds.length) return out;
  const cutoff = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
  const rows = await db.all<PaidPriceRow>(
    `SELECT golf_id, amount, currency, holes, played_on, created_at
     FROM golf_paid_prices
     WHERE golf_id IN (${inList(golfIds)}) AND created_at >= ?
     ORDER BY played_on DESC, created_at DESC`,
    ...golfIds,
    cutoff,
  );
  const byGolf = new Map<string, PaidPriceRow[]>();
  for (const r of rows) {
    if (!CURRENCIES.includes(r.currency as Currency)) continue;
    if (r.holes !== 9 && r.holes !== 18) continue;
    const list = byGolf.get(r.golf_id) ?? [];
    list.push(r);
    byGolf.set(r.golf_id, list);
  }
  const medianCutoffMs = Date.now() - MEDIAN_WINDOW_DAYS * 86_400_000;
  for (const [golfId, list] of byGolf) {
    // Préférence aux retours 18 trous récents ; repli sur le retour le plus récent (9 trous)
    const ref = list.find((r) => r.holes === 18) ?? list[0];
    const currency = ref.currency as Currency;
    const holes = ref.holes as 9 | 18;
    const sameBucket = list
      .filter((r) => r.holes === holes && r.currency === currency && new Date(r.created_at).getTime() >= medianCutoffMs)
      .slice(0, 25);
    const reports = Math.max(1, sameBucket.length);
    const amount = reports >= 3 ? Math.round(median(sameBucket.map((r) => Number(r.amount)))) : Math.round(Number(ref.amount));
    out.set(golfId, {
      amount,
      currency,
      holes,
      playedOn: ref.played_on,
      reports,
    });
  }
  return out;
}

export async function recordPaidPrice(input: {
  golfId: string;
  amount: number;
  currency: Currency;
  holes: 9 | 18;
  playedOn?: string | null;
  reporterHash: string;
}): Promise<{ ok: true; communityPrice: CommunityPrice | null } | { ok: false; error: 'implausible_price' | 'invalid_date' }> {
  const category = input.holes === 9 ? 'green_fee_9' : 'green_fee_18';
  if (!isPlausiblePrice(input.amount, input.currency, category)) {
    return { ok: false, error: 'implausible_price' };
  }
  const playedOn = input.playedOn?.trim() || new Date().toISOString().slice(0, 10);
  if (!isValidPlayedOn(playedOn)) {
    return { ok: false, error: 'invalid_date' };
  }
  const rounded = Math.round(input.amount * 100) / 100;
  await db.run(
    `INSERT INTO golf_paid_prices (golf_id, amount, currency, holes, played_on, reporter_hash)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (golf_id, played_on, reporter_hash)
     DO UPDATE SET amount = excluded.amount, currency = excluded.currency, holes = excluded.holes, created_at = now()`,
    input.golfId,
    rounded,
    input.currency,
    input.holes,
    playedOn,
    input.reporterHash,
  );
  const latest = (await latestCommunityPrices([input.golfId])).get(input.golfId) ?? null;
  return { ok: true, communityPrice: latest };
}
