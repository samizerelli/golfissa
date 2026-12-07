import { useEffect } from 'react';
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

/**
 * Met à jour dynamiquement `<title>`, `<meta name="description">`, OpenGraph,
 * `<link rel="canonical">` et les données structurées JSON-LD (`GolfCourse` / `CollectionPage`).
 */
export function useSeo(opts: {
  title?: string | null;
  description?: string | null;
  canonicalPath?: string | null;
  jsonLd?: Record<string, unknown> | null;
}) {
  const { title, description, canonicalPath, jsonLd } = opts;
  const ldText = jsonLd ? JSON.stringify(jsonLd) : null;

  useEffect(() => {
    const prevTitle = document.title;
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
      if (script && ldText) script.remove();
    };
  }, [title, description, canonicalPath, ldText]);
}
