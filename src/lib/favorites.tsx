import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GolfSummary } from '../../shared/types';
import { api, type SyncedFavorite } from './api';
import { useAuth } from './auth';
import { isNative } from './platform';
import { readStore, writeStore } from './storage';

/** Instantané minimal du golf (affichage hors ligne), identique sur l'appareil et dans le compte */
export type FavoriteGolf = SyncedFavorite;

interface Tombstone {
  id: string;
  at: string;
}

interface Ctx {
  favorites: FavoriteGolf[];
  isFavorite: (id: string) => boolean;
  toggle: (g: Pick<GolfSummary, 'id' | 'name' | 'lat' | 'lon' | 'holes' | 'photo' | 'isDemo'>) => void;
  /** true si les favoris sont enregistrés dans le compte (synchronisés entre l'app et le site) */
  synced: boolean;
  /** Récupère tout de suite la liste du compte (ex. à l'ouverture de l'écran Favoris) */
  refresh: () => void;
}

const FavoritesContext = createContext<Ctx | null>(null);
const KEY = 'gf.favorites';
/** Retraits pas encore transmis au compte (pour qu'un autre appareil ne les fasse pas réapparaître) */
const REMOVED_KEY = 'gf.favorites.removed';
const FOCUS_THROTTLE_MS = 15_000;
const POLL_MS = 20_000;

/**
 * Favoris : enregistrés sur l'appareil (fonctionne sans compte et hors ligne) et, une fois connecté,
 * fusionnés avec le compte à chaque changement, à la connexion et au retour sur l'app ou l'onglet.
 */
export function FavoritesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [favorites, setFavorites] = useState<FavoriteGolf[]>(() => readStore<FavoriteGolf[]>(KEY, []));
  const [synced, setSynced] = useState(false);
  const latest = useRef(favorites);
  const version = useRef(0);
  const inFlight = useRef(false);
  const again = useRef(false);
  const lastSync = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const save = useCallback((next: FavoriteGolf[]) => {
    latest.current = next;
    writeStore(KEY, next);
    setFavorites(next);
  }, []);

  const sync = useCallback(async () => {
    if (!userId) return;
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    const startVersion = version.current;
    const removed = readStore<Tombstone[]>(REMOVED_KEY, []);
    try {
      const items = latest.current.filter((f) => f.id && Number.isFinite(f.lat) && Number.isFinite(f.lon) && !Number.isNaN(Date.parse(f.addedAt)));
      const res = await api.syncFavorites({ items, removed });
      lastSync.current = Date.now();
      // Retraits transmis : on les oublie (ceux faits pendant l'envoi restent en attente)
      const sent = new Set(removed.map((r) => `${r.id}|${r.at}`));
      writeStore(REMOVED_KEY, readStore<Tombstone[]>(REMOVED_KEY, []).filter((r) => !sent.has(`${r.id}|${r.at}`)));
      // Un cœur touché pendant l'envoi : on renvoie plutôt que d'écraser ce changement
      if (version.current === startVersion) save(res.favorites);
      else again.current = true;
      setSynced(true);
    } catch {
      setSynced(false); // hors ligne : nouvel essai au prochain changement ou retour sur l'app
    } finally {
      inFlight.current = false;
      if (again.current) {
        again.current = false;
        void sync();
      }
    }
  }, [userId, save]);

  // Connexion : fusion des favoris de cet appareil avec ceux du compte.
  // Déconnexion (ou suppression du compte) : la liste du compte ne reste pas sur l'appareil.
  const prevUser = useRef<string | null>(null);
  useEffect(() => {
    if (userId) void sync();
    else if (prevUser.current) {
      save([]);
      writeStore(REMOVED_KEY, []);
      setSynced(false);
    }
    prevUser.current = userId;
  }, [userId, sync, save]);

  // Retour sur l'app ou l'onglet, et toutes les 20 s tant qu'il est affiché (un onglet déjà au premier plan ne reçoit
  // aucun événement quand on regarde à nouveau l'écran) : récupère les changements faits sur l'autre appareil
  useEffect(() => {
    if (!userId) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastSync.current > FOCUS_THROTTLE_MS) void sync();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    const poll = setInterval(onVisible, POLL_MS);
    // App iOS : retour au premier plan
    let resume: { remove: () => Promise<void> } | null = null;
    let cancelled = false;
    if (isNative()) {
      void import('@capacitor/app').then(({ App }) =>
        App.addListener('resume', () => void sync()).then((h) => {
          if (cancelled) void h.remove();
          else resume = h;
        }),
      );
    }
    return () => {
      cancelled = true;
      clearInterval(poll);
      void resume?.remove();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [userId, sync]);

  const toggle = useCallback<Ctx['toggle']>(
    (g) => {
      const prev = latest.current;
      const now = new Date().toISOString();
      const removing = prev.some((f) => f.id === g.id);
      const tombs = readStore<Tombstone[]>(REMOVED_KEY, []).filter((r) => r.id !== g.id);
      writeStore(REMOVED_KEY, removing ? [...tombs, { id: g.id, at: now }].slice(-500) : tombs);
      version.current++;
      save(
        removing
          ? prev.filter((f) => f.id !== g.id)
          : [{ id: g.id, name: g.name ?? '', lat: g.lat, lon: g.lon, holes: g.holes, photo: g.photo, isDemo: g.isDemo, addedAt: now }, ...prev],
      );
      if (userId) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void sync(), 400);
      }
    },
    [save, sync, userId],
  );

  const value = useMemo<Ctx>(() => {
    const ids = new Set(favorites.map((f) => f.id));
    return { favorites, toggle, isFavorite: (id) => ids.has(id), synced: Boolean(userId) && synced, refresh: () => void sync() };
  }, [favorites, toggle, userId, synced, sync]);

  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
}

export function useFavorites() {
  const ctx = useContext(FavoritesContext);
  if (!ctx) throw new Error('useFavorites hors du FavoritesProvider');
  return ctx;
}
