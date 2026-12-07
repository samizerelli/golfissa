import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { SEO_DESTINATIONS_BY_SLUG } from '../../shared/destinations.ts';
import { realBookingUrl } from '../../shared/engines.ts';
import { CURRENCIES, RADII_KM, type GolfSummary, type PriceRow, type Rating } from '../../shared/types.ts';
import { requireUser } from '../auth/session.ts';
import type { CuratedGolf } from '../db/curated.ts';
import { CURATED_GOLFS } from '../db/curatedData.ts';
import { CURATED_EU_NORTH } from '../db/curatedEuNorth.ts';
import { CURATED_IE } from '../db/curatedIE.ts';
import { CURATED_IT } from '../db/curatedIT.ts';
import { CURATED_NORDIC } from '../db/curatedNordic.ts';
import { CURATED_ZA } from '../db/curatedZA.ts';
import { db } from '../db/index.ts';
import { destinationOrder } from '../lib/destinationOrder.ts';
import { isLat, isLon } from '../lib/geo.ts';
import { parse } from '../lib/http-helpers.ts';
import { dbRateLimit, rateLimit } from '../lib/rateLimit.ts';
import { autocomplete, reverse } from '../services/geocode.ts';
import { geoip } from '../services/geoip.ts';
import { addReview, getGolf, getReviews, searchGolfs } from '../services/golfs.ts';
import { latestCommunityPrices, recordPaidPrice } from '../services/paidPrices.ts';
import { getRates } from '../services/rates.ts';
import { travelTimes } from '../services/travel.ts';
import { availability } from '../services/availability.ts';
import { recordOneTapRating, renderRatingConfirmationHtml } from '../services/postRoundRating.ts';
import { hasLink, isObjectionable } from '../lib/moderation.ts';
import { analyticsBatchSchema, extractRequestGeo, ingestAnalyticsBatch, isBotAnalyticsRequest } from '../lib/analytics.ts';
import { runInBackground } from '../lib/background.ts';
import { notifyNewAppInstall } from '../services/installAlert.ts';

export const publicRouter = Router();

const LANGS = new Set(['fr', 'en', 'es', 'de', 'nl']);
const lang = (v: unknown) => (typeof v === 'string' && LANGS.has(v) ? v : 'fr');

publicRouter.get('/health', (_req, res) => res.json({ ok: true }));

publicRouter.get('/golfs', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const radius = Number(req.query.radius ?? 25);
  if (!isLat(lat) || !isLon(lon)) return res.status(400).json({ error: 'invalid_coords' });
  if (!RADII_KM.includes(radius as never)) return res.status(400).json({ error: 'invalid_radius' });
  const data = await searchGolfs(lat, lon, radius);
  if (data.osmUnavailable && data.golfs.length === 0) return res.status(503).json({ error: 'osm_unavailable' });
  res.set('Cache-Control', 'no-store').json(data);
});

function curatedSetFor(code: NonNullable<import('../../shared/destinations.ts').SeoDestination['curatedSet']>): readonly CuratedGolf[] {
  switch (code) {
    case 'IE':
      return CURATED_IE;
    case 'ZA':
      return CURATED_ZA;
    case 'IT': {
      const seen = new Set(CURATED_IT.map((g) => g.id));
      const extra = CURATED_GOLFS.filter(
        (g) =>
          !seen.has(g.id) &&
          g.lat >= 36.5 &&
          g.lat <= 47.1 &&
          g.lon >= 6.6 &&
          g.lon <= 18.6 &&
          Boolean(g.website?.includes('.it/') || g.website?.endsWith('.it') || g.phone?.startsWith('+39')),
      );
      return [...CURATED_IT, ...extra];
    }
    case 'DK':
      return CURATED_NORDIC.filter((g) => g.prices?.some((p) => p.currency === 'DKK') || g.website?.includes('.dk'));
    case 'SE':
      return CURATED_NORDIC.filter((g) => g.prices?.some((p) => p.currency === 'SEK') || g.website?.includes('.se'));
    case 'NO':
      return CURATED_EU_NORTH.filter((g) => g.prices?.some((p) => p.currency === 'NOK') || g.website?.includes('.no'));
    case 'FI':
      return CURATED_EU_NORTH.filter((g) => !g.prices?.some((p) => p.currency === 'NOK') && (g.lat >= 59.5 || g.website?.includes('.fi')));
    case 'AT':
      return CURATED_EU_NORTH.filter((g) => !g.prices?.some((p) => p.currency === 'NOK') && g.lat <= 49.1);
    case 'NL':
      return CURATED_EU_NORTH.filter((g) => !g.prices?.some((p) => p.currency === 'NOK') && g.lat > 49.1 && g.lat < 59.5);
  }
}

