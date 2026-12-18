// What the Android app does when it goes to the background and comes back (docs/android-port.md B0, 2.1 P1). Pure:
// mobile/app.ts wires it to the game loop and the store.
import type { Phase } from './types';

/**
 * Keep the game loop polling while hidden? Only while a match is coming or running on the PC (queue, agent select,
 * in match), so "Match found" still reaches the phone; in the menus the loop rests until the app is opened again.
 */
export function pollWhileHidden(phase: Phase): boolean {
  return phase !== 'idle';
}

/** Back in the foreground: one tick now, and a new store only when the one on screen has rotated (or never loaded). */
export function onResume(o: { now: number; hiddenAt: number | null; dailyEndsAt?: number; nightEndsAt?: number; fetchedAt?: number }): { tick: boolean; refreshShop: boolean } {
  const away = o.hiddenAt == null ? 0 : o.now - o.hiddenAt;
  const rotated = (o.dailyEndsAt != null && o.dailyEndsAt <= o.now) || (o.nightEndsAt != null && o.nightEndsAt <= o.now);
  const never = o.fetchedAt == null;
  return { tick: true, refreshShop: rotated || (never && away > 0) };
}

/**
 * The network came back (Wi-Fi ↔ mobile data, airplane mode off, AND-008): a store that failed or is still the saved
 * copy is fetched now instead of on its one-minute retry, and Live polls once. A store that is fine is left alone.
 */
export function onOnline(shop: { status?: string; cached?: boolean } | null | undefined): { tick: boolean; refreshShop: boolean } {
  return { tick: true, refreshShop: shop?.status === 'error' || !!shop?.cached };
}
