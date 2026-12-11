import { isNative } from './platform';

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

export type GeoErrorCode = 'denied' | 'unavailable' | 'timeout' | 'unsupported' | 'insecure';

/** État de la permission (« granted » | « prompt » | « denied »), ou « unknown » si l'API n'existe pas (Safari ancien) */
export async function geoPermission(): Promise<PermissionState | 'unknown'> {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    return (await navigator.permissions.query({ name: 'geolocation' as PermissionName })).state;
  } catch {
    return 'unknown';
  }
}

/** Rejette avec « timeout » si la promesse ne répond pas à temps (le module natif peut ne jamais répondre). */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject('timeout' satisfies GeoErrorCode), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * App iOS : module de localisation natif (une seule demande d'autorisation, au nom de GolFissa, avec le texte
 * de Info.plist) au lieu de l'API du navigateur intégré, qui afficherait « localhost souhaite… ».
 * Chaque appel au module a un délai maximum : sans réponse d'iOS, on ne reste jamais bloqué sur « Localisation… ».
 * Seule la demande d'autorisation (l'utilisateur lit la fenêtre d'iOS) n'est pas limitée dans le temps.
 */
async function nativeOnce(opts: PositionOptions, watchdogMs: number): Promise<{ lat: number; lon: number }> {
  const { Geolocation } = await withTimeout(import('@capacitor/geolocation'), 3000);
  let perm = await withTimeout(Geolocation.checkPermissions(), 3000).catch(() => null);
  if (perm?.location === 'prompt' || perm?.location === 'prompt-with-rationale') perm = await Geolocation.requestPermissions({ permissions: ['location'] }).catch(() => null);
  if (perm?.location === 'denied') throw 'denied' satisfies GeoErrorCode;
  try {
    const p = await withTimeout(
      Geolocation.getCurrentPosition({ enableHighAccuracy: opts.enableHighAccuracy, timeout: opts.timeout, maximumAge: opts.maximumAge }),
      watchdogMs,
    );
    return { lat: p.coords.latitude, lon: p.coords.longitude };
  } catch (e) {
    if (e === 'timeout') throw e;
    const msg = String((e as Error)?.message ?? e).toLowerCase();
    throw (msg.includes('denied') ? 'denied' : msg.includes('timeout') ? 'timeout' : 'unavailable') satisfies GeoErrorCode;
  }
}

function once(opts: PositionOptions, watchdogMs: number): Promise<{ lat: number; lon: number }> {
  if (isNative()) return nativeOnce(opts, watchdogMs);
  return new Promise((resolve, reject) => {
    // Filet de sécurité : si la demande d'autorisation est ignorée/fermée, certains navigateurs
    // n'appellent jamais les callbacks et l'option « timeout » ne s'applique pas.
    const watchdog = setTimeout(() => reject('timeout' satisfies GeoErrorCode), watchdogMs);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(watchdog);
        resolve({ lat: p.coords.latitude, lon: p.coords.longitude });
      },
      (err) => {
        clearTimeout(watchdog);
        reject((err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable') satisfies GeoErrorCode);
      },
      opts,
    );
  });
}

/**
 * Localisation automatique à l'ouverture : tient entièrement dans le splash de 6 s (≤ 4,8 s au pire cas)
 * afin que la position et les golfs proches soient déjà affichés dès la fin de l'animation.
 * Nouvel essai en précision normale (Wi-Fi / réseau) uniquement si le GPS haute précision est indisponible.
 */
export async function getPositionAuto(): Promise<{ lat: number; lon: number }> {
  if (!isNative()) {
    if (!window.isSecureContext) throw 'insecure' satisfies GeoErrorCode;
    if (!('geolocation' in navigator)) throw 'unsupported' satisfies GeoErrorCode;
    if ((await geoPermission()) === 'denied') throw 'denied' satisfies GeoErrorCode;
  }
  try {
    return await once({ enableHighAccuracy: true, timeout: 2400, maximumAge: 60000 }, 2700);
  } catch (e) {
    if (e === 'denied') throw e;
    // Premier lancement ou intérieur : nouvel essai rapide en précision normale (Wi-Fi / réseau)
    return once({ enableHighAccuracy: false, timeout: 1900, maximumAge: 5 * 60_000 }, 2100);
  }
}

/** Position par défaut de la carte quand la localisation est impossible (Costa del Sol, où se trouvent les fiches vérifiées) */
export const DEFAULT_MAP_CENTER = { lat: 36.51, lon: -4.88 };

export async function getPosition(): Promise<{ lat: number; lon: number }> {
  if (!isNative()) {
    if (!window.isSecureContext) throw 'insecure' satisfies GeoErrorCode;
    if (!('geolocation' in navigator)) throw 'unsupported' satisfies GeoErrorCode;
    if ((await geoPermission()) === 'denied') throw 'denied' satisfies GeoErrorCode;
  }
  try {
    return await once({ enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }, 30000);
  } catch (e) {
    if (e === 'denied') throw e;
    // Le GPS haute précision peut échouer en intérieur : nouvel essai en précision normale (Wi-Fi / réseau)
    return once({ enableHighAccuracy: false, timeout: 10000, maximumAge: 30_000 }, 15000);
  }
}

export type Platform = 'ios' | 'android' | 'desktop';
export function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

// ───────── Dernière position GPS connue (sur l'appareil uniquement) ─────────
const LAST_KEY = 'gf.lastGps';
const LAST_MAX_AGE_MS = 24 * 3600_000;

export function rememberPosition(p: { lat: number; lon: number }, label: string | null) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ lat: p.lat, lon: p.lon, label, at: Date.now() }));
  } catch {
    /* stockage indisponible */
  }
}

/** Position GPS de moins de 24 h, pour ne pas afficher une page vide si le GPS ne répond pas à l'ouverture */
export function lastKnownPosition(): { lat: number; lon: number; label: string | null } | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as { lat: number; lon: number; label: string | null; at: number } | null;
    if (!v || !Number.isFinite(v.lat) || !Number.isFinite(v.lon) || Date.now() - v.at > LAST_MAX_AGE_MS) return null;
    return { lat: v.lat, lon: v.lon, label: v.label ?? null };
  } catch {
    return null;
  }
}