/** Parcours d'une destination SEO (`/golfs/:slug`) : fiches vérifiées nationales en lecture seule ou rayon géo. */
/** Ordre de la page /golfs : destinations les plus cherchées d'abord (seul l'ordre est public, pas les chiffres) */
publicRouter.get('/destination-order', rateLimit(60, 60_000), async (_req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=600');
    res.json({ order: await destinationOrder() });
  } catch {
    res.json({ order: [] });
  }
});

publicRouter.get('/destinations/:slug', async (req, res) => {
  const slug = String(req.params.slug ?? '').trim().toLowerCase();
  const dest = SEO_DESTINATIONS_BY_SLUG.get(slug);
  if (!dest) return res.status(404).json({ error: 'not_found' });

  if (!dest.curatedSet) {
    const data = await searchGolfs(dest.lat, dest.lon, dest.radiusKm);
    if (data.osmUnavailable && data.golfs.length === 0) return res.status(503).json({ error: 'osm_unavailable' });
    return res.set('Cache-Control', 'public, max-age=600').json(data);
  }

  const source = curatedSetFor(dest.curatedSet);
  const ids = source.map((g) => g.id);
  const [reviewRows, communityMap] = await Promise.all([
    ids.length
      ? db.all<{ golf_id: string; avg: number; cnt: number }>(
          `SELECT golf_id, AVG(rating)::float AS avg, COUNT(*)::int AS cnt FROM reviews WHERE hidden_at IS NULL AND golf_id IN (${ids.map(() => '?').join(',')}) GROUP BY golf_id`,
          ...ids,
        )
      : Promise.resolve([]),
    latestCommunityPrices(ids),
  ]);
  const ratingMap = new Map<string, Rating>(
    reviewRows.map((r) => [r.golf_id, { average: Math.round(r.avg * 10) / 10, count: r.cnt }]),
  );

  const golfs: GolfSummary[] = source.map((g) => {
    const prices: PriceRow[] = (g.prices ?? []).map((p) => ({
      category: p.category,
      season: p.season ?? 'all',
      dayType: p.dayType ?? 'all',
      amount: p.amount,
      currency: p.currency ?? 'EUR',
      note: p.note ?? null,
      fromTime: p.fromTime ?? null,
      toTime: p.toTime ?? null,
      fromDate: p.fromDate ?? null,
      toDate: p.toDate ?? null,
    }));
    const rating: Rating | null =
      ratingMap.get(g.id) ??
      (g.webRating != null ? { average: g.webRating, count: 0, source: g.webRatingSource ?? 'Web' } : null);
    return {
      id: g.id,
      name: g.name,
      lat: g.lat,
      lon: g.lon,
      holes: g.holes ?? null,
      par: g.par ?? null,
      photo: g.photos?.[0] ?? null,
      phone: g.phone ?? null,
      email: g.email ?? null,
      website: g.website ?? null,
      bookingUrl: realBookingUrl(g.bookingUrl ?? null, g.website ?? null),
      pricingUrl: g.pricingUrl ?? null,
      address: g.address ?? null,
      openingHours: g.openingHours ?? null,
      rating,
      prices,
      priceReliability: g.priceReliability ?? (prices.length ? 'indicative' : 'unknown'),
      priceUpdatedAt: g.priceUpdatedAt ?? null,
      highSeasonMonths: g.highSeasonMonths ?? [],
      offers: (g.offers ?? []).map((o) => ({
        ...o,
        currency: o.currency ?? 'EUR',
        amount: o.amount ?? null,
        observedFor: o.observedFor ?? null,
      })),
      services: g.services ?? {},
      isDemo: false,
      curated: true,
      access: g.access ?? null,
      accessSource: g.accessSource ?? null,
      communityPrice: communityMap.get(g.id) ?? null,
    };
  });

  res.set('Cache-Control', 'public, max-age=600').json({ golfs, osmUnavailable: false });
});

publicRouter.get('/golfs/:id', async (req, res) => {
  try {
    const golf = await getGolf(req.params.id);
    if (!golf) return res.status(404).json({ error: 'not_found' });
    res.json(golf);
  } catch {
    res.status(503).json({ error: 'osm_unavailable' });
  }
});

