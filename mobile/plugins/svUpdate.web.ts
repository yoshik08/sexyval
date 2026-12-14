// SvUpdate in a desktop browser (docs/android-port.md B14): no APKs here. `localStorage['sv:dev:update'] = '1'`
// pretends a newer version is out, so the browser harness can show every updater state; otherwise up to date.
import { WebPlugin } from '@capacitor/core';
import type { SvUpdateInfo, SvUpdatePlugin } from './svUpdate';
import { androidVersionCode } from '../../shared/androidUpdate';

// Replaced at build time by vite.mobile.config.ts (mobile/env.d.ts declares it for the app; this file is also
// type-checked with the node tests, which don't load env.d.ts).
declare const __APP_VERSION__: string;

const fakeNewer = () => {
  try {
    return (globalThis as { localStorage?: { getItem(k: string): string | null } }).localStorage?.getItem('sv:dev:update') === '1';
  } catch {
    return false;
  }
};

export class SvUpdateWeb extends WebPlugin implements SvUpdatePlugin {
  async info(): Promise<SvUpdateInfo> {
    return { versionName: __APP_VERSION__, versionCode: androidVersionCode(__APP_VERSION__) ?? 0, debug: false, sdk: 36, canInstall: true };
  }

  async manifest(): Promise<{ status: number; body?: string }> {
    if (!fakeNewer()) return { status: 404 };
    const code = (androidVersionCode(__APP_VERSION__) ?? 0) + 1;
    const version = `${Math.floor(code / 10000)}.${Math.floor(code / 100) % 100}.${code % 100}`;
    const body = { version, versionCode: code, minSdk: 26, url: `https://github.com/yoshik08/sexyval/releases/download/v0.0.0/SexyVal-Android.apk`, size: 5_000_000, sha256: '0'.repeat(64), tag: 'v0.0.0' };
    return { status: 200, body: JSON.stringify(body) };
  }

  async download(o: { versionCode: number }): Promise<{ versionCode: number; cached: boolean }> {
    for (let p = 0; p <= 100; p += 20) {
      this.notifyListeners('progress', { percent: p });
      await new Promise((r) => setTimeout(r, 150));
    }
    return { versionCode: o.versionCode, cached: false };
  }

  async install(): Promise<{ started: boolean }> {
    this.notifyListeners('install', { status: 'confirm' });
    return { started: true };
  }
}
