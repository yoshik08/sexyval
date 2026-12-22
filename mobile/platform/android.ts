// Android (WebView) side of the core/ platform port (docs/android-port.md B2, B3). Files live in IndexedDB, one
// record per path, which a Web Worker can use too and whose transactions are atomic (the desktop's temp + rename).
// Riot and the other allowed hosts go through the RiotNative plugin (no CORS there); valorant-api.com is fetched
// directly (it allows any origin). Media goes through the native shell, which intercepts /_sv/ (SvMedia.kt).
import type { AppPlatform, DataFiles, HttpOptions, HttpResult, Logger, PlatformHttp, StrictRead } from '../../core/platform';
import { cacheGroup, evict, type StoredFile } from '../../shared/cacheStorage';
import { fromBase64 } from '../../core/io';
import { logLines, makeLog } from './logBuffer';
import { RiotNative } from '../plugins/riotNative';

export { logLines };

/** URL prefixes the native shell serves: remote art and video, base64url-encoded like desktop's svasset://. */
export const MEDIA = { img: '/_sv/img/', video: '/_sv/video/' } as const;

/** UTF-8 safe base64url (desktop: Buffer's 'base64url'). */
export function b64url(s: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---- files: IndexedDB, one record per path ----
// Values are { t: mtime, d: string | Uint8Array }. Plain strings are JSON written by the first Android builds.

type Rec = { t: number; d: string | Uint8Array } | string;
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
function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  return (await open()).transaction('files', mode).objectStore('files');
}
function done(s: IDBObjectStore): Promise<void> {
  return new Promise((resolve, reject) => {
    s.transaction.oncomplete = () => resolve();
    s.transaction.onerror = () => reject(s.transaction.error);
    s.transaction.onabort = () => reject(s.transaction.error);
  });
}
const missing = (file: string) => Object.assign(new Error(`${file} not found`), { code: 'ENOENT' });
async function get(file: string): Promise<{ t: number; d: string | Uint8Array }> {
  const r = (await req((await store('readonly')).get(norm(file)))) as Rec | undefined;
  if (r == null) throw missing(file);
  touchFile(norm(file));
  return typeof r === 'string' ? { t: 0, d: r } : r;
}
async function put(file: string, d: string | Uint8Array): Promise<void> {
  const s = await store('readwrite');
  const path = norm(file);
  const t = Date.now();
  s.put({ t, d } satisfies Rec, path);
  const group = cacheGroup(path);
  if (group) {
    const bytes = typeof d === 'string' ? new TextEncoder().encode(d).length : d.byteLength;
    s.put({ bytes, t, used: t }, META + path);
  }
  await done(s);
  if (group) {
    touched.set(path, t);
    if (!trimTimer) trimTimer = setTimeout(() => {
      trimTimer = null;
      void manageFiles().catch(() => undefined);
    }, 4000);
  }
}

const META = 'cache-meta/';
const touched = new Map<string, number>();
let trimTimer: ReturnType<typeof setTimeout> | null = null;
let dataMb = 128;
export function touchFile(path: string) {
  if (cacheGroup(path)) {
    touched.set(path, Date.now());
    if (touched.size > 8192) touched.delete(touched.keys().next().value!);
  }
}

// One transaction for inventory and eviction. Read only managed records, never the vault or login store.
export async function manageFiles(clear?: string, limit?: number) {
  if (limit) dataMb = limit;
  const s = await store('readwrite');
  const keys = await req(s.getAllKeys()) as string[];
  const paths = new Set(keys.filter(p => cacheGroup(p)));
  for (const k of keys) if (k.startsWith(META) && !paths.has(k.slice(META.length))) s.delete(k);
  const entries: (StoredFile & { t: number })[] = [];
  let synced = 0;
  await Promise.all([...paths].map(async path => {
    // Only legacy files need to be read in full. Update access times at most once per hour.
    const meta = await req(s.get(META + path));
    let { bytes, t, used } = meta ?? {};
    if (!Number.isSafeInteger(bytes) || bytes < 0 || !Number.isFinite(used) || !Number.isFinite(t)) {
      const raw = await req(s.get(path)) as Rec;
      const r = typeof raw === 'string' ? { d: raw, t: 0 } : raw;
      bytes = typeof r?.d === 'string' ? new TextEncoder().encode(r.d).length : r?.d?.byteLength || 0;
      t = used = r?.t || 0;
      s.put({ bytes, t, used }, META + path);
    }
    const access = touched.get(path) ?? used;
    if (access - used >= 3600_000) s.put({ bytes, t, used: access }, META + path);
    entries.push({ path, bytes, t, group: cacheGroup(path)!, used: access });
  }));
  const drop = new Set(evict(entries, dataMb * 1024 * 1024, clear));
  const groups: Record<string, number> = {};
  for (const e of entries) {
    if (drop.has(e.path)) {
      s.delete(e.path);
      s.delete(META + e.path);
      touched.delete(e.path);
    } else {
      groups[e.group] = (groups[e.group] ?? 0) + e.bytes;
      if (e.path.startsWith('views/')) synced = Math.max(synced, e.t);
    }
  }
  await done(s);
  return { groups, synced: clear === 'all' ? 0 : synced };
}
const range = (dir: string) => {
  const p = `${norm(dir)}/`;
  return IDBKeyRange.bound(p, `${p}￿`);
};

