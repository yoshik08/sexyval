// "Look again": the network came back, or the window did. Screens re-read their saved views then; anything still fresh
// is answered from the cache, so only what is out of date asks Riot. Switching windows back and forth in a match is
// not a reason to ask again and again: at most one round per WAKE_MS, except for the network coming back.
const WAKE_MS = 30_000;
const listeners = new Set<() => void>();
let last = 0;
let wired = false;

function wake(force: boolean): void {
  const now = Date.now();
  if (!navigator.onLine || document.visibilityState !== 'visible' || (!force && now - last < WAKE_MS)) return;
  last = now;
  for (const fn of [...listeners]) fn();
}

export function onWake(fn: () => void): () => void {
  if (!wired) {
    wired = true;
    last = Date.now(); // the first paint already asked
    window.addEventListener('online', () => wake(true));
    window.addEventListener('focus', () => wake(false));
    document.addEventListener('visibilitychange', () => wake(false));
  }
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
