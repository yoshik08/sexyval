// Android (WebView) side of the core/ platform port. Prototype stage: JSON lives in localStorage until the Files
// plugin exists, and HTTP is handed in by the caller until the RiotHttp plugin exists (docs/android-port.md B3).
// Media goes through the native shell, which intercepts /_sv/ (android/.../SvMedia.kt) with the desktop's rules.
import type { JsonFiles, Logger, Platform, PlatformHttp } from '../../core/platform';
import { redactString } from '../../shared/redact';

/** URL prefixes the native shell serves: remote art and video, base64url-encoded like desktop's svasset://. */
export const MEDIA = { img: '/_sv/img/', video: '/_sv/video/' } as const;

/** UTF-8 safe base64url (desktop: Buffer's 'base64url'). */
export function b64url(s: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const KEY = (file: string) => `sv:file:${file}`;

/** localStorage can be missing or full (private profile, quota): reads fall back, writes are best effort. */
const json: JsonFiles = {
  async readJson<T>(file: string, fallback: T): Promise<T> {
    try {
      const text = localStorage.getItem(KEY(file));
      return text == null ? fallback : (JSON.parse(text) as T);
    } catch {
      return fallback;
    }
  },
  async writeJson(file, data) {
    try {
      localStorage.setItem(KEY(file), JSON.stringify(data));
    } catch {
      /* quota or storage off: the next refresh writes again */
    }
  },
};

const fmt = (p: unknown[]) => redactString(p.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
const log: Logger = {
  info: (...p) => console.info(fmt(p)),
  warn: (...p) => console.warn(fmt(p)),
  error: (...p) => console.error(fmt(p)),
  debug: (...p) => console.debug(fmt(p)),
};

export function androidPlatform(http: PlatformHttp): Platform {
  return {
    kind: 'android',
    http,
    json,
    log,
    assetUrl: (url) => (url && typeof url === 'string' ? `${MEDIA.img}${b64url(url)}` : undefined),
  };
}
