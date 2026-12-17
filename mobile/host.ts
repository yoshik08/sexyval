// What the Android backend (mobile/app.ts) needs from the page it serves: whether the app is on screen, a reload,
// the clipboard. On the UI thread these are the DOM's own; in the Web Worker (mobile/worker.ts) the UI thread sends
// them over (mobile/workerBridge.ts), since a worker has no document.
export interface Host {
  visible(): boolean;
  /** Called with true when the app comes on screen, false when it goes to the background. */
  onVisibility(cb: (visible: boolean) => void): void;
  reload(): void;
  clipboard(text: string): void;
}

export const domHost: Host = {
  visible: () => document.visibilityState === 'visible',
  onVisibility: (cb) => document.addEventListener('visibilitychange', () => cb(document.visibilityState === 'visible')),
  reload: () => location.reload(),
  clipboard: (text) => void navigator.clipboard.writeText(text).catch(() => undefined),
};
