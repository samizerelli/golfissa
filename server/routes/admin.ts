import crypto from 'node:crypto';
import { Router } from 'express';
import { hashPassword } from '../auth/password.ts';
import { db } from '../db/index.ts';
import { assertAdminConfigured, getMarketingReadToken } from '../config.ts';
import { isAdmin, login, logout, requireAdmin } from '../auth.ts';
import { rateLimit } from '../lib/rateLimit.ts';
import { OUTBOUND_CLICKS_RETENTION_DAYS, OUTBOUND_DUPLICATE_WINDOW_MINUTES } from '../lib/outbound.ts';
import { isValidOpeningHours, sanitizeGolf } from '../lib/validate.ts';
import { realBookingUrl } from '../../shared/engines.ts';
import { AUTO_KEY_PREFIX, deleteGolf, deleteReview, getEditable, getGolf, getReviews, listCurated, saveGolf, selectAutoPrices } from '../services/golfs.ts';
import { extractFromSite, type Extraction } from '../services/siteExtract.ts';
import { pushTest } from '../services/push.ts';
import { coverageReport } from '../services/coverage.ts';
import {
  buildMarketingOpenApiSpec,
  buildMarketingSnapshot,
  buildMarketingSnapshotSummary,
  parseSnapshotFilters,
  parseSnapshotWindowDays,
  parseSnapshotZone,
} from '../services/marketingSnapshot.ts';
import { importWorldBatch, loadWorldDataset, pruneWorldGolfsDetailed, WORLD_DATA_VERSION, worldSummary, type PruneResult } from '../db/worldGolfs.ts';
import {
  ADMIN_INVITE_DOMAIN,
  ADMIN_INVITE_EMAIL,
  createClubPortalToken,
  extractRegistrableDomain,
} from './clubPortal.ts';

export const adminRouter = Router();

adminRouter.get('/session', (req, res) => res.json({ configured: assertAdminConfigured(), admin: isAdmin(req) }));
adminRouter.post('/login', login);
adminRouter.post('/logout', logout);

function verifyMarketingBearer(req: import('express').Request, res: import('express').Response): boolean {
  const expected = getMarketingReadToken();
  if (expected.length < 24) {
    res.status(503).json({ error: 'marketing_snapshot_not_configured' });
    return false;
  }
  const authHeader = req.get('authorization') ?? '';
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  const provided = match?.[1] ?? '';
  const sha = (s: string) => crypto.createHash('sha256').update(s).digest();
  if (!provided || !crypto.timingSafeEqual(sha(provided), sha(expected))) {
    res.status(401).json({ error: 'unauthorized' });
    return false;
  }
  return true;
}

/**
 * Schéma OpenAPI 3.1.0 public (aucune donnée ni secret) pour importer directement l'API
 * lecture seule dans ChatGPT (Custom GPT Actions).
 */
adminRouter.get('/marketing-snapshot/openapi.json', rateLimit(60, 60_000), (_req, res) => {
  res
    .set('Cache-Control', 'public, max-age=300')
    .set('Access-Control-Allow-Origin', '*')
    .json(buildMarketingOpenApiSpec('https://www.golfissa.com'));
});

/**
 * Résumé marketing compact (~4 Ko) en lecture seule (agrégats anonymes uniquement, aucune donnée personnelle).
 * Optimisé pour ChatGPT Custom GPT Actions (protégé par `Authorization: Bearer <MARKETING_READ_TOKEN>`).
 */
adminRouter.get('/marketing-snapshot/summary', rateLimit(20, 60_000), async (req, res) => {
  if (!verifyMarketingBearer(req, res)) return;
  const days = parseSnapshotWindowDays(req.query.days);
  const zone = parseSnapshotZone(req.query.zone);
  const filters = parseSnapshotFilters(req.query as Record<string, unknown>);
  const summary = await buildMarketingSnapshotSummary(days, zone, filters);
  res.set('Cache-Control', 'no-store').json(summary);
});

/**
 * Snapshot marketing complet en lecture seule (agrégats anonymes uniquement, aucune donnée personnelle).
 * Protégé exclusivement par le jeton dédié `MARKETING_READ_TOKEN` (Authorization: Bearer …), jamais par cookie ni query string.
 */
adminRouter.get('/marketing-snapshot', rateLimit(20, 60_000), async (req, res) => {
  if (!verifyMarketingBearer(req, res)) return;
  const days = parseSnapshotWindowDays(req.query.days);
  const zone = parseSnapshotZone(req.query.zone);
  const filters = parseSnapshotFilters(req.query as Record<string, unknown>);
  const snapshot = await buildMarketingSnapshot(days, zone, filters);
  res.set('Cache-Control', 'no-store').json(snapshot);
});

adminRouter.use(requireAdmin);

adminRouter.get('/golfs', async (_req, res) => res.json(await listCurated()));

adminRouter.get('/golfs/:id', async (req, res) => {
  const data = await getEditable(req.params.id);
  if (!data) return res.status(404).json({ error: 'not_found' });
  res.json({ ...data, reviews: await getReviews(req.params.id) });
});

adminRouter.post('/golfs', async (req, res) => {
  const id = `man-${crypto.randomBytes(5).toString('hex')}`;
  const { golf, error } = sanitizeGolf(id, req.body ?? {});
  if (error) return res.status(400).json({ error });
  await saveGolf(golf!);
  res.status(201).json({ id });
});

adminRouter.put('/golfs/:id', async (req, res) => {
  if (!/^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/.test(req.params.id)) return res.status(400).json({ error: 'invalid_id' });
  const { golf, error } = sanitizeGolf(req.params.id, req.body ?? {});
  if (error) return res.status(400).json({ error });
  await saveGolf(golf!);
  res.json({ ok: true });
});

adminRouter.delete('/golfs/:id', async (req, res) => {
  await deleteGolf(req.params.id);
  res.json({ ok: true });
});

/** Génère en un clic un lien privé gratuit (valable 30 jours par défaut, usage unique à l'enregistrement) pour un club. */
adminRouter.post('/golfs/:id/club-portal-link', async (req, res) => {
  const id = String(req.params.id ?? '');
  if (!/^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/.test(id)) return res.status(400).json({ error: 'invalid_id' });
  const editable = await getEditable(id);
  if (!editable) return res.status(404).json({ error: 'not_found' });

  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
    ? rawEmail
    : editable.golf.email || editable.osm?.email || ADMIN_INVITE_EMAIL;
  const domain =
    extractRegistrableDomain(rawEmail || editable.golf.website || editable.osm?.website || editable.golf.email || editable.osm?.email) ||
    ADMIN_INVITE_DOMAIN;
  const ttlRaw = Number(req.body?.ttlDays);
  const ttlDays = Number.isFinite(ttlRaw) ? Math.min(90, Math.max(1, Math.round(ttlRaw))) : 30;

  const { url, expiresAt } = await createClubPortalToken({
    golfId: id,
    email,
    domain,
    ttlMs: ttlDays * 24 * 3600_000,
  });
  res.set('Cache-Control', 'no-store').json({
    url,
    expiresAt,
    ttlDays,
    golfId: id,
    golfName: editable.golf.name ?? editable.osm?.name ?? null,
  });
});

/** Recherche rapide d'un parcours par nom ou ID parmi les fiches curatées et les 29 800+ golfs mondiaux. */
adminRouter.get('/golfs-search', async (req, res) => {
  const raw = String(req.query.q ?? '').trim();
  if (raw.length < 2) return res.json([]);
  const lower = raw.toLowerCase();
  const escaped = lower.replace(/[%_\\]/g, '\\$&');
  const prefix = `${escaped}%`;
  const contains = `%${escaped}%`;

  const [curated, world] = await Promise.all([
    db.all<{
      id: string;
      name: string | null;
      address: string | null;
      website: string | null;
      email: string | null;
      priceReliability: string;
      priceCount: number;
    }>(
      `SELECT g.id, g.name, g.address, g.website, g.email, g.price_reliability AS "priceReliability",
              (SELECT COUNT(*)::int FROM prices p WHERE p.golf_id = g.id) AS "priceCount"
       FROM golfs g
       WHERE g.is_demo = 0 AND (LOWER(COALESCE(g.name, '')) LIKE ? ESCAPE '\\' OR LOWER(g.id) = ?)
       ORDER BY CASE WHEN LOWER(g.id) = ? THEN 0 WHEN LOWER(COALESCE(g.name, '')) LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END, LENGTH(COALESCE(g.name, '')) ASC
       LIMIT 20`,
      contains,
      lower,
      lower,
      prefix,
    ),
    db.all<{
      id: string;
      name: string;
      country: string | null;
      address: string | null;
      website: string | null;
      email: string | null;
    }>(
      `SELECT id, name, country, address, website, email
       FROM world_golfs
       WHERE LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(id) = ?
       ORDER BY CASE WHEN LOWER(id) = ? THEN 0 WHEN LOWER(name) LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END, (website IS NOT NULL) DESC, LENGTH(name) ASC
       LIMIT 25`,
      contains,
      lower,
      lower,
      prefix,
    ),
  ]);

  const seen = new Set<string>();
  const out: {
    id: string;
    name: string;
    country: string | null;
    address: string | null;
    website: string | null;
    email: string | null;
    priceReliability: string;
    priceCount: number;
    inCurated: boolean;
  }[] = [];

  for (const g of curated) {
    seen.add(g.id);
    out.push({
      id: g.id,
      name: g.name || g.id,
      country: null,
      address: g.address,
      website: g.website,
      email: g.email,
      priceReliability: g.priceReliability,
      priceCount: g.priceCount,
      inCurated: true,
    });
  }
  for (const w of world) {
    if (seen.has(w.id)) {
      const existing = out.find((x) => x.id === w.id);
      if (existing && !existing.country) existing.country = w.country;
      continue;
    }
    seen.add(w.id);
    out.push({
      id: w.id,
      name: w.name,
      country: w.country,
      address: w.address,
      website: w.website,
      email: w.email,
      priceReliability: 'unknown',
      priceCount: 0,
      inCurated: false,
    });
    if (out.length >= 25) break;
  }
  res.set('Cache-Control', 'no-store').json(out);
});

