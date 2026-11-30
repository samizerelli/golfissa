import crypto from 'node:crypto';
import { Router } from 'express';
import { hashPassword } from '../auth/password.ts';
import { db } from '../db/index.ts';
import { assertAdminConfigured } from '../config.ts';
import { isAdmin, login, logout, requireAdmin } from '../auth.ts';
import { isValidOpeningHours, sanitizeGolf } from '../lib/validate.ts';
import { deleteGolf, deleteReview, getEditable, getGolf, getReviews, listCurated, saveGolf } from '../services/golfs.ts';
import { extractFromSite } from '../services/siteExtract.ts';
import { pushTest } from '../services/push.ts';

export const adminRouter = Router();

adminRouter.get('/session', (req, res) => res.json({ configured: assertAdminConfigured(), admin: isAdmin(req) }));
adminRouter.post('/login', login);
adminRouter.post('/logout', logout);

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

/** File de vérification */
adminRouter.get('/extractions', async (req, res) => {
  const status = ['pending', 'applied', 'dismissed'].includes(String(req.query.status)) ? String(req.query.status) : 'pending';
  res.json(
    await db.all(
      `SELECT id, golf_id AS "golfId", golf_name AS "golfName", site, price_count AS "priceCount", suggested_count AS "suggestedCount", status, created_at AS "createdAt"
       FROM site_extractions WHERE status = ? ORDER BY created_at DESC LIMIT 200`,
      status,
    ),
  );
});

adminRouter.post('/extractions/:id/status', async (req, res) => {
  const status = req.body?.status === 'applied' ? 'applied' : 'dismissed';
  await db.run('UPDATE site_extractions SET status = ? WHERE id = ?', status, Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.post('/validate-hours', (req, res) => {
  res.json({ valid: isValidOpeningHours(String(req.body?.value ?? '')) });
});

// ───── Statistiques de réservations (traçabilité Web & iOS) ─────

function statsSince(daysParam: unknown): string | null {
  const n = Number(daysParam);
  if (n === 7 || n === 30 || n === 90) return new Date(Date.now() - n * 86_400_000).toISOString();
  return null;
}

adminRouter.get('/stats/bookings', async (req, res) => {
  const since = statsSince(req.query.days);
  const where = since ? 'WHERE b.created_at >= ?' : '';
  const args = since ? [since] : [];

  const [summaryRow, byChannel, byDay, topGolfs, recent] = await Promise.all([
    db.get<{
      total: number;
      confirmed: number;
      notBooked: number;
      pending: number;
      withInvites: number;
      webCount: number;
      iosCount: number;
    }>(
      `SELECT COUNT(*)::int AS total,
              SUM(CASE WHEN b.status = 'confirmed' THEN 1 ELSE 0 END)::int AS confirmed,
              SUM(CASE WHEN b.status = 'not_booked' THEN 1 ELSE 0 END)::int AS "notBooked",
              SUM(CASE WHEN b.status = 'attempted' THEN 1 ELSE 0 END)::int AS pending,
              SUM(CASE WHEN b.outing_id IS NOT NULL THEN 1 ELSE 0 END)::int AS "withInvites",
              SUM(CASE WHEN b.platform = 'web' THEN 1 ELSE 0 END)::int AS "webCount",
              SUM(CASE WHEN b.platform = 'ios' THEN 1 ELSE 0 END)::int AS "iosCount"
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
    },
    byChannel,
    byDay,
    topGolfs,
    recent,
  });
});

adminRouter.get('/stats/bookings.csv', async (req, res) => {
  const since = statsSince(req.query.days);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT b.created_at AS "createdAt", b.status, b.platform, b.channel, b.golf_name AS "golfName",
            b.golf_id AS "golfId", b.play_date AS "playDate", b.time_from AS "timeFrom", b.players,
            b.estimated_price AS "estimatedPrice", b.currency, b.outing_id AS "outingId",
            u.name AS "userName", u.email AS "userEmail"
     FROM booking_events b
     LEFT JOIN users u ON u.id = b.user_id
     ${since ? 'WHERE b.created_at >= ?' : ''}
     ORDER BY b.created_at DESC
     LIMIT 2000`,
    ...(since ? [since] : []),
  );
  const cols = ['createdAt', 'status', 'platform', 'channel', 'golfName', 'golfId', 'playDate', 'timeFrom', 'players', 'estimatedPrice', 'currency', 'outingId', 'userName', 'userEmail'];
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="golfissa-bookings.csv"' }).send(csv);
});
