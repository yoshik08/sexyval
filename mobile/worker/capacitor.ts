// '@capacitor/core' inside the backend's Web Worker (vite.mobile.config.ts aliases it for the worker build only).
// A worker has no Capacitor bridge, so each plugin is a stand-in that forwards calls and listeners to the UI thread
// (mobile/workerBridge.ts), which calls the real plugin and sends the answer back. Errors keep their `code`
// (RiotNative's 'cancelled', 'too_large'…), so the backend handles them exactly as on the UI thread.
/// <reference lib="webworker" />

export interface PluginListenerHandle {
  remove(): Promise<void>;
}

/** Only for the web implementations' `extends WebPlugin`, which a worker never instantiates. */
export class WebPlugin {
  protected notifyListeners(): void {}
}

export const Capacitor = {
  isNativePlatform: () => true,
  getPlatform: () => 'android',
};

type Waiter = { res: (v: unknown) => void; rej: (e: unknown) => void };
const waiting = new Map<number, Waiter>();
const listeners = new Map<number, (data: unknown) => void>();
let seq = 0;
const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.addEventListener('message', (e: MessageEvent) => {
  const m = e.data as { t?: string; id?: number; lid?: number; ok?: boolean; value?: unknown; error?: { message: string; code?: string }; data?: unknown };
  if (m?.t === 'pres' && m.id != null) {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (!w) return;
    if (m.ok) w.res(m.value);
    else w.rej(Object.assign(new Error(m.error?.message ?? 'Plugin call failed'), m.error?.code ? { code: m.error.code } : {}));
  } else if (m?.t === 'pev' && m.lid != null) {
    listeners.get(m.lid)?.(m.data);
  }
});

function call(name: string, method: string, args: unknown): Promise<unknown> {
  const id = ++seq;
  return new Promise((res, rej) => {
    waiting.set(id, { res, rej });
    scope.postMessage({ t: 'plug', id, name, method, args });
  });
}

async function listen(name: string, event: string, cb: (data: unknown) => void): Promise<PluginListenerHandle> {
  const lid = ++seq;
  listeners.set(lid, cb);
  scope.postMessage({ t: 'listen', lid, name, event });
  return {
    remove: async () => {
      listeners.delete(lid);
      scope.postMessage({ t: 'unlisten', lid });
    },
  };
}

export function registerPlugin<T>(name: string): T {
  return new Proxy(
    {},
    {
      get: (_, method) => {
        if (typeof method !== 'string' || method === 'then') return undefined; // never thenable
        if (method === 'addListener') return (event: string, cb: (data: unknown) => void) => listen(name, event, cb);
        return (args?: unknown) => call(name, method, args);
      },
    },
  ) as T;
}