/** Vue de suivi du Portail Club : liens privés générés (actifs / utilisés / expirés) et mises à jour soumises par les clubs. */
adminRouter.get('/club-portal/overview', async (_req, res) => {
  const [tokenRows, updateRows, verifiedRow] = await Promise.all([
    db.all<{
      tokenHash: string;
      golfId: string;
      golfName: string | null;
      email: string;
      domain: string;
      createdAt: string;
      expiresAt: string;
      usedAt: string | null;
    }>(
      `SELECT t.token_hash AS "tokenHash", t.golf_id AS "golfId",
              COALESCE(g.name, w.name) AS "golfName",
              t.email, t.domain, t.created_at AS "createdAt", t.expires_at AS "expiresAt", t.used_at AS "usedAt"
       FROM club_claim_tokens t
       LEFT JOIN golfs g ON g.id = t.golf_id
       LEFT JOIN world_golfs w ON w.id = t.golf_id
       ORDER BY t.created_at DESC
       LIMIT 100`,
    ),
    db.all<{ id: number; email: string; message: string; createdAt: string; handledAt: string | null }>(
      `SELECT id, email, message, created_at AS "createdAt", handled_at AS "handledAt"
       FROM contact_messages
       WHERE topic = 'club_portal'
       ORDER BY created_at DESC
       LIMIT 50`,
    ),
    db.get<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM golfs WHERE is_demo = 0 AND price_reliability = 'verified'"),
  ]);

  const now = Date.now();
  let activeLinks = 0;
  let usedLinks = 0;
  let expiredLinks = 0;
  const links = tokenRows.map((r) => {
    const status: 'used' | 'active' | 'expired' = r.usedAt
      ? 'used'
      : new Date(r.expiresAt).getTime() > now
        ? 'active'
        : 'expired';
    if (status === 'active') activeLinks++;
    else if (status === 'used') usedLinks++;
    else expiredLinks++;
    return {
      ...r,
      status,
      isAdminInvite: r.email === ADMIN_INVITE_EMAIL,
    };
  });

  res.set('Cache-Control', 'no-store').json({
    summary: {
      activeLinks,
      usedLinks,
      expiredLinks,
      verifiedClubs: verifiedRow?.cnt ?? 0,
    },
    links,
    updates: updateRows,
  });
});

/** Révoque immédiatement un lien Portail Club actif non utilisé. */
adminRouter.delete('/club-portal/links/:hash', async (req, res) => {
  const hash = String(req.params.hash ?? '').trim();
  if (!/^[a-f0-9]{64}$/i.test(hash)) return res.status(400).json({ error: 'invalid_hash' });
  const r = await db.run('UPDATE club_claim_tokens SET expires_at = now() WHERE token_hash = ? AND used_at IS NULL', hash);
  if (!r.changes) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true });
});

adminRouter.delete('/reviews/:id', async (req, res) => {
  await deleteReview(Number(req.params.id));
  res.json({ ok: true });
});

// ───── Signalements (modération des contenus des utilisateurs) ─────
adminRouter.get('/reports', async (req, res) => {
  const status = req.query.status === 'all' ? null : 'open';
  const rows = await db.all<{ id: number; kind: string; target_id: string; reason: string; details: string | null; status: string; created_at: string; reporters: number }>(
    `SELECT MIN(id) AS id, kind, target_id, string_agg(DISTINCT reason, ', ') AS reason, string_agg(details, ' · ') AS details,
            MIN(status) AS status, MIN(created_at) AS created_at, COUNT(DISTINCT reporter_key)::int AS reporters
     FROM reports ${status ? "WHERE status = 'open'" : ''} GROUP BY kind, target_id ORDER BY MIN(created_at) LIMIT 200`,
  );
  // Contenu signalé, pour décider sans quitter la page
  const out = [];
  for (const r of rows) {
    const target =
      r.kind === 'review'
        ? await db.get('SELECT id, golf_id AS "golfId", author, rating, comment, hidden_at AS "hiddenAt" FROM reviews WHERE id = ?', Number(r.target_id))
        : r.kind === 'user'
          ? await db.get('SELECT id, name, email, image FROM users WHERE id = ?', r.target_id)
          : await db.get('SELECT o.id, o.golf_name AS "golfName", o.date, o.message, u.name AS "organizer", u.id AS "organizerId" FROM outings o JOIN users u ON u.id = o.organizer_id WHERE o.id = ?', r.target_id);
    out.push({ ...r, target: target ?? null });
  }
  res.json(out);
});

/** Clôture des signalements d'une cible. dismiss : signalement infondé (un avis masqué redevient visible). */
adminRouter.post('/reports/close', async (req, res) => {
  const kind = String(req.body?.kind ?? '');
  const targetId = String(req.body?.targetId ?? '');
  const status = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
  await db.run("UPDATE reports SET status = ?, resolved_at = now() WHERE kind = ? AND target_id = ? AND status = 'open'", status, kind, targetId);
  if (kind === 'review' && status === 'dismissed') await db.run('UPDATE reviews SET hidden_at = NULL WHERE id = ?', Number(targetId));
  res.json({ ok: true });
});

// ───── Messages du formulaire « Aide et contact » ─────
adminRouter.get('/messages', async (req, res) => {
  res.json(
    await db.all(
      `SELECT id, email, topic, message, created_at AS "createdAt", handled_at AS "handledAt" FROM contact_messages
       ${req.query.all ? '' : 'WHERE handled_at IS NULL'} ORDER BY created_at DESC LIMIT 200`,
    ),
  );
});

adminRouter.post('/messages/:id/handled', async (req, res) => {
  await db.run('UPDATE contact_messages SET handled_at = now() WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.delete('/outings/:id', async (req, res) => {
  await db.run('DELETE FROM outings WHERE id = ?', req.params.id);
  res.json({ ok: true });
});

// ───── Utilisateurs ─────
adminRouter.get('/users', async (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase();
  res.json(
    await db.all(
      `SELECT id, email, name, role, created_at AS "createdAt", last_login_at AS "lastLoginAt", (password_hash IS NOT NULL) AS "hasPassword",
              (SELECT COUNT(*)::int FROM push_devices p WHERE p.user_id = users.id) AS "pushDevices"
       FROM users ${q ? 'WHERE lower(email) LIKE ? OR lower(name) LIKE ?' : ''} ORDER BY created_at DESC LIMIT 200`,
      ...(q ? [`%${q}%`, `%${q}%`] : []),
    ),
  );
});

/** Mot de passe provisoire (affiché une seule fois à l'administrateur) : utile quand l'e-mail n'est pas configuré. */
adminRouter.post('/users/:id/reset-password', async (req, res) => {
  const temp = crypto.randomBytes(9).toString('base64url') + '7';
  const r = await db.run('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?', await hashPassword(temp), req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'not_found' });
  res.json({ temporaryPassword: temp });
});

adminRouter.post('/users/:id/role', async (req, res) => {
  const role = req.body?.role === 'admin' ? 'admin' : 'user';
  await db.run('UPDATE users SET role = ? WHERE id = ?', role, req.params.id);
  res.json({ ok: true });
});

adminRouter.post('/users/:id/push-test', async (req, res) => {
  res.json(await pushTest(String(req.params.id)));
});

adminRouter.delete('/users/:id', async (req, res) => {
  await db.run('DELETE FROM users WHERE id = ?', req.params.id);
  res.json({ ok: true });
});

// ───── Données des sites officiels (proposées, jamais publiées sans validation) ─────

/** Analyse le site officiel d'un golf et enregistre les propositions. */
adminRouter.post('/extract', async (req, res) => {
  const golfId = String(req.body?.golfId ?? '');
  const golf = await getGolf(golfId).catch(() => null);
  if (!golf) return res.status(404).json({ error: 'not_found' });
  let site = typeof req.body?.url === 'string' && req.body.url ? String(req.body.url) : golf.website;
  if (!site) return res.status(400).json({ error: 'no_website' });
  try {
    site = new URL(site).href;
  } catch {
    return res.status(400).json({ error: 'bad_url' });
  }
  const data = await extractFromSite(site, Number(process.env.EXTRACT_BUDGET_MS ?? 9000));
  const row = await db.get<{ id: number }>(
    'INSERT INTO site_extractions (golf_id, golf_name, site, data, price_count, suggested_count) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    golfId,
    golf.name,
    site,
    JSON.stringify(data),
    data.prices.length,
    data.prices.filter((p) => p.suggested).length,
  );
  res.json({ id: row!.id, golfId, golfName: golf.name, ...data });
});

/** Dernière proposition pour un golf */
adminRouter.get('/extractions/latest/:golfId', async (req, res) => {
  const r = await db.get<{ id: number; data: string; status: string; created_at: string }>(
    'SELECT id, data, status, created_at FROM site_extractions WHERE golf_id = ? ORDER BY created_at DESC LIMIT 1',
    String(req.params.golfId),
  );
  res.json(r ? { id: r.id, status: r.status, createdAt: r.created_at, ...JSON.parse(r.data) } : null);
});

/** File de vérification rapide (inclut l'aperçu des tarifs suggérés + lien moteur pour validation en 1 clic). */
adminRouter.get('/extractions', async (req, res) => {
  const status = ['pending', 'applied', 'dismissed'].includes(String(req.query.status)) ? String(req.query.status) : 'pending';
  const rows = await db.all<{
    id: number;
    golfId: string;
    golfName: string | null;
    site: string;
    priceCount: number;
    suggestedCount: number;
    status: string;
    createdAt: string;
    data: string;
  }>(
    `SELECT id, golf_id AS "golfId", golf_name AS "golfName", site, price_count AS "priceCount",
            suggested_count AS "suggestedCount", status, created_at AS "createdAt", data
     FROM site_extractions WHERE status = ? ORDER BY created_at DESC LIMIT 200`,
    status,
  );
  res.json(
    rows.map(({ data, ...meta }) => {
      let parsed: Extraction | null = null;
      try {
        parsed = JSON.parse(data) as Extraction;
      } catch {
        parsed = null;
      }
      return {
        ...meta,
        bookingUrl: parsed?.bookingUrl ?? null,
        pricingUrl: parsed?.pricingUrl ?? null,
        suggestedPrices: parsed ? selectAutoPrices(parsed.prices) : [],
        usedPdf: Boolean(parsed?.pages?.some((p) => p.note === 'PDF' && p.status === 'ok')),
      };
    }),
  );
});

