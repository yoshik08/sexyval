// window.sexyval for a signed-in phone (docs/android-port.md B4, P1): the desktop's own Store service
// (core/services/shop.ts) over Riot's real storefront and wallet, with the skin names, art and catalog from
// core/services/{assets,catalog}.ts. Sign-in, tokens and Riot HTTP go through mobile/live/accounts.ts and the
// RiotNative plugin. Debug builds can point everything at the PC's mock server instead (mobile/install.ts).
import type { AppState, Connection, SexyValApi, Settings, ShopView } from '../../shared/types';
import type { OwnedState } from '../../shared/features';
import { HttpError, type HttpOptions, type HttpResult } from '../../core/platform';
import { ShopService, type StoreApi } from '../../core/services/shop';
import { WishlistStore } from '../../core/services/wishlist';
import { AssetService } from '../../core/services/assets';
import { CatalogService } from '../../core/services/catalog';
import { clientVersionFrom, riotHeaders } from '../../core/riot/headers';
import { androidPlatform } from '../platform/android';
import { RiotAccounts, riotTargets } from './accounts';
import fixtureJson from '../fixtures/store.json';

/** Owned items are not on Android yet: the Store shows everything as not owned, like desktop before its first fetch. */
const NOT_LOADED: OwnedState = { status: 'idle', levels: [], chromas: [], buddies: [], sprays: [], cards: [], titles: [], agents: [], buddyInstances: {}, shapes: {} };
/** The desktop defaults (main/settings.ts publicSettings, captured in the fixture) until Settings lands on Android. */
const DEFAULT_SETTINGS = (fixtureJson as unknown as { settings: Settings }).settings;
const VERSION_MAX_AGE = 6 * 60 * 60 * 1000;

/** Paths in errors and logs: the host and path only (no query). */
const safePath = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return 'request';
  }
};

