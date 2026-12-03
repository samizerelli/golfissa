import type { Currency } from '../../shared/types';
import { trackEvent } from './analytics';
import { api, type BookingChannel } from './api';
import { isNative } from './platform';

const SID_KEY = 'gf.sid';
const PENDING_KEY = 'gf.pendingBooking';
const MAX_AGE_MS = 6 * 3600_000;

export interface PendingBooking {
  attemptId: string | null;
  golfId: string;
  golfName: string;
  channel: BookingChannel;
  playDate: string | null;
  timeFrom: string | null;
  players: number | null;
  currency: Currency | null;
  startedAt: number;
}

type Listener = (pending: PendingBooking | null) => void;
const listeners = new Set<Listener>();
let inflightAttempt: Promise<string | null> | null = null;

export function getBookingSessionId(): string {
  try {
    const existing = localStorage.getItem(SID_KEY);
    if (existing && existing.length >= 8) return existing;
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const sid = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(SID_KEY, sid);
    return sid;
  } catch {
    return `sess_${Math.random().toString(36).slice(2, 14)}`;
  }
}

export function readPendingBooking(): PendingBooking | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingBooking;
    if (!p?.golfId || Date.now() - p.startedAt > MAX_AGE_MS) {
      sessionStorage.removeItem(PENDING_KEY);
      return null;
    }
    return p;
  } catch {
    return null;
  }
}

function writePending(p: PendingBooking | null) {
  try {
    if (p) sessionStorage.setItem(PENDING_KEY, JSON.stringify(p));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore storage restrictions */
  }
  for (const fn of listeners) fn(p);
}

export function subscribePendingBooking(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function clearPendingBooking() {
  writePending(null);
}

export function startBookingAttempt(input: {
  golfId: string;
  golfName: string;
  channel: BookingChannel;
  playDate?: string | null;
  timeFrom?: string | null;
  players?: number | null;
  estimatedPrice?: number | null;
  currency?: Currency | null;
}) {
  const startedAt = Date.now();
  const pending: PendingBooking = {
    attemptId: null,
    golfId: input.golfId,
    golfName: input.golfName,
    channel: input.channel,
    playDate: input.playDate ?? null,
    timeFrom: input.timeFrom ?? null,
    players: input.players ?? null,
    currency: input.currency ?? null,
    startedAt,
  };
  writePending(pending);
  trackEvent({
    type: 'golf_book_click',
    golfId: input.golfId,
    golfName: input.golfName,
    meta: { channel: input.channel },
  });

  const sessionId = getBookingSessionId();
  inflightAttempt = api
    .bookingAttempt({
      golfId: input.golfId,
      golfName: input.golfName,
      channel: input.channel,
      platform: isNative() ? 'ios' : 'web',
      sessionId,
      playDate: input.playDate ?? null,
      timeFrom: input.timeFrom ?? null,
      players: input.players ?? null,
      estimatedPrice: input.estimatedPrice ?? null,
      currency: input.currency ?? null,
    })
    .then(({ id }) => {
      const cur = readPendingBooking();
      if (cur && cur.startedAt === startedAt) {
        writePending({ ...cur, attemptId: id });
      }
      return id;
    })
    .catch(() => null);
}

export async function resolvePendingBooking(
  status: 'confirmed' | 'not_booked',
  extra?: { playDate?: string | null; timeFrom?: string | null; players?: number | null; outingId?: string | null },
): Promise<string | null> {
  const cur = readPendingBooking();
  writePending(null);
  let attemptId = cur?.attemptId ?? null;
  if (!attemptId && inflightAttempt) {
    attemptId = await inflightAttempt;
  }
  if (!attemptId) return null;
  await api
    .bookingResolve(attemptId, {
      status,
      sessionId: getBookingSessionId(),
      playDate: extra?.playDate ?? cur?.playDate ?? null,
      timeFrom: extra?.timeFrom ?? cur?.timeFrom ?? null,
      players: extra?.players ?? cur?.players ?? null,
      outingId: extra?.outingId ?? null,
    })
    .catch(() => undefined);
  return attemptId;
}

export async function linkBookingToOuting(attemptId: string, outingId: string) {
  if (!attemptId || !outingId) return;
  await api
    .bookingResolve(attemptId, {
      status: 'confirmed',
      sessionId: getBookingSessionId(),
      outingId,
    })
    .catch(() => undefined);
}