/** Paths are relative to the app's store: "a/b/c.json", no leading slash, no "." or "..". */
function norm(p: string): string {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

const writeListeners = new Set<(file: string) => void>();
const text = (d: string | Uint8Array) => (typeof d === 'string' ? d : new TextDecoder().decode(d));

const files: DataFiles = {
  async readJson<T>(file: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(text((await get(file)).d)) as T;
    } catch {
      return fallback;
    }
  },
  async writeJson(file, data) {
    await put(file, JSON.stringify(data));
    for (const l of writeListeners) l(file);
  },
  async readJsonStrict<T>(file: string): Promise<StrictRead<T>> {
    let raw: string;
    try {
      raw = text((await get(file)).d);
    } catch (e) {
      return (e as { code?: string }).code === 'ENOENT' ? { state: 'missing' } : { state: 'unreadable', error: (e as Error).message };
    }
    try {
      return { state: 'ok', data: JSON.parse(raw) as T };
    } catch (e) {
      return { state: 'unreadable', error: (e as Error).message };
    }
  },
  async writeJsonWithBackup(file, data) {
    await files.copy(file, `${file}.bak`).catch(() => undefined);
    await files.writeJson(file, data);
  },
  writeListeners,
  dataDir: (...p) => norm(p.join('/')),
  join: (...p) => norm(p.join('/')),
  dirname: (f) => norm(f).split('/').slice(0, -1).join('/'),
  basename: (f) => norm(f).split('/').pop() ?? '',
  readText: async (f) => text((await get(f)).d),
  writeText: (f, t) => put(f, t),
  async readBytes(f) {
    const d = (await get(f)).d;
    return typeof d === 'string' ? new TextEncoder().encode(d) : d;
  },
  writeBytes: (f, b) => put(f, b),
  async list(dir) {
    const keys = (await req((await store('readonly')).getAllKeys(range(dir)))) as string[];
    const prefix = `${norm(dir)}/`.length;
    return [...new Set(keys.map((k) => k.slice(prefix).split('/')[0]))];
  },
  async stat(f) {
    try {
      const r = await get(f);
      return { size: typeof r.d === 'string' ? r.d.length : r.d.byteLength, mtimeMs: r.t };
    } catch {
      return null;
    }
  },
  async remove(f) {
    const s = await store('readwrite');
    s.delete(norm(f));
    if (cacheGroup(norm(f))) s.delete(META + norm(f));
    await done(s);
  },
  async removeDir(dir) {
    const s = await store('readwrite');
    s.delete(range(dir));
    if (cacheGroup(norm(dir))) s.delete(range(META + norm(dir)));
    s.delete(norm(dir));
    await done(s);
  },
  async rename(a, b) {
    const s = await store('readwrite');
    const r = (await req(s.get(norm(a)))) as Rec | undefined;
    if (r == null) throw missing(a);
    s.put(r, norm(b));
    s.delete(norm(a));
    await done(s);
  },
  async copy(a, b) {
    const r = await get(a);
    await put(b, r.d);
  },
  mkdir: async () => undefined,
};

// ---- log ----
const log: Logger = makeLog();

// ---- http ----
function parse(t: string): any {
  if (!t) return null;
  try {
    return JSON.parse(t);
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
const direct = (url: string) => /^https:\/\/([a-z0-9-]+\.)?valorant-api\.com\//i.test(url);
async function viaFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** The platform HTTP port: valorant-api.com straight from the WebView, everything else through the plugin. */
export const nativeHttp: PlatformHttp = {
  async request(url, opts): Promise<HttpResult> {
    const { body, headers } = encode(opts);
    if (direct(url)) {
      const r = await viaFetch(url, { method: opts?.method ?? 'GET', headers, body }, opts?.timeoutMs ?? 20_000);
      const t = await r.text();
      return { status: r.status, headers: { get: (n) => r.headers.get(n) }, text: t, json: parse(t), url: r.url || url };
    }
    const r = await RiotNative.http({ url, method: opts?.method ?? 'GET', headers, body, timeoutMs: opts?.timeoutMs });
    return { status: r.status, headers: { get: (n) => r.headers[n.toLowerCase()] ?? null }, text: r.body, json: parse(r.body), url: r.url || url };
  },
  async binary(url, opts) {
    if (direct(url)) {
      const r = await viaFetch(url, {}, opts?.timeoutMs ?? 20_000);
      return { status: r.status, type: r.headers.get('content-type') ?? 'application/octet-stream', data: new Uint8Array(await r.arrayBuffer()) };
    }
    const r = await RiotNative.http({ url, as: 'base64', timeoutMs: opts?.timeoutMs });
    return { status: r.status, type: r.headers['content-type'] ?? 'application/octet-stream', data: fromBase64(r.body) };
  },
};

/** The full port for the Android app (core/io.ts installPlatform). `config` carries the debug switches. */
export function androidPlatform(http: PlatformHttp = nativeHttp, config: (name: string) => string | undefined = () => undefined, appVersion = '0.1.0'): AppPlatform {
  return {
    kind: 'android',
    http,
    json: files,
    files,
    log,
    assetUrl: (url) => (url && typeof url === 'string' ? `${MEDIA.img}${b64url(url)}` : undefined),
    config,
    appVersion,
  };
}