export function createLiveBridge(mockServer: string | null, signInUa: 'default' | 'chrome' = 'default'): SexyValApi {
  const platform = androidPlatform();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const emit = (event: string, v: unknown) => listeners.get(event)?.forEach((cb) => cb(v));
  const on = <T>(event: string, cb: (v: T) => void) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(cb);
    return () => void set.delete(cb);
  };

  let shop: ShopService | null = null;
  const accounts = new RiotAccounts(
    platform,
    riotTargets(mockServer),
    () => {
      publish();
      syncShop();
    },
    signInUa,
  );

  // The client version pd wants in a header: valorant-api.com's copy, cached for a few hours.
  let version: { v: string; at: number } | null = null;
  async function clientVersion(): Promise<string> {
    if (version && Date.now() - version.at < VERSION_MAX_AGE) return version.v;
    version ??= await platform.json.readJson<{ v: string; at: number } | null>('riot-version.json', null);
    if (version && Date.now() - version.at < VERSION_MAX_AGE) return version.v;
    try {
      const r = await platform.http.request('https://valorant-api.com/v1/version', { timeoutMs: 8000 });
      const v = clientVersionFrom(r.json);
      if (v) {
        version = { v, at: Date.now() };
        void platform.json.writeJson('riot-version.json', version);
      }
    } catch (e) {
      platform.log.warn('client version fetch failed', e);
    }
    if (!version) throw new Error('The game version is not known yet. Check the connection and refresh.');
    return version.v;
  }

  /** One pd request for the active account: fresh tokens first, and one new set if Riot rejects these (400/401). */
  async function pd(path: string, opts: HttpOptions = {}): Promise<HttpResult> {
    const acct = accounts.active();
    if (!acct) throw new Error('Not signed in');
    for (let attempt = 0; ; attempt++) {
      const t = await accounts.tokensFor(acct.id);
      if (!t) throw new Error(accounts.problem ?? 'Not signed in');
      const url = accounts.targets.pd(acct.region) + path;
      const res = await platform.http.request(url, { ...opts, headers: { ...riotHeaders(t, await clientVersion()), ...(opts.headers ?? {}) }, timeoutMs: 15_000 });
      if ((res.status === 400 || res.status === 401) && attempt === 0) {
        accounts.dropTokens(acct.id);
        continue;
      }
      return res;
    }
  }

  const api: StoreApi = {
    session: {
      get puuid() {
        return accounts.active()?.puuid ?? null;
      },
      get generation() {
        return accounts.generation;
      },
      isCurrent: (g) => g === accounts.generation,
    },
    // Same order and fallback as desktop RiotApi.storefront() (main/riot/api.ts).
    async storefront(puuid) {
      const v3 = await pd(`/store/v3/storefront/${puuid}`, { method: 'POST', body: {} });
      if (v3.status === 200 && v3.json) return { res: v3, source: 'v3 POST', v2Status: 0 };
      const v2 = await pd(`/store/v2/storefront/${puuid}`);
      if (v2.status === 200 && v2.json) return { res: v2, source: `v2 GET (v3 returned ${v3.status})`, v2Status: v2.status };
      throw new HttpError(v3.status, safePath(v3.url), v3.text.slice(0, 500));
    },
    wallet: (puuid) => pd(`/store/v1/wallet/${puuid}`),
  };

  const assets = new AssetService((name) => `assets/${name}`, platform);
  const catalog = new CatalogService((name) => `catalog/${name}`, () => emit('catalog', catalog.catalog), platform);
  const wish = new WishlistStore('wishlist.json', platform.json);
  const assetsReady = assets.load().then(() => {
    // Skin names and art arrived: re-label what the Store already shows.
    shop?.reresolve();
    publish();
  });
  void catalog.load();

  const ready = (async () => {
    await accounts.load();
    shop = new ShopService(
      api,
      assets,
      {
        onChange: (v) => emit('shop', { ...v }),
        onError: (msg) => platform.log.warn(msg),
        isOwnedLevel: () => false,
        // Watched-skin alerts become notifications in P4 (StoreWorker); for now the tile is marked.
        onWishlistHit: () => undefined,
        afterRefresh: () => undefined,
      },
      wish,
      'store-cache.json',
      platform,
    );
    await Promise.all([wish.load(), shop.loadCache()]);
  })();
  // The first fetch waits briefly for skin names (once per install; cached after that). The screen never waits:
  // the sign-in screen or the saved Store shows at once.
  void ready.then(() => Promise.race([assetsReady, new Promise((r) => setTimeout(r, 4000))])).then(syncShop);

  function syncShop(): void {
    if (!shop) return;
    const a = accounts.active();
    if (a) shop.start(a.puuid);
    else shop.stop();
  }

  function conn(): Connection {
    const a = accounts.active();
    const mock = accounts.targets.mock != null;
    if (!a) return { status: 'waiting', message: 'Sign in with Riot', mock, tokenSource: 'none', riotClient: 'down', valorant: false };
    const base = { mock, tokenSource: 'signin' as const, account: accounts.label(a), puuid: a.puuid, region: a.region, riotClient: 'down' as const, valorant: false };
    if (accounts.problem) return { ...base, status: 'error', message: accounts.problem };
    return { ...base, status: 'connected', message: mock ? 'Mock server' : 'Signed in' };
  }
  const state = (): AppState => ({ conn: conn(), phase: 'idle', assetsReady: assets.ready, updatedAt: Date.now() });
  function publish(): void {
    emit('state', state());
  }

  let settings: Settings = { ...DEFAULT_SETTINGS };

  const rpc = async (method: string, ...args: unknown[]): Promise<any> => {
    await ready;
    switch (method) {
      case 'accounts:list':
        return accounts.list();
      case 'accounts:add':
        return accounts.add();
      case 'accounts:signInAgain':
        return (await accounts.add(String(args[0]))) != null;
      case 'accounts:switch':
        return accounts.switchTo(String(args[0]));
      case 'accounts:remove':
        return accounts.remove(String(args[0]));
      case 'accounts:retry': {
        const a = accounts.active();
        return a ? (await accounts.tokensFor(a.id)) != null : false;
      }
      case 'catalog:get':
        return catalog.catalog;
      case 'owned:get':
        return NOT_LOADED;
      case 'prices:get':
        // The Store hands its own prices to the skin sheet; the full price book comes with Collection.
        return {};
      case 'wishlist:get':
        return shop!.wishlistIds;
      case 'wishlist:toggle': {
        const ids = await shop!.toggleWish(String(args[0]));
        emit('wishlist', ids);
        return ids;
      }
      case 'wishlist:info':
        return wish.info(accounts.active()?.puuid ?? null);
      case 'store:history':
      case 'store:bundles':
        return [];
      default:
        throw new Error(`${method} is not on Android yet`);
    }
  };

  return {
    getState: async () => {
      await ready;
      return state();
    },
    onState: (cb) => on('state', cb),
    onToast: (cb) => on('toast', cb),
    onNav: (cb) => on('nav', cb),
    getShop: async (): Promise<ShopView> => {
      await ready;
      return shop!.view;
    },
    refreshShop: async () => {
      await ready;
      // A refresh is also the retry after a failed re-auth: forget the old verdict and try again.
      const a = accounts.active();
      if (a && accounts.problem) await accounts.tokensFor(a.id);
      return shop!.refresh();
    },
    onShop: (cb) => on('shop', cb),
    getSettings: async () => settings,
    setSettings: async (patch) => (settings = { ...settings, ...patch }),
    getDebug: async () => Promise.reject(new Error('Diagnostics are not on Android yet')),
    isMock: async () => accounts.targets.mock != null,
    mockSetPhase: async () => undefined,
    rpc,
    on,
  };
}
