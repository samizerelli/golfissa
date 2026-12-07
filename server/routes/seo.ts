import type { Request, Response } from 'express';
import { SEO_DESTINATIONS } from '../../shared/destinations.ts';
import { isSeoLocale, localizedPath, SEO_LOCALES, type SeoLocale } from '../../shared/seoLocales.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';

const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const SITEMAP_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';

/**
 * Index de sitemaps XML (`/sitemap.xml`) : référence les 12 sitemaps par langue (`/sitemaps/{lang}.xml`).
 * Nécessaire car 12 langues × ~7 500 pages ≈ 90 000 URL (au-delà du plafond Google de 50 000 URL par fichier),
 * tout en gardant chaque fichier autour de ~1,1 Mo (bien sous la limite 6 Mo de Netlify Functions et 50 Mo Google).
 */
export async function sitemapXml(_req: Request, res: Response) {
  const base = config.appUrl.replace(/\/$/, '');
  const today = new Date().toISOString().slice(0, 10);

  const entries = SEO_LOCALES.map(
    (loc) => `  <sitemap><loc>${xmlEsc(`${base}/sitemaps/${loc}.xml`)}</loc><lastmod>${today}</lastmod></sitemap>`,
  );

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</sitemapindex>\n`;
  res.set('Content-Type', 'application/xml; charset=utf-8').set('Cache-Control', SITEMAP_CACHE).send(xml);
}

/**
 * Sitemap XML d'une langue (`/sitemaps/{lang}.xml`) : accueil, `/golfs`, les 38 destinations phares
 * et toutes les fiches parcours enrichies (curatées + monde avec tarif ou moteur de réservation).
 * Les 4 pages légales/aide restent uniquement sur le sitemap français (`fr.xml`).
 */
export async function sitemapLocaleXml(req: Request, res: Response) {
  const raw = String(req.params.file ?? '');
  const match = raw.match(/^([a-z]{2})\.xml$/);
  if (!match || !isSeoLocale(match[1])) {
    res.status(404).type('text/plain').send('Not found');
    return;
  }
  const locale: SeoLocale = match[1];
  const base = config.appUrl.replace(/\/$/, '');
  const today = new Date().toISOString().slice(0, 10);

  const [curated, world] = await Promise.all([
    db.all<{ id: string; updated_at: string | null }>(
      "SELECT id, updated_at::text AS updated_at FROM golfs WHERE is_demo = 0 AND name IS NOT NULL AND lat IS NOT NULL ORDER BY updated_at DESC LIMIT 5000",
    ),
    db.all<{ id: string; price_updated_at: string | null }>(
      `SELECT id, price_updated_at FROM world_golfs
       WHERE (booking_url IS NOT NULL OR prices <> '[]')
       ORDER BY (booking_url IS NOT NULL) DESC, id ASC
       LIMIT 10000`,
    ),
  ]);

  const locUrl = (basePath: string) => xmlEsc(`${base}${localizedPath(locale, basePath)}`);
  const seen = new Set<string>();
  const urls: string[] = [
    `<url><loc>${locUrl('/')}</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    `<url><loc>${locUrl('/golfs')}</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>`,
  ];

  if (locale === 'fr') {
    urls.push(
      `<url><loc>${xmlEsc(`${base}/aide`)}</loc><changefreq>monthly</changefreq><priority>0.5</priority></url>`,
      `<url><loc>${xmlEsc(`${base}/confidentialite`)}</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>`,
      `<url><loc>${xmlEsc(`${base}/conditions`)}</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>`,
      `<url><loc>${xmlEsc(`${base}/mentions-legales`)}</loc><changefreq>yearly</changefreq><priority>0.2</priority></url>`,
    );
  }

  for (const d of SEO_DESTINATIONS) {
    urls.push(
      `<url><loc>${locUrl(`/golfs/${d.slug}`)}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.85</priority></url>`,
    );
  }

  for (const g of curated) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    const mod = g.updated_at?.slice(0, 10) || today;
    urls.push(
      `<url><loc>${locUrl(`/golf/${encodeURIComponent(g.id)}`)}</loc><lastmod>${mod}</lastmod><changefreq>weekly</changefreq><priority>0.75</priority></url>`,
    );
  }

  for (const w of world) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const mod = w.price_updated_at?.slice(0, 10) || today;
    urls.push(
      `<url><loc>${locUrl(`/golf/${encodeURIComponent(w.id)}`)}</loc><lastmod>${mod}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>`,
    );
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  res.set('Content-Type', 'application/xml; charset=utf-8').set('Cache-Control', SITEMAP_CACHE).send(xml);
}
