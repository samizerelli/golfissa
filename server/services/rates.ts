import type { Currency, RatesResponse } from '../../shared/types.ts';
import { cached } from '../lib/cache.ts';
import { fetchJson } from '../lib/http.ts';

type Market = { result?: string; rates?: Partial<Record<'MAD' | 'MUR' | 'VND' | 'TWD' | 'ARS' | 'CLP', number>> };

/** Taux de change de référence de la BCE via Frankfurter (gratuit, sans clé). */
export async function getRates(): Promise<RatesResponse> {
  const { value } = await cached('rates:eur:v7', async () => {
    // Les deux sources sont interrogées en même temps : la réponse tient dans le délai d'une fonction Netlify
    const [data, market] = await Promise.all([
      fetchJson<{ date: string; rates: Partial<Record<Currency, number>> }>(
        'https://api.frankfurter.dev/v1/latest?base=EUR&symbols=CHF,USD,GBP,THB,CAD,AUD,NZD,SEK,NOK,DKK,ZAR,JPY,KRW,MXN,CZK,PLN,HUF,CNY,INR,IDR,MYR,PHP,BRL',
        { timeoutMs: 6000 },
      ),
      // Devises absentes des taux BCE (MAD, MUR, VND, TWD, ARS, CLP) : taux de marché quotidien (open.er-api.com),
      // sans clé. Ne servent qu'à classer les offres entre elles : un prix reste toujours affiché dans sa devise.
      fetchJson<Market>('https://open.er-api.com/v6/latest/EUR', { timeoutMs: 4000 }).catch((): Market => ({})),
    ]);
    const { CHF, USD, GBP, THB, CAD, AUD, NZD, SEK, NOK, DKK, ZAR, JPY, KRW, MXN, CZK, PLN, HUF, CNY, INR, IDR, MYR, PHP, BRL } = data.rates;
    if (!CHF || !USD || !GBP) throw new Error('Taux incomplets');
    // Dirham (AED) : parité fixe officielle avec le dollar (1 USD = 3,6725 AED), absente des taux BCE
    const rates: RatesResponse['rates'] = {
      EUR: 1,
      CHF,
      USD,
      GBP,
      AED: USD * 3.6725,
      ...(THB ? { THB } : {}),
      ...(CAD ? { CAD } : {}),
      ...(AUD ? { AUD } : {}),
      ...(NZD ? { NZD } : {}),
      ...(SEK ? { SEK } : {}),
      ...(NOK ? { NOK } : {}),
      ...(DKK ? { DKK } : {}),
      ...(ZAR ? { ZAR } : {}),
      ...(JPY ? { JPY } : {}),
      ...(KRW ? { KRW } : {}),
      ...(MXN ? { MXN } : {}),
      ...(CZK ? { CZK } : {}),
      ...(PLN ? { PLN } : {}),
      ...(HUF ? { HUF } : {}),
      ...(CNY ? { CNY } : {}),
      ...(INR ? { INR } : {}),
      ...(IDR ? { IDR } : {}),
      ...(MYR ? { MYR } : {}),
      ...(PHP ? { PHP } : {}),
      ...(BRL ? { BRL } : {}),
    };
    const m = market.result === 'success' ? market.rates : undefined;
    if (m?.MAD && m.MAD > 5 && m.MAD < 20) rates.MAD = m.MAD;
    if (m?.MUR && m.MUR > 20 && m.MUR < 120) rates.MUR = m.MUR;
    if (m?.VND && m.VND > 10000 && m.VND < 100000) rates.VND = m.VND;
    if (m?.TWD && m.TWD > 15 && m.TWD < 80) rates.TWD = m.TWD;
    if (m?.ARS && m.ARS > 100 && m.ARS < 20000) rates.ARS = m.ARS;
    if (m?.CLP && m.CLP > 300 && m.CLP < 5000) rates.CLP = m.CLP;
    return { base: 'EUR' as const, date: data.date, rates };
  });
  return value;
}
