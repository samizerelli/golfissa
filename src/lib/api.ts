import type {
  Availability,
  CommunityPrice,
  Currency,
  GolfDetail,
  GolfEditable,
  GolfsResponse,
  PlaceSuggestion,
  PriceRow,
  RadiusKm,
  RatesResponse,
  Review,
  TravelInfo,
} from '../../shared/types';

import { isAndroid, isIOS, isNative, onMobileAuthReturn, pushDeviceStore, tokenStore } from './platform';
import { trackEvent } from './analytics';

/** Adresse du serveur : vide sur le web (même origine), https://www.golfissa.com dans l'app iOS (VITE_API_BASE) */
const BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '') + '/api';

export interface Friend {
  id: string;
  name: string | null;
  image: string | null;
  handicapIndex: number | null;
}
export interface OutingInput {
  golfId: string;
  golfName: string;
  golfLat: number | null;
  golfLon: number | null;
  date: string;
  timeFrom: string;
  timeTo: string;
  holes: 9 | 18 | null;
  players: number;
  message: string | null;
  friendIds: string[];
  /** E-mails des contacts choisis : ceux qui ont un compte GolFissa reçoivent l'invitation dans l'app */
  emails?: string[];
}
export interface Outing {
  id: string;
  organizer: { id: string; name: string | null };
  isOrganizer: boolean;
  golf: { id: string; name: string; lat: number | null; lon: number | null };
  date: string;
  timeFrom: string;
  timeTo: string;
  holes: number | null;
  players: number;
  message: string | null;
  status: 'active' | 'cancelled';
  createdAt: string;
  shareToken?: string;
  myResponse: 'pending' | 'yes' | 'maybe' | 'no' | null;
  guests: { id?: string; userId?: string | null; name: string | null; image?: string | null; external: boolean; response: 'pending' | 'yes' | 'maybe' | 'no' }[];
}
export interface Notification {
  id: number;
  type: 'friend_request' | 'friend_accepted' | 'outing_invite' | 'outing_response' | 'outing_cancelled';
  payload: Record<string, string | boolean | undefined>;
  readAt: string | null;
  createdAt: string;
}

export interface PriceFinding {
  amount: number;
  currency: Currency;
  label: string;
  context: string;
  category: string;
  season: 'low' | 'high' | 'all';
  dayType: 'weekday' | 'weekend' | 'all';
  suggested: boolean;
  sourceUrl: string;
}
export interface SiteExtraction {
  id: number;
  golfId?: string;
  status?: string;
  createdAt?: string;
  site: string;
  scannedAt: string;
  pages: { url: string; status: 'ok' | 'blocked' | 'error'; note?: string }[];
  prices: PriceFinding[];
  phones: string[];
  emails: string[];
  openingHours: string | null;
  pricingUrl: string | null;
}

export interface Me {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  image: string | null;
  handicapIndex: number | null;
  lang: string;
  role: 'user' | 'admin';
  hasPassword: boolean;
  providers: string[];
  createdAt: string;
}

/**
 * Appels Auth.js : jeton CSRF puis POST de formulaire. L'en-tête « X-Auth-Return-Redirect » fait renvoyer
 * l'URL de redirection en JSON au lieu d'une redirection HTTP.
 */
async function authPost(path: string, fields: Record<string, string>) {
  const { csrfToken } = (await fetch(`${BASE}/auth/csrf`, { credentials: 'include' }).then((r) => r.json())) as { csrfToken: string };
  const res = await fetch(`${BASE}/auth/${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Auth-Return-Redirect': '1' },
    body: new URLSearchParams({ ...fields, csrfToken }),
  });
  const data = (await res.json().catch(() => ({}))) as { url?: string };
  const error = data.url ? new URL(data.url, location.origin).searchParams.get('error') : 'network';
  return { ok: res.ok && !error, error, url: data.url };
}

/** App iOS : connexion par jeton (les cookies intersites sont bloqués dans la WebView) */
async function nativeSignIn(email: string, password: string) {
  try {
    const res = await fetch(`${BASE}/mobile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) return { ok: false, error: res.status === 401 ? 'CredentialsSignin' : res.status === 429 ? 'rate_limited' : res.status >= 500 ? 'network' : 'generic', url: undefined };
    const { token } = (await res.json()) as { token: string };
    await tokenStore.set(token);
    return { ok: true, error: null, url: undefined };
  } catch {
    return { ok: false, error: 'network', url: undefined };
  }
}

/** « Se connecter avec Apple » natif (app iOS) : la feuille Apple d'iOS, puis vérification par le serveur */
async function nativeAppleSignIn(lang: string) {
  try {
    const { registerPlugin } = await import('@capacitor/core');
    // Module natif interne à l'app : ios/App/App/AppleSignInPlugin.swift
    const AppleSignIn = registerPlugin<{ authorize(o: { nonce: string }): Promise<{ identityToken: string; authorizationCode: string; givenName: string }> }>('AppleSignIn');
    const raw = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    const hashed = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))), (b) => b.toString(16).padStart(2, '0')).join('');
    const r = await AppleSignIn.authorize({ nonce: hashed });
    const res = await fetch(`${BASE}/mobile/apple`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
      body: JSON.stringify({ identityToken: r.identityToken, authorizationCode: r.authorizationCode || undefined, nonce: raw, givenName: r.givenName || undefined, lang }),
    });
    if (!res.ok) return { ok: false, error: res.status === 429 ? 'rate_limited' : res.status >= 500 ? 'network' : 'apple', url: undefined };
    await tokenStore.set(((await res.json()) as { token: string }).token);
    return { ok: true, error: null, url: undefined };
  } catch (e) {
    // Feuille Apple fermée par l'utilisateur : pas d'erreur à afficher
    const msg = String((e as Error)?.message ?? e);
    if (/cancel|1001/i.test(msg)) return { ok: false, error: 'cancelled', url: undefined };
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) return { ok: false, error: 'network', url: undefined };
    return { ok: false, error: 'apple', url: undefined };
  }
}

