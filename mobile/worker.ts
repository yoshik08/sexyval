// The Android backend's own thread (docs/android-port.md B2, 2.2 P0): every service, the Riot session, the game loop,
// MMR/Squad maths, JSON parsing and IndexedDB run here, so none of it can drop a frame. The UI thread
// (mobile/workerBridge.ts) forwards window.sexyval calls here and plugin calls back; '@capacitor/core' is
// mobile/worker/capacitor.ts in this bundle.
/// <reference lib="webworker" />
import type { SexyValApi } from '../shared/types';
import { createAndroidBridge, type AndroidOptions } from './app';
import type { Host } from './host';

const scope = self as unknown as DedicatedWorkerGlobalScope;
let api: SexyValApi | null = null;
let visible = true;
const watchers: ((v: boolean) => void)[] = [];
const onlineWatchers: (() => void)[] = [];
const host: Host = {
  visible: () => visible,
  onVisibility: (cb) => void watchers.push(cb),
  onOnline: (cb) => void onlineWatchers.push(cb),
  reload: () => scope.postMessage({ t: 'host', what: 'reload' }),
  clipboard: (text) => scope.postMessage({ t: 'host', what: 'clipboard', text }),
};

const post = (m: unknown) => {
  try {
    scope.postMessage(m);
  } catch (e) {
    // Something that can't cross threads (it never should: answers are plain data).
    const r = m as { t?: string; id?: number };
    if (r.t === 'res') scope.postMessage({ t: 'res', id: r.id, ok: false, error: { message: `Answer could not be sent: ${(e as Error).message}` } });
  }
};

scope.addEventListener('message', (e: MessageEvent) => {
  const m = e.data as { t: string; [k: string]: any };
  switch (m.t) {
    case 'init':
      visible = !!m.visible;
      api = createAndroidBridge(m.o as AndroidOptions, host);
      break;
    case 'online':
      onlineWatchers.forEach((cb) => cb());
      break;
    case 'vis':
      visible = !!m.visible;
      watchers.forEach((cb) => cb(visible));
      break;
    case 'sub':
      api?.on(m.event, (value: unknown) => post({ t: 'ev', event: m.event, value }));
      break;
    case 'call': {
      const fn = (api as unknown as Record<string, (...a: unknown[]) => unknown> | null)?.[m.fn];
      if (!fn || m.fn.startsWith('on')) {
        post({ t: 'res', id: m.id, ok: false, error: { message: `${m.fn} is not on Android` } });
        break;
      }
      Promise.resolve()
        .then(() => fn(...(m.args as unknown[])))
        .then(
          (value) => post({ t: 'res', id: m.id, ok: true, value }),
          (err: { message?: string; code?: string }) => post({ t: 'res', id: m.id, ok: false, error: { message: String(err?.message ?? err), code: err?.code } }),
        );
      break;
    }
  }
});

scope.postMessage({ t: 'boot' });
