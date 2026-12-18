// RiotNative in a desktop browser (B14: every plugin has a web/mock version so Playwright covers it). Only the PC's
// mock server is reachable, through the Vite dev proxy at /mock (vite.mobile.config.ts); Riot itself needs the app.
import { WebPlugin } from '@capacitor/core';
import type { NativeHttpRequest, NativeHttpResponse, RiotNativePlugin } from './riotNative';

const LOCAL = /^https?:\/\/(?:127\.0\.0\.1|localhost|10\.0\.2\.2):\d+/;

export class RiotNativeWeb extends WebPlugin implements RiotNativePlugin {
  private local(url: string): string {
    if (!LOCAL.test(url)) throw this.unavailable('Riot needs the Android app; the browser build only reaches the mock server');
    return url.replace(LOCAL, '/mock');
  }

  async signIn(o: { url: string }): Promise<{ redirect: string; cookies: number }> {
    const r = await fetch(this.local(o.url));
    const redirect = r.headers.get('x-sv-location');
    if (!redirect) throw Object.assign(new Error('The mock sign-in did not redirect'), { code: 'error' });
    return { redirect, cookies: 0 };
  }

  async http(o: NativeHttpRequest): Promise<NativeHttpResponse> {
    const r = await fetch(this.local(o.url), { method: o.method ?? 'GET', headers: o.headers, body: o.body }).catch((e) => {
      throw Object.assign(new Error(String(e)), { code: 'network' });
    });
    const headers: Record<string, string> = {};
    r.headers.forEach((v, k) => (headers[k] = v));
    if (headers['x-sv-location']) headers.location = headers['x-sv-location'];
    const status = Number(headers['x-sv-status']) || r.status;
    if (o.as === 'base64') {
      const b = new Uint8Array(await r.arrayBuffer());
      let bin = '';
      for (const x of b) bin += String.fromCharCode(x);
      return { status, url: o.url, headers, body: btoa(bin), sentCookies: 0 };
    }
    return { status, url: o.url, headers, body: await r.text(), sentCookies: 0 };
  }

  async finishSignIn(): Promise<void> {}

  async forget(): Promise<void> {}

  async ssoCookies(): Promise<{ cookies: { name: string; value: string }[] }> {
    return { cookies: [] };
  }
}
