/**
 * Web, app iOS ou app Android (Capacitor) : le même code sert les trois.
 * - isNative() : vrai dans l'app installée (iOS WKWebView ou Android WebView), faux dans un navigateur.
 * - nativePlatform() : 'ios' | 'android' | 'web'.
 * - PUBLIC_ORIGIN : adresse publique du site, pour les liens partagés (invitations, fiches). Dans l'app,
 *   location.origin vaut « capacitor://localhost » (iOS) ou « https://localhost » (Android) : ne jamais l'utiliser
 *   dans un lien envoyé à quelqu'un.
 */
type CapacitorGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string };

export function isNative() {
  return !!(globalThis as { Capacitor?: CapacitorGlobal }).Capacitor?.isNativePlatform?.();
}

export function nativePlatform(): 'ios' | 'android' | 'web' {
  const cap = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!cap?.isNativePlatform?.()) return 'web';
  return cap.getPlatform?.() === 'android' ? 'android' : 'ios';
}

export const isIOS = () => nativePlatform() === 'ios';
export const isAndroid = () => nativePlatform() === 'android';

export const PUBLIC_ORIGIN = (import.meta.env.VITE_PUBLIC_URL as string | undefined)?.replace(/\/$/, '') || (isNative() ? 'https://www.golfissa.com' : location.origin);

/**
 * Jeton de connexion de l'app (inutile sur le web, qui garde la session par cookie).
 * Le stockage durable est branché au démarrage de l'app native (trousseau iOS, voir native.ts) ;
 * sans lui, le jeton reste en mémoire seulement.
 */
export interface TokenBackend {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
}

let backend: TokenBackend | null = null;
let cached: string | null = null;

export const tokenStore = {
  async init(b: TokenBackend) {
    backend = b;
    cached = await b.get().catch(() => null);
  },
  get: () => cached,
  async set(token: string) {
    cached = token;
    await backend?.set(token);
  },
  async clear() {
    cached = null;
    await backend?.clear();
  },
};

/** Jeton APNs de cet iPhone (pour le retirer du serveur à la déconnexion). Pas une donnée secrète. */
export const pushDeviceStore = {
  get(): string | null {
    try {
      return localStorage.getItem('golfus.pushDevice');
    } catch {
      return null;
    }
  },
  set(token: string | null) {
    try {
      if (token) localStorage.setItem('golfus.pushDevice', token);
      else localStorage.removeItem('golfus.pushDevice');
    } catch {
      /* stockage indisponible */
    }
  },
};

/**
 * Ouverture demandée par iOS (notification touchée, lien golfissa.com ouvert dans l'app). Peut arriver avant que
 * l'interface soit prête : la demande est gardée jusqu'à ce qu'un écouteur s'abonne (voir NativeBridge).
 */
export interface OpenRequest {
  path?: string;
  panel?: 'outings' | 'friends' | 'notifications';
}
let pendingOpen: OpenRequest | null = null;
let openListener: ((r: OpenRequest) => void) | null = null;
export function openInApp(r: OpenRequest) {
  if (openListener) openListener(r);
  else pendingOpen = r;
}
export function onOpenInApp(cb: (r: OpenRequest) => void) {
  openListener = cb;
  if (pendingOpen) {
    cb(pendingOpen);
    pendingOpen = null;
  }
  return () => {
    if (openListener === cb) openListener = null;
  };
}

/**
 * Pile de gestionnaires pour le bouton « retour » matériel Android (dernier ouvert = premier fermé) :
 * boîtes de dialogue, panneaux du menu, intro, tiroir plein écran.
 */
type BackHandler = () => boolean | void;
const backHandlers: BackHandler[] = [];

export function registerBackHandler(fn: BackHandler) {
  backHandlers.push(fn);
  return () => {
    const idx = backHandlers.lastIndexOf(fn);
    if (idx !== -1) backHandlers.splice(idx, 1);
  };
}

/** Exécute le dernier gestionnaire actif ; renvoie vrai si le retour a été consommé. */
export function runBackHandler(): boolean {
  for (let i = backHandlers.length - 1; i >= 0; i--) {
    const res = backHandlers[i]();
    if (res !== false) return true;
  }
  return false;
}

/** Retour d'authentification OAuth mobile (App Link /connexion?mobile_done=<ticket>). */
const mobileAuthListeners = new Set<(ticket: string) => void>();
export function emitMobileAuthReturn(ticket: string) {
  for (const fn of mobileAuthListeners) fn(ticket);
}
export function onMobileAuthReturn(fn: (ticket: string) => void) {
  mobileAuthListeners.add(fn);
  return () => {
    mobileAuthListeners.delete(fn);
  };
}
