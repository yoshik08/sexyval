// The SvNotify Capacitor plugin (android/.../SvNotifyPlugin.kt, Notify.kt): Android notifications for the shared
// app's AppShell.notify, and the screen to open when one is tapped.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { NotifyOptions } from '../../core/app';

/** Notify.kt's channels; each can be turned off in Android's settings. */
export type NotifyChannel = NotifyOptions['channel'];
export type NotifyPermission = 'granted' | 'prompt' | 'denied';

export interface SvNotifyPlugin {
  state(): Promise<{ permission: NotifyPermission }>;
  /** Android 13+'s permission dialog when it can still be shown; otherwise the current state. */
  request(): Promise<{ permission: NotifyPermission }>;
  /** `nav` is a desktop nav string (App.tsx onNav), opened when tapped; the same `tag` replaces the last one. */
  show(o: { channel: NotifyChannel; title: string; body: string; nav?: string; tag?: string; ongoing?: boolean; countdownTo?: number; accent?: 'atk' | 'def' | null; image?: string; color?: string }): Promise<{ posted: boolean }>;
  /** Removes the notification posted with this tag. */
  cancel(o: { tag: string }): Promise<void>;
  openSettings(): Promise<void>;
  addListener(event: 'open', cb: (e: { nav: string }) => void): Promise<PluginListenerHandle>;
}

export const SvNotify = registerPlugin<SvNotifyPlugin>('SvNotify', { web: () => import('./svNotify.web').then((m) => new m.SvNotifyWeb()) });
