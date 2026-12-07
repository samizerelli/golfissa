import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { buildHreflangs, OG_LOCALE_MAP, parseLocalizedPath, type SeoLocale } from '../../shared/seoLocales';
import { PUBLIC_ORIGIN } from './platform';

const DEFAULT_TITLE = 'GolFissa — Trouvez un golf, comparez les green fees et réservez';
const DEFAULT_DESC = 'Trouvez un golf près de chez vous ou de votre lieu de vacances, comparez les green fees en direct sans commission et invitez vos amis à jouer.';

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  el.href = href;
}

function setHreflangs(links: { hreflang: string; href: string }[]) {
  document.head.querySelectorAll('link[rel="alternate"][hreflang]').forEach((el) => el.remove());
  for (const h of links) {
    const el = document.createElement('link');
    el.rel = 'alternate';
    el.hreflang = h.hreflang;
    el.href = h.href;
    document.head.appendChild(el);
  }
}

/** Retourne la langue SEO active d'après le préfixe d'URL (`/en/…`, `/de/…`, ou `fr` sans préfixe). */
export function useSeoLocale(): SeoLocale {
  const { pathname } = useLocation();
  return parseLocalizedPath(pathname).locale;
}

/**
 * Met à jour dynamiquement `<html lang>`, `<title>`, `<meta name="description">`, OpenGraph,
 * `<link rel="canonical">`, les balises `hreflang` et les données structurées JSON-LD.
 */
export function useSeo(opts: {
  lang?: SeoLocale | null;
  title?: string | null;
  description?: string | null;
  canonicalPath?: string | null;
  hreflangBasePath?: string | null;
  jsonLd?: Record<string, unknown> | null;
}) {
  const { lang, title, description, canonicalPath, hreflangBasePath, jsonLd } = opts;
  const ldText = jsonLd ? JSON.stringify(jsonLd) : null;

  useEffect(() => {
    const prevTitle = document.title;
    if (lang) {
      document.documentElement.lang = lang;
      upsertMeta('property', 'og:locale', OG_LOCALE_MAP[lang]);
    }
    if (title) {
      document.title = title;
      upsertMeta('property', 'og:title', title);
    }
    if (description) {
      upsertMeta('name', 'description', description);
      upsertMeta('property', 'og:description', description);
    }
    if (canonicalPath) {
      const url = `${PUBLIC_ORIGIN}${canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`}`;
      upsertCanonical(url);
      upsertMeta('property', 'og:url', url);
    }
    if (hreflangBasePath) {
      setHreflangs(buildHreflangs(PUBLIC_ORIGIN, hreflangBasePath));
    }

    let script: HTMLScriptElement | null = null;
    if (ldText) {
      script = document.head.querySelector<HTMLScriptElement>('script#gf-jsonld');
      if (!script) {
        script = document.createElement('script');
        script.id = 'gf-jsonld';
        script.type = 'application/ld+json';
        document.head.appendChild(script);
      }
      script.textContent = ldText;
    }

    return () => {
      document.title = prevTitle || DEFAULT_TITLE;
      upsertMeta('name', 'description', DEFAULT_DESC);
      if (canonicalPath) {
        document.head.querySelector('link[rel="canonical"]')?.remove();
      }
      if (hreflangBasePath) {
        document.head.querySelectorAll('link[rel="alternate"][hreflang]').forEach((el) => el.remove());
      }
      if (script && ldText) script.remove();
    };
  }, [lang, title, description, canonicalPath, hreflangBasePath, ldText]);
}
