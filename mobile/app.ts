// The Android shell around the shared app (docs/android-port.md B2): installs the platform, signs in through the
// RiotNative plugin, runs core/app.ts createApp — the same services and RPC registry as desktop — and exposes it to
// the renderer as window.sexyval, which is what desktop's preload does over IPC. Since 2.2 it runs in a Web Worker
// (mobile/worker.ts, docs/android-port.md B2) so the backend never shares a thread with drawing; the UI thread
// fallback (`host` = domHost) is the same code.
import type { AppState, Phase, SexyValApi, Settings, ShopView, Toast } from '../shared/types';
import { createApp, type App, type AppShell, type NotifyOptions, type OpenRequest, type SaveRequest } from '../core/app';
import { dataDir, fromBase64, httpBinary, httpRequest, installPlatform, log, platform, toBase64, utf8, writeListeners } from '../core/io';
import { getSettings, loadSettings } from '../core/settings';
import { VaultService } from '../core/services/vault';
import { androidPlatform, manageFiles, touchFile } from './platform/android';
import { ViewCache } from './viewCache';
import { ruleFor } from '../shared/savedViews';
import { RiotAccounts, riotTargets } from './live/accounts';
import { nativeCode } from './plugins/riotNative';
import { SvSystem } from './plugins/svSystem';
import { SvSocket } from './plugins/svSocket';
import { SvNotify } from './plugins/svNotify';
import { SvUpdate } from './plugins/svUpdate';
import { AndroidUpdater } from './live/updater';
import { SvWidget } from './plugins/svWidget';
import { WidgetFeed } from './live/widget';
import { BROWSER_HEADERS } from '../core/auth/signIn';
import { riotHeaders } from '../core/riot/headers';
import type { ChatConnect } from '../core/services/riotChat';
import { liveNotices } from '../shared/liveNotify';
import { onOnline, onResume, pollWhileHidden } from '../shared/foreground';
import type { HapticKind } from './plugins/svSystem';
import { domHost, type Host } from './host';

/** One TLS connection to Riot chat; the plugin's events are filtered to this socket's id. */
const chatSocket: ChatConnect = async (host, port) => {
  const { id } = await SvSocket.open({ host, port });
  const data: ((t: string) => void)[] = [];
  const closed: (() => void)[] = [];
  const h1 = await SvSocket.addListener('data', (e) => e.id === id && data.forEach((cb) => cb(e.text)));
  const h2 = await SvSocket.addListener('closed', (e) => {
    if (e.id !== id) return;
    closed.forEach((cb) => cb());
    void h1.remove();
    void h2.remove();
  });
  return {
    write: (text) => SvSocket.write({ id, text }),
    onData: (cb) => void data.push(cb),
    onClose: (cb) => void closed.push(cb),
    close: () => void SvSocket.close({ id }).catch(() => undefined),
  };
};

export interface AndroidOptions {
  /** The PC's mock server in a debug build (`sv:dev:mock`), or null for Riot. */
  mockServer: string | null;
  signInUa: 'default' | 'chrome';
  appVersion: string;
  /** The .debug package: exposes the core on window for CDP. */
  debugBuild?: boolean;
  /** Debug builds only (`sv:dev:updateFeed`): update from a feed on the PC (scripts/android-update-feed.mjs). */
  updateFeed?: string | null;
}

const MIME: Record<string, string> = { csv: 'text/csv', json: 'application/json', sxyval: 'application/octet-stream' };

