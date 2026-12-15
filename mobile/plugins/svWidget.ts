// The SvWidget Capacitor plugin (android/.../SvWidgetPlugin.kt): what the home-screen Store widget shows and what its
// background refresh needs (mobile/live/widget.ts). JSON strings, written to the app's own files.
import { registerPlugin } from '@capacitor/core';

export interface SvWidgetPlugin {
  /** Today's four for the active account (WidgetStore). */
  setStore(o: { json: string }): Promise<void>;
  /** The skin index: level ids → name, tier colour, pictures. */
  setSkins(o: { json: string }): Promise<void>;
  /** The background refresh's settings (WidgetConfig). Schedules or cancels it. */
  configure(o: { json: string }): Promise<void>;
  /** Stores the background refresh fetched since the last call (a JSON array of { puuid, label, at, storefront }), removed as they're returned. */
  takeCaptures(): Promise<{ json: string }>;
  /** No account any more: the widget says "Sign in to SexyVal" and the refresh stops. */
  clear(): Promise<void>;
}

export const SvWidget = registerPlugin<SvWidgetPlugin>('SvWidget', { web: () => import('./svWidget.web').then((m) => new m.SvWidgetWeb()) });
