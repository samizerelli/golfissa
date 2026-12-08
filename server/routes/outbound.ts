/**
 * Route serveur `GET /go/:offer` : enregistre chaque clic sortant (golf, partenaire, canal, plateforme,
 * session, prix affiché, qualification anti-fraude) puis redirige en 302 vers le site du club ou de la plateforme.
 */
import { Router } from 'express';
import { parseOutboundOffer, type BookingPrefill } from '../../shared/bookingUrl.ts';
import { CURRENCIES, type Currency } from '../../shared/types.ts';
import { recordOutboundClick, resolveOutboundTarget } from '../lib/outbound.ts';
import { rateLimit } from '../lib/rateLimit.ts';

export const outboundRouter = Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{6,80}$/;
const CURRENCY_SET = new Set<string>(CURRENCIES);

function strParam(v: unknown): string | null {
  return typeof v === 'string' ? v.trim() || null : null;
}

outboundRouter.get('/:offer', rateLimit(120, 60_000), async (req, res) => {
  res.set({
    'Cache-Control': 'no-store, private',
    'X-Robots-Tag': 'noindex, nofollow',
  });

  const parsed = parseOutboundOffer(String(req.params.offer ?? ''));
  if (!parsed) {
    return res.status(404).json({ error: 'invalid_offer' });
  }

  const date = strParam(req.query.d);
  const timeFrom = strParam(req.query.tf);
  const timeTo = strParam(req.query.tt);
  const playersRaw = Number(req.query.p);
  const prefill: BookingPrefill | null =
    date && DATE_RE.test(date)
      ? {
          date,
          timeFrom: timeFrom && TIME_RE.test(timeFrom) ? timeFrom : '09:30',
          timeTo: timeTo && TIME_RE.test(timeTo) ? timeTo : '12:30',
          players: Number.isInteger(playersRaw) && playersRaw >= 1 && playersRaw <= 16 ? playersRaw : 2,
        }
      : null;

  const resolved = await resolveOutboundTarget({
    golfId: parsed.golfId,
    channel: parsed.channel,
    offerIndex: parsed.offerIndex,
    prefill,
    searchSuffix: strParam(req.query.q),
    goraUrl: strParam(req.query.g),
  });

  if (!resolved) {
    return res.status(404).json({ error: 'offer_not_found' });
  }

  const plRaw = strParam(req.query.pl);
  const platform: 'web' | 'ios' | 'android' = plRaw === 'ios' || plRaw === 'android' ? plRaw : 'web';
  const sidRaw = strParam(req.query.sid);
  const iidRaw = strParam(req.query.iid);
  const sessionId = sidRaw && SAFE_ID_RE.test(sidRaw) ? sidRaw : null;
  const installId = iidRaw && SAFE_ID_RE.test(iidRaw) ? iidRaw : null;

  const authRaw = strParam(req.query.a);
  const isAuthenticated = authRaw === '1' ? true : authRaw === '0' ? false : null;

  const prRaw = strParam(req.query.pr);
  const prNum = prRaw != null ? Number(prRaw) : NaN;
  const displayedPrice = Number.isFinite(prNum) && prNum >= 0 && prNum <= 2_000_000 ? Math.round(prNum * 100) / 100 : null;

  const curRaw = strParam(req.query.cur)?.toUpperCase() ?? null;
  const currency: Currency | null = curRaw && CURRENCY_SET.has(curRaw) ? (curRaw as Currency) : null;

  try {
    await recordOutboundClick(req, {
      resolved,
      platform,
      sessionId,
      installId,
      isAuthenticated,
      displayedPrice,
      currency,
    });
  } catch (e) {
    // Un incident de base ne doit jamais empêcher le golfeur d'accéder au site du club ou de la plateforme
    console.error('[outbound] log failed:', (e as Error).message);
  }

  res.set('Referrer-Policy', 'no-referrer-when-downgrade').redirect(302, resolved.targetUrl);
});
