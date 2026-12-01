// The port between the portable app (core/) and the platform it runs on (docs/android-port.md B2).
// Only what the services moved so far need; it grows one service at a time. Nothing here may import
// electron, node:* or undici (lint-enforced): desktop implements it in main/platform/desktop.ts, Android
// in mobile/ (a mock adapter until the native plugins exist).

export interface HttpResult {
  status: number;
  headers: { get(name: string): string | null };
  text: string;
  json: any;
  url: string;
}

export interface HttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  /**
   * A network route chosen by the shell, passed through untouched (desktop: the undici dispatcher of Smart Store
   * Sync, main/riot/netRoute.ts). Omitted: direct.
   */
  via?: unknown;
}

/** Runs a request sequence on a network route (desktop: NetRouter, direct first then the proxy when blocked). */
export interface NetRoute {
  run<T>(fn: (via?: unknown) => Promise<T>): Promise<T>;
  /** Which route the last request took (Settings › Network shows it per account). */
  readonly status: { lastRoute?: 'direct' | 'proxy' };
}

export interface BinaryResult {
  status: number;
  type: string;
  data: Uint8Array;
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly path: string,
    public readonly body: string,
  ) {
    super(`HTTP ${status} on ${path}`);
  }
}

export interface PlatformHttp {
  request(url: string, opts?: HttpOptions): Promise<HttpResult>;
  /** Images and other bytes (lineup art, video probes). */
  binary(url: string, opts?: { timeoutMs?: number }): Promise<BinaryResult>;
}

/**
 * JSON files under the app's data folder. `file` is whatever the caller was handed (desktop: an absolute
 * path; Android: a name relative to the data root). Reads never throw: a missing or unreadable file gives
 * `fallback`. Writes are atomic and queued per file.
 */
export interface JsonFiles {
  readJson<T>(file: string, fallback: T): Promise<T>;
  writeJson(file: string, data: unknown): Promise<void>;
}

/** Tells "missing" apart from "there but unreadable" (locked, half-written, corrupt): callers that must never replace real data with a default use it. */
export type StrictRead<T> = { state: 'ok'; data: T } | { state: 'missing' } | { state: 'unreadable'; error: string };

/** Everything the app keeps on disk, beyond plain JSON reads and writes. */
export interface DataFiles extends JsonFiles {
  readJsonStrict<T>(file: string, tries?: number): Promise<StrictRead<T>>;
  /** Keeps the previous version as `<file>.bak` before writing (one generation). */
  writeJsonWithBackup(file: string, data: unknown): Promise<void>;
  /** Told about every successful writeJson (the vault marks itself dirty for the files it covers). */
  writeListeners: Set<(file: string) => void>;
  /** A path under the app's data folder (desktop: absolute; Android: relative to the app's store). */
  dataDir(...parts: string[]): string;
  join(...parts: string[]): string;
  dirname(file: string): string;
  basename(file: string): string;
  /** Rejects with an error whose `code` is 'ENOENT' when the file is missing. */
  readText(file: string): Promise<string>;
  /** Atomic (temp + rename), creates the folder. */
  writeText(file: string, text: string): Promise<void>;
  readBytes(file: string): Promise<Uint8Array>;
  writeBytes(file: string, data: Uint8Array): Promise<void>;
  /** File names in a folder; [] when it doesn't exist. */
  list(dir: string): Promise<string[]>;
  stat(file: string): Promise<{ size: number; mtimeMs: number } | null>;
  remove(file: string): Promise<void>;
  /** Removes a folder and everything in it. */
  removeDir(dir: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  mkdir(dir: string): Promise<void>;
}

export interface Logger {
  info(...p: unknown[]): void;
  warn(...p: unknown[]): void;
  error(...p: unknown[]): void;
  debug(...p: unknown[]): void;
  /** The last lines (already redacted), for Settings › Debug. */
  tail?(n?: number): string[];
}

export interface Platform {
  kind: 'desktop' | 'android';
  http: PlatformHttp;
  json: JsonFiles;
  log: Logger;
  /** The URL the UI loads a remote image through (desktop: svasset://img/…, Android: /_sv/img/…). */
  assetUrl(url: string | null | undefined): string | undefined;
}

/** The whole port, installed once per process by the shell (core/io.ts). */
export interface AppPlatform extends Platform {
  files: DataFiles;
  json: DataFiles;
  /** Replaces process.env: SEXYVAL_* switches (desktop: the environment; Android: debug switches). */
  config(name: string): string | undefined;
  /** The app's own version (desktop: package.json via Electron; Android: the APK's versionName). */
  appVersion: string;
}