/** Connexion Google dans l'app mobile : ouvre le navigateur système (Chrome Custom Tabs) car Google bloque les WebViews. */
async function nativeGoogleSignIn(lang: string): Promise<{ ok: boolean; error: string | null; url?: string }> {
  try {
    const startRes = await fetch(`${BASE}/mobile/oauth/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
      body: JSON.stringify({ provider: 'google', lang }),
    });
    if (!startRes.ok) {
      return { ok: false, error: startRes.status === 429 ? 'rate_limited' : 'google' };
    }
    const { ticketId, pollSecret, startUrl } = (await startRes.json()) as {
      ticketId: string;
      pollSecret: string;
      startUrl: string;
    };

    const [{ Browser }, { App }] = await Promise.all([import('@capacitor/browser'), import('@capacitor/app')]);

    return await new Promise<{ ok: boolean; error: string | null }>((resolve) => {
      let settled = false;
      let inflight: Promise<void> | null = null;
      const cleanups: (() => void)[] = [];

      const finish = (result: { ok: boolean; error: string | null }) => {
        if (settled) return;
        settled = true;
        for (const fn of cleanups) fn();
        resolve(result);
      };

      const tryExchange = async (finalAttempt = false): Promise<void> => {
        if (settled) return;
        if (inflight) {
          if (!finalAttempt) return;
          await inflight;
          if (settled) return;
        }
        const run = (async () => {
          try {
            const ex = await fetch(`${BASE}/mobile/oauth/exchange`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
              body: JSON.stringify({ ticketId, pollSecret }),
            });
            if (ex.ok) {
              const { token } = (await ex.json()) as { token: string };
              await tokenStore.set(token);
              void Browser.close().catch(() => undefined);
              finish({ ok: true, error: null });
              return;
            }
            if (ex.status === 202) {
              if (finalAttempt) finish({ ok: false, error: 'cancelled' });
              return;
            }
            finish({ ok: false, error: ex.status === 429 ? 'rate_limited' : 'google' });
          } catch {
            if (finalAttempt) finish({ ok: false, error: 'network' });
          } finally {
            inflight = null;
          }
        })();
        inflight = run;
        await run;
      };

      cleanups.push(
        onMobileAuthReturn((returnedTicket) => {
          if (!returnedTicket || returnedTicket === 'error') {
            finish({ ok: false, error: 'google' });
            return;
          }
          if (returnedTicket === ticketId) void tryExchange(true);
        }),
      );

      const pollId = setInterval(() => void tryExchange(false), 2000);
      cleanups.push(() => clearInterval(pollId));

      const timeoutId = setTimeout(() => finish({ ok: false, error: 'cancelled' }), 3 * 60_000);
      cleanups.push(() => clearTimeout(timeoutId));

      void Browser.addListener('browserFinished', () => {
        setTimeout(() => void tryExchange(true), 350);
      })
        .then((h) => cleanups.push(() => void h.remove()))
        .catch(() => undefined);

      void App.addListener('resume', () => {
        void tryExchange(false);
      })
        .then((h) => cleanups.push(() => void h.remove()))
        .catch(() => undefined);

      void Browser.open({ url: startUrl }).catch(() => finish({ ok: false, error: 'google' }));
    });
  } catch {
    return { ok: false, error: 'network' };
  }
}

export const auth = {
  signInAppleNative: nativeAppleSignIn,
  signInGoogleNative: nativeGoogleSignIn,
  signInPassword: (email: string, password: string) =>
    isNative() ? nativeSignIn(email, password) : authPost('callback/credentials', { email, password, callbackUrl: location.origin + '/profil' }),
  sendMagicLink: async (email: string, callbackUrl: string, opts?: { lang?: string; next?: 'profil' | 'password' }) => {
    if (isNative()) {
      try {
        const res = await fetch(`${BASE}/mobile/magic-link`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
          body: JSON.stringify({ email, lang: opts?.lang ?? 'fr', next: opts?.next ?? 'profil' }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          return { ok: false, error: res.status === 429 ? 'rate_limited' : (body.error ?? 'generic'), url: undefined };
        }
        return { ok: true, error: null, url: undefined };
      } catch {
        return { ok: false, error: 'network', url: undefined };
      }
    }
    return authPost('signin/email', { email, callbackUrl });
  },
  verifyMobileMagicLink: async (token: string): Promise<{ ok: boolean; error: string | null; next?: string }> => {
    try {
      const res = await fetch(`${BASE}/mobile/magic-link/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
        body: JSON.stringify({ token }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: res.status === 429 ? 'rate_limited' : (body.error ?? 'Verification') };
      }
      const data = (await res.json()) as { token: string; next?: string };
      await tokenStore.set(data.token);
      return { ok: true, error: null, next: data.next ?? '/profil' };
    } catch {
      return { ok: false, error: 'network' };
    }
  },
  resetMobileMagicPassword: async (token: string, password: string): Promise<{ ok: boolean; error: string | null }> => {
    try {
      const res = await fetch(`${BASE}/mobile/magic-link/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
        body: JSON.stringify({ token, password }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: res.status === 429 ? 'rate_limited' : res.status >= 500 ? 'network' : (body.error ?? 'Verification') };
      }
      return { ok: true, error: null };
    } catch {
      return { ok: false, error: 'network' };
    }
  },
  signOut: async () => {
    if (isNative()) {
      // Cet appareil ne doit plus recevoir les notifications du compte qui se déconnecte
      const device = pushDeviceStore.get();
      if (device) await request(`/push/devices/${encodeURIComponent(device)}`, { method: 'DELETE' }).catch(() => undefined);
      await tokenStore.clear();
      return { ok: true, error: null, url: undefined };
    }
    return authPost('signout', { callbackUrl: location.origin + '/' });
  },
  /** Prépare le cookie anti-CSRF dans le navigateur système avant la redirection Google mobile */
  async prepareMobileOAuth(ticketId: string) {
    const res = await fetch(`${BASE}/mobile/oauth/prepare`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1' },
      body: JSON.stringify({ ticketId }),
    });
    return res.ok;
  },
  /** Google / Apple : redirection complète du navigateur (formulaire POST avec jeton CSRF) */
  async oauth(provider: 'google' | 'apple', callbackUrl = location.origin + '/profil') {
    const { csrfToken } = (await fetch(`${BASE}/auth/csrf`, { credentials: 'include' }).then((r) => r.json())) as { csrfToken: string };
    const form = Object.assign(document.createElement('form'), { method: 'POST', action: `${BASE}/auth/signin/${provider}` });
    for (const [name, value] of Object.entries({ csrfToken, callbackUrl }))
      form.appendChild(Object.assign(document.createElement('input'), { type: 'hidden', name, value }));
    document.body.appendChild(form);
    form.submit();
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    // Web : cookie de session ; app iOS : jeton dans l'en-tête Authorization (aucun cookie)
    const token = isNative() ? tokenStore.get() : null;
    res = await fetch(BASE + path, {
      credentials: isNative() ? 'omit' : 'include',
      ...init,
      // En-tête anti-CSRF exigé par le serveur pour toute modification
      headers: { 'Content-Type': 'application/json', 'X-GF-CSRF': '1', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers },
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'network');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? 'error');
  }
  return res.json() as Promise<T>;
}

export interface SyncedFavorite {
  id: string;
  name: string;
  lat: number;
  lon: number;
  holes: number | null;
  photo: string | null;
  isDemo: boolean;
  addedAt: string;
}

const q = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)]));

export type BookingChannel =
  | 'club_online'
  | 'gora'
  | 'greenfee365'
  | 'leadingcourses'
  | 'golfscape'
  | 'golfnow'
  | 'website'
  | 'search'
  | 'email'
  | 'whatsapp'
  | 'phone';

export interface BookingEvent {
  id: string;
  golfId: string;
  golfName: string;
  channel: BookingChannel;
  platform: 'web' | 'ios' | 'android';
  playDate: string | null;
  timeFrom: string | null;
  players: number | null;
  estimatedPrice: number | null;
  currency: Currency | null;
  status: 'attempted' | 'confirmed' | 'not_booked';
  outingId: string | null;
  createdAt: string;
  resolvedAt: string | null;
  userName?: string | null;
  userEmail?: string | null;
}

export interface AdminCoverageRegion {
  name: string;
  country: string;
  golfs: number;
  withPrice: number;
  manualPrice: number;
  officialGrid: number;
  clubOnline: number;
  platform: number;
  bookingLink: number;
  live: number;
  engines: Record<string, number>;
  platforms: Record<string, number>;
  oldestUpdate: string | null;
  newestUpdate: string | null;
  osmGolfs: number | null;
  /** Golfs joignables : téléphone, e-mail ou site connu, ou fiche avec infos de réservation */
  contactable: number;
  stale: number;
}

export interface AdminCoverageCountry {
  country: string;
  worldGolfs: number;
  withWebsite: number;
  contactable: number;
  golfs: number;
  withPrice: number;
  live: number;
}

export interface AdminPriceReliabilityZone {
  id: 'marbella' | 'costa-del-sol' | 'espagne' | 'monde';
  label: string;
  scope: string;
  totalGolfs: number;
  publicGolfs: number;
  membersOnly: number;
  curatedPublic: number;
  curatedReliable: number;
  pricedGolfs: number;
  live: number;
  liveGolfmanager: number;
  official: number;
  indicative: number;
  none: number;
  reliable: number;
  reliablePctOfPriced: number;
  reliablePctOfCurated: number;
  reliablePctOfPublic: number;
}

export interface AdminPriceReliabilityWeeklyRow {
  weekStart: string;
  zone: 'marbella' | 'costa-del-sol' | 'espagne' | 'monde';
  totalGolfs: number;
  publicGolfs: number;
  membersOnly: number;
  curatedPublic: number;
  curatedReliable: number;
  pricedGolfs: number;
  live: number;
  liveGolfmanager: number;
  official: number;
  indicative: number;
  none: number;
  reliable: number;
  reliablePctOfPriced: number;
  reliablePctOfCurated: number;
  reliablePctOfPublic: number;
  capturedAt: string;
}

export interface AdminPriceReliability {
  asOfDate: string;
  currentWeek: string;
  definition: string;
  byZone: AdminPriceReliabilityZone[];
  weeklyHistory: AdminPriceReliabilityWeeklyRow[];
}

export interface AdminFunnelPoint {
  capturedAt: string;
  knownGolfs: number;
  contactable: number;
  bookableOrPriced: number;
  withPrice: number;
  bookingLink: number;
  live: number;
  reliableCount: number | null;
  reliablePriced: number | null;
  reliablePct: number | null;
}

export interface AdminFunnelHistory {
  region: string;
  days: number | null;
  regions: string[];
  firstCapturedAt: string | null;
  points: AdminFunnelPoint[];
}

export interface AdminCoverage {
  generatedAt: string;
  totals: { golfs: number; withPrice: number; bookingLink: number; live: number; regions: number; stale: number };
  regions: AdminCoverageRegion[];
  world: { golfs: number; countries: number; withWebsite: number; updatedAt: string | null };
  contactable: number;
  countries: AdminCoverageCountry[];
  osmSurveyDate: string;
  engineDefs: { id: string; label: string; live: boolean }[];
  platformDefs: { id: string; label: string }[];
  autoScans: { scanned: number; withPrice: number };
  priceGaps?: { id: string; name: string; url: string | null; priceUpdatedAt: string | null; firstGap: string; gapDays: number }[];
  priceReliability?: AdminPriceReliability;
}

/** Appareil anonyme (identifiant d'installation) pour exclure ceux du propriétaire des statistiques */
export interface AdminDevice {
  installId: string;
  platform: string;
  country: string | null;
  city: string | null;
  lastSeenAt: string;
  firstSeenAt: string;
  sessions: number;
  excluded: boolean;
  label: string | null;
}

export interface AdminBookingStats {
  summary: {
    totalAttempts: number;
    confirmed: number;
    notBooked: number;
    pending: number;
    conversionRate: number;
    withInvites: number;
    webCount: number;
    iosCount: number;
    androidCount?: number;
  };
  byChannel: { channel: string; attempts: number; confirmed: number }[];
  byDay: { day: string; attempts: number; confirmed: number }[];
  topGolfs: { golfId: string; golfName: string; attempts: number; confirmed: number }[];
  recent: BookingEvent[];
}

export type StatsPeriod = '1' | '7' | '30' | '90' | 'all';
export type StatsPlatform = 'all' | 'web' | 'ios' | 'android';
export type StatsAuthFilter = 'all' | 'yes' | 'no';

export interface AdminStatsQueryFilters {
  country?: string;
  region?: string;
  golfId?: string;
  partner?: string;
  authenticated?: StatsAuthFilter;
}

export type SeriesMetric =
  | 'iosInstalls'
  | 'androidInstalls'
  | 'webVisitors'
  | 'accounts'
  | 'sessions'
  | 'events'
  | 'searches'
  | 'golfClicks'
  | 'outboundClicks'
  | 'bookings'
  | 'newVisitors'
  | 'returningVisitors';
/** Nouveaux et fidèles sur la période (appareils anonymes, propriétaire exclu) */
export interface AdminLoyalty {
  active: number;
  newCount: number;
  returningCount: number;
  newReturned: number;
  allTime: boolean;
  visits: { label: string; count: number }[];
}
/** Nombre de jours affichés (null = depuis le début) */
export type SeriesRange = '1' | '7' | '30' | '90' | '180' | '365' | 'all';
export interface AdminSeries {
  metric: SeriesMetric;
  /** cumulative : total atteint chaque jour ; daily : valeur de chaque jour */
  kind: 'cumulative' | 'daily';
  /** Cumulés : total juste avant le premier jour affiché (0 pour « Tout ») */
  base: number;
  /** value2 : réservations commencées (bookings) ou clics bruts (outboundClicks) ; value3 : golfeurs uniques (outboundClicks) */
  points: { day: string; value: number; value2?: number; value3?: number }[];
}

export interface AdminAnalyticsOverview {
  dataRange?: {
    periodDays: number | null;
    periodSince: string | null;
    firstEventAt: string | null;
    firstInstallAt: string | null;
    firstOutboundAt: string | null;
    firstBookingAt: string | null;
  };
  kpis: {
    totalInstalls: number;
    iosInstalls: number;
    androidInstalls?: number;
    webVisitors: number;
    newInstalls: number;
    newIosInstalls: number;
    newAndroidInstalls?: number;
    newWebVisitors: number;
    activeInstalls: number;
    sessions: number;
    pageViews: number;
    totalEvents: number;
    totalUsers: number;
    newUsers: number;
    pushDevices: number;
    searches: number;
    zeroResultSearches?: number;
    priceCompareOpens?: number;
    authenticatedEvents?: number;
    guestEvents?: number;
    authenticatedSessions?: number;
    guestSessions?: number;
    outboundClicksTotal?: number;
    outboundClicksQualified?: number;
    outboundClicksDisqualified?: number;
    outboundUniqueGolfers?: number;
    golfViews: number;
    golfClicks: number;
    bookingAttempts: number;
    bookingConfirmed: number;
    conversionRate: number;
    friendshipsCount: number;
    outingsCount: number;
    reviewsCount: number;
  };
  byPlatform: { platform: string; activeInstalls: number; sessions: number; events: number; searches: number; golfViews: number }[];
  byDay: {
    day: string;
    sessions: number;
    activeInstalls: number;
    newInstalls: number;
    events: number;
    searches: number;
    golfClicks: number;
    bookingAttempts: number;
    bookingConfirmed: number;
    outboundTotal?: number;
    outboundQualified?: number;
    outboundUniqueGolfers?: number;
  }[];
  byCountry: { country: string; installs: number; sessions: number; events: number; searches: number }[];
  byRegion: { country: string; region: string; city: string; installs: number; sessions: number; events: number }[];
  topDestinations: { searchLabel: string; searches: number; uniqueInstalls: number; avgRadius: number }[];
  zeroResultTop?: { searchLabel: string; count: number }[];
  acquisition?: {
    bySource: { source: string; medium: string | null; campaign: string | null; sessions: number; installs: number }[];
    byReferrer: { domain: string; sessions: number; installs: number }[];
  };
  outbound?: {
    total: number;
    qualified: number;
    disqualified: number;
    uniqueGolfers: number;
    duplicateWindowMinutes?: number;
    retentionDays?: number;
    byReason: { reason: string; count: number }[];
    byDay?: { day: string; total: number; qualified: number; uniqueGolfers: number }[];
    byPartner: { partner: string; total: number; qualified: number; uniqueGolfers: number }[];
    byChannel: { channel: string; total: number; qualified: number; uniqueGolfers: number }[];
    byPlatform: { platform: string; total: number; qualified: number; uniqueGolfers: number }[];
    byGolf: { golfId: string; golfName: string; total: number; qualified: number; uniqueGolfers: number }[];
    recent: {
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
    }[];
  };
  filterOptions?: {
    countries: string[];
    regions: string[];
    partners: string[];
    clubs: { golfId: string; golfName: string }[];
  };
  topGolfs: {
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
  }[];
  eventBreakdown: { eventType: string; count: number; uniqueInstalls: number }[];
  recentEvents: {
    id: number;
    createdAt: string;
    eventType: string;
    platform: 'web' | 'ios' | 'android';
    path: string | null;
    golfId: string | null;
    golfName: string | null;
    country: string | null;
    region: string | null;
    city: string | null;
    searchLabel: string | null;
    radiusKm: number | null;
    meta: Record<string, unknown> | null;
    isAuthenticated?: boolean | null;
    utmSource?: string | null;
    referrerDomain?: string | null;
    userName: string | null;
    userEmail: string | null;
  }[];
}

/** Signalement vu par l'administration (regroupé par contenu signalé) */
export interface AdminReport {
  id: number;
  kind: 'review' | 'user' | 'outing';
  target_id: string;
  reason: string;
  details: string | null;
  created_at: string;
  reporters: number;
  target: Record<string, string | number | null> | null;
}

export const api = {
  golfs: (lat: number, lon: number, radius: RadiusKm, signal?: AbortSignal) =>
    request<GolfsResponse>(`/golfs?${q({ lat, lon, radius })}`, { signal }),
  /** Ordre de la page /golfs selon les recherches réelles (slugs) */
  destinationOrder: () => request<{ order: string[] }>('/destination-order'),
  destinationGolfs: (slug: string, signal?: AbortSignal) =>
    request<GolfsResponse>(`/destinations/${encodeURIComponent(slug)}`, { signal }),
  golf: (id: string) => request<GolfDetail>(`/golfs/${encodeURIComponent(id)}`),
  /** Départs libres selon les critères, pour les golfs dont le moteur de réservation le publie */
  availability: (ids: string[], date: string, from: string, to: string, players: number, signal?: AbortSignal, holes: 'any' | '9' | '18' = 'any') =>
    request<Record<string, Availability>>(`/availability?${new URLSearchParams({ ids: ids.join(','), date, from, to, players: String(players), holes })}`, { signal }),
  travel: (lat: number, lon: number, destinations: { id: string; lat: number; lon: number }[], signal?: AbortSignal) =>
    request<TravelInfo[]>('/travel', { method: 'POST', body: JSON.stringify({ lat, lon, destinations }), signal }),
  autocomplete: (text: string, lang: string, signal?: AbortSignal) =>
    request<PlaceSuggestion[]>(`/geocode/autocomplete?${q({ q: text, lang })}`, { signal }),
  reverse: (lat: number, lon: number, lang: string) =>
    request<{ label: string | null }>(`/geocode/reverse?${q({ lat, lon, lang })}`),
  rates: () => request<RatesResponse>('/rates'),
  geoip: () => request<{ lat: number; lon: number; city: string | null; country: string | null }>('/geoip'),
  addReview: (id: string, body: { author: string; rating: number; comment: string }) =>
    request<{ id: number }>(`/golfs/${encodeURIComponent(id)}/reviews`, { method: 'POST', body: JSON.stringify(body) }),
  reportPaidPrice: (id: string, body: { amount: number; currency: Currency; holes: 9 | 18; playedOn?: string }) =>
    request<{ ok: true; communityPrice: CommunityPrice | null }>(`/golfs/${encodeURIComponent(id)}/paid-price`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  clubPortalInfo: (id: string) =>
    request<{ id: string; name: string; website: string | null; expectedDomains: string[]; hasOfficialDomain: boolean; mailConfigured: boolean }>(
      `/club-portal/info/${encodeURIComponent(id)}`,
    ),
  clubPortalRequest: (body: { golfId: string; email: string; lang: string }) =>
    request<{ ok: true; domain: string }>('/club-portal/request', { method: 'POST', body: JSON.stringify(body) }),
  clubPortalSession: (token: string) =>
    request<{
      golf: {
        id: string;
        name: string;
        website: string | null;
        bookingUrl: string | null;
        pricingUrl: string | null;
        phone: string | null;
        email: string | null;
        openingHours: string | null;
        holes: number | null;
        access: 'members' | null;
        prices: PriceRow[];
        priceUpdatedAt: string | null;
      };
      email: string;
      domain: string;
      viaAdminInvite?: boolean;
      expiresAt: string;
    }>(`/club-portal/session?${new URLSearchParams({ token })}`),
  clubPortalSave: (body: {
    token: string;
    bookingUrl?: string | null;
    pricingUrl?: string | null;
    phone?: string | null;
    email?: string | null;
    openingHours?: string | null;
    holes?: number | null;
    access?: 'members' | null;
    prices: PriceRow[];
  }) => request<{ ok: true; golfId: string }>('/club-portal/save', { method: 'POST', body: JSON.stringify(body) }),
  bookingAttempt: (body: {
    golfId: string;
    golfName: string;
    channel: BookingChannel;
    platform: 'web' | 'ios' | 'android';
    sessionId: string;
    playDate?: string | null;
    timeFrom?: string | null;
    players?: number | null;
    estimatedPrice?: number | null;
    currency?: Currency | null;
  }) => request<{ id: string }>('/bookings/attempt', { method: 'POST', body: JSON.stringify(body) }),
  bookingResolve: (
    id: string,
    body: {
      status: 'confirmed' | 'not_booked';
      sessionId: string;
      playDate?: string | null;
      timeFrom?: string | null;
      players?: number | null;
      outingId?: string | null;
    },
  ) => request<{ ok: true }>(`/bookings/${encodeURIComponent(id)}/resolve`, { method: 'POST', body: JSON.stringify(body) }),
  myBookings: () => request<BookingEvent[]>('/me/bookings'),

  me: () => request<{ user: Me | null }>('/me'),
  // Apps mobiles (iOS & Android) : e-mail + mot de passe, lien magique (retour in-app) et Google (navigateur système).
  // Apple natif reste géré séparément sur iOS (bouton Apple web masqué sur mobile).
  authProviders: async () => {
    const p = await request<{ credentials: boolean; email: boolean; google: boolean; apple: boolean }>('/auth-providers');
    if (isAndroid() || isIOS()) return { ...p, apple: false };
    return p;
  },
  checkEmail: (email: string) =>
    request<{ exists: boolean; hasPassword: boolean; providers: ('google' | 'apple')[] }>('/account/check-email', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  register: async (body: { email: string; password: string; name: string; lang: string; terms: true }) => {
    const res = await request<{ ok: true }>('/account/register', { method: 'POST', body: JSON.stringify(body) });
    trackEvent({ type: 'signup', meta: { lang: body.lang } });
    return res;
  },
  updateMe: (body: Partial<{ name: string; handicapIndex: number | null; lang: string }>) =>
    request<{ user: Me }>('/me', { method: 'PATCH', body: JSON.stringify(body) }),
  setAvatar: (dataUrl: string | null) => request<{ user: Me }>('/me/avatar', { method: 'POST', body: JSON.stringify({ dataUrl }) }),
  changePassword: (body: { current?: string; next: string }) =>
    request<{ ok: true }>('/me/password', { method: 'POST', body: JSON.stringify(body) }),
  logoutAll: () => request<{ ok: true }>('/me/logout-all', { method: 'POST' }),
  deleteMe: (confirmEmail: string) => request<{ ok: true }>('/me', { method: 'DELETE', body: JSON.stringify({ confirmEmail }) }),
  exportUrl: () => BASE + '/me/export',
  /** App iOS : lien d'export temporaire (5 min), ouvert dans Safari intégré */
  exportLink: () => request<{ url: string }>('/me/export-link', { method: 'POST' }),
  /** Renvoyer l'e-mail « Confirmez votre adresse » */
  resendVerification: () => request<{ ok: true }>('/account/resend-verification', { method: 'POST' }),
  /** Favoris : fusion de cet appareil avec le compte (la dernière action l'emporte), renvoie la liste commune */
  syncFavorites: (body: { items: SyncedFavorite[]; removed: { id: string; at: string }[] }) =>
    request<{ favorites: SyncedFavorite[] }>('/me/favorites/sync', { method: 'POST', body: JSON.stringify(body) }),

  /** Formulaire « Aide et contact » */
  contact: (body: { email: string; topic: string; message: string }) => request<{ ok: true }>('/contact', { method: 'POST', body: JSON.stringify(body) }),

  // ───── Modération : signalements et blocages ─────
  report: (body: { kind: 'review' | 'user' | 'outing'; targetId: string; reason: string; details?: string }) =>
    request<{ ok: true }>('/reports', { method: 'POST', body: JSON.stringify(body) }),
  blocks: () => request<Friend[]>('/blocks'),
  block: (userId: string) => request<{ ok: true }>('/blocks', { method: 'POST', body: JSON.stringify({ userId }) }),
  unblock: (userId: string) => request<{ ok: true }>(`/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE' }),
  /** Apps mobiles : jeton APNs (iOS) ou FCM (Android) de l'appareil, pour recevoir les notifications des parties */
  pushDiag: (stage: string, detail = '') => request<{ ok: true }>('/push/diag', { method: 'POST', body: JSON.stringify({ stage, detail: detail.slice(0, 300) }) }),
  registerPushDevice: (token: string, lang: string, platform: 'ios' | 'android' = isAndroid() ? 'android' : 'ios') =>
    request<{ ok: true }>('/push/devices', { method: 'POST', body: JSON.stringify({ token, lang, platform }) }),

  // ───── Amis, parties, notifications ─────
  friends: () => request<{ friends: Friend[]; incoming: Friend[]; outgoing: Friend[] }>('/friends'),
  searchUsers: (q: string) => request<Friend[]>(`/users/search?${new URLSearchParams({ q })}`),
  myInviteCode: () => request<{ code: string | null }>('/me/invite-code'),
  inviteInfo: (code: string) => request<{ name: string | null }>(`/invites/${encodeURIComponent(code)}`),
  joinByCode: (code: string) => request<{ status: 'joined' | 'already' | 'self' | 'ok'; name?: string | null }>('/friends/join', { method: 'POST', body: JSON.stringify({ code }) }),
  recordFriendInvite: (email: string) => request<{ member: boolean }>('/friends/invite-email', { method: 'POST', body: JSON.stringify({ email }) }),
  requestFriend: (userId: string) => request<{ status: string }>('/friends/request', { method: 'POST', body: JSON.stringify({ userId }) }),
  acceptFriend: (id: string) => request<{ ok: true }>(`/friends/${id}/accept`, { method: 'POST' }),
  remindFriend: (id: string) => request<{ ok: true }>(`/friends/${encodeURIComponent(id)}/remind`, { method: 'POST' }),
  removeFriend: (id: string) => request<{ ok: true }>(`/friends/${id}`, { method: 'DELETE' }),
  createOuting: async (body: OutingInput) => {
    const res = await request<Outing & { matchedEmails?: string[] }>('/outings', { method: 'POST', body: JSON.stringify(body) });
    trackEvent({ type: 'outing_create', golfId: body.golfId, golfName: body.golfName, meta: { players: body.players, friends: body.friendIds.length } });
    return res;
  },
  outings: () => request<Outing[]>('/outings'),
  respondOuting: (id: string, response: 'yes' | 'maybe' | 'no') =>
    request<Outing>(`/outings/${id}/respond`, { method: 'POST', body: JSON.stringify({ response }) }),
  cancelOuting: (id: string) => request<{ ok: true }>(`/outings/${id}/cancel`, { method: 'POST' }),
  invitation: (token: string) => request<Outing>(`/invitations/${encodeURIComponent(token)}`),
  respondInvitation: (token: string, body: { name?: string; response: 'yes' | 'maybe' | 'no'; guestToken?: string }) =>
    request<{ ok: true; guestToken: string }>(`/invitations/${encodeURIComponent(token)}/respond`, { method: 'POST', body: JSON.stringify(body) }),
  notifications: () => request<{ unread: number; items: Notification[] }>('/notifications'),
  readNotifications: () => request<{ ok: true }>('/notifications/read', { method: 'POST' }),

  admin: {
    session: () => request<{ configured: boolean; admin: boolean }>('/admin/session'),
    login: (password: string) => request<{ ok: true }>('/admin/login', { method: 'POST', body: JSON.stringify({ password }) }),
    logout: () => request<{ ok: true }>('/admin/logout', { method: 'POST' }),
    list: () =>
      request<{ id: string; name: string | null; isDemo: number; priceReliability: string; updatedAt: string; priceCount: number }[]>(
        '/admin/golfs',
      ),
    get: (id: string) =>
      request<{ golf: GolfEditable; osm: Record<string, unknown> | null; reviews: Review[] }>(
        `/admin/golfs/${encodeURIComponent(id)}`,
      ),
    save: (golf: GolfEditable) =>
      request<{ ok: true }>(`/admin/golfs/${encodeURIComponent(golf.id)}`, { method: 'PUT', body: JSON.stringify(golf) }),
    create: (golf: Partial<GolfEditable>) => request<{ id: string }>('/admin/golfs', { method: 'POST', body: JSON.stringify(golf) }),
    remove: (id: string) => request<{ ok: true }>(`/admin/golfs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    createClubPortalLink: (id: string, body?: { email?: string; ttlDays?: number }) =>
      request<{ url: string; expiresAt: string; ttlDays: number; golfId: string; golfName: string | null }>(
        `/admin/golfs/${encodeURIComponent(id)}/club-portal-link`,
        { method: 'POST', body: JSON.stringify(body ?? {}) },
      ),
    searchGolfs: (qStr: string) =>
      request<
        {
          id: string;
          name: string;
          country: string | null;
          address: string | null;
          website: string | null;
          email: string | null;
          priceReliability: string;
          priceCount: number;
          inCurated: boolean;
        }[]
      >(`/admin/golfs-search?${new URLSearchParams({ q: qStr })}`),
    clubPortalOverview: () =>
      request<{
        summary: { activeLinks: number; usedLinks: number; expiredLinks: number; verifiedClubs: number };
        links: {
          tokenHash: string;
          golfId: string;
          golfName: string | null;
          email: string;
          domain: string;
          createdAt: string;
          expiresAt: string;
          usedAt: string | null;
          status: 'active' | 'used' | 'expired';
          isAdminInvite: boolean;
        }[];
        updates: { id: number; email: string; message: string; createdAt: string; handledAt: string | null }[];
      }>('/admin/club-portal/overview'),
    revokeClubPortalLink: (tokenHash: string) =>
      request<{ ok: true }>(`/admin/club-portal/links/${encodeURIComponent(tokenHash)}`, { method: 'DELETE' }),
    deleteReview: (id: number) => request<{ ok: true }>(`/admin/reviews/${id}`, { method: 'DELETE' }),
    users: (q = '') =>
      request<{ id: string; email: string; name: string | null; role: 'user' | 'admin'; createdAt: string; lastLoginAt: string | null; hasPassword: boolean; pushDevices?: number }[]>(
        `/admin/users?${new URLSearchParams({ q })}`,
      ),
    resetPassword: (id: string) => request<{ temporaryPassword: string }>(`/admin/users/${encodeURIComponent(id)}/reset-password`, { method: 'POST' }),
    setRole: (id: string, role: 'user' | 'admin') =>
      request<{ ok: true }>(`/admin/users/${encodeURIComponent(id)}/role`, { method: 'POST', body: JSON.stringify({ role }) }),
    pushTest: (id: string) =>
      request<{ configured: boolean; devices: number; sent: number; errors: string[] }>(`/admin/users/${encodeURIComponent(id)}/push-test`, { method: 'POST' }),
    deleteUser: (id: string) => request<{ ok: true }>(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    reports: () => request<AdminReport[]>('/admin/reports'),
    closeReport: (kind: string, targetId: string, status: 'resolved' | 'dismissed') =>
      request<{ ok: true }>('/admin/reports/close', { method: 'POST', body: JSON.stringify({ kind, targetId, status }) }),
    messages: () => request<{ id: number; email: string; topic: string; message: string; createdAt: string }[]>('/admin/messages'),
    messageHandled: (id: number) => request<{ ok: true }>(`/admin/messages/${id}/handled`, { method: 'POST' }),
    deleteOuting: (id: string) => request<{ ok: true }>(`/admin/outings/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    extract: (golfId: string, url?: string) => request<SiteExtraction>('/admin/extract', { method: 'POST', body: JSON.stringify({ golfId, url }) }),
    latestExtraction: (golfId: string) => request<SiteExtraction | null>(`/admin/extractions/latest/${encodeURIComponent(golfId)}`),
    extractions: (status: 'pending' | 'applied' | 'dismissed' = 'pending') =>
      request<
        {
          id: number;
          golfId: string;
          golfName: string | null;
          site: string;
          priceCount: number;
          suggestedCount: number;
          status: string;
          createdAt: string;
          bookingUrl: string | null;
          pricingUrl: string | null;
          suggestedPrices: PriceRow[];
          usedPdf: boolean;
        }[]
      >(`/admin/extractions?status=${status}`),
    applyExtraction: (id: number) =>
      request<{ ok: true; appliedPrices: number; bookingUrl: string | null }>(`/admin/extractions/${id}/apply`, { method: 'POST' }),
    setExtractionStatus: (id: number, status: 'applied' | 'dismissed') =>
      request<{ ok: true }>(`/admin/extractions/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
    validateHours: (value: string) =>
      request<{ valid: boolean }>('/admin/validate-hours', { method: 'POST', body: JSON.stringify({ value }) }),
    series: (metric: SeriesMetric, range: SeriesRange, platform: StatsPlatform = 'all', extra?: AdminStatsQueryFilters) =>
      request<AdminSeries>(
        `/admin/stats/series?${q({
          metric,
          ...(range !== 'all' ? { days: range } : {}),
          ...(platform !== 'all' ? { platform } : {}),
          ...(extra?.country ? { country: extra.country } : {}),
          ...(extra?.region ? { region: extra.region } : {}),
          ...(extra?.golfId ? { golfId: extra.golfId } : {}),
          ...(extra?.partner ? { partner: extra.partner } : {}),
          ...(extra?.authenticated && extra.authenticated !== 'all' ? { authenticated: extra.authenticated } : {}),
        })}`,
      ),
    loyalty: (days: StatsPeriod = '30', platform: StatsPlatform = 'all', extra?: AdminStatsQueryFilters) =>
      request<AdminLoyalty>(
        `/admin/stats/loyalty?${q({
          days,
          ...(platform !== 'all' ? { platform } : {}),
          ...(extra?.country ? { country: extra.country } : {}),
          ...(extra?.region ? { region: extra.region } : {}),
          ...(extra?.golfId ? { golfId: extra.golfId } : {}),
          ...(extra?.authenticated && extra.authenticated !== 'all' ? { authenticated: extra.authenticated } : {}),
        })}`,
      ),
    analyticsOverview: (days: StatsPeriod = '30', platform: StatsPlatform = 'all', extra?: AdminStatsQueryFilters) =>
      request<AdminAnalyticsOverview>(
        `/admin/stats/overview?${q({
          days,
          ...(platform !== 'all' ? { platform } : {}),
          ...(extra?.country ? { country: extra.country } : {}),
          ...(extra?.region ? { region: extra.region } : {}),
          ...(extra?.golfId ? { golfId: extra.golfId } : {}),
          ...(extra?.partner ? { partner: extra.partner } : {}),
          ...(extra?.authenticated && extra.authenticated !== 'all' ? { authenticated: extra.authenticated } : {}),
        })}`,
      ),
    activityCsvUrl: (days: StatsPeriod = '30', platform: StatsPlatform = 'all', extra?: AdminStatsQueryFilters) =>
      `${BASE}/admin/stats/events.csv?${q({
        days,
        ...(platform !== 'all' ? { platform } : {}),
        ...(extra?.country ? { country: extra.country } : {}),
        ...(extra?.region ? { region: extra.region } : {}),
        ...(extra?.golfId ? { golfId: extra.golfId } : {}),
        ...(extra?.authenticated && extra.authenticated !== 'all' ? { authenticated: extra.authenticated } : {}),
      })}`,
    outboundCsvUrl: (days: StatsPeriod = '30', platform: StatsPlatform = 'all', extra?: AdminStatsQueryFilters) =>
      `${BASE}/admin/stats/outbound.csv?${q({
        days,
        ...(platform !== 'all' ? { platform } : {}),
        ...(extra?.country ? { country: extra.country } : {}),
        ...(extra?.region ? { region: extra.region } : {}),
        ...(extra?.golfId ? { golfId: extra.golfId } : {}),
        ...(extra?.partner ? { partner: extra.partner } : {}),
        ...(extra?.authenticated && extra.authenticated !== 'all' ? { authenticated: extra.authenticated } : {}),
      })}`,
    bookingStats: (days: StatsPeriod = '30', platform: StatsPlatform = 'all', extra?: AdminStatsQueryFilters) =>
      request<AdminBookingStats>(
        `/admin/stats/bookings?${q({
          days,
          ...(platform !== 'all' ? { platform } : {}),
          ...(extra?.golfId ? { golfId: extra.golfId } : {}),
          ...(extra?.partner ? { partner: extra.partner } : {}),
          ...(extra?.authenticated && extra.authenticated !== 'all' ? { authenticated: extra.authenticated } : {}),
        })}`,
      ),
    coverage: (recalc = false) => request<AdminCoverage>(recalc ? '/admin/stats/coverage?recalc=1' : '/admin/stats/coverage'),
    funnelHistory: (range: SeriesRange = '30', region = '__all__') =>
      request<AdminFunnelHistory>(`/admin/stats/funnel-history?${q({ days: range, region })}`),
    syncWorldChunk: (offset: number, limit = 4000) =>
      request<{
        total: number;
        imported: number;
        removed?: number;
        prune?: { removed: number; gone: number; inDb: number; skipped: string | null } | null;
        nextOffset: number;
        done: boolean;
        summary: { golfs: number; countries: number; withWebsite: number; updatedAt: string | null } | null;
      }>(
        '/admin/world/sync',
        { method: 'POST', body: JSON.stringify({ offset, limit }) },
      ),
    devices: () => request<AdminDevice[]>('/admin/stats/devices'),
    excludeDevice: (installId: string, bookingSessionId?: string | null, label?: string | null) =>
      request<{ ok: boolean }>('/admin/stats/exclude', { method: 'POST', body: JSON.stringify({ installId, bookingSessionId: bookingSessionId ?? null, label: label ?? null }) }),
    includeDevice: (installId: string) => request<{ ok: boolean }>(`/admin/stats/exclude/${encodeURIComponent(installId)}`, { method: 'DELETE' }),
    bookingStatsCsvUrl: (days: StatsPeriod = '30', platform: StatsPlatform = 'all', extra?: AdminStatsQueryFilters) =>
      `${BASE}/admin/stats/bookings.csv?${q({
        days,
        ...(platform !== 'all' ? { platform } : {}),
        ...(extra?.golfId ? { golfId: extra.golfId } : {}),
        ...(extra?.partner ? { partner: extra.partner } : {}),
        ...(extra?.authenticated && extra.authenticated !== 'all' ? { authenticated: extra.authenticated } : {}),
      })}`,
  },
};
