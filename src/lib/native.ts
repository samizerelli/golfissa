/**
 * Démarrage de l'app mobile (iOS & Android, Capacitor). Sans effet dans un navigateur : le site n'est pas modifié.
 * - Classe CSS `native-ios` (iOS) ou `native-android` (Android) sur <html>.
 * - Jeton de connexion conservé dans le stockage chiffré du système (Keychain iOS / Android Keystore).
 * - Barre d'état et barres système assorties au thème clair / sombre / écran d'intro.
 * - Bouton « retour » matériel Android : ferme d'abord modale / panneau / tiroir avant de reculer ou réduire l'app.
 * - Sites externes (réservation, itinéraire, plateformes) ouverts dans Safari intégré / Chrome Custom Tabs.
 * - Notification touchée ou lien golfissa.com (Universal Link / App Link) : ouverture du bon écran.
 */
import { emitMobileAuthReturn, isAndroid, isNative, openInApp, PUBLIC_ORIGIN, runBackHandler, tokenStore } from './platform';

// ⚠️ Identifiant technique hérité de l'ancien nom GolfUs : NE PAS renommer (sinon les membres de l'app seraient déconnectés).
const TOKEN_KEY = 'golfus.session';
export const ANDROID_PUSH_CHANNEL_ID = 'golfissa_default';

function isSiteUrl(u: URL): boolean {
  if (u.origin === PUBLIC_ORIGIN) return true;
  return u.protocol === 'https:' && (u.hostname === 'www.golfissa.com' || u.hostname === 'golfissa.com');
}

