import type { Request, Response } from 'express';
import { SEO_DESTINATIONS } from '../../shared/destinations.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';

const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Sitemap XML dynamique : pages principales + 30 destinations phares `/golfs/:slug`
 * + toutes les fiches parcours enrichies (curatées + monde avec tarif ou moteur de réservation).
 * Mis en cache 24 h au CDN Netlify pour zéro charge serveur.
 */
export async function sitemapXml(_req: Request, res: Response) {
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

  const seen = new Set<string>();
  const urls: string[] = [
    `<url><loc>${base}/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    `<url><loc>${base}/golfs</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>`,
    `<url><loc>${base}/aide</loc><changefreq>monthly</changefreq><priority>0.5</priority></url>`,
    `<url><loc>${base}/confidentialite</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>`,
    `<url><loc>${base}/conditions</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>`,
    `<url><loc>${base}/mentions-legales</loc><changefreq>yearly</changefreq><priority>0.2</priority></url>`,
  ];

  for (const d of SEO_DESTINATIONS) {
    urls.push(
      `<url><loc>${base}/golfs/${xmlEsc(d.slug)}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.85</priority></url>`,
    );
  }

  for (const g of curated) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    const mod = g.updated_at?.slice(0, 10) || today;
    urls.push(
      `<url><loc>${base}/golf/${xmlEsc(encodeURIComponent(g.id))}</loc><lastmod>${mod}</lastmod><changefreq>weekly</changefreq><priority>0.75</priority></url>`,
    );
  }

  for (const w of world) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const mod = w.price_updated_at?.slice(0, 10) || today;
    urls.push(
      `<url><loc>${base}/golf/${xmlEsc(encodeURIComponent(w.id))}</loc><lastmod>${mod}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>`,
    );
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  res
    .set('Content-Type', 'application/xml; charset=utf-8')
    .set('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400')
    .send(xml);
}
