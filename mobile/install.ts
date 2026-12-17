// Runs before any renderer module: the renderer reads window.sexyval when its modules load (renderer/src/lib/api.ts).
import { Capacitor } from '@capacitor/core';
import { createMockBridge } from './mock/bridge';
import type { AndroidOptions } from './app';
import { createWorkerBridge } from './workerBridge';
import { MEDIA } from './platform/android';
import { setMediaBase } from '../renderer/src/lib/media';

/**
 * Which backend the app talks to:
 *  - the phone app: Riot, through Sign in with Riot and the shared app (mobile/app.ts, core/app.ts).
 *  - `sv:dev:mock` = "http://10.0.2.2:<port>" (emulator) or "http://127.0.0.1:<port>" (USB phone after
 *    `adb reverse`): the same live code against the PC's mock server (`npm run mock:server`). Debug builds only:
 *    the native side refuses plain HTTP and local hosts in a release build.
 *  - `sv:dev:demo` = "1", or a desktop browser (`npm run mobile:dev`): the canned demo Store (mobile/mock/).
 *  - `sv:dev:ua` = "chrome": Riot's sign-in page gets Chrome's user agent without the WebView marker (S1 fallback).
 *  - `sv:dev:inline` = "1": the backend on the UI thread instead of its Web Worker (comparisons, debugging).
 *  - `sv:dev:updateFeed` = "http://10.0.2.2:<port>/latest-android.json": the updater reads a feed on the PC
 *    (scripts/android-update-feed.mjs) instead of GitHub, so a debug build can update itself (CI does this).
 * The switches are set from Chrome's remote DevTools; nothing in the UI changes them. A release APK ignores them all
 * (Capacitor sets DEBUG from the APK's debuggable flag), so it only ever talks to Riot.
 */
const devBuild = !Capacitor.isNativePlatform() || (window as { Capacitor?: { DEBUG?: boolean } }).Capacitor?.DEBUG === true;
function dev(key: string): string | null {
  if (!devBuild) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// A desktop browser runs the full app only against the mock server (`?mock=http://127.0.0.1:5199`); else the demo.
const urlMock = devBuild ? new URLSearchParams(location.search).get('mock') : null;
const mockServer = urlMock ?? dev('sv:dev:mock');
const demo = dev('sv:dev:demo') === '1' || (!Capacitor.isNativePlatform() && !mockServer);
const options: AndroidOptions = { mockServer, signInUa: dev('sv:dev:ua') === 'chrome' ? 'chrome' : 'default', appVersion: __APP_VERSION__, debugBuild: dev('sv:dev:core') === '1', updateFeed: dev('sv:dev:updateFeed') };
// The backend runs in its own Web Worker (2.2); `sv:dev:inline` = "1" (debug builds) keeps it on the UI thread, as
// does a WebView without module workers (mobile/workerBridge.ts falls back by itself).
const inline = dev('sv:dev:inline') === '1' || typeof Worker === 'undefined';
window.sexyval = demo ? createMockBridge() : createWorkerBridge(options, () => import('./app').then((m) => m.createAndroidBridge(options)), inline);
setMediaBase(MEDIA);
// Scopes the Android-only CSS (renderer/src/styles.css, "Android shell").
document.documentElement.classList.add('m-shell');
