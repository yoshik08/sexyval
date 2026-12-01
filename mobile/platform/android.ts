// Android (WebView) side of the core/ platform port (docs/android-port.md B2, B3). JSON lives in IndexedDB (the
// catalog alone is several MB, past localStorage's quota); Riot requests go through the RiotNative plugin (Riot
// sends no CORS headers), valorant-api.com is fetched directly (it allows any origin). Media goes through the
// native shell, which intercepts /_sv/ (android/.../SvMedia.kt) with the desktop's rules.
import type { HttpOptions, HttpResult, JsonFiles, Logger, Platform, PlatformHttp } from '../../core/platform';
import { redactString } from '../../shared/redact';
import { RiotNative } from '../plugins/riotNative';

/** URL prefixes the native shell serves: remote art and video, base64url-encoded like desktop's svasset://. */
export const MEDIA = { img: '/_sv/img/', video: '/_sv/video/' } as const;

/** UTF-8 safe base64url (desktop: Buffer's 'base64url'). */
export function b64url(s: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let db: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('sexyval', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    db = null;
    throw e;
  });
  return db;
}

/** Stored as JSON text, so a value reads back exactly as a desktop JSON file would (no Dates, no undefined). */
const json: JsonFiles = {
  async readJson<T>(file: string, fallback: T): Promise<T> {
    try {
      const d = await open();
      const text = await new Promise<unknown>((resolve, reject) => {
        const req = d.transaction('files').objectStore('files').get(file);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return typeof text === 'string' ? (JSON.parse(text) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  async writeJson(file, data) {
    try {
      const d = await open();
      await new Promise<void>((resolve, reject) => {
        const tx = d.transaction('files', 'readwrite');
        tx.objectStore('files').put(JSON.stringify(data), file);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      /* storage off or full: the next refresh writes again */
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

function parse(text: string): any {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function encode(opts?: HttpOptions): { body?: string; headers: Record<string, string> } {
  const headers = { ...(opts?.headers ?? {}) };
  if (opts?.body === undefined) return { headers };
  if (typeof opts.body === 'string') return { body: opts.body, headers };
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  return { body: JSON.stringify(opts.body), headers };
}

/** The platform HTTP port: valorant-api.com straight from the WebView, everything else through the plugin. */
export const nativeHttp: PlatformHttp = {
  async request(url, opts): Promise<HttpResult> {
    const { body, headers } = encode(opts);
    if (/^https:\/\/([a-z0-9-]+\.)?valorant-api\.com\//i.test(url)) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), opts?.timeoutMs ?? 20_000);
      try {
        const r = await fetch(url, { method: opts?.method ?? 'GET', headers, body, signal: ctl.signal });
        const text = await r.text();
        return { status: r.status, headers: { get: (n) => r.headers.get(n) }, text, json: parse(text), url: r.url || url };
      } finally {
        clearTimeout(t);
      }
    }
    const r = await RiotNative.http({ url, method: opts?.method ?? 'GET', headers, body, timeoutMs: opts?.timeoutMs });
    return { status: r.status, headers: { get: (n) => r.headers[n.toLowerCase()] ?? null }, text: r.body, json: parse(r.body), url: r.url || url };
  },
};

export function androidPlatform(http: PlatformHttp = nativeHttp): Platform {
  return {
    kind: 'android',
    http,
    json,
    log,
    assetUrl: (url) => (url && typeof url === 'string' ? `${MEDIA.img}${b64url(url)}` : undefined),
  };
}
