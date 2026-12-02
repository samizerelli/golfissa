import { useQuery } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Currency, RatesResponse } from '../../shared/types';
import { useI18n } from '../i18n';
import { api } from './api';
import { readStore, writeStore } from './storage';

export type Theme = 'system' | 'light' | 'dark';

interface Ctx {
  theme: Theme;
  setTheme: (t: Theme) => void;
  rates: RatesResponse | null;
  /** Convertit un montant (en euros par défaut) pour COMPARER des prix entre eux ; jamais pour l'affichage */
  convert: (amount: number, from: Currency, to?: Currency) => number | null;
  /** Formate un montant dans sa devise d'origine, telle que publiée par le club ou la plateforme (jamais convertie) */
  money: (amount: number, from: Currency) => { text: string; converted: false; original: string };
}

const SettingsContext = createContext<Ctx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  const [theme, setThemeState] = useState<Theme>(() => readStore<Theme>('gf.theme', 'system'));
  const { data: rates = null } = useQuery({ queryKey: ['rates'], queryFn: api.rates, staleTime: 6 * 3600_000, retry: 1 });

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0a1219' : '#f5f9fc');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    writeStore('gf.theme', t);
  }, []);

  const value = useMemo<Ctx>(() => {
    const convert = (amount: number, from: Currency, to: Currency = 'EUR') => {
      if (from === to) return amount;
      const rf = rates?.rates[from];
      const rt = rates?.rates[to];
      if (!rf || !rt) return null;
      return (amount / rf) * rt;
    };
    const fmt = (n: number, c: Currency) =>
      new Intl.NumberFormat(locale, { style: 'currency', currency: c, maximumFractionDigits: n % 1 === 0 || n >= 100 ? 0 : 2 }).format(n);
    const money = (amount: number, from: Currency) => {
      const original = fmt(amount, from);
      return { text: original, converted: false as const, original };
    };
    return { theme, setTheme, rates, convert, money };
  }, [theme, setTheme, rates, locale]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings hors du SettingsProvider');
  return ctx;
}
