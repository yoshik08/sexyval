// The Android shell around the shared app (docs/android-port.md B2): installs the platform, signs in through the
// RiotNative plugin, runs core/app.ts createApp — the same services and RPC registry as desktop — and exposes it to
// the renderer as window.sexyval, which is what desktop's preload does over IPC. Runs on the UI thread for now
// (the plan's fallback); the Web Worker split keeps this API.
import type { AppState, Phase, SexyValApi, Settings, ShopView, Toast } from '../shared/types';
import { createApp, type App, type AppShell, type OpenRequest, type SaveRequest } from '../core/app';
import { dataDir, fromBase64, httpBinary, httpRequest, installPlatform, log, platform, toBase64, utf8, writeListeners } from '../core/io';
import { loadSettings } from '../core/settings';
import { VaultService } from '../core/services/vault';
import { androidPlatform } from './platform/android';
import { RiotAccounts, riotTargets } from './live/accounts';
import { nativeCode } from './plugins/riotNative';
import { SvSystem } from './plugins/svSystem';

export interface AndroidOptions {
  /** The PC's mock server in a debug build (`sv:dev:mock`), or null for Riot. */
  mockServer: string | null;
  signInUa: 'default' | 'chrome';
  appVersion: string;
}

const MIME: Record<string, string> = { csv: 'text/csv', json: 'application/json', sxyval: 'application/octet-stream' };

export function createAndroidBridge(o: AndroidOptions): SexyValApi {
  const mock = o.mockServer?.replace(/\/+$/, '') ?? null;
  installPlatform(androidPlatform(undefined, () => undefined, o.appVersion));

  const listeners = new Map<string, Set<(v: any) => void>>();
  // Like Electron's IPC (and a Web Worker's postMessage): the UI gets a copy, never the core's live objects. React
  // needs that too: the game loop updates its state object in place.
  const copy = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  const emit = (event: string, v: unknown) => {
    const set = listeners.get(event);
    if (!set?.size) return;
    const c = copy(v);
    set.forEach((cb) => cb(c));
  };
  const on = <T>(event: string, cb: (v: T) => void) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(cb);
    return () => void set.delete(cb);
  };

  // The same toast rule as desktop: one message at most every 30 s.
  const recent = new Map<string, number>();
  const toast = (level: Toast['level'], message: string) => {
    const now = Date.now();
    if (now - (recent.get(message) ?? 0) < 30_000) return;
    recent.set(message, now);
    emit('toast', { id: `${now}-${Math.random().toString(36).slice(2, 7)}`, level, message, at: now } satisfies Toast);
  };

  let app: App | null = null;
  const ready: Promise<App> = (async () => {
    await loadSettings(null);
    const accounts = new RiotAccounts(
      platform(),
      riotTargets(mock),
      () => {
        emit('accounts', accounts.list());
        app?.pushHealth();
        app?.loop.pollNow();
      },
      o.signInUa,
    );
    await accounts.load();

    // The vault lives in the app's own store here: export/import work; surviving a reinstall needs a folder the
    // user picks (P5).
    let vault: VaultService | null = new VaultService(dataDir, o.appVersion, 'vault');
    try {
      await vault.init();
      await vault.recoverMissing();
      writeListeners.add((f) => vault?.covers(f) && vault.markDirty());
    } catch (e) {
      log.error('vault unavailable', e);
      vault = null;
    }

    const shell: AppShell = {
      mock: mock != null,
      accounts,
      // No Riot Client on a phone: no lockfile, no ShooterGame.log; the mock server stands in for Riot in debug.
      session: mock ? { overrideGlz: `${mock}/glz`, overridePd: `${mock}/pd`, overrideShared: `${mock}/shared` } : {},
      offersBase: mock ? `${mock}/henrik` : undefined,
      artBytes: async (url) => {
        const r = await httpBinary(url, { timeoutMs: 8000 }).catch(() => null);
        return r && r.status === 200 ? r.data : null;
      },
      vault,
      beforeQuit: [],
      emit,
      emitState: (s: AppState) => emit('state', s),
      toast,
      // Notifications come with the background workers (P4); until then they show in the app.
      notify: (title, body) => toast('info', `${title}: ${body}`),
      quiet: () => false,
      deferWhileLite: (_name, fn) => fn(),
      openExternal: (url) => SvSystem.open({ url }),
      clipboard: (text) => void navigator.clipboard.writeText(text).catch(() => undefined),
      saveFile: async (r: SaveRequest) => {
        const data = typeof r.data === 'string' ? utf8(r.data) : r.data;
        const res = await SvSystem.saveFile({ name: r.name, mime: MIME[r.ext] ?? 'application/octet-stream', base64: toBase64(data) });
        return res.saved ? (res.name ?? r.name) : null;
      },
      openFile: async (r: OpenRequest) => {
        try {
          const res = await SvSystem.pickFile({ image: r.image, maxBytes: r.maxBytes });
          return res.picked && res.base64 ? { name: res.name ?? 'file', data: fromBase64(res.base64) } : null;
        } catch (e) {
          if (nativeCode(e) === 'too_large') throw new Error(r.image ? 'Image too large (15 MB max)' : 'File too large');
          throw e;
        }
      },
      relaunch: (message) => {
        toast('info', message);
        setTimeout(() => location.reload(), 1500);
      },
    };
    app = await createApp(shell);
    return app;
  })();
  ready.catch((e) => log.error('startup failed', e));

  const rpc = async (method: string, ...args: unknown[]): Promise<any> => {
    const a = await ready;
    if (!Object.prototype.hasOwnProperty.call(a.rpc, method)) throw new Error(`${method} is not on Android`);
    try {
      return copy(await a.rpc[method](...args));
    } catch (e) {
      log.warn(`rpc ${method} failed`, e);
      throw e;
    }
  };

  return {
    getState: async () => copy((await ready).channels['state:get']() as AppState),
    onState: (cb) => on('state', cb),
    onToast: (cb) => on('toast', cb),
    onNav: (cb) => on('nav', cb),
    getShop: async () => copy((await ready).channels['shop:get']() as ShopView),
    refreshShop: async () => copy(await ((await ready).channels['shop:refresh']() as Promise<ShopView>)),
    onShop: (cb) => on('shop', cb),
    getSettings: async () => copy((await ready).channels['settings:get']() as Settings),
    setSettings: async (patch) => copy((await ready).channels['settings:set'](copy(patch)) as Settings),
    getDebug: async () => copy((await ready).channels['debug:get']()),
    isMock: async () => mock != null,
    // The mock server's own control URL (debug builds only).
    mockSetPhase: async (p: Phase | 'auto' | 'offline' | 'noval') => {
      if (!mock) return;
      await httpRequest(`${mock}/__mock/phase?set=${encodeURIComponent(p)}&elapsed=${p === 'pregame' ? 15 : 0}`).catch(() => undefined);
      (await ready).loop.pollNow();
    },
    rpc,
    on,
  };
}
