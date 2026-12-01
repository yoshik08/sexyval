// In-memory core/ platform for tests (docs/android-port.md B9): no Electron, no disk, no network.
import type { HttpOptions, HttpResult, Platform } from '../../core/platform';

export interface MemoryPlatform extends Platform {
  files: Map<string, string>;
  /** Every HTTP request made, as "METHOD url". */
  requests: string[];
  /** The same requests with their options (headers, body), for checking what was sent. */
  calls: { url: string; opts?: HttpOptions }[];
  logs: string[];
}

export function result(status: number, json: unknown, url = 'memory://'): HttpResult {
  const text = json === undefined ? '' : JSON.stringify(json);
  return { status, headers: { get: () => null }, text, json: json ?? null, url };
}

/** `routes` answers a request by URL; anything unrouted is a 404. */
export function memoryPlatform(routes: Record<string, (opts?: HttpOptions) => HttpResult | Promise<HttpResult>> = {}): MemoryPlatform {
  const files = new Map<string, string>();
  const requests: string[] = [];
  const calls: { url: string; opts?: HttpOptions }[] = [];
  const logs: string[] = [];
  const line = (level: string) => (...p: unknown[]) => void logs.push(`${level} ${p.map(String).join(' ')}`);
  return {
    kind: 'android',
    files,
    requests,
    calls,
    logs,
    http: {
      async request(url, opts) {
        requests.push(`${opts?.method ?? 'GET'} ${url}`);
        calls.push({ url, opts });
        const route = routes[url];
        return route ? route(opts) : result(404, undefined, url);
      },
      async binary(url) {
        requests.push(`GET ${url}`);
        return { status: 404, type: 'text/plain', data: new Uint8Array() };
      },
    },
    json: {
      async readJson<T>(file: string, fallback: T): Promise<T> {
        const text = files.get(file);
        if (text === undefined) return fallback;
        try {
          return JSON.parse(text) as T;
        } catch {
          return fallback;
        }
      },
      async writeJson(file, data) {
        files.set(file, JSON.stringify(data));
      },
    },
    log: { info: line('INFO'), warn: line('WARN'), error: line('ERR'), debug: line('DBG') },
    assetUrl: (url) => (url ? `/_sv/img/${btoa(url).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}` : undefined),
  };
}
