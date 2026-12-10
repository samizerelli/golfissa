import type { CapacitorConfig } from '@capacitor/cli';

/**
 * App iOS GolFissa (Capacitor). L'interface est celle du site, construite par `npm run build:ios` dans dist-ios
 * et embarquée dans l'app ; les données viennent du serveur de production (voir .env.ios).
 */
const config: CapacitorConfig = {
  // ⚠️ Identifiant d'app Apple définitif (ch.golfus.app) : Apple interdit de le changer, il est invisible pour les utilisateurs.
  appId: 'ch.golfus.app',
  appName: 'GolFissa',
  webDir: 'dist-ios',
  ios: {
    // Les zones sûres (encoche, barre d'accueil) sont gérées en CSS avec env(safe-area-inset-*)
    contentInset: 'never',
    backgroundColor: '#0b2a20',
    // Défilement élastique désactivé sur la page entière : seuls les panneaux défilent, comme sur le site
    scrollEnabled: false,
    // Comportement d'app, pas de site : ni zoom par pincement, ni aperçu de lien à l'appui long
    zoomEnabled: false,
    allowsLinkPreview: false,
  },
  // App Android : identifiant définitif com.golfissa.app (fixé dans android/app/build.gradle, voir docs/coordination/ANDROID.md).
  // Pages servies depuis https://localhost : origine à autoriser côté serveur (APP_ORIGINS, lot C d'Antigravity).
  android: {
    backgroundColor: '#0b2a20',
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: {
      // Plafond court (1,4 s) + fondu doux vers l'écran animé dans src/lib/native.ts dès le 1er rendu
      launchShowDuration: 1400,
      launchAutoHide: true,
      backgroundColor: '#0b2a20',
      showSpinner: false,
    },
    Keyboard: {
      // Le contenu se redimensionne au-dessus du clavier (champs de recherche, messages)
      resize: 'native',
      resizeOnFullScreen: true,
    },
    StatusBar: {
      overlaysWebView: true,
    },
    // Notification reçue app ouverte : bannière et son quand même (sinon iOS la masque)
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
