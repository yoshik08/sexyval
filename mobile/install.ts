// Runs before any renderer module: the renderer reads window.sexyval when its modules load (renderer/src/lib/api.ts).
import { Capacitor } from '@capacitor/core';
import { createMockBridge } from './mock/bridge';
import { createLiveBridge } from './live/bridge';
import { MEDIA } from './platform/android';
import { setMediaBase } from '../renderer/src/lib/media';

/**
 * Which backend the app talks to:
 *  - the phone app: Riot, through Sign in with Riot (mobile/live/).
 *  - `sv:dev:mock` = "http://10.0.2.2:<port>" (emulator) or "http://127.0.0.1:<port>" (USB phone after
 *    `adb reverse`): the same live code against the PC's mock server (`npm run mock:server`). Debug builds only:
 *    the native side refuses plain HTTP and local hosts in a release build.
 *  - `sv:dev:demo` = "1", or a desktop browser (`npm run mobile:dev`): the canned demo Store (mobile/mock/).
 *  - `sv:dev:ua` = "chrome": Riot's sign-in page gets Chrome's user agent without the WebView marker (S1 fallback).
 * The switches are set from Chrome's remote DevTools; nothing in the UI changes them.
 */
function dev(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

const demo = !Capacitor.isNativePlatform() || dev('sv:dev:demo') === '1';
window.sexyval = demo ? createMockBridge() : createLiveBridge(dev('sv:dev:mock'), dev('sv:dev:ua') === 'chrome' ? 'chrome' : 'default');
setMediaBase(MEDIA);
// Scopes the Android-only CSS (renderer/src/styles.css, "Android shell").
document.documentElement.classList.add('m-shell');
