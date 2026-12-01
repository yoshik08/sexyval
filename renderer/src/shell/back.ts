// System Back on Android (docs/android-design.md C3, "Back order"). Layers register while they are open; the
// newest one handles Back first (sheet before screen before tab). The native shell calls handleBack() and
// leaves the app only when it returns false.
const layers: (() => boolean)[] = [];

/** Registers a Back handler; returns the unregister function. Return true when the handler consumed Back. */
export function onBack(handler: () => boolean): () => void {
  layers.push(handler);
  return () => {
    const i = layers.lastIndexOf(handler);
    if (i >= 0) layers.splice(i, 1);
  };
}

export function handleBack(): boolean {
  for (let i = layers.length - 1; i >= 0; i--) if (layers[i]()) return true;
  return false;
}