/** Publication en 1 clic depuis la file `/admin/collecte` : applique les tarifs suggérés et liens sur la fiche. */
adminRouter.post('/extractions/:id/apply', async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.get<{ id: number; golf_id: string; site: string; data: string }>(
    'SELECT id, golf_id, site, data FROM site_extractions WHERE id = ?',
    id,
  );
  if (!row) return res.status(404).json({ error: 'not_found' });
  const data = JSON.parse(row.data) as Extraction;
  const editable = await getEditable(row.golf_id);
  if (!editable) return res.status(404).json({ error: 'golf_not_found' });

  const suggested = selectAutoPrices(data.prices);
  const base = editable.golf;
  const osm = editable.osm;
  const website = base.website ?? osm?.website ?? row.site ?? null;
  const bookingUrl = realBookingUrl(data.bookingUrl, website) ?? realBookingUrl(base.bookingUrl, website) ?? null;
  const today = new Date().toISOString().slice(0, 10);

  await saveGolf({
    ...base,
    name: base.name ?? osm?.name ?? null,
    lat: base.lat ?? osm?.lat ?? null,
    lon: base.lon ?? osm?.lon ?? null,
    holes: base.holes ?? osm?.holes ?? data.holes ?? null,
    par: base.par ?? osm?.par ?? null,
    website,
    bookingUrl,
    pricingUrl: data.pricingUrl ?? base.pricingUrl ?? null,
    phone: base.phone ?? osm?.phone ?? data.phones[0] ?? null,
    email: base.email ?? osm?.email ?? data.emails[0] ?? null,
    openingHours: base.openingHours ?? osm?.openingHours ?? data.openingHours ?? null,
    prices: suggested.length ? suggested : base.prices,
    priceReliability: suggested.length ? 'indicative' : base.priceReliability,
    priceUpdatedAt: suggested.length || bookingUrl ? today : base.priceUpdatedAt,
  });
  await db.run('UPDATE site_extractions SET status = ? WHERE id = ?', 'applied', id);
  await db.run('DELETE FROM api_cache WHERE key = ?', `${AUTO_KEY_PREFIX}${row.golf_id}`).catch(() => {});
  res.json({ ok: true, appliedPrices: suggested.length, bookingUrl });
});

