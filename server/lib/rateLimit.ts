import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/index.ts';

const hashKey = (scope: string, raw: string) =>
  `rl:${scope}:${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24)}`;

/** Limiteur en mémoire pour les routes de lecture à fort trafic (les IP ne sont jamais écrites sur disque). */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else if (++h.n > max) return res.status(429).json({ error: 'rate_limited' });
    next();
  };
}

let lastPrune = 0;

/**
 * Incrémente atomiquement un compteur en base Postgres (partagé entre toutes les instances serverless).
 * Seule une empreinte SHA-256 tronquée est stockée (jamais d'IP ni d'e-mail en clair).
 */
export async function bumpRateLimit(scope: string, rawKey: string, max: number, windowMs: number): Promise<{ allowed: boolean; hits: number; retryAfterSec: number }> {
  const now = Date.now();
  const resetAt = now + windowMs;
  const k = hashKey(scope, rawKey);
  try {
    const row = await db.get<{ hits: number; reset_at: string | number }>(
      `INSERT INTO rate_limits (k, hits, reset_at) VALUES (?, 1, ?)
       ON CONFLICT (k) DO UPDATE SET
         hits = CASE WHEN rate_limits.reset_at < ? THEN 1 ELSE rate_limits.hits + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at < ? THEN excluded.reset_at ELSE rate_limits.reset_at END
       RETURNING hits, reset_at`,
      k,
      resetAt,
      now,
      now,
    );
    if (now - lastPrune > 10 * 60_000) {
      lastPrune = now;
      void db.run('DELETE FROM rate_limits WHERE reset_at < ?', now).catch(() => {});
    }
    const hits = Number(row?.hits ?? 1);
    const until = Number(row?.reset_at ?? resetAt);
    return { allowed: hits <= max, hits, retryAfterSec: Math.max(1, Math.ceil((until - now) / 1000)) };
  } catch {
    return { allowed: true, hits: 1, retryAfterSec: 0 };
  }
}

export async function isRateLimited(scope: string, rawKey: string, max: number): Promise<boolean> {
  const now = Date.now();
  const k = hashKey(scope, rawKey);
  try {
    const row = await db.get<{ hits: number; reset_at: string | number }>('SELECT hits, reset_at FROM rate_limits WHERE k = ?', k);
    return !!row && Number(row.reset_at) > now && Number(row.hits) >= max;
  } catch {
    return false;
  }
}

export async function resetRateLimit(scope: string, rawKey: string): Promise<void> {
  try {
    await db.run('DELETE FROM rate_limits WHERE k = ?', hashKey(scope, rawKey));
  } catch {
    /* ignore */
  }
}

/** Middleware persistant en Postgres pour les routes sensibles (connexion, inscription, portail club, avis). */
export function dbRateLimit(scope: string, max: number, windowMs: number) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const uid = (req as Request & { user?: { id: string } | null }).user?.id;
    const rawKey = uid ? `u:${uid}` : `ip:${req.ip ?? 'unknown'}`;
    const r = await bumpRateLimit(scope, rawKey, max, windowMs);
    if (!r.allowed) {
      res.setHeader('Retry-After', String(r.retryAfterSec));
      return res.status(429).json({ error: 'rate_limited' });
    }
    next();
  };
}
