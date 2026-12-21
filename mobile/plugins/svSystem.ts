// The SvSystem Capacitor plugin (android/.../SvSystemPlugin.kt): the system actions core/app.ts asks its shell for.
import { registerPlugin } from '@capacitor/core';

export type HapticKind = 'tick' | 'confirm' | 'reject' | 'match';

export interface SvSystemPlugin {
  mediaCache(o: { limitMb: number; clear?: string }): Promise<{ Images: number; Videos: number }>;
  /** A haptic through Android's own feedback (the system haptics setting decides). */
  haptic(o: { kind: HapticKind }): Promise<void>;
  /** restored: Android re-created the app after killing it in the background (put the user back where they were). */
  launchInfo(): Promise<{ restored: boolean }>;
  /** Live watch (LiveWatchService): on starts it (only works with the app on screen), off stops it. */
  liveWatch(o: { on: boolean }): Promise<{ running: boolean }>;
  /** Tells the native shell whether the web side has a layer for Back to close (predictive Back). */
  setBack(o: { enabled: boolean }): Promise<void>;
  /** https links only, in the user's browser. */
  open(o: { url: string }): Promise<void>;
  /** A PNG to Android's share sheet (the store card). */
  share(o: { name: string; base64: string; text?: string }): Promise<void>;
  /** The system's "save to" picker; `saved: false` when cancelled. */
  saveFile(o: { name: string; mime: string; base64: string }): Promise<{ saved: boolean; name?: string }>;
  /** The system file picker, or the photo picker with `image`. Rejects with code 'too_large' past `maxBytes`. */
  pickFile(o: { image?: boolean; maxBytes: number }): Promise<{ picked: boolean; name?: string; base64?: string }>;
}

export const SvSystem = registerPlugin<SvSystemPlugin>('SvSystem', { web: () => import('./svSystem.web').then((m) => new m.SvSystemWeb()) });
