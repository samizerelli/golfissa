import { readStore, writeStore } from './storage';

/** Code d'invitation suivi sur cet appareil (lien golfissa.com/rejoindre/<code>), gardé 30 jours */
const KEY = 'gf.joinCode';
const TTL = 30 * 86_400_000;

export function rememberJoinCode(code: string) {
  writeStore(KEY, { code, at: Date.now() });
}

export function pendingJoinCode(): string | null {
  const v = readStore<{ code: string; at: number } | null>(KEY, null);
  return v && Date.now() - v.at < TTL ? v.code : null;
}

export function clearJoinCode() {
  writeStore(KEY, null);
}
