import type { Config, Context } from '@netlify/edge-functions';
import { SEO_DESTINATIONS, SEO_DESTINATIONS_BY_SLUG } from '../../shared/destinations.ts';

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
  title: string;
  description: string;
  canonical?: string;
  robots?: string;
  jsonLd?: Record<string, unknown>;
}

const STATIC_PAGES: Record<string, MetaOptions> = {
  '/': {
    title: 'GolFissa — Trouvez un golf, comparez les green fees et réservez',
    description:
      'Trouvez un golf près de chez vous ou de votre lieu de vacances, comparez les green fees en direct sans commission et invitez vos amis à jouer.',
    canonical: `${ORIGIN}/`,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'GolFissa',
      url: `${ORIGIN}/`,
    },
  },
  '/golfs': {
    title: 'Destinations golf dans le monde | GolFissa',
    description: `Comparez les green fees et réservations en direct dans ${SEO_DESTINATIONS.length} destinations golf incontournables sur GolFissa (0 % de commission).`,
    canonical: `${ORIGIN}/golfs`,
  },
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

const NOT_FOUND_DEST: MetaOptions = {
  title: 'Destination introuvable | GolFissa',
  description: 'Cette destination golf n’existe pas sur GolFissa.',
  robots: 'noindex',
};

const NOT_FOUND_GOLF: MetaOptions = {
  title: 'Golf introuvable | GolFissa',
  description: 'Cette fiche golf n’existe pas ou a été retirée sur GolFissa.',
  robots: 'noindex',
};

function injectMeta(html: string, opts: MetaOptions) {
  const safeTitle = esc(opts.title);
  const safeDesc = esc(opts.description);
  const out = html
    .replace(/<title>[^<]*<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${safeDesc}" />`)
    .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${safeTitle}" />`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${safeDesc}" />`)
    .replace(/<link\s+rel="canonical"[^>]*\/?>\s*/gi, '')
    .replace(/<meta\s+name="robots"[^>]*\/?>\s*/gi, '');

  const extra = [
    opts.robots ? `<meta name="robots" content="${esc(opts.robots)}" />` : '',
    opts.canonical ? `<link rel="canonical" href="${esc(opts.canonical)}" />` : '',
    opts.canonical ? `<meta property="og:url" content="${esc(opts.canonical)}" />` : '',
    opts.jsonLd ? `<script id="gf-jsonld" type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c')}</script>` : '',
  ]
    .filter(Boolean)
    .join('\n    ');

  return extra ? out.replace(/<\/head>/i, `    ${extra}\n  </head>`) : out;
}

/**
 * Edge Function SEO & OpenGraph : injecte `<title>`, `<meta description>`, `<link rel="canonical">`,
 * balises OpenGraph et JSON-LD sur l'accueil, les pages publiques statiques, `/golfs/:slug` et `/golf/:id`.
 * Renvoie un vrai statut HTTP 404 (+ `noindex`) pour les fiches golf ou destinations inexistantes
 * (fail-open en 200 sans cache CDN en cas d'erreur transitoire de l'API).
 */
export default async (request: Request, context: Context) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const url = new URL(request.url);
  const path = url.pathname;
  const cleanPath = path === '/' ? '/' : path.replace(/\/+$/, '');

  const response = await context.next();
  const ct = response.headers.get('content-type') ?? '';
  if (!ct.includes('text/html')) return response;

  let html = await response.text();
  let status = response.status;
  let cacheHeader: string | null = CDN_CACHE_OK;

  const staticMeta = STATIC_PAGES[cleanPath];
  if (staticMeta) {
    status = 200;
    html = injectMeta(html, staticMeta);
  } else if (path.startsWith('/golfs/')) {
    const slug = safeDecode(path.slice('/golfs/'.length).replace(/\/+$/, ''))?.toLowerCase() ?? null;
    const dest = slug ? SEO_DESTINATIONS_BY_SLUG.get(slug) : undefined;
    if (dest) {
      status = 200;
      const title = `Golf ${dest.name.fr} — Green fees & départs | GolFissa`;
      html = injectMeta(html, {
        title,
        description: dest.summary.fr,
        canonical: `${ORIGIN}/golfs/${dest.slug}`,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: `Golf ${dest.name.fr}`,
          description: dest.summary.fr,
          url: `${ORIGIN}/golfs/${dest.slug}`,
        },
      });
    } else {
      status = 404;
      cacheHeader = CDN_CACHE_404;
      html = injectMeta(html, NOT_FOUND_DEST);
    }
  } else if (path.startsWith('/golf/')) {
    const id = safeDecode(path.slice('/golf/'.length).replace(/\/+$/, ''));
    if (!id || !VALID_GOLF_ID.test(id)) {
      status = 404;
      cacheHeader = CDN_CACHE_404;
      html = injectMeta(html, NOT_FOUND_GOLF);
    } else {
      try {
        const apiRes = await fetch(`${url.origin}/api/golfs/${encodeURIComponent(id)}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(2500),
        });
        if (apiRes.status === 404) {
          status = 404;
          cacheHeader = CDN_CACHE_404;
          html = injectMeta(html, NOT_FOUND_GOLF);
        } else if (apiRes.ok) {
          const g = (await apiRes.json()) as GolfMetaPayload;
          if (g.name) {
            status = 200;
            const minPrice = (g.prices ?? [])
              .filter((p) => p.amount > 0)
              .sort((a, b) => a.amount - b.amount)[0];
            const bits = [
              g.holes ? `${g.holes} trous` : null,
              minPrice ? `Green fee dès ${Math.round(minPrice.amount)} ${minPrice.currency}` : null,
              g.rating ? `Note ${g.rating.average}/5` : null,
              g.address || null,
            ].filter(Boolean);
            const title = `${g.name} — Green fees & réservation directe | GolFissa`;
            const description = bits.length
              ? `${g.name} : ${bits.join(' · ')}. Comparez et réservez directement sans commission sur GolFissa.`
              : `Consultez les tarifs, disponibilités et coordonnées de ${g.name} sur GolFissa.`;
            const jsonLd: Record<string, unknown> = {
              '@context': 'https://schema.org',
              '@type': 'GolfCourse',
              name: g.name,
              url: `${ORIGIN}/golf/${encodeURIComponent(g.id)}`,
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
              title,
              description,
              canonical: `${ORIGIN}/golf/${encodeURIComponent(g.id)}`,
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
    '/golf/*',
    '/golfs',
    '/golfs/*',
  ],
  cache: 'manual',
  onError: 'bypass',
};
