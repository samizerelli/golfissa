import type { Config, Context } from '@netlify/edge-functions';
import { SEO_DESTINATIONS, SEO_DESTINATIONS_BY_SLUG } from '../../shared/destinations.ts';
import {
  buildHreflangs,
  destinationsIndexCopy,
  destinationTitleCopy,
  getDestinationCopy,
  golfSeoCopy,
  HOME_SEO_COPY,
  localizedPath,
  notFoundSeoCopy,
  OG_LOCALE_MAP,
  parseLocalizedPath,
  type SeoLocale,
} from '../../shared/seoLocales.ts';

const ORIGIN = 'https://www.golfissa.com';
const VALID_GOLF_ID = /^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/;
const CDN_CACHE_OK = 'public, s-maxage=3600, stale-while-revalidate=86400';
const CDN_CACHE_404 = 'public, s-maxage=300';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function safeDecode(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

interface GolfMetaPayload {
  id: string;
  name?: string | null;
  lat?: number;
  lon?: number;
  holes?: number | null;
  phone?: string | null;
  website?: string | null;
  address?: string | null;
  rating?: { average: number; count: number } | null;
  prices?: { amount: number; currency: string; category: string }[];
}

interface MetaOptions {
  lang: SeoLocale;
  title: string;
  description: string;
  canonical?: string;
  hreflangs?: { hreflang: string; href: string }[];
  robots?: string;
  jsonLd?: Record<string, unknown>;
}

const FR_STATIC_PAGES: Record<string, Omit<MetaOptions, 'lang'>> = {
  '/aide': {
    title: 'Aide et contact | GolFissa',
    description: 'Questions fréquentes, suppression de compte et formulaire de contact de GolFissa.',
    canonical: `${ORIGIN}/aide`,
  },
  '/conditions': {
    title: 'Conditions d’utilisation | GolFissa',
    description: 'Conditions générales d’utilisation du site et des applications GolFissa.',
    canonical: `${ORIGIN}/conditions`,
  },
  '/confidentialite': {
    title: 'Politique de confidentialité | GolFissa',
    description: 'Comment GolFissa protège vos données personnelles, votre géolocalisation et vos préférences.',
    canonical: `${ORIGIN}/confidentialite`,
  },
  '/mentions-legales': {
    title: 'Mentions légales | GolFissa',
    description: 'Éditeur, hébergement et sources de données ouvertes de GolFissa.',
    canonical: `${ORIGIN}/mentions-legales`,
  },
};

function injectMeta(html: string, opts: MetaOptions) {
  const safeTitle = esc(opts.title);
  const safeDesc = esc(opts.description);
  const out = html
    .replace(/<html\s+lang="[^"]*"/i, `<html lang="${opts.lang}"`)
    .replace(/<title>[^<]*<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${safeDesc}" />`)
    .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${safeTitle}" />`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${safeDesc}" />`)
    .replace(/<meta\s+property="og:locale"[^>]*\/?>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*\/?>\s*/gi, '')
    .replace(/<link\s+rel="alternate"\s+hreflang="[^"]*"[^>]*\/?>\s*/gi, '')
    .replace(/<meta\s+name="robots"[^>]*\/?>\s*/gi, '');

  const extra = [
    `<meta property="og:locale" content="${OG_LOCALE_MAP[opts.lang]}" />`,
    opts.robots ? `<meta name="robots" content="${esc(opts.robots)}" />` : '',
    opts.canonical ? `<link rel="canonical" href="${esc(opts.canonical)}" />` : '',
    opts.canonical ? `<meta property="og:url" content="${esc(opts.canonical)}" />` : '',
    ...(opts.hreflangs ?? []).map(
      (h) => `<link rel="alternate" hreflang="${esc(h.hreflang)}" href="${esc(h.href)}" />`,
    ),
    opts.jsonLd ? `<script id="gf-jsonld" type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c')}</script>` : '',
  ]
    .filter(Boolean)
    .join('\n    ');

  return extra ? out.replace(/<\/head>/i, `    ${extra}\n  </head>`) : out;
}

/**
 * Edge Function SEO multilingue (12 langues) & OpenGraph :
 * injecte `<html lang>`, `<title>`, `<meta description>`, `<link rel="canonical">`,
 * balises `hreflang` réciproques (+ `x-default`), OpenGraph et JSON-LD sur l'accueil, `/golfs`,
 * les 38 destinations et les fiches golf (FR sans préfixe ; EN/ES/PT/DE/NL/ZH/JA/KO/SV/DA/NB préfixées),
 * ainsi que sur les pages légales/aide FR. Renvoie un vrai 404 (+ `noindex`) pour les pages inexistantes.
 */
export default async (request: Request, context: Context) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const url = new URL(request.url);
  const { locale, basePath } = parseLocalizedPath(url.pathname);

  const response = await context.next();
  const ct = response.headers.get('content-type') ?? '';
  if (!ct.includes('text/html')) return response;

  let html = await response.text();
  let status = response.status;
  let cacheHeader: string | null = CDN_CACHE_OK;

  if (locale === 'fr' && FR_STATIC_PAGES[basePath]) {
    status = 200;
    html = injectMeta(html, { lang: 'fr', ...FR_STATIC_PAGES[basePath] });
  } else if (basePath === '/') {
    status = 200;
    const copy = HOME_SEO_COPY[locale];
    const canonical = `${ORIGIN}${localizedPath(locale, '/')}`;
    html = injectMeta(html, {
      lang: locale,
      title: copy.title,
      description: copy.description,
      canonical,
      hreflangs: buildHreflangs(ORIGIN, '/'),
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'GolFissa',
        inLanguage: locale,
        url: canonical,
      },
    });
  } else if (basePath === '/golfs') {
    status = 200;
    const copy = destinationsIndexCopy(locale, SEO_DESTINATIONS.length);
    const canonical = `${ORIGIN}${localizedPath(locale, '/golfs')}`;
    html = injectMeta(html, {
      lang: locale,
      title: copy.title,
      description: copy.description,
      canonical,
      hreflangs: buildHreflangs(ORIGIN, '/golfs'),
    });
  } else if (basePath.startsWith('/golfs/')) {
    const slug = safeDecode(basePath.slice('/golfs/'.length))?.toLowerCase() ?? null;
    const dest = slug ? SEO_DESTINATIONS_BY_SLUG.get(slug) : undefined;
    if (dest) {
      status = 200;
      const copy = getDestinationCopy(dest, locale);
      const { title, collectionName } = destinationTitleCopy(locale, copy.name);
      const canonicalBase = `/golfs/${dest.slug}`;
      const canonical = `${ORIGIN}${localizedPath(locale, canonicalBase)}`;
      html = injectMeta(html, {
        lang: locale,
        title,
        description: copy.summary,
        canonical,
        hreflangs: buildHreflangs(ORIGIN, canonicalBase),
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: collectionName,
          description: copy.summary,
          inLanguage: locale,
          url: canonical,
        },
      });
    } else {
      status = 404;
      cacheHeader = CDN_CACHE_404;
      const nf = notFoundSeoCopy(locale, 'dest');
      html = injectMeta(html, { lang: locale, title: nf.title, description: nf.description, robots: 'noindex' });
    }
  } else if (basePath === '/golf' || basePath.startsWith('/golf/')) {
    const rawId = basePath.startsWith('/golf/') ? basePath.slice('/golf/'.length) : '';
    const id = rawId ? safeDecode(rawId) : null;
    if (!id || !VALID_GOLF_ID.test(id)) {
      status = 404;
      cacheHeader = CDN_CACHE_404;
      const nf = notFoundSeoCopy(locale, 'golf');
      html = injectMeta(html, { lang: locale, title: nf.title, description: nf.description, robots: 'noindex' });
    } else {
      try {
        const apiRes = await fetch(`${url.origin}/api/golfs/${encodeURIComponent(id)}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(2500),
        });
        if (apiRes.status === 404) {
          status = 404;
          cacheHeader = CDN_CACHE_404;
          const nf = notFoundSeoCopy(locale, 'golf');
          html = injectMeta(html, { lang: locale, title: nf.title, description: nf.description, robots: 'noindex' });
        } else if (apiRes.ok) {
          const g = (await apiRes.json()) as GolfMetaPayload;
          if (g.name) {
            status = 200;
            const minPrice = (g.prices ?? [])
              .filter((p) => p.amount > 0)
              .sort((a, b) => a.amount - b.amount)[0] ?? null;
            const copy = golfSeoCopy(locale, {
              name: g.name,
              holes: g.holes,
              minPrice,
              rating: g.rating,
              address: g.address,
            });
            const canonicalBase = `/golf/${encodeURIComponent(g.id)}`;
            const canonical = `${ORIGIN}${localizedPath(locale, canonicalBase)}`;
            const jsonLd: Record<string, unknown> = {
              '@context': 'https://schema.org',
              '@type': 'GolfCourse',
              name: g.name,
              inLanguage: locale,
              url: canonical,
              ...(g.lat != null && g.lon != null ? { geo: { '@type': 'GeoCoordinates', latitude: g.lat, longitude: g.lon } } : {}),
              ...(g.address ? { address: g.address } : {}),
              ...(g.phone ? { telephone: g.phone } : {}),
              ...(g.website ? { sameAs: g.website } : {}),
              ...(minPrice ? { priceRange: `${Math.round(minPrice.amount)} ${minPrice.currency}` } : {}),
              ...(g.rating && g.rating.count > 0
                ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: g.rating.average, reviewCount: g.rating.count } }
                : {}),
            };
            html = injectMeta(html, {
              lang: locale,
              title: copy.title,
              description: copy.description,
              canonical,
              hreflangs: buildHreflangs(ORIGIN, canonicalBase),
              jsonLd,
            });
          } else {
            cacheHeader = null;
          }
        } else {
          // Erreur transitoire API (5xx…) : fail-open en 200 sans mise en cache CDN
          cacheHeader = null;
        }
      } catch {
        // Timeout ou erreur réseau : fail-open en 200 sans mise en cache CDN
        cacheHeader = null;
      }
    }
  }

  const headers = new Headers(response.headers);
  headers.delete('content-length');
  if (cacheHeader) {
    headers.set('Netlify-CDN-Cache-Control', cacheHeader);
  } else {
    headers.delete('Netlify-CDN-Cache-Control');
    headers.set('Cache-Control', 'no-store');
  }
  return new Response(request.method === 'HEAD' ? null : html, { status, headers });
};

export const config: Config = {
  path: [
    '/',
    '/aide',
    '/aide/',
    '/conditions',
    '/conditions/',
    '/confidentialite',
    '/confidentialite/',
    '/mentions-legales',
    '/mentions-legales/',
    '/golfs',
    '/golfs/*',
    '/golf/*',
    '/en',
    '/en/',
    '/en/golfs',
    '/en/golfs/*',
    '/en/golf/*',
    '/es',
    '/es/',
    '/es/golfs',
    '/es/golfs/*',
    '/es/golf/*',
    '/pt',
    '/pt/',
    '/pt/golfs',
    '/pt/golfs/*',
    '/pt/golf/*',
    '/de',
    '/de/',
    '/de/golfs',
    '/de/golfs/*',
    '/de/golf/*',
    '/nl',
    '/nl/',
    '/nl/golfs',
    '/nl/golfs/*',
    '/nl/golf/*',
    '/zh',
    '/zh/',
    '/zh/golfs',
    '/zh/golfs/*',
    '/zh/golf/*',
    '/ja',
    '/ja/',
    '/ja/golfs',
    '/ja/golfs/*',
    '/ja/golf/*',
    '/ko',
    '/ko/',
    '/ko/golfs',
    '/ko/golfs/*',
    '/ko/golf/*',
    '/sv',
    '/sv/',
    '/sv/golfs',
    '/sv/golfs/*',
    '/sv/golf/*',
    '/da',
    '/da/',
    '/da/golfs',
    '/da/golfs/*',
    '/da/golf/*',
    '/nb',
    '/nb/',
    '/nb/golfs',
    '/nb/golfs/*',
    '/nb/golf/*',
  ],
  cache: 'manual',
  onError: 'bypass',
};
