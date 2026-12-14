// The SvUpdate Capacitor plugin (android/.../SvUpdatePlugin.kt): the in-app updater's native half. The decisions
// (when to check, what is newer, what to show) are in mobile/live/updater.ts and shared/androidUpdate.ts.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface SvUpdateInfo {
  versionName: string;
  versionCode: number;
  /** A debug build never updates itself (the release APK is a different app). */
  debug: boolean;
  sdk: number;
  /** Android's "Install unknown apps" switch for SexyVal. */
  canInstall: boolean;
}

export interface SvUpdatePlugin {
  info(): Promise<SvUpdateInfo>;
  /** latest-android.json from the latest GitHub release (`status: 404` when it has no Android build), or, in a debug
   *  build only, from a test feed on the PC (`feedUrl`, scripts/android-update-feed.mjs). */
  manifest(o?: { feedUrl?: string }): Promise<{ status: number; body?: string }>;
  /** Downloads and checks the APK (size, SHA-256, package, version, signing key). Rejects with a code. */
  download(o: { url: string; sha256: string; size: number; versionCode: number }): Promise<{ versionCode: number; cached: boolean }>;
  /** Hands the downloaded APK to Android; rejects 'needs_permission' when "Install unknown apps" stays off. */
  install(o: { versionCode: number }): Promise<{ started: boolean }>;
  addListener(event: 'progress', cb: (e: { percent: number }) => void): Promise<PluginListenerHandle>;
  /** confirm: Android's screen is up; installed: done (the app restarts); cancelled; failed. */
  addListener(event: 'install', cb: (e: { status: 'confirm' | 'installed' | 'cancelled' | 'failed'; code?: number }) => void): Promise<PluginListenerHandle>;
}

export const SvUpdate = registerPlugin<SvUpdatePlugin>('SvUpdate', { web: () => import('./svUpdate.web').then((m) => new m.SvUpdateWeb()) });
