import type { Currency, RatesResponse } from '../../shared/types.ts';
import { cached } from '../lib/cache.ts';
import { fetchJson } from '../lib/http.ts';

/** Taux de change de référence de la BCE via Frankfurter (gratuit, sans clé). */
export async function getRates(): Promise<RatesResponse> {
  const { value } = await cached('rates:eur:v3', async () => {
    const data = await fetchJson<{ date: string; rates: Partial<Record<Currency, number>> }>(
      'https://api.frankfurter.dev/v1/latest?base=EUR&symbols=CHF,USD,GBP,THB',
      { timeoutMs: 8000 },
    );
    const { CHF, USD, GBP, THB } = data.rates;
    if (!CHF || !USD || !GBP) throw new Error('Taux incomplets');
    // Dirham (AED) : parité fixe officielle avec le dollar (1 USD = 3,6725 AED), absente des taux BCE
    const rates: RatesResponse['rates'] = { EUR: 1, CHF, USD, GBP, AED: USD * 3.6725, ...(THB ? { THB } : {}) };
    // Dirham marocain (MAD) : absent des taux BCE ; taux de marché quotidien (open.er-api.com), sans clé.
    // Ne sert qu'à classer les offres entre elles : un prix en MAD reste toujours affiché en MAD.
    try {
      const mad = await fetchJson<{ result?: string; rates?: { MAD?: number } }>('https://open.er-api.com/v6/latest/EUR', { timeoutMs: 3000 });
      if (mad.result === 'success' && mad.rates?.MAD && mad.rates.MAD > 5 && mad.rates.MAD < 20) rates.MAD = mad.rates.MAD;
    } catch {
      /* sans taux, les prix en MAD ne sont pas comparés aux autres devises */
    }
    return { base: 'EUR' as const, date: data.date, rates };
  });
  return value;
}