adminRouter.post('/extractions/:id/status', async (req, res) => {
  const status = req.body?.status === 'applied' ? 'applied' : 'dismissed';
  await db.run('UPDATE site_extractions SET status = ? WHERE id = ?', status, Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.post('/validate-hours', (req, res) => {
  res.json({ valid: isValidOpeningHours(String(req.body?.value ?? '')) });
});

// ───── Statistiques & Traçabilité complète (Web & iOS) ─────

function statsDays(daysParam: unknown): 1 | 7 | 30 | 90 | null {
  const n = Number(daysParam);
  if (n === 1 || n === 7 || n === 30 || n === 90) return n;
  return null;
}

function statsPlatform(p: unknown): 'web' | 'ios' | 'android' | null {
  return p === 'web' || p === 'ios' || p === 'android' ? p : null;
}

interface StatsFilters {
  days: 1 | 7 | 30 | 90 | null;
  since: string | null;
  platform: 'web' | 'ios' | 'android' | null;
  country: string | null;
  region: string | null;
  golfId: string | null;
  partner: string | null;
  authenticated: boolean | null;
}

function parseStatsFilters(q: Record<string, unknown>): StatsFilters {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const rawCountry = str(q.country).toUpperCase();
  const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : null;
  const rawRegion = str(q.region).slice(0, 100);
  const region = rawRegion || null;
  const rawGolfId = str(q.golfId);
  const golfId = /^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/.test(rawGolfId) ? rawGolfId : null;
  const rawPartner = str(q.partner).toLowerCase();
  const partner = /^[a-z0-9_-]{2,40}$/.test(rawPartner) ? rawPartner : null;
  const rawAuth = str(q.authenticated).toLowerCase();
  const authenticated = rawAuth === 'yes' || rawAuth === 'true' || rawAuth === '1' ? true : rawAuth === 'no' || rawAuth === 'false' || rawAuth === '0' ? false : null;
  const days = statsDays(q.days);
  return {
    days,
    since: days ? new Date(Date.now() - days * 86_400_000).toISOString() : null,
    platform: statsPlatform(q.platform),
    country,
    region,
    golfId,
    partner,
    authenticated,
  };
}

/**
 * Appareils du propriétaire, retirés de tous les rapports (y compris leur historique) :
 * visites par identifiant d'installation, réservations par session de réservation et par le compte qui les a faites.
 * Pour `outbound_clicks` (modèle « B protégé » sans `session_id` ni `install_id`), l'exclusion propriétaire est marquée à l'écriture (`disqualify_reason = 'owner'`).
 */
const EXCLUDED_INSTALLS = 'SELECT install_id FROM analytics_excluded_devices';
const EXCLUDED_BOOKING_SESSIONS = 'SELECT booking_session_id FROM analytics_excluded_devices WHERE booking_session_id IS NOT NULL';

function excludeOwner(alias: string) {
  if (alias === 'b') {
    return `NOT (b.session_id IN (${EXCLUDED_BOOKING_SESSIONS}) OR (b.user_id IS NOT NULL AND b.user_id IN (SELECT x.user_id FROM booking_events x WHERE x.user_id IS NOT NULL AND x.session_id IN (${EXCLUDED_BOOKING_SESSIONS}))))`;
  }
  if (alias === 'o') {
    return `(o.disqualify_reason IS NULL OR o.disqualify_reason <> 'owner')`;
  }
  return `${alias}.install_id NOT IN (${EXCLUDED_INSTALLS})`;
}

function buildFilter(
  alias: string,
  since: string | null,
  platform: 'web' | 'ios' | 'android' | null,
  dateCol = 'created_at',
  extra?: Partial<Pick<StatsFilters, 'country' | 'region' | 'golfId' | 'partner' | 'authenticated'>>,
) {
  const conds: string[] = [excludeOwner(alias)];
  const args: unknown[] = [];
  if (since) {
    conds.push(`${alias}.${dateCol} >= ?`);
    args.push(since);
  }
  if (platform) {
    conds.push(`${alias}.platform = ?`);
    args.push(platform);
  }
  if (extra?.country && (alias === 'e' || alias === 'i' || alias === 'o')) {
    conds.push(`UPPER(${alias}.country) = ?`);
    args.push(extra.country);
  }
  if (extra?.region && (alias === 'e' || alias === 'i' || alias === 'o')) {
    conds.push(`LOWER(COALESCE(${alias}.region, '')) = LOWER(?)`);
    args.push(extra.region);
  }
  if (extra?.golfId && (alias === 'e' || alias === 'b' || alias === 'o')) {
    conds.push(`${alias}.golf_id = ?`);
    args.push(extra.golfId);
  }
  if (extra?.partner) {
    if (alias === 'o') {
      conds.push(`o.partner = ?`);
      args.push(extra.partner);
    } else if (alias === 'b') {
      conds.push(`b.channel = ?`);
      args.push(extra.partner);
    }
  }
  if (typeof extra?.authenticated === 'boolean') {
    if (alias === 'e' || alias === 'o') {
      conds.push(`${alias}.is_authenticated = ?`);
      args.push(extra.authenticated);
    } else if (alias === 'b') {
      conds.push(extra.authenticated ? 'b.user_id IS NOT NULL' : 'b.user_id IS NULL');
    }
  }
  return { where: conds.length ? `WHERE ${conds.join(' AND ')}` : '', args };
}

adminRouter.get('/stats/coverage', async (req, res) => {
  const source = req.query.recalc === '1' ? 'recalculate' : 'auto';
  res.set('Cache-Control', 'no-store').json(await coverageReport({ recordSnapshot: source }));
});

/** Historique horodaté réel de l'entonnoir « Les golfs et les tarifs » (onglet Admin › Évolution). */
adminRouter.get('/stats/funnel-history', async (req, res) => {
  const { FUNNEL_ALL_REGION, getFunnelHistory } = await import('../lib/funnelHistory.ts');
  const rawDays = String(req.query.days ?? '30');
  const n = Number(rawDays);
  const days = rawDays === 'all' ? null : [1, 7, 30, 90, 180, 365].includes(n) ? n : 30;
  const rawRegion = typeof req.query.region === 'string' ? req.query.region.trim() : '';
  const region = rawRegion || FUNNEL_ALL_REGION;

  // S'il n'existe encore aucune photo en base, on capture la première photo réelle maintenant (jamais de faux historique avant)
  const existing = await db.get<{ ok: number }>('SELECT 1 AS ok FROM funnel_snapshots LIMIT 1');
  if (!existing) {
    await coverageReport({ recordSnapshot: 'auto' });
  }
  const history = await getFunnelHistory({ days, region });
  res.set('Cache-Control', 'no-store').json(history);
});

/** Appareils récents (anonymes) pour choisir les siens, et appareils déjà exclus des statistiques */
adminRouter.get('/stats/devices', async (_req, res) => {
  const rows = await db.all<{ installId: string; platform: string; country: string | null; city: string | null; lastSeenAt: string; firstSeenAt: string; sessions: number; excluded: boolean; label: string | null }>(
    `SELECT COALESCE(i.install_id, x.install_id) AS "installId",
            COALESCE(i.platform, 'web') AS platform,
            i.country,
            i.city,
            COALESCE(i.last_seen_at, x.created_at) AS "lastSeenAt",
            COALESCE(i.first_seen_at, x.created_at) AS "firstSeenAt",
            COALESCE(i.session_count, 0)::int AS sessions,
            (x.install_id IS NOT NULL) AS excluded,
            x.label
     FROM analytics_installs i
     FULL OUTER JOIN analytics_excluded_devices x ON x.install_id = i.install_id
     WHERE x.install_id IS NOT NULL OR i.last_seen_at >= now() - interval '30 days'
     ORDER BY (x.install_id IS NOT NULL) DESC, COALESCE(i.last_seen_at, x.created_at) DESC
     LIMIT 60`,
  );
  res.json(rows);
});

adminRouter.post('/stats/exclude', async (req, res) => {
  const installId = String(req.body?.installId ?? '').trim();
  const bookingSessionId = req.body?.bookingSessionId ? String(req.body.bookingSessionId).trim() : null;
  const label = req.body?.label ? String(req.body.label).trim().slice(0, 60) : null;
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(installId) || (bookingSessionId && !/^[A-Za-z0-9_-]{6,80}$/.test(bookingSessionId))) {
    return res.status(400).json({ error: 'Identifiant invalide' });
  }
  await db.run(
    `INSERT INTO analytics_excluded_devices (install_id, booking_session_id, label) VALUES (?, ?, ?)
     ON CONFLICT (install_id) DO UPDATE SET
       booking_session_id = COALESCE(EXCLUDED.booking_session_id, analytics_excluded_devices.booking_session_id),
       label = COALESCE(EXCLUDED.label, analytics_excluded_devices.label)`,
    installId,
    bookingSessionId,
    label,
  );
  res.json({ ok: true });
});

adminRouter.delete('/stats/exclude/:installId', async (req, res) => {
  await db.run('DELETE FROM analytics_excluded_devices WHERE install_id = ?', req.params.installId);
  res.json({ ok: true });
});

/** Synchronisation par tranches (compatible timeout Netlify 10 s) du répertoire mondial compressé vers `world_golfs`. */
adminRouter.post('/world/sync', async (req, res) => {
  try {
    const offset = Math.max(0, Math.floor(Number(req.body?.offset ?? 0) || 0));
    const limit = Math.min(8000, Math.max(500, Math.floor(Number(req.body?.limit ?? 4000) || 4000)));
    const host = req.get('x-forwarded-host') || req.get('host');
    const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const origin = host ? `${proto}://${host}` : undefined;
    const all = await loadWorldDataset(origin);
    const slice = all.slice(offset, offset + limit);
    const imported = await importWorldBatch(slice);
    const nextOffset = offset + imported;
    const done = nextOffset >= all.length;
    let prune: PruneResult | null = null;
    if (done) {
      prune = await pruneWorldGolfsDetailed(all);
      await db.run(
        'INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
        'world:version',
        WORLD_DATA_VERSION,
        Number.MAX_SAFE_INTEGER,
      );
      await coverageReport({ recordSnapshot: 'world_sync' }).catch(() => undefined);
    }
    const summary = done ? await worldSummary() : null;
    res.json({ total: all.length, imported, removed: prune?.removed ?? 0, prune, nextOffset, done, summary });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

adminRouter.get('/stats/overview', async (req, res) => {
  const f = parseStatsFilters(req.query as Record<string, unknown>);
  const { since, platform } = f;

  const evF = buildFilter('e', since, platform, 'created_at', f);
  const bkF = buildFilter('b', since, platform, 'created_at', f);
  const ocF = buildFilter('o', since, platform, 'created_at', f);
  const instNewF = buildFilter('i', since, platform, 'first_seen_at', f);
  const instAllF = buildFilter('i', null, platform, 'first_seen_at', f);
  const optEvF = buildFilter('e', since, null, 'created_at');
  const optOcF = buildFilter('o', since, null, 'created_at');
  const userNewWhere = since ? 'WHERE created_at >= ?' : '';
  const userNewArgs = since ? [since] : [];

  const [
    installAll,
    installNew,
    eventSummary,
    bookingSummary,
    usersSummary,
    socialSummary,
    byPlatform,
    byDayEvents,
    byDayInstalls,
    byDayBookings,
    byCountry,
    byRegion,
    topDestinations,
    topGolfsEvents,
    topGolfsBookings,
    eventBreakdown,
    recentEvents,
  ] = await Promise.all([
    db.get<{ total: number; ios: number; android: number; web: number }>(
      `SELECT COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int AS ios,
              COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int AS android,
              COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int AS web
       FROM analytics_installs i ${instAllF.where}`,
      ...instAllF.args,
    ),
    db.get<{ total: number; ios: number; android: number; web: number }>(
      `SELECT COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN i.platform = 'ios' THEN 1 ELSE 0 END), 0)::int AS ios,
              COALESCE(SUM(CASE WHEN i.platform = 'android' THEN 1 ELSE 0 END), 0)::int AS android,
              COALESCE(SUM(CASE WHEN i.platform = 'web' THEN 1 ELSE 0 END), 0)::int AS web
       FROM analytics_installs i ${instNewF.where}`,
      ...instNewF.args,
    ),
    db.get<{
      totalEvents: number;
      activeInstalls: number;
      sessions: number;
      pageViews: number;
      searches: number;
      searchNoResultEv: number;
      searchZeroMeta: number;
      priceCompareOpens: number;
      authenticatedEvents: number;
      guestEvents: number;
      authenticatedSessions: number;
      guestSessions: number;
      golfViews: number;
      golfClicks: number;
    }>(
      `SELECT COUNT(*)::int AS "totalEvents",
              COUNT(DISTINCT e.install_id)::int AS "activeInstalls",
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COALESCE(SUM(CASE WHEN e.event_type = 'page_view' THEN 1 ELSE 0 END), 0)::int AS "pageViews",
              COALESCE(SUM(CASE WHEN e.event_type = 'search' THEN 1 ELSE 0 END), 0)::int AS searches,
              COALESCE(SUM(CASE WHEN e.event_type = 'search_no_result' THEN 1 ELSE 0 END), 0)::int AS "searchNoResultEv",
              COALESCE(SUM(CASE WHEN e.event_type = 'search' AND COALESCE(e.meta->>'results', '') = '0' THEN 1 ELSE 0 END), 0)::int AS "searchZeroMeta",
              COALESCE(SUM(CASE WHEN e.event_type = 'price_compare_open' THEN 1 ELSE 0 END), 0)::int AS "priceCompareOpens",
              COALESCE(SUM(CASE WHEN e.is_authenticated = true THEN 1 ELSE 0 END), 0)::int AS "authenticatedEvents",
              COALESCE(SUM(CASE WHEN e.is_authenticated = false THEN 1 ELSE 0 END), 0)::int AS "guestEvents",
              COUNT(DISTINCT CASE WHEN e.is_authenticated = true THEN e.session_id END)::int AS "authenticatedSessions",
              COUNT(DISTINCT CASE WHEN e.is_authenticated = false THEN e.session_id END)::int AS "guestSessions",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_view' THEN 1 ELSE 0 END), 0)::int AS "golfViews",
              COALESCE(SUM(CASE WHEN e.event_type IN ('golf_view','golf_map_click','golf_book_click','golf_website_click','golf_call_click','golf_directions_click','golf_share','golf_favorite','price_compare_open') THEN 1 ELSE 0 END), 0)::int AS "golfClicks"
       FROM analytics_events e ${evF.where}`,
      ...evF.args,
    ),
    db.get<{ attempts: number; confirmed: number }>(
      `SELECT COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed
       FROM booking_events b ${bkF.where}`,
      ...bkF.args,
    ),
    Promise.all([
      db.get<{ total: number }>('SELECT COUNT(*)::int AS total FROM users'),
      db.get<{ count: number }>(`SELECT COUNT(*)::int AS count FROM users ${userNewWhere}`, ...userNewArgs),
      db.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM push_devices'),
    ]),
    Promise.all([
      db.get<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM friendships WHERE status = 'accepted'${since ? ' AND created_at >= ?' : ''}`,
        ...userNewArgs,
      ),
      db.get<{ count: number }>(`SELECT COUNT(*)::int AS count FROM outings ${userNewWhere}`, ...userNewArgs),
      db.get<{ count: number }>(`SELECT COUNT(*)::int AS count FROM reviews ${userNewWhere}`, ...userNewArgs),
    ]),
    db.all<{ platform: string; activeInstalls: number; sessions: number; events: number; searches: number; golfViews: number }>(
      `SELECT e.platform,
              COUNT(DISTINCT e.install_id)::int AS "activeInstalls",
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COUNT(*)::int AS events,
              COALESCE(SUM(CASE WHEN e.event_type = 'search' THEN 1 ELSE 0 END), 0)::int AS searches,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_view' THEN 1 ELSE 0 END), 0)::int AS "golfViews"
       FROM analytics_events e ${evF.where}
       GROUP BY e.platform
       ORDER BY sessions DESC`,
      ...evF.args,
    ),
    db.all<{ day: string; sessions: number; activeInstalls: number; events: number; searches: number; golfClicks: number }>(
      `SELECT to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COUNT(DISTINCT e.install_id)::int AS "activeInstalls",
              COUNT(*)::int AS events,
              COALESCE(SUM(CASE WHEN e.event_type = 'search' THEN 1 ELSE 0 END), 0)::int AS searches,
              COALESCE(SUM(CASE WHEN e.event_type IN ('golf_view','golf_map_click','golf_book_click','golf_website_click','golf_call_click','golf_directions_click','golf_share','golf_favorite','price_compare_open') THEN 1 ELSE 0 END), 0)::int AS "golfClicks"
       FROM analytics_events e ${evF.where}
       GROUP BY day
       ORDER BY day ASC`,
      ...evF.args,
    ),
    db.all<{ day: string; newInstalls: number }>(
      `SELECT to_char(i.first_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS "newInstalls"
       FROM analytics_installs i ${instNewF.where}
       GROUP BY day
       ORDER BY day ASC`,
      ...instNewF.args,
    ),
    db.all<{ day: string; attempts: number; confirmed: number }>(
      `SELECT to_char(b.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed
       FROM booking_events b ${bkF.where}
       GROUP BY day
       ORDER BY day ASC`,
      ...bkF.args,
    ),
    db.all<{ country: string; installs: number; sessions: number; events: number; searches: number }>(
      `SELECT COALESCE(e.country, 'Inconnu') AS country,
              COUNT(DISTINCT e.install_id)::int AS installs,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COUNT(*)::int AS events,
              COALESCE(SUM(CASE WHEN e.event_type = 'search' THEN 1 ELSE 0 END), 0)::int AS searches
       FROM analytics_events e ${evF.where}
       GROUP BY COALESCE(e.country, 'Inconnu')
       ORDER BY sessions DESC, events DESC
       LIMIT 30`,
      ...evF.args,
    ),
    db.all<{ country: string; region: string; city: string; installs: number; sessions: number; events: number }>(
      `SELECT COALESCE(e.country, 'Inconnu') AS country,
              COALESCE(e.region, '') AS region,
              COALESCE(e.city, '') AS city,
              COUNT(DISTINCT e.install_id)::int AS installs,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COUNT(*)::int AS events
       FROM analytics_events e
       ${evF.where ? `${evF.where} AND (e.city IS NOT NULL OR e.region IS NOT NULL)` : 'WHERE (e.city IS NOT NULL OR e.region IS NOT NULL)'}
       GROUP BY COALESCE(e.country, 'Inconnu'), COALESCE(e.region, ''), COALESCE(e.city, '')
       ORDER BY sessions DESC, events DESC
       LIMIT 30`,
      ...evF.args,
    ),
    db.all<{ searchLabel: string; searches: number; uniqueInstalls: number; avgRadius: number }>(
      `SELECT e.search_label AS "searchLabel",
              COUNT(*)::int AS searches,
              COUNT(DISTINCT e.install_id)::int AS "uniqueInstalls",
              COALESCE(ROUND(AVG(e.radius_km))::int, 50) AS "avgRadius"
       FROM analytics_events e
       ${evF.where ? `${evF.where} AND e.event_type = 'search' AND e.search_label IS NOT NULL AND e.search_label <> ''` : `WHERE e.event_type = 'search' AND e.search_label IS NOT NULL AND e.search_label <> ''`}
       GROUP BY e.search_label
       ORDER BY searches DESC
       LIMIT 25`,
      ...evF.args,
    ),
    db.all<{
      golfId: string;
      golfName: string;
      views: number;
      mapClicks: number;
      favorites: number;
      websiteClicks: number;
      callClicks: number;
      directionsClicks: number;
      shares: number;
      bookClicks: number;
    }>(
      `SELECT e.golf_id AS "golfId",
              MAX(COALESCE(e.golf_name, e.golf_id)) AS "golfName",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_view' THEN 1 ELSE 0 END), 0)::int AS views,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_map_click' THEN 1 ELSE 0 END), 0)::int AS "mapClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_favorite' THEN 1 ELSE 0 END), 0)::int AS favorites,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_website_click' THEN 1 ELSE 0 END), 0)::int AS "websiteClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_call_click' THEN 1 ELSE 0 END), 0)::int AS "callClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_directions_click' THEN 1 ELSE 0 END), 0)::int AS "directionsClicks",
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_share' THEN 1 ELSE 0 END), 0)::int AS shares,
              COALESCE(SUM(CASE WHEN e.event_type = 'golf_book_click' THEN 1 ELSE 0 END), 0)::int AS "bookClicks"
       FROM analytics_events e
       ${evF.where ? `${evF.where} AND e.golf_id IS NOT NULL` : 'WHERE e.golf_id IS NOT NULL'}
       GROUP BY e.golf_id
       ORDER BY COUNT(*) DESC
       LIMIT 40`,
      ...evF.args,
    ),
    db.all<{ golfId: string; golfName: string; attempts: number; confirmed: number }>(
      `SELECT b.golf_id AS "golfId",
              MAX(b.golf_name) AS "golfName",
              COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS confirmed
       FROM booking_events b ${bkF.where}
       GROUP BY b.golf_id`,
      ...bkF.args,
    ),
    db.all<{ eventType: string; count: number; uniqueInstalls: number }>(
      `SELECT e.event_type AS "eventType",
              COUNT(*)::int AS count,
              COUNT(DISTINCT e.install_id)::int AS "uniqueInstalls"
       FROM analytics_events e ${evF.where}
       GROUP BY e.event_type
       ORDER BY count DESC`,
      ...evF.args,
    ),
    db.all(
      `SELECT e.id, e.created_at AS "createdAt", e.event_type AS "eventType", e.platform,
              e.path, e.golf_id AS "golfId", e.golf_name AS "golfName",
              e.country, e.region, e.city, e.search_label AS "searchLabel", e.radius_km AS "radiusKm",
              e.is_authenticated AS "isAuthenticated", e.utm_source AS "utmSource", e.referrer_domain AS "referrerDomain",
              e.meta, u.name AS "userName", u.email AS "userEmail"
       FROM analytics_events e
       LEFT JOIN users u ON u.id = e.user_id
       ${evF.where}
       ORDER BY e.created_at DESC
       LIMIT 60`,
      ...evF.args,
    ),
  ]);

  // Lot 2 (P1 + B protégé) : acquisition UTM/référent, recherches 0 résultat, clics sortants côté serveur, dates de début et options de filtres
  const [
    acqBySource,
    acqByReferrer,
    zeroResultTop,
    outboundSummary,
    outboundByReason,
    outboundByPartner,
    outboundByChannel,
    outboundByPlatform,
    outboundByGolf,
    outboundByDay,
    outboundRecent,
    optCountries,
    optRegions,
    optPartners,
    optClubs,
    firstEventRow,
    firstInstallRow,
    firstOutboundRow,
    firstBookingRow,
  ] = await Promise.all([
    db.all<{ source: string; medium: string | null; campaign: string | null; sessions: number; installs: number }>(
      `SELECT e.utm_source AS source,
              e.utm_medium AS medium,
              e.utm_campaign AS campaign,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COUNT(DISTINCT e.install_id)::int AS installs
       FROM analytics_events e
       ${evF.where ? `${evF.where} AND e.event_type = 'session_start' AND e.utm_source IS NOT NULL` : `WHERE e.event_type = 'session_start' AND e.utm_source IS NOT NULL`}
       GROUP BY e.utm_source, e.utm_medium, e.utm_campaign
       ORDER BY sessions DESC, installs DESC
       LIMIT 25`,
      ...evF.args,
    ),
    db.all<{ domain: string; sessions: number; installs: number }>(
      `SELECT e.referrer_domain AS domain,
              COUNT(DISTINCT e.session_id)::int AS sessions,
              COUNT(DISTINCT e.install_id)::int AS installs
       FROM analytics_events e
       ${evF.where ? `${evF.where} AND e.event_type = 'session_start' AND e.referrer_domain IS NOT NULL` : `WHERE e.event_type = 'session_start' AND e.referrer_domain IS NOT NULL`}
       GROUP BY e.referrer_domain
       ORDER BY sessions DESC, installs DESC
       LIMIT 25`,
      ...evF.args,
    ),
    db.all<{ searchLabel: string; count: number }>(
      `SELECT e.search_label AS "searchLabel",
              GREATEST(
                COALESCE(SUM(CASE WHEN e.event_type = 'search_no_result' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN e.event_type = 'search' AND COALESCE(e.meta->>'results', '') = '0' THEN 1 ELSE 0 END), 0)
              )::int AS count
       FROM analytics_events e
       ${evF.where ? `${evF.where} AND e.search_label IS NOT NULL AND e.search_label <> '' AND (e.event_type = 'search_no_result' OR (e.event_type = 'search' AND COALESCE(e.meta->>'results', '') = '0'))` : `WHERE e.search_label IS NOT NULL AND e.search_label <> '' AND (e.event_type = 'search_no_result' OR (e.event_type = 'search' AND COALESCE(e.meta->>'results', '') = '0'))`}
       GROUP BY e.search_label
       ORDER BY count DESC
       LIMIT 25`,
      ...evF.args,
    ),
    db.get<{ total: number; qualified: number; disqualified: number; uniqueGolfers: number }>(
      `SELECT COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN o.qualified THEN 1 ELSE 0 END), 0)::int AS qualified,
              COALESCE(SUM(CASE WHEN NOT o.qualified THEN 1 ELSE 0 END), 0)::int AS disqualified,
              COUNT(DISTINCT CASE WHEN o.qualified THEN COALESCE(o.visitor_hash, o.id) END)::int AS "uniqueGolfers"
       FROM outbound_clicks o ${ocF.where}`,
      ...ocF.args,
    ),
    db.all<{ reason: string; count: number }>(
      `SELECT o.disqualify_reason AS reason, COUNT(*)::int AS count
       FROM outbound_clicks o
       ${ocF.where ? `${ocF.where} AND o.disqualify_reason IS NOT NULL` : 'WHERE o.disqualify_reason IS NOT NULL'}
       GROUP BY o.disqualify_reason
       ORDER BY count DESC`,
      ...ocF.args,
    ),
    db.all<{ partner: string; total: number; qualified: number; uniqueGolfers: number }>(
      `SELECT o.partner,
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN o.qualified THEN 1 ELSE 0 END), 0)::int AS qualified,
              COUNT(DISTINCT CASE WHEN o.qualified THEN COALESCE(o.visitor_hash, o.id) END)::int AS "uniqueGolfers"
       FROM outbound_clicks o ${ocF.where}
       GROUP BY o.partner
       ORDER BY qualified DESC, total DESC
       LIMIT 30`,
      ...ocF.args,
    ),
    db.all<{ channel: string; total: number; qualified: number; uniqueGolfers: number }>(
      `SELECT o.channel,
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN o.qualified THEN 1 ELSE 0 END), 0)::int AS qualified,
              COUNT(DISTINCT CASE WHEN o.qualified THEN COALESCE(o.visitor_hash, o.id) END)::int AS "uniqueGolfers"
       FROM outbound_clicks o ${ocF.where}
       GROUP BY o.channel
       ORDER BY qualified DESC, total DESC`,
      ...ocF.args,
    ),
    db.all<{ platform: string; total: number; qualified: number; uniqueGolfers: number }>(
      `SELECT o.platform,
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN o.qualified THEN 1 ELSE 0 END), 0)::int AS qualified,
              COUNT(DISTINCT CASE WHEN o.qualified THEN COALESCE(o.visitor_hash, o.id) END)::int AS "uniqueGolfers"
       FROM outbound_clicks o ${ocF.where}
       GROUP BY o.platform
       ORDER BY qualified DESC, total DESC`,
      ...ocF.args,
    ),
    db.all<{ golfId: string; golfName: string; total: number; qualified: number; uniqueGolfers: number }>(
      `SELECT o.golf_id AS "golfId",
              MAX(COALESCE(o.golf_name, o.golf_id)) AS "golfName",
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN o.qualified THEN 1 ELSE 0 END), 0)::int AS qualified,
              COUNT(DISTINCT CASE WHEN o.qualified THEN COALESCE(o.visitor_hash, o.id) END)::int AS "uniqueGolfers"
       FROM outbound_clicks o ${ocF.where}
       GROUP BY o.golf_id
       ORDER BY qualified DESC, total DESC
       LIMIT 30`,
      ...ocF.args,
    ),
    db.all<{ day: string; total: number; qualified: number; uniqueGolfers: number }>(
      `SELECT to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN o.qualified THEN 1 ELSE 0 END), 0)::int AS qualified,
              COUNT(DISTINCT CASE WHEN o.qualified THEN COALESCE(o.visitor_hash, o.id) END)::int AS "uniqueGolfers"
       FROM outbound_clicks o ${ocF.where}
       GROUP BY day
       ORDER BY day ASC`,
      ...ocF.args,
    ),
    db.all<{
      id: string;
      createdAt: string;
      golfId: string;
      golfName: string | null;
      partner: string;
      channel: string;
      platform: 'web' | 'ios' | 'android';
      country: string | null;
      region: string | null;
      city: string | null;
      displayedPrice: number | null;
      currency: string | null;
      isAuthenticated: boolean | null;
      qualified: boolean;
      disqualifyReason: string | null;
    }>(
      `SELECT o.id, o.created_at AS "createdAt", o.golf_id AS "golfId", o.golf_name AS "golfName",
              o.partner, o.channel, o.platform, o.country, o.region, o.city,
              o.displayed_price AS "displayedPrice", o.currency,
              o.is_authenticated AS "isAuthenticated", o.qualified, o.disqualify_reason AS "disqualifyReason"
       FROM outbound_clicks o ${ocF.where}
       ORDER BY o.created_at DESC
       LIMIT 60`,
      ...ocF.args,
    ),
    db.all<{ country: string }>(
      `SELECT DISTINCT UPPER(country) AS country FROM (
         SELECT e.country FROM analytics_events e ${optEvF.where}
         UNION
         SELECT o.country FROM outbound_clicks o ${optOcF.where}
       ) t WHERE country IS NOT NULL AND LENGTH(TRIM(country)) = 2 ORDER BY 1 LIMIT 80`,
      ...optEvF.args,
      ...optOcF.args,
    ),
    db.all<{ region: string }>(
      `SELECT DISTINCT region FROM (
         SELECT e.region FROM analytics_events e ${optEvF.where}
         UNION
         SELECT o.region FROM outbound_clicks o ${optOcF.where}
       ) t WHERE region IS NOT NULL AND TRIM(region) <> '' ORDER BY 1 LIMIT 80`,
      ...optEvF.args,
      ...optOcF.args,
    ),
    db.all<{ partner: string }>(
      `SELECT DISTINCT o.partner FROM outbound_clicks o ${optOcF.where} ORDER BY 1 LIMIT 40`,
      ...optOcF.args,
    ),
    db.all<{ golfId: string; golfName: string }>(
      `SELECT golf_id AS "golfId", MAX(golf_name) AS "golfName" FROM (
         SELECT e.golf_id, COALESCE(e.golf_name, e.golf_id) AS golf_name FROM analytics_events e ${optEvF.where ? `${optEvF.where} AND e.golf_id IS NOT NULL` : 'WHERE e.golf_id IS NOT NULL'}
         UNION ALL
         SELECT o.golf_id, COALESCE(o.golf_name, o.golf_id) AS golf_name FROM outbound_clicks o ${optOcF.where}
       ) t GROUP BY golf_id ORDER BY 2 LIMIT 100`,
      ...optEvF.args,
      ...optOcF.args,
    ),
    db.get<{ firstAt: string | null }>(`SELECT MIN(e.created_at) AS "firstAt" FROM analytics_events e WHERE ${excludeOwner('e')}`),
    db.get<{ firstAt: string | null }>(`SELECT MIN(i.first_seen_at) AS "firstAt" FROM analytics_installs i WHERE ${excludeOwner('i')}`),
    db.get<{ firstAt: string | null }>(`SELECT MIN(o.created_at) AS "firstAt" FROM outbound_clicks o WHERE ${excludeOwner('o')}`),
    db.get<{ firstAt: string | null }>(`SELECT MIN(b.created_at) AS "firstAt" FROM booking_events b WHERE ${excludeOwner('b')}`),
  ]);

  // Fusionne la série quotidienne (événements + nouvelles installations + réservations + clics sortants)
  const dayMap = new Map<
    string,
    {
      day: string;
      sessions: number;
      activeInstalls: number;
      newInstalls: number;
      events: number;
      searches: number;
      golfClicks: number;
      bookingAttempts: number;
      bookingConfirmed: number;
      outboundTotal: number;
      outboundQualified: number;
      outboundUniqueGolfers: number;
    }
  >();
  const ensureDay = (day: string) => {
    let row = dayMap.get(day);
    if (!row) {
      row = {
        day,
        sessions: 0,
        activeInstalls: 0,
        newInstalls: 0,
        events: 0,
        searches: 0,
        golfClicks: 0,
        bookingAttempts: 0,
        bookingConfirmed: 0,
        outboundTotal: 0,
        outboundQualified: 0,
        outboundUniqueGolfers: 0,
      };
      dayMap.set(day, row);
    }
    return row;
  };
  for (const r of byDayEvents) {
    const d = ensureDay(r.day);
    d.sessions = r.sessions;
    d.activeInstalls = r.activeInstalls;
    d.events = r.events;
    d.searches = r.searches;
    d.golfClicks = r.golfClicks;
  }
  for (const r of byDayInstalls) ensureDay(r.day).newInstalls = r.newInstalls;
  for (const r of byDayBookings) {
    const d = ensureDay(r.day);
    d.bookingAttempts = r.attempts;
    d.bookingConfirmed = r.confirmed;
  }
  for (const r of outboundByDay) {
    const d = ensureDay(r.day);
    d.outboundTotal = r.total;
    d.outboundQualified = r.qualified;
    d.outboundUniqueGolfers = r.uniqueGolfers;
  }
  const byDay = [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day));

  // Fusionne les stats par club (clics analytics + réservations confirmées)
  const golfMap = new Map<
    string,
    {
      golfId: string;
      golfName: string;
      views: number;
      mapClicks: number;
      favorites: number;
      websiteClicks: number;
      callClicks: number;
      directionsClicks: number;
      shares: number;
      bookClicks: number;
      bookConfirmed: number;
      totalInteractions: number;
    }
  >();
  for (const g of topGolfsEvents) {
    golfMap.set(g.golfId, {
      ...g,
      bookConfirmed: 0,
      totalInteractions: g.views + g.mapClicks + g.favorites + g.websiteClicks + g.callClicks + g.directionsClicks + g.shares + g.bookClicks,
    });
  }
  for (const b of topGolfsBookings) {
    const existing = golfMap.get(b.golfId);
    if (existing) {
      existing.bookClicks = Math.max(existing.bookClicks, b.attempts);
      existing.bookConfirmed = b.confirmed;
      existing.totalInteractions =
        existing.views +
        existing.mapClicks +
        existing.favorites +
        existing.websiteClicks +
        existing.callClicks +
        existing.directionsClicks +
        existing.shares +
        existing.bookClicks;
    } else {
      golfMap.set(b.golfId, {
        golfId: b.golfId,
        golfName: b.golfName,
        views: 0,
        mapClicks: 0,
        favorites: 0,
        websiteClicks: 0,
        callClicks: 0,
        directionsClicks: 0,
        shares: 0,
        bookClicks: b.attempts,
        bookConfirmed: b.confirmed,
        totalInteractions: b.attempts,
      });
    }
  }
  const topGolfs = [...golfMap.values()].sort((a, b) => b.totalInteractions - a.totalInteractions).slice(0, 40);

  const bkAttempts = bookingSummary?.attempts ?? 0;
  const bkConfirmed = bookingSummary?.confirmed ?? 0;
  const zeroResultSearches = Math.max(eventSummary?.searchNoResultEv ?? 0, eventSummary?.searchZeroMeta ?? 0);

  res.set('Cache-Control', 'no-store').json({
    dataRange: {
      periodDays: f.days,
      periodSince: since,
      firstEventAt: firstEventRow?.firstAt ?? null,
      firstInstallAt: firstInstallRow?.firstAt ?? null,
      firstOutboundAt: firstOutboundRow?.firstAt ?? null,
      firstBookingAt: firstBookingRow?.firstAt ?? null,
    },
    kpis: {
      totalInstalls: installAll?.total ?? 0,
      iosInstalls: installAll?.ios ?? 0,
      androidInstalls: installAll?.android ?? 0,
      webVisitors: installAll?.web ?? 0,
      newInstalls: installNew?.total ?? 0,
      newIosInstalls: installNew?.ios ?? 0,
      newAndroidInstalls: installNew?.android ?? 0,
      newWebVisitors: installNew?.web ?? 0,
      activeInstalls: eventSummary?.activeInstalls ?? 0,
      sessions: eventSummary?.sessions ?? 0,
      pageViews: eventSummary?.pageViews ?? 0,
      totalEvents: eventSummary?.totalEvents ?? 0,
      totalUsers: usersSummary[0]?.total ?? 0,
      newUsers: usersSummary[1]?.count ?? 0,
      pushDevices: usersSummary[2]?.count ?? 0,
      searches: eventSummary?.searches ?? 0,
      zeroResultSearches,
      priceCompareOpens: eventSummary?.priceCompareOpens ?? 0,
      authenticatedEvents: eventSummary?.authenticatedEvents ?? 0,
      guestEvents: eventSummary?.guestEvents ?? 0,
      authenticatedSessions: eventSummary?.authenticatedSessions ?? 0,
      guestSessions: eventSummary?.guestSessions ?? 0,
      outboundClicksTotal: outboundSummary?.total ?? 0,
      outboundClicksQualified: outboundSummary?.qualified ?? 0,
      outboundClicksDisqualified: outboundSummary?.disqualified ?? 0,
      outboundUniqueGolfers: outboundSummary?.uniqueGolfers ?? 0,
      golfViews: eventSummary?.golfViews ?? 0,
      golfClicks: eventSummary?.golfClicks ?? 0,
      bookingAttempts: bkAttempts,
      bookingConfirmed: bkConfirmed,
      conversionRate: bkAttempts ? Math.round((bkConfirmed / bkAttempts) * 1000) / 10 : 0,
      friendshipsCount: socialSummary[0]?.count ?? 0,
      outingsCount: socialSummary[1]?.count ?? 0,
      reviewsCount: socialSummary[2]?.count ?? 0,
    },
    byPlatform,
    byDay,
    byCountry,
    byRegion,
    topDestinations,
    zeroResultTop,
    acquisition: {
      bySource: acqBySource,
      byReferrer: acqByReferrer,
    },
    outbound: {
      total: outboundSummary?.total ?? 0,
      qualified: outboundSummary?.qualified ?? 0,
      disqualified: outboundSummary?.disqualified ?? 0,
      uniqueGolfers: outboundSummary?.uniqueGolfers ?? 0,
      duplicateWindowMinutes: OUTBOUND_DUPLICATE_WINDOW_MINUTES,
      retentionDays: OUTBOUND_CLICKS_RETENTION_DAYS,
      byReason: outboundByReason,
      byDay: outboundByDay,
      byPartner: outboundByPartner,
      byChannel: outboundByChannel,
      byPlatform: outboundByPlatform,
      byGolf: outboundByGolf,
      recent: outboundRecent,
    },
    filterOptions: {
      countries: optCountries.map((r) => r.country),
      regions: optRegions.map((r) => r.region),
      partners: optPartners.map((r) => r.partner),
      clubs: optClubs,
    },
    topGolfs,
    eventBreakdown,
    recentEvents,
  });
});

/**
 * Évolution jour par jour d'un chiffre du rapport Fréquentation (graphique façon cours de bourse).
 * Cumulés (installations iPhone, visiteurs Web, comptes) : total atteint chaque jour depuis le lancement.
 * Quotidiens (sessions, actions, recherches, clics, réservations) : valeur de chaque jour.
 * Appareils du propriétaire exclus comme partout ; jours sans activité renvoyés à 0.
 */
const SERIES_METRICS = ['iosInstalls', 'androidInstalls', 'webVisitors', 'accounts', 'sessions', 'events', 'searches', 'golfClicks', 'outboundClicks', 'bookings', 'newVisitors', 'returningVisitors'] as const;
type SeriesMetric = (typeof SERIES_METRICS)[number];
const GOLF_CLICK_TYPES = `('golf_view','golf_map_click','golf_book_click','golf_website_click','golf_call_click','golf_directions_click','golf_share','golf_favorite','price_compare_open')`;

adminRouter.get('/stats/series', async (req, res) => {
  const metric = String(req.query.metric) as SeriesMetric;
  if (!SERIES_METRICS.includes(metric)) return res.status(400).json({ error: 'metric invalide' });
  const n = Number(req.query.days);
  const days = [1, 7, 30, 90, 180, 365].includes(n) ? n : null;
  const f = parseStatsFilters(req.query as Record<string, unknown>);
  const platform = f.platform;
  const dayExpr = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
  const cumulative = metric === 'iosInstalls' || metric === 'androidInstalls' || metric === 'webVisitors' || metric === 'accounts';

  // Début de la série : la période choisie (24 h exactes pour days=1, ou N jours civils UTC), ou le premier jour connu pour « Tout »
  let rows: { day: string; value: number; value2?: number; value3?: number }[] = [];
  let base = 0;
  let firstDay: string | null = null;
  const sinceFilter =
    days === 1
      ? new Date(Date.now() - 86_400_000).toISOString()
      : days
        ? `${new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`
        : null;
  const sinceIso = sinceFilter ? sinceFilter.slice(0, 10) : null;

  if (metric === 'iosInstalls' || metric === 'androidInstalls' || metric === 'webVisitors') {
    const plat = metric === 'iosInstalls' ? 'ios' : metric === 'androidInstalls' ? 'android' : 'web';
    const bf = buildFilter('i', null, plat, 'first_seen_at', f);
    rows = await db.all(`SELECT ${dayExpr('i.first_seen_at')} AS day, COUNT(*)::int AS value FROM analytics_installs i ${bf.where} GROUP BY day ORDER BY day`, ...bf.args);
  } else if (metric === 'accounts') {
    rows = await db.all(`SELECT ${dayExpr('created_at')} AS day, COUNT(*)::int AS value FROM users GROUP BY day ORDER BY day`);
  } else if (metric === 'newVisitors') {
    // Appareils venus pour la première fois ce jour-là (site + apps, ou la plateforme choisie)
    const bf = buildFilter('i', sinceFilter, platform, 'first_seen_at', f);
    rows = await db.all(`SELECT ${dayExpr('i.first_seen_at')} AS day, COUNT(*)::int AS value FROM analytics_installs i ${bf.where} GROUP BY day ORDER BY day`, ...bf.args);
  } else if (metric === 'returningVisitors') {
    // Appareils actifs ce jour-là et déjà venus un jour précédent
    const bf = buildFilter('e', sinceFilter, platform, 'created_at', f);
    rows = await db.all(
      `SELECT ${dayExpr('e.created_at')} AS day, COUNT(DISTINCT e.install_id)::int AS value
       FROM analytics_events e JOIN analytics_installs i ON i.install_id = e.install_id
       ${bf.where ? `${bf.where} AND` : 'WHERE'} ${dayExpr('i.first_seen_at')} < ${dayExpr('e.created_at')}
       GROUP BY day ORDER BY day`,
      ...bf.args,
    );
  } else if (metric === 'outboundClicks') {
    const bf = buildFilter('o', sinceFilter, platform, 'created_at', f);
    rows = await db.all(
      `SELECT ${dayExpr('o.created_at')} AS day,
              COALESCE(SUM(CASE WHEN o.qualified THEN 1 ELSE 0 END), 0)::int AS value,
              COUNT(*)::int AS value2,
              COUNT(DISTINCT CASE WHEN o.qualified THEN COALESCE(o.visitor_hash, o.id) END)::int AS value3
       FROM outbound_clicks o ${bf.where} GROUP BY day ORDER BY day`,
      ...bf.args,
    );
  } else if (metric === 'bookings') {
    const bf = buildFilter('b', sinceFilter, platform, 'created_at', f);
    rows = await db.all(
      `SELECT ${dayExpr('b.created_at')} AS day,
              COALESCE(SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END), 0)::int AS value,
              COUNT(*)::int AS value2
       FROM booking_events b ${bf.where} GROUP BY day ORDER BY day`,
      ...bf.args,
    );
  } else {
    const bf = buildFilter('e', sinceFilter, platform, 'created_at', f);
    const expr =
      metric === 'sessions'
        ? 'COUNT(DISTINCT e.session_id)'
        : metric === 'events'
          ? 'COUNT(*)'
          : metric === 'searches'
            ? `COALESCE(SUM(CASE WHEN e.event_type = 'search' THEN 1 ELSE 0 END), 0)`
            : `COALESCE(SUM(CASE WHEN e.event_type IN ${GOLF_CLICK_TYPES} THEN 1 ELSE 0 END), 0)`;
    rows = await db.all(`SELECT ${dayExpr('e.created_at')} AS day, ${expr}::int AS value FROM analytics_events e ${bf.where} GROUP BY day ORDER BY day`, ...bf.args);
  }

  if (cumulative && sinceIso) {
    base = rows.filter((r) => r.day < sinceIso).reduce((s, r) => s + r.value, 0);
    rows = rows.filter((r) => r.day >= sinceIso);
  }
  firstDay = sinceIso ?? rows[0]?.day ?? new Date().toISOString().slice(0, 10);

  // Une valeur par jour, du premier jour à aujourd'hui (UTC)
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const points: { day: string; value: number; value2?: number; value3?: number }[] = [];
  let running = base;
  const end = new Date().toISOString().slice(0, 10);
  for (let d = new Date(`${firstDay}T00:00:00Z`); d.toISOString().slice(0, 10) <= end; d = new Date(d.getTime() + 86_400_000)) {
    const day = d.toISOString().slice(0, 10);
    const r = byDay.get(day);
    if (cumulative) {
      running += r?.value ?? 0;
      points.push({ day, value: running });
    } else if (metric === 'outboundClicks') {
      points.push({ day, value: r?.value ?? 0, value2: r?.value2 ?? 0, value3: r?.value3 ?? 0 });
    } else if (metric === 'bookings') {
      points.push({ day, value: r?.value ?? 0, value2: r?.value2 ?? 0 });
    } else {
      points.push({ day, value: r?.value ?? 0 });
    }
  }
  res.set('Cache-Control', 'no-store').json({ metric, kind: cumulative ? 'cumulative' : 'daily', base: cumulative ? base : 0, points });
});

/**
 * Nouveaux et fidèles : parmi les appareils venus sur la période, ceux venus pour la première fois et ceux qui reviennent,
 * leur nombre total de visites (sessions depuis la première venue) et la part des nouveaux déjà revenus.
 * Appareils du propriétaire exclus ; un appareil = un navigateur ou une app installée (anonyme).
 */
adminRouter.get('/stats/loyalty', async (req, res) => {
  const flt = parseStatsFilters(req.query as Record<string, unknown>);
  const { since, platform } = flt;
  const evF = buildFilter('e', since, platform, 'created_at', flt);
  const isNew = since ? 'i.first_seen_at >= ?' : 'TRUE';
  const newArgs = since ? [since, since] : [];
  const r = await db.get<{ active: number; newCount: number; newReturned: number; v1: number; v2: number; v4: number; v10: number }>(
    `SELECT COUNT(*)::int AS active,
            COALESCE(SUM(CASE WHEN ${isNew} THEN 1 ELSE 0 END), 0)::int AS "newCount",
            COALESCE(SUM(CASE WHEN ${isNew} AND i.session_count >= 2 THEN 1 ELSE 0 END), 0)::int AS "newReturned",
            COALESCE(SUM(CASE WHEN i.session_count <= 1 THEN 1 ELSE 0 END), 0)::int AS v1,
            COALESCE(SUM(CASE WHEN i.session_count BETWEEN 2 AND 3 THEN 1 ELSE 0 END), 0)::int AS v2,
            COALESCE(SUM(CASE WHEN i.session_count BETWEEN 4 AND 9 THEN 1 ELSE 0 END), 0)::int AS v4,
            COALESCE(SUM(CASE WHEN i.session_count >= 10 THEN 1 ELSE 0 END), 0)::int AS v10
     FROM analytics_installs i
     WHERE i.install_id IN (SELECT e.install_id FROM analytics_events e ${evF.where})`,
    ...newArgs,
    ...evF.args,
  );
  const active = r?.active ?? 0;
  const newCount = r?.newCount ?? 0;
  res.set('Cache-Control', 'no-store').json({
    active,
    newCount,
    returningCount: active - newCount,
    newReturned: r?.newReturned ?? 0,
    allTime: !since,
    visits: [
      { label: '1 visite', count: r?.v1 ?? 0 },
      { label: '2 à 3 visites', count: r?.v2 ?? 0 },
      { label: '4 à 9 visites', count: r?.v4 ?? 0 },
      { label: '10 visites et plus', count: r?.v10 ?? 0 },
    ],
  });
});

adminRouter.get('/stats/events.csv', async (req, res) => {
  const flt = parseStatsFilters(req.query as Record<string, unknown>);
  const f = buildFilter('e', flt.since, flt.platform, 'created_at', flt);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT e.created_at AS "createdAt", e.event_type AS "eventType", e.platform,
            e.install_id AS "installId", e.session_id AS "sessionId",
            e.is_authenticated AS "isAuthenticated",
            e.utm_source AS "utmSource", e.utm_medium AS "utmMedium", e.utm_campaign AS "utmCampaign",
            e.referrer_domain AS "referrerDomain",
            e.country, e.region, e.city, e.path,
            e.golf_id AS "golfId", e.golf_name AS "golfName",
            e.search_label AS "searchLabel", e.radius_km AS "radiusKm",
            u.name AS "userName", u.email AS "userEmail", e.meta
     FROM analytics_events e
     LEFT JOIN users u ON u.id = e.user_id
     ${f.where}
     ORDER BY e.created_at DESC
     LIMIT 5000`,
    ...f.args,
  );
  const cols = ['createdAt', 'eventType', 'platform', 'installId', 'sessionId', 'isAuthenticated', 'utmSource', 'utmMedium', 'utmCampaign', 'referrerDomain', 'country', 'region', 'city', 'path', 'golfId', 'golfName', 'searchLabel', 'radiusKm', 'userName', 'userEmail', 'meta'];
  const esc = (v: unknown) => {
    const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="golfissa-activity.csv"' }).send(csv);
});