// Départs libres selon les critères (jour, créneau, joueurs) pour les golfs dont le moteur le publie
publicRouter.get('/availability', rateLimit(60, 60_000), async (req, res) => {
  const ids = String(req.query.ids ?? '')
    .split(',')
    .filter((id) => /^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/.test(id))
    .slice(0, 60);
  const date = String(req.query.date ?? '');
  const from = String(req.query.from ?? '');
  const to = String(req.query.to ?? '');
  const players = Number(req.query.players ?? 2);
  const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !hhmm.test(from) || !hhmm.test(to) || !(players >= 1 && players <= 16)) {
    return res.status(400).json({ error: 'invalid_query' });
  }
  const holes = req.query.holes === '9' ? 9 : req.query.holes === '18' ? 18 : null;
  res.set('Cache-Control', 'no-store').json(await availability({ ids, date, from, to, players: Math.round(players), holes }));
});

publicRouter.post('/travel', rateLimit(60, 60_000), async (req, res) => {
  const { lat, lon, destinations } = req.body ?? {};
  if (!isLat(lat) || !isLon(lon) || !Array.isArray(destinations)) return res.status(400).json({ error: 'invalid' });
  const dests = destinations
    .slice(0, 60)
    .filter((d) => typeof d?.id === 'string' && isLat(d.lat) && isLon(d.lon))
    .map((d) => ({ id: String(d.id).slice(0, 64), lat: d.lat, lon: d.lon }));
  res.set('Cache-Control', 'no-store').json(await travelTimes(lat, lon, dests));
});

publicRouter.get('/geocode/autocomplete', async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 120);
  if (q.length < 2) return res.json([]);
  try {
    res.json(await autocomplete(q, lang(req.query.lang)));
  } catch {
    res.status(503).json({ error: 'geocoder_unavailable' });
  }
});

publicRouter.get('/geocode/reverse', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!isLat(lat) || !isLon(lon)) return res.status(400).json({ error: 'invalid_coords' });
  try {
    res.set('Cache-Control', 'no-store').json({ label: await reverse(lat, lon, lang(req.query.lang)) });
  } catch {
    res.json({ label: null });
  }
});

publicRouter.get('/geoip', rateLimit(10, 60_000), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store').json(await geoip(req.ip));
  } catch {
    res.status(503).json({ error: 'geoip_unavailable' });
  }
});

publicRouter.get('/rates', async (_req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=3600').json(await getRates());
  } catch {
    res.status(503).json({ error: 'rates_unavailable' });
  }
});

publicRouter.get('/golfs/:id/reviews', async (req, res) => res.json(await getReviews(req.params.id)));

publicRouter.post('/golfs/:id/reviews', dbRateLimit('reviews', 5, 3600_000), async (req, res) => {
  const author = String(req.body?.author ?? '').trim().slice(0, 60);
  const comment = String(req.body?.comment ?? '').trim().slice(0, 2000);
  const rating = Number(req.body?.rating);
  if (!author || !Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'invalid' });
  // Filtre de modération (insultes, propos haineux) et pas de liens (spam)
  if (isObjectionable(author) || isObjectionable(comment) || hasLink(comment) || hasLink(author)) return res.status(400).json({ error: 'inappropriate' });
  const golfId = String(req.params.id);
  if (!/^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/.test(golfId)) return res.status(400).json({ error: 'invalid_id' });
  const id = await addReview(golfId, author, rating, comment);
  res.status(201).json({ id });
});

// ───────── Traçabilité des réservations (Web & iOS) ─────────

const bookingAttemptInput = z.object({
  golfId: z.string().regex(/^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/),
  golfName: z.string().trim().min(1).max(200),
  channel: z.enum(['club_online', 'gora', 'greenfee365', 'leadingcourses', 'golfscape', 'golfnow', 'website', 'search', 'email', 'whatsapp', 'phone']),
  platform: z.enum(['web', 'ios', 'android']).default('web'),
  sessionId: z.string().trim().min(8).max(80),
  playDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  timeFrom: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  players: z.number().int().min(1).max(16).nullable().optional(),
  estimatedPrice: z.number().min(0).max(2_000_000).nullable().optional(),
  currency: z.enum(CURRENCIES).nullable().optional(),
});

publicRouter.post('/bookings/attempt', rateLimit(60, 60_000), async (req, res) => {
  const b = parse(bookingAttemptInput, req.body, res);
  if (!b) return;
  const id = crypto.randomBytes(12).toString('base64url');
  await db.run(
    `INSERT INTO booking_events (id, user_id, session_id, platform, golf_id, golf_name, channel, play_date, time_from, players, estimated_price, currency, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'attempted')`,
    id,
    req.user?.id ?? null,
    b.sessionId,
    b.platform,
    b.golfId,
    b.golfName,
    b.channel,
    b.playDate ?? null,
    b.timeFrom ?? null,
    b.players ?? null,
    b.estimatedPrice ?? null,
    b.currency ?? null,
  );
  res.status(201).json({ id });
});

