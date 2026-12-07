import type { Currency, PriceCategory } from '../../shared/types.ts';

/**
 * Plafonds de vraisemblance par devise (identiques à scripts/check-curated.mts).
 * Empêche les saisies aberrantes côté golfeurs (« prix payé ») et portail club.
 */
export const MAX_PRICE_BY_CURRENCY: Record<Currency, number> = {
  EUR: 1000,
  CHF: 1000,
  USD: 1000,
  GBP: 1000,
  CAD: 1500,
  AUD: 1500,
  NZD: 1500,
  SEK: 12000,
  NOK: 12000,
  DKK: 7500,
  ZAR: 18000,
  JPY: 150000,
  KRW: 1200000,
  MXN: 20000,
  AED: 4000,
  MAD: 10000,
  THB: 20000,
  MUR: 40000,
  CZK: 25000,
  PLN: 4000,
  HUF: 400000,
  CNY: 10000,
  INR: 100000,
  IDR: 20000000,
  MYR: 5000,
  PHP: 60000,
  VND: 30000000,
  TWD: 35000,
  BRL: 8000,
  ARS: 2000000,
  CLP: 1500000,
};

/** Plancher minimal pour un green fee (9 ou 18 trous), par devise. */
export const MIN_GREEN_FEE_BY_CURRENCY: Record<Currency, number> = {
  EUR: 5,
  CHF: 5,
  USD: 5,
  GBP: 5,
  CAD: 5,
  AUD: 5,
  NZD: 5,
  SEK: 50,
  NOK: 50,
  DKK: 35,
  ZAR: 80,
  JPY: 1000,
  KRW: 10000,
  MXN: 100,
  AED: 20,
  MAD: 50,
  THB: 150,
  MUR: 200,
  CZK: 200,
  PLN: 40,
  HUF: 3000,
  CNY: 100,
  INR: 300,
  IDR: 100000,
  MYR: 25,
  PHP: 300,
  VND: 200000,
  TWD: 300,
  BRL: 30,
  ARS: 5000,
  CLP: 5000,
};

export function isPlausiblePrice(amount: number, currency: Currency, category: PriceCategory = 'green_fee_18'): boolean {
  if (!Number.isFinite(amount)) return false;
  const max = MAX_PRICE_BY_CURRENCY[currency] ?? 1000;
  const isGreenFee = category === 'green_fee_18' || category === 'green_fee_9' || category === 'twilight';
  const min = isGreenFee ? (MIN_GREEN_FEE_BY_CURRENCY[currency] ?? 5) : 1;
  return amount >= min && amount <= max;
}
