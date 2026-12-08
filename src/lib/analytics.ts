import { isAndroid, isIOS, nativePlatform } from './platform';

const BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '') + '/api';
const INSTALL_KEY = 'gf.iid';
const SESSION_KEY = 'gf.asid';
const SESSION_STARTED_KEY = 'gf.asstarted';
const FLUSH_MS = 15_000;
const MAX_QUEUE = 15;

export type TrackEventType =
  | 'session_start'
  | 'page_view'
  | 'search'
  | 'search_no_result'
  | 'golf_view'
  | 'golf_map_click'
  | 'golf_book_click'
  | 'golf_website_click'
  | 'golf_call_click'
  | 'golf_directions_click'
  | 'golf_share'
  | 'golf_favorite'
  | 'price_compare_open'
  | 'filter_change'
  | 'friend_request'
  | 'friend_remind'
  | 'contact_invite'
  | 'outing_create'
  | 'signup';

export interface TrackEventInput {
  type: TrackEventType;
  path?: string | null;
  golfId?: string | null;
  golfName?: string | null;
  searchLabel?: string | null;
  searchLat?: number | null;
  searchLon?: number | null;
  radiusKm?: number | null;
  meta?: Record<string, string | number | boolean | null> | null;
}

function randomId(bytesLen = 12): string {
  try {
    const bytes = new Uint8Array(bytesLen);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function getInstallId(): string {
  try {
    const cur = localStorage.getItem(INSTALL_KEY);
    if (cur && cur.length >= 8) return cur;
    const id = randomId(12);
    localStorage.setItem(INSTALL_KEY, id);
    return id;
  } catch {
    return randomId(12);
  }
}

export function getAnalyticsSessionId(): string {
  try {
    const cur = sessionStorage.getItem(SESSION_KEY);
    if (cur && cur.length >= 8) return cur;
    const id = randomId(10);
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return randomId(10);
  }
}

const NO_TRACK_KEY = 'gf.notrack';

/** Appareil du propriétaire : plus aucune mesure d'audience envoyée (posé à l'ouverture de l'admin sur cet appareil) */
function isOwnerDevice() {
  try {
    return localStorage.getItem(NO_TRACK_KEY) === '1';
  } catch {
    return false;
  }
}

/** Marque cet appareil comme celui du propriétaire et renvoie son identifiant anonyme d'installation */
export function markOwnerDevice(): string {
  try {
    localStorage.setItem(NO_TRACK_KEY, '1');
  } catch {
    /* stockage indisponible : l'exclusion côté serveur suffit */
  }
  queue.length = 0;
  return getInstallId();
}

/** Navigateur automatisé (capture Netlify, Lighthouse, Playwright, robot…) : jamais mesuré */
function isAutomatedBrowser(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (navigator.webdriver === true) return true;
  const ua = navigator.userAgent || '';
  return /HeadlessChrome|Chrome-Lighthouse|Lighthouse|PageSpeed|Playwright|Puppeteer|PhantomJS|Selenium|WebDriver|bot\b|crawler|spider/i.test(ua);
}

/** Build iOS TestFlight / Xcode (drapeau posé au démarrage par MainViewController.swift) : exclu d'office des stats */
function isTestFlightBuild(): boolean {
  return typeof window !== 'undefined' && (window as { __GF_TESTFLIGHT__?: boolean }).__GF_TESTFLIGHT__ === true;
}

function trackingDisabled(): boolean {
  return isOwnerDevice() || isAutomatedBrowser() || isTestFlightBuild();
}

function isAdminRoute(path?: string | null) {
  const p = path ?? (typeof location !== 'undefined' ? location.pathname : '');
  return p.startsWith('/admin');
}

const queue: TrackEventInput[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;
let lastPagePath = '';
let lastSearchSig = '';
/** Indicateur anonyme « connecté oui/non » (jamais d'identifiant de compte). */
let authenticatedState: boolean | null = null;

interface SessionAcquisition {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  referrerDomain: string | null;
}

let pendingAcquisition: SessionAcquisition | null = null;

export function setAnalyticsAuthenticated(v: boolean | null) {
  authenticatedState = v;
}

export function getAnalyticsAuthenticated(): boolean | null {
  return authenticatedState;
}

function captureSessionAcquisition(): SessionAcquisition | null {
  if (typeof window === 'undefined') return null;
  const sp = new URLSearchParams(window.location.search);
  const utm = (k: string) => sp.get(k)?.trim().slice(0, 80) || null;
  let referrerDomain: string | null = null;
  try {
    if (document.referrer) {
      const host = new URL(document.referrer).hostname.toLowerCase().replace(/^www\./, '');
      if (host && host !== 'golfissa.com' && !host.endsWith('.golfissa.com') && host !== 'localhost' && host !== '127.0.0.1') {
        referrerDomain = host.slice(0, 120);
      }
    }
  } catch {
    referrerDomain = null;
  }
  const acq: SessionAcquisition = {
    utmSource: utm('utm_source'),
    utmMedium: utm('utm_medium'),
    utmCampaign: utm('utm_campaign'),
    utmContent: utm('utm_content'),
    utmTerm: utm('utm_term'),
    referrerDomain,
  };
  return Object.values(acq).some(Boolean) ? acq : null;
}

export function flushAnalytics(keepalive = false) {
  if (!queue.length || trackingDisabled()) {
    queue.length = 0;
    return;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const batch = queue.splice(0, 30);
  const hasStart = batch.some((e) => e.type === 'session_start');
  const acquisition = hasStart ? pendingAcquisition : null;
  if (hasStart) pendingAcquisition = null;
  const payload = {
    installId: getInstallId(),
    sessionId: getAnalyticsSessionId(),
    platform: nativePlatform(),
    lang: typeof navigator !== 'undefined' ? (navigator.language || '').slice(0, 16) : null,
    appVersion: isAndroid() ? '1.0.0' : isIOS() ? '1.0.6' : 'web',
    authenticated: authenticatedState,
    ...(acquisition ? { acquisition } : {}),
    events: batch,
  };
  try {
    void fetch(`${BASE}/t`, {
      method: 'POST',
      // Mesure d'audience anonyme : ni cookie de session ni jeton de connexion
      credentials: 'omit',
      keepalive,
      headers: {
        'Content-Type': 'application/json',
        'X-GF-CSRF': '1',
      },
      body: JSON.stringify(payload),
    }).catch(() => undefined);
  } catch {
    /* ignore network / unload errors */
  }
}

export function trackEvent(ev: TrackEventInput) {
  if (typeof window === 'undefined') return;
  const path = ev.path ?? location.pathname;
  if (isAdminRoute(path) || trackingDisabled()) return;
  queue.push({ ...ev, path: path.slice(0, 200) });
  if (queue.length >= MAX_QUEUE) {
    flushAnalytics(false);
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(() => flushAnalytics(false), FLUSH_MS);
  }
}

export function initAnalytics() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  if (trackingDisabled()) return;
  if (!isAdminRoute(location.pathname)) {
    try {
      if (!sessionStorage.getItem(SESSION_STARTED_KEY)) {
        sessionStorage.setItem(SESSION_STARTED_KEY, '1');
        pendingAcquisition = captureSessionAcquisition();
        trackEvent({ type: 'session_start', path: location.pathname });
        flushAnalytics(false);
      }
    } catch {
      pendingAcquisition = captureSessionAcquisition();
      trackEvent({ type: 'session_start', path: location.pathname });
    }
  }
  const onHide = () => {
    if (document.visibilityState === 'hidden') flushAnalytics(true);
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', () => flushAnalytics(true));
}

export function trackPageView(path: string) {
  if (isAdminRoute(path) || path === lastPagePath) return;
  lastPagePath = path;
  trackEvent({ type: 'page_view', path });
}

export function trackSearch(input: {
  searchLabel: string | null;
  searchLat: number;
  searchLon: number;
  radiusKm: number;
  resultCount: number;
  holes?: string;
  players?: number;
  onlyFavorites?: boolean;
}) {
  const lat = Math.round(input.searchLat * 100) / 100;
  const lon = Math.round(input.searchLon * 100) / 100;
  const sig = `${lat},${lon},${input.radiusKm},${input.searchLabel ?? ''}`;
  if (sig === lastSearchSig) return;
  lastSearchSig = sig;
  const meta = {
    results: input.resultCount,
    holes: input.holes ?? 'all',
    players: input.players ?? 2,
    onlyFavorites: Boolean(input.onlyFavorites),
  };
  trackEvent({
    type: 'search',
    searchLabel: input.searchLabel?.slice(0, 160) ?? null,
    // Position de recherche jamais envoyée : seul le libellé (ex. « Marbella, Spain ») sert aux statistiques
    radiusKm: input.radiusKm,
    meta,
  });
  if (input.resultCount === 0) {
    trackEvent({
      type: 'search_no_result',
      searchLabel: input.searchLabel?.slice(0, 160) ?? null,
      radiusKm: input.radiusKm,
      meta,
    });
  }
}
