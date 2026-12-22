// In-memory answers for useRpc (components/kit.tsx), kept free of React so vitest can cover the rules.
//
// Last answer per method + args, so a screen you come back to paints its data at once and refreshes behind it
// (stale-while-revalidate). One account at a time: App clears it on an account switch.
//
// Party and presence are live: a saved (disk) copy is never kept here, and a live answer is reused for one minute
// only. More's Friends tile reads this without fetching; it lost "3 online now" when live answers weren't kept at all.
import { ruleFor } from '../../../shared/savedViews';
import { clearScreens } from './screenMemory';

export const LIVE_MS = 60_000;
const MAX = 64;
const answers = new Map<string, unknown>();
const liveAt = new Map<string, number>();

export const isLive = (key: string) => key.startsWith('party:') || key.startsWith('hub:friends');

export function savedAt(data: unknown): number | undefined {
  return (data as { savedAt?: number } | null)?.savedAt;
}

export function remember(key: string, value: unknown, now = Date.now()): void {
  answers.delete(key);
  liveAt.delete(key);
  if (isLive(key)) {
    if (savedAt(value)) return;
    liveAt.set(key, now);
  }
  answers.set(key, value);
  if (answers.size > MAX) {
    const oldest = answers.keys().next().value!;
    answers.delete(oldest);
    liveAt.delete(oldest);
  }
}

/** The in-memory answer for a key; live keys only while they're under a minute old. */
export function fromMemory(key: string, now = Date.now()): unknown {
  if (isLive(key) && now - (liveAt.get(key) ?? 0) > LIVE_MS) return undefined;
  return answers.get(key);
}

/** One category was cleared (Settings › Offline cache): only its answers go. What other screens hold or read stays. */
export function clearCategory(category: string): void {
  for (const key of [...answers.keys()]) if (ruleFor(key.split('\u0000')[0])?.group === category) answers.delete(key);
  if (category === 'Players' || category === 'Matches') clearScreens();
}

export function clearMemory(): void {
  clearScreens();
  answers.clear();
  liveAt.clear();
}
