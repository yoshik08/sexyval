// window.sexyval on the UI thread when the backend runs in its Web Worker (mobile/worker.ts; docs/android-port.md
// B2, 2.2 P0). The same SexyValApi as before, so the renderer doesn't know: calls go to the worker as messages,
// events come back. Capacitor plugins only exist here, so the worker's plugin calls and listeners come here too.
// If the worker can't start (no module workers, a load error), the backend starts on this thread instead
// (mobile/app.ts with the DOM host), exactly as before 2.2.
import type { SexyValApi } from '../shared/types';
import type { AndroidOptions } from './app';
import { RiotNative } from './plugins/riotNative';
import { SvSystem } from './plugins/svSystem';
import { SvSocket } from './plugins/svSocket';
import { SvNotify } from './plugins/svNotify';
import { SvUpdate } from './plugins/svUpdate';
import { SvWidget } from './plugins/svWidget';

type Plugin = Record<string, (args?: unknown) => Promise<unknown>> & { addListener?: (event: string, cb: (d: unknown) => void) => Promise<{ remove(): Promise<void> }> };
// The UI thread's own plugin objects (with their browser stand-ins for `npm run mobile:dev`).
const PLUGINS: Record<string, unknown> = { RiotNative, SvSystem, SvSocket, SvNotify, SvUpdate, SvWidget };

/** How long the worker gets to say it's alive before the backend starts on this thread instead. */
const BOOT_MS = 8000;

export function createWorkerBridge(o: AndroidOptions, inline: () => Promise<SexyValApi>, forceInline = false): SexyValApi {
  const listeners = new Map<string, Set<(v: any) => void>>();
  const subscribed = new Set<string>();
  const dispatch = (event: string, v: unknown) => listeners.get(event)?.forEach((cb) => cb(v));
  const waiting = new Map<number, { res: (v: any) => void; rej: (e: unknown) => void }>();
  const handles = new Map<number, { remove(): Promise<void> }>();
  let seq = 0;
  let fallback: SexyValApi | null = null;

  let worker: Worker | null = null;
  let settle: (mode: 'worker' | 'inline') => void = () => undefined;
  const mode = new Promise<'worker' | 'inline'>((r) => (settle = r));
  const inlineSubs = new Set<string>();
  const subInline = (event: string) => {
    if (!fallback || inlineSubs.has(event)) return;
    inlineSubs.add(event);
    fallback.on(event, (v: unknown) => dispatch(event, v));
  };
  let falling = false;
  const startInline = (why: string) => {
    if (falling) return;
    falling = true;
    console.warn(`SexyVal: backend on the UI thread (${why})`);
    worker?.terminate();
    worker = null;
    for (const [, w] of waiting) w.rej(new Error('The app restarted its backend. Try again.'));
    waiting.clear();
    // Loaded only when needed: the UI thread's bundle doesn't carry the backend otherwise.
    void inline().then((api) => {
      fallback = api;
      for (const event of listeners.keys()) subInline(event);
      settle('inline');
    });
  };

  if (forceInline) startInline('sv:dev:inline');
  else {
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      startInline(`no worker: ${(e as Error).message}`);
    }
  }
  if (worker) {
    const w = worker;
    const timer = setTimeout(() => startInline('the worker did not start'), BOOT_MS);
    w.addEventListener('error', (e) => {
      e.preventDefault();
      if (!booted) startInline(`worker error: ${e.message}`);
      else console.error('SexyVal backend error', e.message);
    });
    let booted = false;
    w.addEventListener('message', (e: MessageEvent) => {
      const m = e.data as { t: string; [k: string]: any };
      switch (m.t) {
        case 'boot':
          booted = true;
          clearTimeout(timer);
          settle('worker');
          break;
        case 'res': {
          const p = waiting.get(m.id);
          waiting.delete(m.id);
          if (!p) break;
          if (m.ok) p.res(m.value);
          else p.rej(Object.assign(new Error(m.error?.message ?? 'Failed'), m.error?.code ? { code: m.error.code } : {}));
          break;
        }
        case 'ev':
          dispatch(m.event, m.value);
          break;
        case 'plug': {
          const p = PLUGINS[m.name] as Plugin | undefined;
          const fn = p?.[m.method];
          if (typeof fn !== 'function') {
            w.postMessage({ t: 'pres', id: m.id, ok: false, error: { message: `${m.name}.${m.method} is not available` } });
            break;
          }
          fn.call(p, m.args).then(
            (value) => w.postMessage({ t: 'pres', id: m.id, ok: true, value }),
            (err: { message?: string; code?: string }) => w.postMessage({ t: 'pres', id: m.id, ok: false, error: { message: String(err?.message ?? err), code: err?.code } }),
          );
          break;
        }
        case 'listen': {
          const p = PLUGINS[m.name] as Plugin | undefined;
          void p
            ?.addListener?.(m.event, (data) => w.postMessage({ t: 'pev', lid: m.lid, data }))
            .then((h) => handles.set(m.lid, h))
            .catch(() => undefined);
          break;
        }
        case 'unlisten':
          void handles.get(m.lid)?.remove();
          handles.delete(m.lid);
          break;
        case 'host':
          if (m.what === 'reload') location.reload();
          else if (m.what === 'clipboard') void navigator.clipboard.writeText(String(m.text ?? '')).catch(() => undefined);
          break;
      }
    });
    // Queued until the worker's script has loaded; it must be the first thing it reads.
    w.postMessage({ t: 'init', o, visible: document.visibilityState === 'visible' });
    document.addEventListener('visibilitychange', () => worker?.postMessage({ t: 'vis', visible: document.visibilityState === 'visible' }));
    addEventListener('online', () => worker?.postMessage({ t: 'online' }));
  }

  const call = async (fn: string, ...args: unknown[]): Promise<any> => {
    if ((await mode) === 'inline' || !worker) return (fallback as unknown as Record<string, (...a: unknown[]) => unknown>)[fn](...args);
    const id = ++seq;
    const w = worker;
    return new Promise((res, rej) => {
      waiting.set(id, { res, rej });
      w.postMessage({ t: 'call', id, fn, args });
    });
  };

  const on = <T>(event: string, cb: (v: T) => void) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(cb);
    if (!subscribed.has(event)) {
      subscribed.add(event);
      void mode.then((m) => {
        if (m === 'worker') worker?.postMessage({ t: 'sub', event });
        else subInline(event);
      });
    }
    return () => void set.delete(cb);
  };

  return {
    getState: () => call('getState'),
    onState: (cb) => on('state', cb),
    onToast: (cb) => on('toast', cb),
    onNav: (cb) => on('nav', cb),
    getShop: () => call('getShop'),
    refreshShop: () => call('refreshShop'),
    onShop: (cb) => on('shop', cb),
    getSettings: () => call('getSettings'),
    setSettings: (patch) => call('setSettings', patch),
    getDebug: () => call('getDebug'),
    isMock: () => call('isMock'),
    mockSetPhase: (p) => call('mockSetPhase', p),
    rpc: (method, ...args) => call('rpc', method, ...args),
    on,
  };
}
