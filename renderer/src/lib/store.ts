import { plainError } from '../../../shared/plainError';
import { showToast } from '../components/ui';
import { useEffect, useSyncExternalStore } from 'react';
import type { Catalog, OwnedState, PriceMap, PriceQuote } from '../../../shared/features';
import type { Settings } from '../../../shared/types';
import { api } from './api';
import { isVideoPlaying, onPlaybackChange } from './media';

/** Tiny external store: one value, many subscribers. */
function createStore<T>(initial: T) {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set: (v: T) => {
      value = v;
      subs.forEach((s) => s());
    },
    subscribe: (fn: () => void) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

const EMPTY_CATALOG: Catalog = { status: 'loading', skins: [], weapons: [], tiers: [], themes: {}, buddies: [], sprays: [], cards: [], titles: [] };
const EMPTY_OWNED: OwnedState = { status: 'idle', levels: [], chromas: [], buddies: [], sprays: [], cards: [], titles: [], agents: [], buddyInstances: {}, shapes: {} };

export const catalogStore = createStore<Catalog>(EMPTY_CATALOG);
export const ownedStore = createStore<OwnedState>(EMPTY_OWNED);
export const pricesStore = createStore<PriceMap>({});
export const wishlistStore = createStore<string[]>([]);
export const settingsStore = createStore<Settings | null>(null);

let started = false;
/** Wires the stores to main-process events once. */
export function startStores(): void {
  if (started) return;
  started = true;
  // A failed first read isn't an error to show: the backend pushes each of these again as soon as it has them.
  const first = <T>(method: string, set: (v: T) => void) => void api.rpc<T>(method).then(set).catch(() => undefined);
  first<Catalog>('catalog:get', catalogStore.set);
  first<OwnedState>('owned:get', ownedStore.set);
  // Every catalog skin has a quote (exact price / contract reward / reason there is none), so this never needs a login.
  first<PriceMap>('prices:get', pricesStore.set);
  first<string[]>('wishlist:get', wishlistStore.set);
  void api.getSettings().then(settingsStore.set);
  api.on<Catalog>('catalog', catalogStore.set);
  api.on<OwnedState>('owned', ownedStore.set);
  api.on<PriceMap>('prices', pricesStore.set);
  api.on<string[]>('wishlist', wishlistStore.set);
  // Valorant just started (or lightweight mode came on): what is playing stops.
  api.on<boolean>('quiet', (on) => {
    quietStore.set(on);
    // Lightweight mode: animations, transitions and backdrop blur off (index.css, html.lite).
    document.documentElement.classList.toggle('lite', on);
    if (on) document.querySelectorAll('video').forEach((v) => v.pause());
  });
}

const quietStore = createStore(false);
export const useQuiet = () => useStore(quietStore);
export const isQuiet = () => quietStore.get();
/**
 * Hover previews: the setting, Data saver and "always lightweight" decide. While Valorant merely runs they stay
 * available: they used to be off then, so a card showed its play icon and did nothing. components/HoverPreview.tsx plays
 * them only in the window in front, so nothing decodes behind the game.
 */
export function usePreviews(): boolean {
  const s = useSettings();
  return (s?.hoverPreviews ?? true) && !s?.dataSaver && s?.perfMode !== 'always';
}

export function useStore<T>(store: ReturnType<typeof createStore<T>>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}

export const useCatalog = () => useStore(catalogStore);
export const useOwned = () => useStore(ownedStore);
export const usePrices = () => useStore(pricesStore);
export const useQuote = (skinId?: string): PriceQuote | undefined => usePrices()[skinId ?? ''];
export const useWishlist = () => useStore(wishlistStore);
export const useSettings = () => useStore(settingsStore);

/** Any <video> currently claimed for playback, across the whole app. */
export const useVideoPlaying = () => useSyncExternalStore(onPlaybackChange, isVideoPlaying);

/** Cross-screen navigation to a player (Live row -> Profiles / MMR). App listens and switches tabs. */
export const playerNavStore = createStore<{ view: 'profiles' | 'mmr'; query: string; n: number } | null>(null);
let navSeq = 0;
export function openPlayer(view: 'profiles' | 'mmr', query: string): void {
  playerNavStore.set({ view, query, n: ++navSeq });
}

const loadoutDirtyStore = createStore(false);
/** Unmounting Loadout already discards its draft, so this is only ever true while that screen is up. */
export const useLoadoutDirty = () => useStore(loadoutDirtyStore);
export const setLoadoutDirty = loadoutDirtyStore.set;

export async function toggleWish(skinId: string): Promise<void> {
  try {
    const next = await api.rpc<string[]>('wishlist:toggle', skinId);
    if (next) wishlistStore.set(next);
  } catch (e) {
    showToast(`Watchlist not changed. ${plainError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method 'rpc': (Error: )?/, ''))}`, 'error');
  }
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  settingsStore.set(await api.setSettings(patch));
}

/** Owned sets, memoised per OwnedState object. */
const setCache = new WeakMap<OwnedState, { levels: Set<string>; chromas: Set<string>; extras: Record<string, Set<string>> }>();
export function ownedSets(o: OwnedState) {
  let s = setCache.get(o);
  if (!s) {
    s = {
      levels: new Set(o.levels),
      chromas: new Set(o.chromas),
      extras: { buddy: new Set(o.buddies), spray: new Set(o.sprays), card: new Set(o.cards), title: new Set(o.titles) },
    };
    setCache.set(o, s);
  }
  return s;
}

export function useInterval(fn: () => void, ms: number, deps: unknown[] = []): void {
  useEffect(() => {
    const t = setInterval(fn, ms);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
