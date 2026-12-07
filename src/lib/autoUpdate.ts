import { isNative } from './platform';

/**
 * Site web : un onglet ouvert depuis longtemps garde l'ancienne version du site. On compare régulièrement le script
 * principal servi par le site avec celui de la page ; s'il a changé (nouvelle mise en ligne), la page se recharge
 * au prochain moment calme — jamais sur /admin, /inviter ou /connexion (pour ne jamais perdre une saisie en cours).
 * Sans effet dans l'app iOS (code embarqué).
 */
const CHECK_MS = 5 * 60_000;
const MIN_GAP_MS = 60_000;

const scriptOf = (html: string) => /<script[^>]+src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1] ?? null;

const isProtectedRoute = () => {
  const p = location.pathname;
  return p.startsWith('/admin') || p.startsWith('/inviter') || p.startsWith('/connexion') || p.startsWith('/gerer');
};

export function watchForNewVersion() {
  if (isNative() || import.meta.env.DEV) return;
  const current = scriptOf(document.documentElement.outerHTML);
  if (!current) return;
  let outdated = false;
  let lastCheck = Date.now();

  const reloadIfQuiet = () => {
    if (!outdated || isProtectedRoute()) return;
    const el = document.activeElement;
    const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
    if (!typing) window.location.reload();
  };

  const check = async () => {
    if (outdated) return reloadIfQuiet();
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastCheck < MIN_GAP_MS) return;
    lastCheck = now;
    try {
      const res = await fetch(`/?v=${now}`, { cache: 'no-store', headers: { Accept: 'text/html' } });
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
