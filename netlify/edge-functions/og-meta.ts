import type { Config, Context } from '@netlify/edge-functions';
import { SEO_DESTINATIONS, SEO_DESTINATIONS_BY_SLUG } from '../../shared/destinations.ts';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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

function injectMeta(html: string, opts: { title: string; description: string; canonical: string; jsonLd?: Record<string, unknown> }) {
  const safeTitle = esc(opts.title);
  const safeDesc = esc(opts.description);
  const safeCanon = esc(opts.canonical);
  let out = html
    .replace(/<title>[^<]*<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${safeDesc}" />`)
    .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${safeTitle}" />`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${safeDesc}" />`);

  const extra = [
    `<link rel="canonical" href="${safeCanon}" />`,
    `<meta property="og:url" content="${safeCanon}" />`,
    opts.jsonLd ? `<script id="gf-jsonld" type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c')}</script>` : '',
  ]
    .filter(Boolean)
    .join('\n    ');

  return out.replace(/<\/head>/i, `    ${extra}\n  </head>`);
}

/**
 * Edge Function SEO & OpenGraph : injecte `<title>`, `<meta description>`, balises OpenGraph
 * (aperçus WhatsApp / SMS / Google) et JSON-LD `GolfCourse` dans le HTML des pages `/golf/:id` et `/golfs/:slug`.
 * Mis en cache 1 h au CDN (`cache: "manual"`) ; fail-open (`onError: "bypass"`).
 */
export default async (request: Request, context: Context) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const url = new URL(request.url);
  const path = url.pathname;

  const response = await context.next();
  const ct = response.headers.get('content-type') ?? '';
  if (!ct.includes('text/html')) return response;

  let html = await response.text();
  const origin = 'https://www.golfissa.com';

  if (path === '/golfs' || path === '/golfs/') {
    html = injectMeta(html, {
      title: 'Destinations golf dans le monde | GolFissa',
      description: `Comparez les green fees et réservations en direct dans ${SEO_DESTINATIONS.length} destinations golf incontournables sur GolFissa (0 % de commission).`,
      canonical: `${origin}/golfs`,
    });
  } else if (path.startsWith('/golfs/')) {
    const slug = decodeURIComponent(path.slice('/golfs/'.length).replace(/\/+$/, '')).toLowerCase();
    const dest = SEO_DESTINATIONS_BY_SLUG.get(slug);
    if (dest) {
      const title = `Golf ${dest.name.fr} — Green fees & départs | GolFissa`;
      html = injectMeta(html, {
        title,
        description: dest.summary.fr,
        canonical: `${origin}/golfs/${dest.slug}`,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: `Golf ${dest.name.fr}`,
          description: dest.summary.fr,
          url: `${origin}/golfs/${dest.slug}`,
        },
      });
    }
  } else if (path.startsWith('/golf/')) {
    const id = decodeURIComponent(path.slice('/golf/'.length).replace(/\/+$/, ''));
    if (id && /^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/.test(id)) {
      try {
        const apiRes = await fetch(`${url.origin}/api/golfs/${encodeURIComponent(id)}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(2500),
        });
        if (apiRes.ok) {
          const g = (await apiRes.json()) as GolfMetaPayload;
          if (g.name) {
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
              url: `${origin}/golf/${encodeURIComponent(g.id)}`,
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
              canonical: `${origin}/golf/${encodeURIComponent(g.id)}`,
              jsonLd,
            });
          }
        }
      } catch {
        /* fail-open : on renvoie la page SPA telle quelle */
      }
    }
  }

  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.set('Netlify-CDN-Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  return new Response(html, { status: response.status, headers });
};

export const config: Config = {
  path: ['/golf/*', '/golfs', '/golfs/*'],
  cache: 'manual',
  onError: 'bypass',
};
