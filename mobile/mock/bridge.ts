// Temporary mock adapter for the Android prototype (docs/android-port.md B0, first session step 2). It implements
// window.sexyval with the desktop's own store service (core/services/shop.ts) over the Store that desktop mock
// mode shows (mobile/fixtures/store.json, made by scripts/make-mobile-fixture.mjs). Nothing here talks to Riot.
// It goes away when core/ runs in the Web Worker behind the native plugins (B2, B3).
import type { AppState, SexyValApi, Settings, ShopView } from '../../shared/types';
import type { Catalog, OwnedState } from '../../shared/features';
import type { HttpResult, PlatformHttp } from '../../core/platform';
import { ShopService, type SkinLookup, type StoreApi } from '../../core/services/shop';
import { WishlistStore } from '../../core/services/wishlist';
import { androidPlatform } from '../platform/android';
import fixtureJson from '../fixtures/store.json';

interface SkinEntry {
  skinId?: string;
  name: string;
  icon?: string;
  alts?: string[];
  tierId?: string;
}
interface Fixture {
  puuid: string;
  account: string;
  storefront: any;
  wallet: any;
  skinIndex: Record<string, SkinEntry>;
  tiers: Record<string, { name: string; icon?: string; color?: string }>;
  bundles: Record<string, { displayName: string; displayIcon: string | null } | null>;
  catalog: Catalog;
  owned: OwnedState;
  settings: Settings;
}
const fixture = fixtureJson as unknown as Fixture;

/** How long the mock "Riot" takes to answer: long enough to see the refresh spinner, short enough not to annoy. */
const LATENCY_MS = 650;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (json: unknown, url: string): HttpResult => ({ status: 200, headers: { get: () => null }, text: JSON.stringify(json), json, url });
const notFound = (url: string): HttpResult => ({ status: 404, headers: { get: () => null }, text: '', json: null, url });

/** valorant-api.com bundle names come from the fixture (the WebView's CSP allows no outside requests). */
const http: PlatformHttp = {
  async request(url) {
    const m = /^https:\/\/valorant-api\.com\/v1\/bundles\/([0-9a-f-]+)$/i.exec(url);
    const b = m ? fixture.bundles[m[1]] : null;
    return b ? ok({ data: b }, url) : notFound(url);
  },
  async binary() {
    return { status: 404, type: 'text/plain', data: new Uint8Array() };
  },
};

/** Like the mock server: the daily store resets at 00:00 UTC, so the countdown stays real on every refresh. */
function freshStorefront(): any {
  const sf = structuredClone(fixture.storefront);
  const now = new Date();
  const toMidnight = Math.max(60, Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()) / 1000));
  if (sf.SkinsPanelLayout) sf.SkinsPanelLayout.SingleItemOffersRemainingDurationInSeconds = toMidnight;
  return sf;
}

export function createMockBridge(): SexyValApi {
  const platform = androidPlatform(http);
  const listeners = new Map<string, Set<(v: any) => void>>();
  const emit = (event: string, v: unknown) => listeners.get(event)?.forEach((cb) => cb(v));
  const on = <T>(event: string, cb: (v: T) => void) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(cb);
    return () => void set.delete(cb);
  };

  // Mirrors AssetService.skin() (main/services/assets.ts): media URLs come from the platform.
  const lookup: SkinLookup = {
    skin(levelId) {
      const s = levelId ? fixture.skinIndex[String(levelId).toLowerCase()] : undefined;
      if (!s) return undefined;
      const tier = s.tierId ? fixture.tiers[s.tierId] : undefined;
      const iconAlts = s.alts?.map(platform.assetUrl).filter((u): u is string => !!u);
      return { skinId: s.skinId, name: s.name, icon: platform.assetUrl(s.icon), iconAlts: iconAlts?.length ? iconAlts : undefined, tier: tier ? { ...tier, icon: platform.assetUrl(tier.icon) } : undefined };
    },
  };
  const session = { puuid: fixture.puuid as string | null, generation: 1, isCurrent: (g: number) => g === session.generation };
  const api: StoreApi = {
    session,
    async storefront() {
      await sleep(LATENCY_MS);
      return { res: ok(freshStorefront(), 'mock://storefront'), source: 'mock', v2Status: 0 };
    },
    async wallet() {
      return ok(fixture.wallet, 'mock://wallet');
    },
  };

  const owned = new Set(fixture.owned.levels.map((l) => l.toLowerCase()));
  const wish = new WishlistStore('wishlist.json', platform.json);
  const shop = new ShopService(
    api,
    lookup,
    {
      onChange: (v) => emit('shop', { ...v }),
      onError: (msg) => platform.log.warn(msg),
      isOwnedLevel: (l) => owned.has(l.toLowerCase()),
      // Watched-skin alerts become notifications in P4 (StoreWorker); the prototype only marks the tile.
      onWishlistHit: () => undefined,
      afterRefresh: () => undefined,
    },
    wish,
    'store-cache.json',
    platform,
  );
  // Saved store first (shown with its time), then a fresh one: the same start-up the desktop does.
  const ready = Promise.all([wish.load(), shop.loadCache()]).then(() => shop.start(fixture.puuid));

  let settings: Settings = { ...fixture.settings };
  const state: AppState = {
    conn: { status: 'connected', message: 'Mock data', mock: true, tokenSource: 'signin', account: fixture.account, puuid: fixture.puuid, region: 'eu', riotClient: 'down', valorant: false },
    phase: 'idle',
    assetsReady: true,
    updatedAt: Date.now(),
  };

  const rpc = async (method: string, ...args: unknown[]): Promise<any> => {
    switch (method) {
      case 'catalog:get':
        return fixture.catalog;
      case 'owned:get':
        return fixture.owned;
      case 'prices:get':
        // The Store hands its own prices to the skin sheet, so the price book is not needed yet.
        return {};
      case 'wishlist:get':
        await ready;
        return shop.wishlistIds;
      case 'wishlist:toggle': {
        await ready;
        const ids = await shop.toggleWish(String(args[0]));
        emit('wishlist', ids);
        return ids;
      }
      case 'wishlist:info':
        await ready;
        return wish.info(fixture.puuid);
      case 'store:history':
      case 'store:bundles':
        return [];
      default:
        throw new Error(`${method} is not in the Android prototype yet`);
    }
  };

  return {
    getState: async () => state,
    onState: (cb) => on('state', cb),
    onToast: (cb) => on('toast', cb),
    onNav: (cb) => on('nav', cb),
    getShop: async (): Promise<ShopView> => {
      await ready;
      return shop.view;
    },
    refreshShop: async () => {
      await ready;
      return shop.refresh();
    },
    onShop: (cb) => on('shop', cb),
    getSettings: async () => settings,
    setSettings: async (patch) => (settings = { ...settings, ...patch }),
    getDebug: async () => Promise.reject(new Error('Diagnostics are not in the Android prototype yet')),
    isMock: async () => true,
    mockSetPhase: async () => undefined,
    rpc,
    on,
  };
}
