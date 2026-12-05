/**
 * Notifications push des apps mobiles (iOS APNs & Android FCM).
 * L'autorisation (y compris Android 13+ POST_NOTIFICATIONS) n'est demandée qu'après un geste de l'utilisateur
 * (bouton « Activer » dans le panneau Notifications ou Réglages), jamais au lancement.
 */
import { api } from './api';
import { ANDROID_PUSH_CHANNEL_ID } from './native';
import { isAndroid, isNative, pushDeviceStore } from './platform';

export type PushState = 'unsupported' | 'prompt' | 'granted' | 'denied';

// Attention : ne jamais renvoyer l'objet du module natif depuis une promesse (async / then). Capacitor le
// représente par un Proxy qui répond à « then » : la promesse appelle alors une méthode native « then »
// inexistante et ne se termine jamais. On renvoie donc le module, et on lit PushNotifications à l'usage.
const pushModule = () => import('@capacitor/push-notifications');

/** Dernière erreur rencontrée (affichée sous le bouton, pour comprendre un refus du système) */
export let lastPushError = '';
const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 160);

export async function pushState(): Promise<PushState> {
  if (!isNative()) return 'unsupported';
  try {
    // Le système doit répondre en quelques millisecondes ; sans réponse sous 3 s, on propose quand même le bouton
    const { receive } = await Promise.race([
      (await pushModule()).PushNotifications.checkPermissions(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout checkPermissions')), 3000)),
    ]);
    // Android 13+ peut renvoyer 'prompt-with-rationale' : l'utilisateur peut encore autoriser → 'prompt'
    return receive === 'granted' ? 'granted' : receive === 'denied' ? 'denied' : 'prompt';
  } catch (e) {
    lastPushError = errText(e);
    // Dans l'app, on propose quand même le bouton : la demande d'autorisation dira ce qu'il en est
    return 'prompt';
  }
}

/** Obtient le jeton de l'appareil (APNs sur iOS, FCM sur Android) puis l'enregistre sur le serveur. */
async function register(lang: string) {
  const P = (await pushModule()).PushNotifications;
  const platform: 'ios' | 'android' = isAndroid() ? 'android' : 'ios';
  let stage: string = platform;
  try {
    if (platform === 'android') {
      await P.createChannel({
        id: ANDROID_PUSH_CHANNEL_ID,
        name: 'GolFissa',
        description: 'Invitations, réponses et rappels de parties',
        importance: 4,
        visibility: 1,
        sound: 'default',
        vibration: true,
      }).catch(() => undefined);
    }
    const token = await deviceToken(P);
    stage = 'server';
    pushDeviceStore.set(token);
    await api.registerPushDevice(token, lang, platform);
  } catch (e) {
    // Le serveur garde une trace de l'échec (plateforme/étape et message), pour pouvoir le corriger
    void api.pushDiag(stage, errText(e)).catch(() => undefined);
    throw e;
  }
}

type PushPlugin = Awaited<ReturnType<typeof pushModule>>['PushNotifications'];

/** Jeton push de l'appareil (APNs sur iOS, FCM sur Android) */
function deviceToken(P: PushPlugin) {
  return new Promise<string>((resolve, reject) => {
    const handles: Promise<{ remove: () => Promise<void> }>[] = [];
    const done = () => handles.forEach((h) => void h.then((x) => x.remove()));
    const timer = setTimeout(() => {
      done();
      reject(new Error('timeout'));
    }, 15000);
    handles.push(
      P.addListener('registration', (t) => {
        clearTimeout(timer);
        done();
        resolve(t.value);
      }),
      P.addListener('registrationError', (e) => {
        clearTimeout(timer);
        done();
        reject(new Error(e.error));
      }),
    );
    P.register().catch((e: unknown) => {
      clearTimeout(timer);
      done();
      reject(e instanceof Error ? e : new Error(String(e)));
    });
  });
}

/** Bouton « Activer » : demande l'autorisation système (iOS et Android 13+ POST_NOTIFICATIONS). */
export async function enablePush(lang: string): Promise<PushState> {
  if (!isNative()) return 'unsupported';
  try {
    const { receive } = await (await pushModule()).PushNotifications.requestPermissions();
    if (receive !== 'granted') return receive === 'denied' ? 'denied' : 'prompt';
    await register(lang);
    lastPushError = '';
    return 'granted';
  } catch (e) {
    lastPushError = errText(e);
    throw e;
  }
}

/** À chaque ouverture, compte connecté : iOS/Android peut renouveler le jeton, on le renvoie sans rien demander. */
export async function refreshPush(lang: string) {
  if ((await pushState()) !== 'granted') return;
  try {
    await register(lang);
    lastPushError = '';
  } catch (e) {
    lastPushError = errText(e);
  }
}

/** Bouton « Réessayer » (autorisation déjà donnée) : refait l'enregistrement et remonte l'erreur. */
export async function retryPush(lang: string): Promise<PushState> {
  try {
    await register(lang);
    lastPushError = '';
    return 'granted';
  } catch (e) {
    lastPushError = errText(e);
    throw e;
  }
}
