// The platform a process runs on, installed once by its shell (desktop: main/platform/desktop.ts; Android:
// mobile/platform/android.ts), and the I/O helpers the portable services use. They keep the names main/ always
// used (log, dataDir, readJson, writeJson, httpRequest…), so moving a service to core/ changes its imports, not
// its code. Process-wide on purpose: on desktop these were module singletons already (main/log.ts, paths.ts).
import type { AppPlatform, BinaryResult, DataFiles, HttpOptions, HttpResult, Logger, StrictRead } from './platform';

let installed: AppPlatform | null = null;

export function installPlatform(p: AppPlatform): void {
  installed = p;
}

export function hasPlatform(): boolean {
  return installed != null;
}

export function platform(): AppPlatform {
  if (!installed) throw new Error('No platform installed (call installPlatform first)');
  return installed;
}

export const log: Logger & { tail(n?: number): string[] } = {
  info: (...p) => platform().log.info(...p),
  warn: (...p) => platform().log.warn(...p),
  error: (...p) => platform().log.error(...p),
  debug: (...p) => platform().log.debug(...p),
  tail: (n?: number) => platform().log.tail?.(n) ?? [],
};

/** The URL the UI loads a remote image through (desktop: svasset://img/…, Android: /_sv/img/…). */
export const assetUrl = (url: string | null | undefined): string | undefined => platform().assetUrl(url);

/** The data files port (paths, JSON, text, bytes). */
export const files: DataFiles = new Proxy({} as DataFiles, { get: (_t, k) => (platform().files as any)[k] });

export const dataDir = (...p: string[]): string => platform().files.dataDir(...p);
export const readJson = <T>(file: string, fallback: T): Promise<T> => platform().files.readJson(file, fallback);
export const readJsonStrict = <T>(file: string, tries?: number): Promise<StrictRead<T>> => platform().files.readJsonStrict<T>(file, tries);
export const writeJson = (file: string, data: unknown): Promise<void> => platform().files.writeJson(file, data);
export const writeJsonWithBackup = (file: string, data: unknown): Promise<void> => platform().files.writeJsonWithBackup(file, data);
export const httpRequest = (url: string, opts?: HttpOptions): Promise<HttpResult> => platform().http.request(url, opts);
export const httpBinary = (url: string, opts?: { timeoutMs?: number }): Promise<BinaryResult> => platform().http.binary(url, opts);
export const config = (name: string): string | undefined => platform().config(name);

/** True when a files call failed because the file isn't there. */
export const isMissing = (e: unknown): boolean => (e as { code?: unknown })?.code === 'ENOENT';

// ---- Web-standard replacements for Buffer and node:crypto (both shells have these globals) ----

export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}
export function fromUtf8(b: Uint8Array): string {
  return new TextDecoder().decode(b);
}
export function toBase64(b: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function fromBase64(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const toBase64Url = (b: Uint8Array): string => toBase64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const textToBase64Url = (s: string): string => toBase64Url(utf8(s));

export function randomHex(bytes: number): string {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(bytes)), (x) => x.toString(16).padStart(2, '0')).join('');
}
export const randomUUID = (): string => globalThis.crypto.randomUUID();

async function digestHex(alg: 'SHA-1' | 'SHA-256', data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? utf8(data) : data;
  const d = await globalThis.crypto.subtle.digest(alg, bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}
export const sha256Hex = (d: Uint8Array | string) => digestHex('SHA-256', d);
export const sha1Hex = (d: Uint8Array | string) => digestHex('SHA-1', d);

/** gzip through the standard CompressionStream (Node 18+, every current WebView). */
async function pipe(data: Uint8Array, stream: { readable: ReadableStream<Uint8Array>; writable: WritableStream<any> }, max = Infinity): Promise<Uint8Array> {
  const w = stream.writable.getWriter();
  void w.write(data).then(() => w.close()).catch(() => undefined);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const r = stream.readable.getReader();
  for (;;) {
    const { value, done } = await r.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await r.cancel().catch(() => undefined);
      throw new Error('too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
export const gzip = (data: Uint8Array): Promise<Uint8Array> => pipe(data, new CompressionStream('gzip'));
export const gunzip = (data: Uint8Array, maxBytes = 512 * 1024 * 1024): Promise<Uint8Array> => pipe(data, new DecompressionStream('gzip'), maxBytes);

/** setInterval/setTimeout that never keep a desktop process alive (Node's unref; a no-op in the WebView). */
export function unref<T>(t: T): T {
  (t as { unref?: () => void })?.unref?.();
  return t;
}

// ---- HTTP helpers shared by every service (desktop: main/riot/http.ts re-exports them) ----
export { HttpError, type HttpResult, type HttpOptions } from './platform';

/** Path only (no host/query) for logs and errors. */
export function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '?';
  }
}

/** The connection was refused or dropped (a closed local Riot Client, a reset socket). */
export function isConnRefused(e: unknown): boolean {
  const err = e as any;
  const code = err?.cause?.code ?? err?.code;
  return code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'UND_ERR_SOCKET';
}

/** The vault's "a covered file changed" hook (desktop: main/paths.ts writeListeners). */
export const writeListeners = {
  add: (fn: (file: string) => void) => void platform().files.writeListeners.add(fn),
  delete: (fn: (file: string) => void) => void platform().files.writeListeners.delete(fn),
};