export async function initNative() {
  if (!isNative()) return;
  const android = isAndroid();
  document.documentElement.classList.add(android ? 'native-android' : 'native-ios');

  const [{ SystemBars, SystemBarsStyle }, { SecureStorage }, { StatusBar, Style }, { Browser }, { App }, { PushNotifications }, { SplashScreen }] = await Promise.all([
    import('@capacitor/core'),
    import('@aparajita/capacitor-secure-storage'),
    import('@capacitor/status-bar'),
    import('@capacitor/browser'),
    import('@capacitor/app'),
    import('@capacitor/push-notifications'),
    import('@capacitor/splash-screen'),
  ]);

  // Canal de notification Android 8+ (importance haute pour bannière + son, utilisé par FCM)
  if (android) {
    void PushNotifications.createChannel({
      id: ANDROID_PUSH_CHANNEL_ID,
      name: 'GolFissa',
      description: 'Invitations, réponses et rappels de parties',
      importance: 4,
      visibility: 1,
      sound: 'default',
      vibration: true,
    }).catch(() => undefined);
  }

  // Notification reçue app ouverte : l'interface rafraîchit tout de suite amis, parties et notifications
  void PushNotifications.addListener('pushNotificationReceived', () => window.dispatchEvent(new Event('gf:push')));
  // Retour au premier plan : même rafraîchissement (une réponse a pu arriver pendant l'absence)
  void App.addListener('resume', () => window.dispatchEvent(new Event('gf:push')));
  // Notification touchée : panneau « Mes parties » (ou celui indiqué par le serveur)
  void PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
    const panel = (a.notification.data as { panel?: string } | undefined)?.panel;
    openInApp({ path: '/', panel: panel === 'friends' || panel === 'notifications' ? panel : 'outings' });
  });

  // Lien https://www.golfissa.com/… ouvert dans l'app (Universal Link iOS / App Link Android)
  const handleAppUrl = (url: string) => {
    try {
      const u = new URL(url);
      if (!isSiteUrl(u)) return;
      // Retour OAuth Google mobile : notifier LoginPage et refermer l'onglet système sans quitter l'écran
      if (u.pathname === '/connexion' && u.searchParams.has('mobile_done')) {
        emitMobileAuthReturn(u.searchParams.get('mobile_done') ?? '');
        void Browser.close().catch(() => undefined);
        return;
      }
      openInApp({ path: u.pathname + u.search });
    } catch {
      /* adresse invalide */
    }
  };
  void App.addListener('appUrlOpen', ({ url }) => handleAppUrl(url));
  void App.getLaunchUrl()
    .then((r) => {
      if (r?.url) handleAppUrl(r.url);
    })
    .catch(() => undefined);

  // Bouton « retour » matériel Android : fermer modales/panneaux/tiroir, sinon reculer, sinon réduire l'app
  if (android) {
    void App.addListener('backButton', ({ canGoBack }) => {
      if (runBackHandler()) return;
      if (document.querySelector('[role="dialog"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
      }
      if (window.location.pathname !== '/') {
        if (canGoBack || window.history.length > 1) window.history.back();
        else openInApp({ path: '/' });
        return;
      }
      void App.minimizeApp().catch(() => App.exitApp());
    });
  }

  // Stockage chiffré natif : le jeton survit à la fermeture de l'app (Keychain iOS / Keystore Android)
  await tokenStore.init({
    get: async () => ((await SecureStorage.get(TOKEN_KEY)) as string | null) ?? null,
    set: (t) => SecureStorage.set(TOKEN_KEY, t),
    clear: async () => {
      await SecureStorage.remove(TOKEN_KEY);
    },
  });

  // Masquer le splash natif en fondu doux dès que le trousseau et le premier rendu sont prêts (raccord fluide avec l'intro)
  requestAnimationFrame(() => {
    void SplashScreen.hide({ fadeOutDuration: 320 }).catch(() => undefined);
  });

  // Barre d'état (+ barre de navigation sur Android) : texte clair sur fond sombre (thème sombre, intro verte), texte foncé sinon
  const syncStatusBar = () => {
    const cl = document.documentElement.classList;
    const dark = cl.contains('dark') || cl.contains('intro-open');
    void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => undefined);
    if (android) {
      void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
    }
  };
  syncStatusBar();
  new MutationObserver(syncStatusBar).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  // Secours Android edge-to-edge : si SystemBars (Capacitor 8) a exécuté son injection JS avant le parsing du DOM
  // (« Cannot read properties of null ») et que env(safe-area-inset-top) vaut 0, on lit la hauteur réelle via StatusBar.getInfo().
  if (android) {
    let ownTopApplied = false;
    const syncAndroidSafeArea = async () => {
      try {
        const injectedTop = document.documentElement.style.getPropertyValue('--safe-area-inset-top').trim();
        if (injectedTop && !ownTopApplied) return;
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;top:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none';
        document.body.appendChild(probe);
        const envTop = probe.getBoundingClientRect().height;
        probe.remove();
        if (envTop > 0) {
          if (ownTopApplied) {
            document.documentElement.style.removeProperty('--safe-area-inset-top');
            ownTopApplied = false;
          }
          return;
        }
        const info = await StatusBar.getInfo();
        if (info.visible && info.overlays && info.height > 0) {
          document.documentElement.style.setProperty('--safe-area-inset-top', `${info.height}px`);
          ownTopApplied = true;
        }
      } catch {
        /* ignore */
      }
    };
    void syncAndroidSafeArea();
    setTimeout(() => void syncAndroidSafeArea(), 250);
    window.addEventListener('orientationchange', () => setTimeout(() => void syncAndroidSafeArea(), 150));
    void App.addListener('resume', () => void syncAndroidSafeArea());
  }

  // Liens externes http(s) : Safari intégré (iOS) / Chrome Custom Tabs (Android) au lieu de quitter l'app.
  // Les liens tel:, mailto:, sms: et WhatsApp sont laissés au système.
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a) return;
      let url: URL;
      try {
        url = new URL(a.href);
      } catch {
        return;
      }
      if (!/^https?:$/.test(url.protocol)) return;
      const internal = (url.origin === location.origin || isSiteUrl(url)) && !url.pathname.startsWith('/go/');
      if (internal && a.target !== '_blank') return;
      e.preventDefault();
      // WhatsApp : ouverture directe de l'app WhatsApp sur la conversation, pas de navigateur intégré
      if (url.hostname === 'wa.me' || url.hostname === 'api.whatsapp.com') {
        window.location.href = url.href;
        return;
      }
      void Browser.open({ url: url.href });
    },
    true,
  );
}