const bookingResolveInput = z.object({
  status: z.enum(['confirmed', 'not_booked']),
  sessionId: z.string().trim().min(8).max(80),
  playDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  timeFrom: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  players: z.number().int().min(1).max(16).nullable().optional(),
  outingId: z.string().trim().min(4).max(80).nullable().optional(),
});

publicRouter.post('/bookings/:id/resolve', rateLimit(60, 60_000), async (req, res) => {
  const b = parse(bookingResolveInput, req.body, res);
  if (!b) return;
  const id = String(req.params.id);
  const row = await db.get<{ id: string; user_id: string | null; session_id: string }>(
    'SELECT id, user_id, session_id FROM booking_events WHERE id = ?',
    id,
  );
  if (!row) return res.status(404).json({ error: 'not_found' });
  const owns = row.session_id === b.sessionId || (req.user?.id && row.user_id === req.user.id);
  if (!owns) return res.status(403).json({ error: 'forbidden' });
  await db.run(
    `UPDATE booking_events
     SET status = ?,
         user_id = COALESCE(user_id, ?),
         play_date = COALESCE(?, play_date),
         time_from = COALESCE(?, time_from),
         players = COALESCE(?, players),
         outing_id = COALESCE(?, outing_id),
         resolved_at = now()
     WHERE id = ?`,
    b.status,
    req.user?.id ?? null,
    b.playDate ?? null,
    b.timeFrom ?? null,
    b.players ?? null,
    b.outingId ?? null,
    id,
  );
  res.json({ ok: true });
});

publicRouter.get('/me/bookings', requireUser, async (req, res) => {
  const rows = await db.all(
    `SELECT id, golf_id AS "golfId", golf_name AS "golfName", channel, platform,
            play_date AS "playDate", time_from AS "timeFrom", players,
            estimated_price AS "estimatedPrice", currency, status,
            outing_id AS "outingId", created_at AS "createdAt", resolved_at AS "resolvedAt"
     FROM booking_events
     WHERE user_id = ? AND status = 'confirmed'
     ORDER BY COALESCE(play_date, '') DESC, created_at DESC
     LIMIT 50`,
    req.user!.id,
  );
  res.set('Cache-Control', 'no-store').json(rows);
});

const paidPriceInput = z.object({
  amount: z.number().positive(),
  currency: z.enum(CURRENCIES),
  holes: z.union([z.literal(9), z.literal(18)]).default(18),
  playedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// Prix payé partagé par un golfeur (anonyme, borné par devise, médiane dès 3 retours)
publicRouter.post('/golfs/:id/paid-price', dbRateLimit('paid_price', 10, 3600_000), async (req, res) => {
  const golfId = String(req.params.id);
  if (!/^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/.test(golfId)) {
    return res.status(400).json({ error: 'invalid_id' });
  }
  const b = parse(paidPriceInput, req.body, res);
  if (!b) return;
  const rawReporter = req.user?.id ? `u:${req.user.id}` : `a:${req.ip ?? 'x'}|${req.get('user-agent') ?? ''}`;
  const reporterHash = crypto.createHash('sha256').update(rawReporter).digest('hex').slice(0, 32);
  const result = await recordPaidPrice({
    golfId,
    amount: b.amount,
    currency: b.currency,
    holes: b.holes,
    playedOn: b.playedOn,
    reporterHash,
  });
  if (!result.ok) return res.status(400).json({ error: result.error });
  res.status(201).json({ ok: true, communityPrice: result.communityPrice });
});

// Notation en 1 clic depuis l'e-mail post-partie (+5 h après le tee time) : aucune connexion requise
publicRouter.get('/rate', rateLimit(30, 3600_000), async (req, res) => {
  const token = String(req.query.t ?? '');
  const stars = Number(req.query.s);
  const result = await recordOneTapRating(token, stars);
  res
    .status(result.ok ? 200 : 400)
    .set('Content-Type', 'text/html; charset=utf-8')
    .set('Cache-Control', 'no-store')
    .send(renderRatingConfirmationHtml(result));
});

// ───────── Analytique propriétaire (Web & iOS, 1er parti, zéro traceur tiers) ─────────

publicRouter.post('/t', rateLimit(120, 60_000), async (req, res) => {
  if (isBotAnalyticsRequest(req)) return res.status(204).end();
  const b = parse(analyticsBatchSchema, req.body, res);
  if (!b) return;
  const geo = extractRequestGeo(req);
  const { isNew } = await ingestAnalyticsBatch(b, geo);
  if (isNew && (b.platform === 'ios' || b.platform === 'android')) {
    const platform = b.platform;
    runInBackground(() =>
      notifyNewAppInstall({
        installId: b.installId,
        platform,
        geo,
        appVersion: b.appVersion ?? null,
      }),
    );
  }
  res.status(204).end();
});