adminRouter.get('/stats/outbound.csv', async (req, res) => {
  const flt = parseStatsFilters(req.query as Record<string, unknown>);
  const f = buildFilter('o', flt.since, flt.platform, 'created_at', flt);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT o.id, o.created_at AS "createdAt", o.golf_id AS "golfId", o.golf_name AS "golfName",
            o.partner, o.channel, o.platform, o.is_authenticated AS "isAuthenticated",
            o.country, o.region, o.city, o.displayed_price AS "displayedPrice", o.currency,
            o.target_host AS "targetHost", o.qualified AS "validClick", o.disqualify_reason AS "disqualifyReason"
     FROM outbound_clicks o
     ${f.where}
     ORDER BY o.created_at DESC
     LIMIT 5000`,
    ...f.args,
  );
  const cols = ['id', 'createdAt', 'golfId', 'golfName', 'partner', 'channel', 'platform', 'isAuthenticated', 'country', 'region', 'city', 'displayedPrice', 'currency', 'targetHost', 'validClick', 'disqualifyReason'];
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="golfissa-outbound-clicks.csv"' }).send(csv);
});

adminRouter.get('/stats/bookings', async (req, res) => {
  const flt = parseStatsFilters(req.query as Record<string, unknown>);
  const { where, args } = buildFilter('b', flt.since, flt.platform, 'created_at', flt);

  const [summaryRow, byChannel, byDay, topGolfs, recent] = await Promise.all([
    db.get<{
      total: number;
      confirmed: number;
      notBooked: number;
      pending: number;
      withInvites: number;
      webCount: number;
      iosCount: number;
      androidCount: number;
    }>(
      `SELECT COUNT(*)::int AS total,
              SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END)::int AS confirmed,
              SUM(CASE WHEN b.status = 'not_booked' THEN 1 ELSE 0 END)::int AS "notBooked",
              SUM(CASE WHEN b.status = 'attempted' THEN 1 ELSE 0 END)::int AS pending,
              SUM(CASE WHEN b.outing_id IS NOT NULL THEN 1 ELSE 0 END)::int AS "withInvites",
              SUM(CASE WHEN b.platform = 'web' THEN 1 ELSE 0 END)::int AS "webCount",
              SUM(CASE WHEN b.platform = 'ios' THEN 1 ELSE 0 END)::int AS "iosCount",
              SUM(CASE WHEN b.platform = 'android' THEN 1 ELSE 0 END)::int AS "androidCount"
       FROM booking_events b ${where}`,
      ...args,
    ),
    db.all<{ channel: string; attempts: number; confirmed: number }>(
      `SELECT b.channel,
              COUNT(*)::int AS attempts,
              SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END)::int AS confirmed
       FROM booking_events b ${where}
       GROUP BY b.channel
       ORDER BY confirmed DESC, attempts DESC`,
      ...args,
    ),
    db.all<{ day: string; attempts: number; confirmed: number }>(
      `SELECT to_char(b.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS attempts,
              SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END)::int AS confirmed
       FROM booking_events b ${where}
       GROUP BY day
       ORDER BY day ASC`,
      ...args,
    ),
    db.all<{ golfId: string; golfName: string; attempts: number; confirmed: number }>(
      `SELECT b.golf_id AS "golfId",
              MAX(b.golf_name) AS "golfName",
              COUNT(*)::int AS attempts,
              SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END)::int AS confirmed
       FROM booking_events b ${where}
       GROUP BY b.golf_id
       ORDER BY confirmed DESC, attempts DESC
       LIMIT 15`,
      ...args,
    ),
    db.all(
      `SELECT b.id, b.golf_id AS "golfId", b.golf_name AS "golfName", b.channel, b.platform,
              b.play_date AS "playDate", b.time_from AS "timeFrom", b.players,
              b.estimated_price AS "estimatedPrice", b.currency, b.status,
              b.outing_id AS "outingId", b.created_at AS "createdAt", b.resolved_at AS "resolvedAt",
              u.name AS "userName", u.email AS "userEmail"
       FROM booking_events b
       LEFT JOIN users u ON u.id = b.user_id
       ${where}
       ORDER BY b.created_at DESC
       LIMIT 60`,
      ...args,
    ),
  ]);

  const total = summaryRow?.total ?? 0;
  const confirmed = summaryRow?.confirmed ?? 0;
  res.set('Cache-Control', 'no-store').json({
    summary: {
      totalAttempts: total,
      confirmed,
      notBooked: summaryRow?.notBooked ?? 0,
      pending: summaryRow?.pending ?? 0,
      conversionRate: total ? Math.round((confirmed / total) * 1000) / 10 : 0,
      withInvites: summaryRow?.withInvites ?? 0,
      webCount: summaryRow?.webCount ?? 0,
      iosCount: summaryRow?.iosCount ?? 0,
      androidCount: summaryRow?.androidCount ?? 0,
    },
    byChannel,
    byDay,
    topGolfs,
    recent,
  });
});

adminRouter.get('/stats/bookings.csv', async (req, res) => {
  const flt = parseStatsFilters(req.query as Record<string, unknown>);
  const { where, args } = buildFilter('b', flt.since, flt.platform, 'created_at', flt);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT b.created_at AS "createdAt", b.status, b.platform, b.channel, b.golf_name AS "golfName",
            b.golf_id AS "golfId", b.play_date AS "playDate", b.time_from AS "timeFrom", b.players,
            b.estimated_price AS "estimatedPrice", b.currency, b.outing_id AS "outingId",
            u.name AS "userName", u.email AS "userEmail"
     FROM booking_events b
     LEFT JOIN users u ON u.id = b.user_id
     ${where}
     ORDER BY b.created_at DESC
     LIMIT 2000`,
    ...args,
  );
  const cols = ['createdAt', 'status', 'platform', 'channel', 'golfName', 'golfId', 'playDate', 'timeFrom', 'players', 'estimatedPrice', 'currency', 'outingId', 'userName', 'userEmail'];
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="golfissa-bookings.csv"' }).send(csv);
});
