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

export interface Logger {
  info(...p: unknown[]): void;
  warn(...p: unknown[]): void;
  error(...p: unknown[]): void;
  debug(...p: unknown[]): void;
}

export interface Platform {
  kind: 'desktop' | 'android';
  http: PlatformHttp;
  json: JsonFiles;
  log: Logger;
  /** The URL the UI loads a remote image through (desktop: svasset://img/…, Android: /_sv/img/…). */
  assetUrl(url: string | null | undefined): string | undefined;
}