export function createAndroidBridge(o: AndroidOptions, host: Host = domHost): SexyValApi {
  const mock = o.mockServer?.replace(/\/+$/, '') ?? null;
  installPlatform(androidPlatform(undefined, () => undefined, o.appVersion));

  const cache = new ViewCache(platform().files, touchFile);
  let owner: string | undefined;
  let activeLabel: string | undefined;
  let limitMb = 512;
  let offlineOwned: unknown;
  let matchActive = false;
  const displayState = (s: AppState): AppState => {
    if (!owner) return { ...s, phase: 'idle', me: undefined, coregame: undefined, pregame: undefined, queue: undefined,
      conn: { mock: s.conn.mock, tokenSource: 'none', status: 'waiting', message: 'Sign in to continue.' } };
    if (s.conn.puuid === owner && s.conn.status === 'connected') return s;
    // A saved identity unlocks browsing only. Do not invent a live session or retain the old roster.
    return { ...s, phase: 'idle', me: undefined, pregame: undefined, coregame: undefined, queue: undefined,
      conn: { ...s.conn, puuid: owner, account: activeLabel, tokenSource: 'signin', valorant: false,
        status: s.conn.status === 'connected' ? 'connecting' : s.conn.status } };
  };
  const listeners = new Map<string, Set<(v: any) => void>>();
  // Like Electron's IPC (and a Web Worker's postMessage): the UI gets a copy, never the core's live objects. React
  // needs that too: the game loop updates its state object in place.
  const copy = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  // The home-screen Store widget follows the app's store, account, watchlist and settings (mobile/live/widget.ts).
  let widget: WidgetFeed | null = null;
  const emit = (event: string, v: unknown) => {
    if (event === 'mmr-team' && app && owner && app.session.puuid === owner) {
      const team = v as { puuid: string };
      void cache.save('mmr:team', [team.puuid], team);
    }
    if (event === 'owned' && app && owner && v === app.owned.state) {
      const state = app.owned.state;
      if (app.owned.account === owner && state.status === 'ready' && !state.error && state.levels.length) {
        offlineOwned = undefined;
        void cache.save('owned:get', [], state);
      } else if (offlineOwned) v = offlineOwned;
      else if (app.owned.account && app.owned.account !== owner) return;
    }
    if (event === 'shop' && app && owner) {
      const shop = v as ShopView;
      if (shop.puuid && shop.puuid !== owner) return;
      if (!shop.daily.length && !shop.error) v = app.shop.saved(owner) ?? v;
    }
    if (widget) {
      if (event === 'shop') widget.shop(v as ShopView);
      if (event === 'catalog' || event === 'shop') widget.skinsChanged();
      // 'shop' too: a watchlist toggle is announced as a store update (ShopService.toggleWish).
      if (event === 'state' || event === 'accounts' || event === 'wishlist' || event === 'catalog' || event === 'shop') widget.sync();
    }
    const set = listeners.get(event);
    if (!set?.size) return;
    const c = copy(v);
    set.forEach((cb) => cb(c));
  };
  // A tapped notification's screen can arrive before the UI listens (a cold start from the shade): it waits.
  let pendingNav: string | null = null;
  const on = <T>(event: string, cb: (v: T) => void) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(cb);
    if (event === 'nav' && pendingNav != null) {
      const nav = pendingNav;
      pendingNav = null;
      setTimeout(() => (cb as (v: string) => void)(nav), 0);
    }
    return () => void set.delete(cb);
  };
  void SvNotify.addListener('open', ({ nav }) => {
    if (listeners.get('nav')?.size) emit('nav', nav);
    else pendingNav = nav;
  }).catch(() => undefined);

  // The same toast rule as desktop: one message at most every 30 s.
  const recent = new Map<string, number>();
  const toast = (level: Toast['level'], message: string) => {
    const now = Date.now();
    if (now - (recent.get(message) ?? 0) < 30_000) return;
    recent.set(message, now);
    emit('toast', { id: `${now}-${Math.random().toString(36).slice(2, 7)}`, level, message, at: now } satisfies Toast);
  };

  // Like desktop: always a toast in the app, plus an Android notification when they're on (Settings, and Android's
  // own permission). Tapping it opens the screen it's about.
  const notify = (title: string, body: string, o?: NotifyOptions) => {
    toast('info', `${title}: ${body}`);
    if (!getSettings().notifications) return;
    void SvNotify.show({ channel: o?.channel ?? 'store', title, body, nav: o?.skin ? `skin:${o.skin}` : o?.nav, tag: o?.tag, image: o?.image, color: o?.color }).catch((e) => log.warn('notification failed', e));
  };

  // The match on the PC, on the phone (shared/liveNotify.ts, design spec C8): a Competitive map and starting-side alert with its own
  // double-pulse haptic, then one ongoing notice through agent select and the match, gone back in the menus.
  let lastPhase: AppState['phase'] = 'idle';
  let liveKey: string | null = null;
  const haptic = (kind: HapticKind) => void SvSystem.haptic({ kind }).catch(() => undefined);
  const matchNotices = (s: AppState) => {
    const prev = lastPhase;
    lastPhase = s.phase;
    for (const n of liveNotices(prev, s, liveKey)) {
      if (n.kind === 'match-found') {
        haptic('match');
        notify(n.title, n.body, { channel: 'match', nav: 'live', tag: 'match' });
      } else if (n.kind === 'ongoing') {
        liveKey = n.key;
        if (getSettings().notifications) void SvNotify.show({ channel: 'live', title: n.title, body: n.body, nav: 'live', tag: 'live', ongoing: true, countdownTo: n.endsAt, accent: n.accent }).catch(() => undefined);
      } else {
        liveKey = null;
        void SvNotify.cancel({ tag: 'live' }).catch(() => undefined);
        void SvNotify.cancel({ tag: 'match' }).catch(() => undefined);
      }
    }
  };

  let liveWatchChanged: (() => void) | null = null;
  let app: App | null = null;
  const ready: Promise<App> = (async () => {
    await loadSettings(null);
    const accounts = new RiotAccounts(
      platform(),
      riotTargets(mock),
      () => {
        selectOwner();
        emit('accounts', accounts.list());
        app?.pushHealth();
        app?.loop.pollNow();
      },
      o.signInUa,
      // Only after Riot's login page three times, hours apart (shared/reauthPolicy.ts): the Account channel (C8).
      { onSignInNeeded: (label) => notify('Sign in again', `Riot asked ${label} to sign in again. Your account and its data are kept.`, { channel: 'account', nav: 'settings:accounts', tag: 'account' }) },
    );
    function selectOwner() {
      const next = accounts.active()?.puuid;
      activeLabel = accounts.label();
      if (owner === next) return;
      owner = next;
      matchActive = false;
      cache.select(next ? (mock ?? 'riot') + ':' + next : '');
      offlineOwned = undefined;
      if (app) {
        emit('owned', { status: 'idle', levels: [], chromas: [], buddies: [], sprays: [], cards: [], titles: [], agents: [], buddyInstances: {}, shapes: {} });
        emit('wishlist', next ? app.shop.wish.ids(next) : []);
        emit('shop', next && app.shop.saved(next) || { status: 'idle', daily: [], wallet: null });
        emit('state', displayState(app.loop.state));
      }
      if (next) void cache.peek('owned:get', []).then(e => {
        if (!e || owner !== next || (app?.owned.account === next && app.owned.state.status === 'ready' && !app.owned.state.error)) return;
        offlineOwned = { ...e.data, savedAt: e.at };
        emit('owned', offlineOwned);
      });
    }
    await accounts.load();
    selectOwner();
    const stored = await platform().files.readJson<number>('cache-limit.json', 512);
    if ([64, 128, 256, 512, 1024, 2048, 4096].includes(stored)) limitMb = stored;
    void SvSystem.mediaCache({ limitMb }).catch(() => undefined);
    setTimeout(() => void manageFiles(undefined, limitMb / 4).catch(() => undefined), 2000);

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
      // Friends on a phone: Riot's chat service over the SvSocket plugin (no Riot Client here). Not against the mock.
      chatConnect: mock ? undefined : chatSocket,
      beforeQuit: [],
      emit,
      emitState: (s: AppState) => {
        if (matchActive && s.phase === 'idle' && owner && s.conn.puuid === owner) {
          cache.expire();
          emit('cache:expired', owner);
        }
        matchActive = s.phase === 'ingame';
        matchNotices(s);
        emit('state', displayState(s));
      },
      toast,
      notify,
      quiet: () => false,
      // Career never waits on Riot forever: after 25 s it shows what arrived and offers the rest (2.2.1).
      profileDeadlineMs: 25_000,
      deferWhileLite: (_name, fn) => fn(),
      openExternal: (url) => SvSystem.open({ url }),
      clipboard: (text) => host.clipboard(text),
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
        setTimeout(() => host.reload(), 1500);
      },
    };
    app = await createApp(shell);
    // The in-app updater (desktop: electron-updater in main/main.ts), with the same update:* RPCs.
    const updater = new AndroidUpdater(
      {
        plugin: SvUpdate,
        autoDownload: () => getSettings().autoUpdate,
        onStatus: (s) => emit('update', s),
        onReady: (version) => notify(`SexyVal ${version} is ready to install`, 'Tap Update now in Settings › General.', { channel: 'updates', nav: 'settings:general', tag: 'update' }),
        onResume: (cb) => host.onVisibility((v) => v && cb()),
        testFeed: o.updateFeed,
        log,
      },
      o.appVersion,
    );
    // Against the mock server there is no release to check (unless a test feed is set).
    if (!mock || o.updateFeed) void updater.start();
    Object.assign(app.rpc, {
      'cache:info': async (clear?: string, limit?: number) => {
        if (limit && [64, 128, 256, 512, 1024, 2048, 4096].includes(limit)) {
          await platform().files.writeJson('cache-limit.json', limit);
          limitMb = limit;
        }
        if (clear || limit) cache.reset();
        if (clear === 'all' || clear === 'Collection') offlineOwned = undefined;
        if (clear === 'all' || clear === 'Store') app?.shop.clearSaved();
        const [stats, media] = await Promise.all([manageFiles(clear, limitMb / 4), SvSystem.mediaCache({ limitMb, clear })]);
        return { ...stats, limitMb, groups: { ...stats.groups, ...media } };
      },
      'update:status': () => updater.status,
      'update:check': () => updater.checkNow(),
      'update:install': () => updater.installNow(),
      'update:openReleases': () => SvSystem.open({ url: updater.status.releasesUrl }),
      // Android's notification permission (13+ asks; older versions have only the switch in Android's settings).
      'notify:permission': async () => (await SvNotify.state()).permission,
      'notify:request': async () => (await SvNotify.request()).permission,
      'notify:openSettings': () => SvNotify.openSettings(),
      // Process death and restore (renderer/src/shell/MobileShell.tsx puts the tab, screen and scroll back).
      'launch:info': () => SvSystem.launchInfo().catch(() => ({ restored: false })),
      // Haptics (renderer/src/lib/haptics.ts), through Android's own feedback setting.
      haptic: async (kind: unknown) => {
        if (kind === 'tick' || kind === 'confirm' || kind === 'reject' || kind === 'match') haptic(kind);
      },
      // The phone's Share buttons (renderer/src/mobile/share.ts): a picture to Android's share sheet.
      'share:image': async (o: unknown) => {
        const x = o as { name?: unknown; base64?: unknown; text?: unknown } | null;
        if (typeof x?.base64 !== 'string' || x.base64.length > 16_000_000) throw new Error('No picture to share');
        await SvSystem.share({ name: typeof x.name === 'string' ? x.name : 'sexyval.png', base64: x.base64, text: typeof x.text === 'string' ? x.text.slice(0, 200) : undefined });
      },
    });
    const core = app;
    widget = new WidgetFeed(
      SvWidget,
      {
        active: () => {
          const a = accounts.active();
          return a ? { id: a.id, puuid: a.puuid, region: a.region, label: accounts.label(a) ?? 'Riot account' } : null;
        },
        riotHeaders: () => (core.session.version ? riotHeaders({ accessToken: '', entitlement: '' }, core.session.version) : null),
        pd: (region) => core.session.pdBaseFor(region),
        authorize: accounts.targets.auth.authorize,
        entitlements: accounts.targets.auth.entitlements,
        authorizeHeaders: BROWSER_HEADERS,
        wishlist: async () => ((await core.rpc['wishlist:get']()) as string[]) ?? [],
        notifications: () => getSettings().notifications,
        backgroundStore: () => getSettings().backgroundStore,
        // Only for the session's own account: its region and shard are what glz needs.
        glz: (puuid) => (core.session.puuid === puuid ? core.session.base('glz') : ''),
        liveWatch: () => getSettings().liveWatch,
        mapNames: () => core.assets.mapNames(),
        skinIndex: () => core.assets.skinIndex(),
      },
      log,
    );
    widget.shop(core.channels['shop:get']() as ShopView);
    widget.sync();
    // Stores fetched in the background while the app was closed go into the store history (oldest first), now and
    // every time the app comes back to the foreground.
    const takeCaptures = async () => {
      try {
        const list = JSON.parse((await SvWidget.takeCaptures()).json) as { puuid?: string; label?: string; at?: number; storefront?: unknown }[];
        let n = 0;
        for (const c of list) {
          if (!c?.puuid || typeof c.at !== 'number' || !c.storefront || typeof c.storefront !== 'object') continue;
          core.storeSync.ingestCaptured(c.storefront, { id: c.puuid, label: c.label || 'Riot account' }, c.at);
          n++;
        }
        if (n) log.info(`store history: ${n} background capture(s) added`);
      } catch (e) {
        log.warn('store history: background captures not read', e);
      }
    };
    void takeCaptures();
    // Live watch (opt-in): Android only lets the app start the service while it's on screen, so it's (re)started at
    // start, on every return to the foreground and when the setting is turned on; it stops itself after the game.
    let watchOn: boolean | null = null;
    const syncLiveWatch = () => {
      const on = getSettings().liveWatch && accounts.active() != null;
      if (!on && watchOn === false) return;
      watchOn = on;
      // The service reads its settings from the widget config: write them first. Until the session knows the
      // account's shard and the client version there is nothing to write, so try again shortly.
      if (on && (!core.session.puuid || !core.session.version)) {
        watchOn = null;
        setTimeout(syncLiveWatch, 10_000);
        return;
      }
      void widget?.flush().then(() => SvSystem.liveWatch({ on })).catch((e) => log.warn('live watch', e));
    };
    syncLiveWatch();
    liveWatchChanged = syncLiveWatch;
    // Background and back (shared/foreground.ts): in the menus the loop rests while hidden (no timers, no Riot calls);
    // back on screen, the saved data is already painted, one tick runs at once and a rotated store is fetched.
    let hiddenAt: number | null = null;
    host.onVisibility((visible) => {
      if (!visible) {
        hiddenAt = Date.now();
        // With Live watch on, the native service takes over the match probe, so the app's loop always rests.
        if (getSettings().liveWatch || !pollWhileHidden(core.loop.state.phase)) core.loop.stop();
        return;
      }
      syncLiveWatch();
      void takeCaptures();
      const shop = core.channels['shop:get']() as ShopView;
      const plan = onResume({ now: Date.now(), hiddenAt, dailyEndsAt: shop?.dailyEndsAt, nightEndsAt: shop?.night?.endsAt, fetchedAt: shop?.fetchedAt });
      hiddenAt = null;
      core.loop.start();
      if (plan.tick) core.loop.pollNow();
      if (plan.refreshShop) void Promise.resolve(core.channels['shop:refresh']()).catch(() => undefined);
    });
    // Back online (shared/foreground.ts onOnline), as the UI thread sees it (mobile/host.ts).
    host.onOnline(() => {
      if (!host.visible()) return;
      const plan = onOnline(core.channels['shop:get']() as ShopView);
      log.info(`network back${plan.refreshShop ? ', fetching the store' : ''}`);
      if (plan.tick) core.loop.pollNow();
      if (plan.refreshShop) void Promise.resolve(core.channels['shop:refresh']()).catch(() => undefined);
    });
    // Debug builds only: the core and its HTTP client on window for poking real endpoints over CDP.
    if (o.debugBuild) Object.assign(globalThis, { __svApp: app, __svHttp: httpRequest });
    return app;
  })();
  ready.catch((e) => log.error('startup failed', e));

  const rpc = async (method: string, ...args: unknown[]): Promise<any> => {
    const a = await ready;
    const peek = method === 'cache:peek';
    const force = method === 'cache:refresh';
    if (peek || force) {
      method = String(args.shift());
      if (!ruleFor(method)) return null;
    }
    if (method === 'profile:get' && args[1] == null) args[1] = getSettings().historyQueue;
    if (peek) {
      const entry = await cache.peek(method, args);
      return entry ? copy({ ...entry.data, savedAt: entry.at }) : null;
    }
    if (method === 'cache:sync') {
      if (!owner || owner !== a.session.puuid || !navigator.onLine) throw new Error('Reconnect to refresh.');
      const p = owner;
      const result = await Promise.allSettled([
        rpc('cache:refresh', 'profile:get', p), rpc('cache:refresh', 'progress:get'),
        rpc('cache:refresh', 'loadout:get'), a.channels['shop:refresh'](), a.owned.refresh(),
      ]);
      if (p !== owner) throw new Error('Account changed.');
      return result.filter(r => r.status === 'fulfilled' && !r.value?.refreshFailed && !r.value?.error && !r.value?.matchesLoading).length;
    }
    if (method === 'wishlist:get' && owner) return copy(a.shop.wish.ids(owner));
    if (method === 'owned:get') return copy(a.owned.account === owner && a.owned.state.status === 'ready' && !a.owned.state.error
      ? a.owned.state : offlineOwned ?? (a.owned.account === owner ? a.owned.state : { status: 'idle', levels: [], chromas: [], buddies: [], sprays: [], cards: [], titles: [], agents: [], buddyInstances: {}, shapes: {} }));
    if (!Object.prototype.hasOwnProperty.call(a.rpc, method)) throw new Error(`${method} is not on Android`);
    try {
      const who = owner;
      const gen = a.session.generation;
      const run = async () => {
        if (ruleFor(method) && method !== 'lineups:library' && (!who || a.session.puuid !== who || !host.visible() || !navigator.onLine)) throw new Error('Offline. Try again when connected.');
        return a.rpc[method](...args);
      };
      if (ruleFor(method)) {
        return copy(await cache.read(method, args, run, () => owner === who && a.session.isCurrent(gen), force));
      }
      const writes: Record<string, string[]> = {
        'progress:activate': ['progress:get'], 'loadout:apply': ['loadout:get', 'profile:get', 'owned:get'],
        'hub:friendRequest': ['hub:friends'], 'hub:cancelRequest': ['hub:friends'],
      };
      if ((writes[method] || method === 'wishlist:toggle' || method === 'party:action') && (!who || a.session.puuid !== who || !navigator.onLine)) throw new Error('Reconnect before making changes.');
      const result = await run();
      if (writes[method]) {
        if (owner !== who || !a.session.isCurrent(gen)) throw new Error('Account changed.');
        await cache.invalidate(writes[method]);
        if (owner !== who || !a.session.isCurrent(gen)) throw new Error('Account changed.');
        if (method === 'loadout:apply' || method === 'progress:activate') await cache.save(writes[method][0], [], result);
      }
      return copy(result);
    } catch (e) {
      log.warn(`rpc ${method} failed`, e);
      throw e;
    }
  };

  return {
    getState: async () => copy(displayState((await ready).channels['state:get']() as AppState)),
    onState: (cb) => on('state', cb),
    onToast: (cb) => on('toast', cb),
    onNav: (cb) => on('nav', cb),
    getShop: async () => {
      const a = await ready;
      const v = a.shop.view;
      return copy(owner && v.puuid !== owner ? a.shop.saved(owner) ?? { status: 'idle', daily: [], wallet: null } : v);
    },
    refreshShop: async () => copy(await ((await ready).channels['shop:refresh']() as Promise<ShopView>)),
    onShop: (cb) => on('shop', cb),
    getSettings: async () => copy((await ready).channels['settings:get']() as Settings),
    setSettings: async (patch) => {
      const next = copy((await ready).channels['settings:set'](copy(patch)) as Settings);
      widget?.sync(); // the notifications switch reaches the widget's background refresh
      if (typeof patch.liveWatch === 'boolean') liveWatchChanged?.();
      return next;
    },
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
