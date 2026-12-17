// System Back on Android (docs/android-design.md C3, "Back order"). Layers register while they are open; the
// newest one handles Back first (sheet before screen before tab). The native shell calls handleBack() and
// leaves the app only when it returns false.
//
// Predictive Back (Android 13+, C7): the native shell only intercepts Back while some layer wants it
// (canGoBack(), reported through onBackChange), so at the root Android plays its own back-to-home animation. While
// the finger moves, backProgress() hands the gesture's 0–1 progress to the newest layer that follows it; -1 means
// the gesture was cancelled and the layer springs back.
interface Layer {
  handler: () => boolean;
  /** Does this layer want Back right now? Default: yes while it's registered. */
  wants?: () => boolean;
  /** Follows the back gesture: 0–1 while dragging, -1 when cancelled. */
  progress?: (p: number) => void;
}

const layers: Layer[] = [];
const watchers = new Set<(can: boolean) => void>();
let last: boolean | null = null;

function changed(): void {
  // After this render's effects, so a layer swapped in one commit reports once.
  queueMicrotask(() => {
    const can = canGoBack();
    if (can === last) return;
    last = can;
    watchers.forEach((cb) => cb(can));
  });
}

/** Registers a Back handler; returns the unregister function. Return true when the handler consumed Back. */
export function onBack(handler: () => boolean, o: { wants?: () => boolean; progress?: (p: number) => void } = {}): () => void {
  const layer: Layer = { handler, ...o };
  layers.push(layer);
  changed();
  return () => {
    const i = layers.lastIndexOf(layer);
    if (i >= 0) layers.splice(i, 1);
    changed();
  };
}

export function handleBack(): boolean {
  for (let i = layers.length - 1; i >= 0; i--) if (layers[i].handler()) return true;
  return false;
}

export function canGoBack(): boolean {
  return layers.some((l) => !l.wants || l.wants());
}

/** The native shell listens to this to turn its Back interception on and off. */
export function onBackChange(cb: (can: boolean) => void): () => void {
  watchers.add(cb);
  last = null;
  changed();
  return () => void watchers.delete(cb);
}

export function backProgress(p: number): void {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (l.wants && !l.wants()) continue;
    l.progress?.(p);
    return;
  }
}
