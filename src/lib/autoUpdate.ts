import { isNative } from './platform';

/**
 * Site web : un onglet ouvert depuis longtemps garde l'ancienne version du site (ex. prix encore convertis en euros
 * après le passage à la devise du club). On compare régulièrement le script principal servi par le site avec celui
 * de la page ; s'il a changé (nouvelle mise en ligne), la page se recharge au prochain moment calme : retour sur
 * l'onglet, ou immédiatement si aucun champ n'est en cours de saisie. Sans effet dans l'app iOS (code embarqué).
 */
const CHECK_MS = 5 * 60_000;

const scriptOf = (html: string) => /<script[^>]+src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1] ?? null;

export function watchForNewVersion() {
  if (isNative() || import.meta.env.DEV) return;
  const current = scriptOf(document.documentElement.outerHTML);
  if (!current) return;
  let outdated = false;

  const reloadIfQuiet = () => {
    const el = document.activeElement;
    const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
    if (outdated && !typing) window.location.reload();
  };

  const check = async () => {
    if (outdated) return reloadIfQuiet();
    try {
      const res = await fetch(`/?v=${Date.now()}`, { cache: 'no-store', headers: { Accept: 'text/html' } });
      const latest = scriptOf(await res.text());
      if (latest && latest !== current) {
        outdated = true;
        reloadIfQuiet();
      }
    } catch {
      /* hors ligne : nouvel essai plus tard */
    }
  };

  window.setInterval(() => void check(), CHECK_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
  window.addEventListener('focus', () => void check());
}
