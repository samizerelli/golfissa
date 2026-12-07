import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { parseLocalizedPath } from '../../shared/seoLocales';
import { readStore, writeStore } from '../lib/storage';
import { de } from './de';
import { en } from './en';
import { es } from './es';
import { fr, type Dict, type DictKey } from './fr';
import { nl } from './nl';

export const LANGS = ['fr', 'en', 'es', 'de', 'nl'] as const;
export type Lang = (typeof LANGS)[number];
const DICTS: Record<Lang, Dict> = { fr, en, es, de, nl };
const LOCALES: Record<Lang, string> = { fr: 'fr-FR', en: 'en-GB', es: 'es-ES', de: 'de-DE', nl: 'nl-NL' };

type Vars = Record<string, string | number>;
type TFn = (key: DictKey, vars?: Vars) => string;
/** Clés de base pour lesquelles il existe des variantes _one / _other */
type PluralBase<K> = K extends `${infer B}_one` ? B : never;
export type PluralKey = PluralBase<DictKey>;

interface Ctx {
  lang: Lang;
  locale: string;
  setLang: (l: Lang) => void;
  t: TFn;
  tp: (key: PluralKey, n: number, vars?: Vars) => string;
}

const I18nContext = createContext<Ctx | null>(null);

function initialLang(): Lang {
  // Si l'URL porte un préfixe SEO (/en/…, /es/…, /de/…, /nl/…), la langue de l'interface suit si traduite, sinon l'anglais
  if (typeof window !== 'undefined') {
    const parsed = parseLocalizedPath(window.location.pathname);
    if (parsed.hasPrefix) {
      return LANGS.includes(parsed.locale as Lang) ? (parsed.locale as Lang) : 'en';
    }
  }
  const saved = readStore<Lang | null>('gf.lang', null);
  if (saved && LANGS.includes(saved)) return saved;
  // Premier lancement : langue du téléphone / navigateur si elle est traduite, sinon l'anglais
  const prefs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [];
  for (const tag of prefs) {
    const base = tag?.slice(0, 2).toLowerCase() as Lang;
    if (LANGS.includes(base)) return base;
  }
  return 'en';
}

function interpolate(s: string, vars?: Vars) {
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`)) : s;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const locale = LOCALES[lang];

  useEffect(() => {
    const parsed = typeof window !== 'undefined' ? parseLocalizedPath(window.location.pathname) : null;
    document.documentElement.lang = parsed?.hasPrefix ? parsed.locale : lang;
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    writeStore('gf.lang', l);
  }, []);

  const value = useMemo<Ctx>(() => {
    const dict = DICTS[lang];
    const t: TFn = (key, vars) => interpolate(dict[key] ?? fr[key] ?? key, vars);
    const rules = new Intl.PluralRules(locale);
    const tp = (key: PluralKey, n: number, vars?: Vars) => {
      const form = rules.select(n) === 'one' ? 'one' : 'other';
      return t(`${key}_${form}` as DictKey, { n, ...vars });
    };
    return { lang, locale, setLang, t, tp };
  }, [lang, locale, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n hors du I18nProvider');
  return ctx;
}
