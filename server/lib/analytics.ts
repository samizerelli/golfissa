import type { Request } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';

export const ANALYTICS_EVENT_TYPES = [
  'session_start',
  'page_view',
  'search',
  'golf_view',
  'golf_map_click',
  'golf_book_click',
  'golf_website_click',
  'golf_call_click',
  'golf_directions_click',
  'golf_share',
  'golf_favorite',
  'filter_change',
  'friend_request',
  'friend_remind',
  'contact_invite',
  'outing_create',
  'signup',
] as const;

export type AnalyticsEventType = (typeof ANALYTICS_EVENT_TYPES)[number];

export interface RequestGeo {
  country: string | null;
  region: string | null;
  city: string | null;
}

/**
 * Extrait la géolocalisation approximative (pays, région, ville) injectée gratuitement
 * par le CDN Netlify (`x-nf-geo`, JSON encodé en base64) sans jamais stocker l'IP.
 */
export function extractRequestGeo(req: Request): RequestGeo {
  const raw = req.headers['x-nf-geo'];
  if (typeof raw === 'string' && raw.length > 0 && raw.length < 4096) {
    try {
      const json = Buffer.from(raw, 'base64').toString('utf8');
      const parsed = JSON.parse(json) as {
        country?: { code?: string; name?: string };
        subdivision?: { code?: string; name?: string };
        city?: string;
      };
      const country = (parsed.country?.code ?? parsed.country?.name ?? '').trim().slice(0, 64) || null;
      const region = (parsed.subdivision?.name ?? parsed.subdivision?.code ?? '').trim().slice(0, 100) || null;
      const city = (parsed.city ?? '').trim().slice(0, 100) || null;
      if (country || region || city) return { country, region, city };
    } catch {
      /* ignore malformed header */
    }
  }
  const fallbackCountry =
    (typeof req.headers['cf-ipcountry'] === 'string' ? req.headers['cf-ipcountry'] : null) ??
    (typeof req.headers['x-vercel-ip-country'] === 'string' ? req.headers['x-vercel-ip-country'] : null);
  const c = fallbackCountry?.trim().toUpperCase();
  if (c && /^[A-Z]{2}$/.test(c) && c !== 'XX') {
    return { country: c, region: null, city: null };
  }
  return { country: null, region: null, city: null };
}

const singleEventSchema = z.object({
  type: z.enum(ANALYTICS_EVENT_TYPES),
  path: z.string().trim().max(200).nullable().optional(),
  golfId: z.string().trim().max(80).nullable().optional(),
  golfName: z.string().trim().max(200).nullable().optional(),
  searchLabel: z.string().trim().max(160).nullable().optional(),
  searchLat: z.number().min(-90).max(90).nullable().optional(),
  searchLon: z.number().min(-180).max(180).nullable().optional(),
  radiusKm: z.number().int().min(1).max(500).nullable().optional(),
  meta: z.record(z.string().max(40), z.union([z.string().max(160), z.number(), z.boolean(), z.null()])).nullable().optional(),
});

export const analyticsBatchSchema = z.object({
  installId: z.string().trim().min(8).max(80),
  sessionId: z.string().trim().min(8).max(80),
  platform: z.enum(['web', 'ios', 'android']).default('web'),
  lang: z.string().trim().max(16).nullable().optional(),
  appVersion: z.string().trim().max(32).nullable().optional(),
  events: z.array(singleEventSchema).min(1).max(30),
});

export type AnalyticsBatch = z.infer<typeof analyticsBatchSchema>;

/**
 * Enregistre un lot d'événements client + met à jour la fiche d'installation/appareil.
 * Mesure d'audience anonyme : jamais de lien avec le compte (user_id toujours NULL), jamais d'adresse IP,
 * jamais de coordonnées de recherche ; seule la zone déduite de la connexion (pays, région, ville) est gardée.
 */
export async function ingestAnalyticsBatch(batch: AnalyticsBatch, geo: RequestGeo) {
  const userId = null;
  const isNewSession = batch.events.some((e) => e.type === 'session_start');

  await db.run(
    `INSERT INTO analytics_installs (install_id, platform, user_id, lang, country, region, city, app_version, first_seen_at, last_seen_at, session_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, now(), now(), 1)
     ON CONFLICT (install_id) DO UPDATE SET
       last_seen_at = now(),
       user_id = COALESCE(EXCLUDED.user_id, analytics_installs.user_id),
       lang = COALESCE(EXCLUDED.lang, analytics_installs.lang),
       country = COALESCE(EXCLUDED.country, analytics_installs.country),
       region = COALESCE(EXCLUDED.region, analytics_installs.region),
       city = COALESCE(EXCLUDED.city, analytics_installs.city),
       app_version = COALESCE(EXCLUDED.app_version, analytics_installs.app_version),
       session_count = analytics_installs.session_count + ?`,
    batch.installId,
    batch.platform,
    userId,
    batch.lang ?? null,
    geo.country,
    geo.region,
    geo.city,
    batch.appVersion ?? null,
    isNewSession ? 1 : 0,
  );

  for (const ev of batch.events) {
    await db.run(
      `INSERT INTO analytics_events (
         event_type, install_id, session_id, user_id, platform, path,
         golf_id, golf_name, country, region, city,
         search_label, search_lat, search_lon, radius_km, meta
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ev.type,
      batch.installId,
      batch.sessionId,
      userId,
      batch.platform,
      ev.path ?? null,
      ev.golfId ?? null,
      ev.golfName ?? null,
      geo.country,
      geo.region,
      geo.city,
      ev.searchLabel ?? null,
      null, // search_lat : coordonnées de recherche non conservées
      null, // search_lon
      ev.radiusKm ?? null,
      ev.meta ? JSON.stringify(ev.meta) : null,
    );
  }
}
