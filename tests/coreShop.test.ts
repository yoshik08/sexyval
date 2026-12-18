// The store slice of core/ on the in-memory platform: no Electron, no Node I/O, no main/ imports. This is the
// seam the Android build runs on (docs/android-port.md B2, B9), so nothing here mocks electron.
import { afterEach, describe, expect, it } from 'vitest';
import { HttpError } from '../core/platform';
import { KC, RAD, ShopService, VP, parseStorefront, type SkinLookup, type StoreApi } from '../core/services/shop';
import { WishlistStore } from '../core/services/wishlist';
import { memoryPlatform, result, type MemoryPlatform } from './platform/memory';

const ME = '11111111-1111-1111-1111-111111111111';
const LEVEL = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const SKIN = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const BUNDLE = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const SKIN_TYPE = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';

const storefront = {
  SkinsPanelLayout: {
    SingleItemOffers: [LEVEL],
    SingleItemStoreOffers: [{ OfferID: LEVEL, Cost: { [VP]: 1775 }, Rewards: [{ ItemID: LEVEL }] }],
    SingleItemOffersRemainingDurationInSeconds: 3600,
  },
  FeaturedBundle: {
    Bundles: [{ DataAssetID: BUNDLE, DurationRemainingInSeconds: 86400, Items: [{ Item: { ItemTypeID: SKIN_TYPE, ItemID: LEVEL }, BasePrice: 1775, DiscountedPrice: 1509, DiscountPercent: 0.15 }] }],
  },
};
const lookup: SkinLookup = {
  skin: (id) => (id?.toLowerCase() === LEVEL ? { skinId: SKIN, name: 'Reaver Vandal', icon: '/_sv/img/reaver', tier: { name: 'Premium', color: '#d1548d' } } : undefined),
};

function fakeApi(storefrontImpl: () => Promise<unknown>) {
  const session = { puuid: ME as string | null, generation: 1, isCurrent: (g: number) => g === session.generation };
  const api: StoreApi = {
    session,
    storefront: async () => ({ res: result(200, await storefrontImpl()), source: 'v3', v2Status: 0 }),
    wallet: async () => result(200, { Balances: { [VP]: 4350, [RAD]: 120, [KC]: 2800 } }),
  };
  return { api, session };
}

const until = async (fn: () => boolean, ms = 2000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

const live: ShopService[] = [];
function shop(platform: MemoryPlatform, api: StoreApi, owned = new Set<string>()) {
  const wish = new WishlistStore('wishlist.json', platform.json);
  const views: string[] = [];
  const s = new ShopService(api, lookup, { onChange: (v) => views.push(v.status), onError: () => undefined, isOwnedLevel: (l) => owned.has(l), onWishlistHit: () => undefined, afterRefresh: () => undefined }, wish, 'store-cache.json', platform);
  live.push(s);
  return { s, wish, views };
}
afterEach(() => live.splice(0).forEach((s) => s.stop()));

describe('failure toasts (AND-006 review)', () => {
  it('toasts one outage once, but a press of Refresh and another account are told again', async () => {
    const toasts: string[] = [];
    const { api, session } = fakeApi(async () => {
      throw new HttpError(503, '/pd/store/v3/storefront/x', '{}');
    });
    const wish = new WishlistStore('wishlist.json', memoryPlatform().json);
    const s = new ShopService(api, lookup, { onChange: () => undefined, onError: (m) => toasts.push(m), isOwnedLevel: () => false, onWishlistHit: () => undefined, afterRefresh: () => undefined }, wish, 'store-cache.json', memoryPlatform());
    live.push(s);
    await s.refresh();
    await s.refresh();
    expect(toasts).toHaveLength(1);
    await s.refresh({ minAgeMs: 10_000 });
    expect(toasts).toHaveLength(2);
    session.puuid = '22222222-2222-2222-2222-222222222222';
    s.start(session.puuid);
    await until(() => toasts.length === 3);
  });
});

describe('refresh button (AND-007)', () => {
  it('answers taps within 10 s of a fetch from memory, then fetches again', async () => {
    let calls = 0;
    const { api } = fakeApi(async () => (calls++, storefront));
    const { s } = shop(memoryPlatform(), api);
    await s.refresh();
    expect(calls).toBe(1);
    for (let i = 0; i < 5; i++) expect((await s.refresh({ minAgeMs: 10_000 })).status).toBe('done');
    expect(calls).toBe(1);
    // Without the floor (automatic refresh) and once the store is older than it, Riot is asked again.
    await s.refresh();
    expect(calls).toBe(2);
    s.view.fetchedAt = Date.now() - 11_000;
    await s.refresh({ minAgeMs: 10_000 });
    expect(calls).toBe(3);
  });
});

describe('core ShopService on the in-memory platform', () => {
  const bundleRoute = { [`https://valorant-api.com/v1/bundles/${BUNDLE}`]: () => result(200, { data: { displayName: 'Altitude', displayIcon: 'https://media.valorant-api.com/bundles/x/displayicon.png' } }) };

  it('builds the store, names the bundle and caches it, using only the platform for I/O', async () => {
    const platform = memoryPlatform(bundleRoute);
    const { s, views } = shop(platform, fakeApi(async () => storefront).api, new Set([LEVEL]));
    s.start(ME);
    await until(() => s.view.status === 'done');
    expect(views).toEqual(['idle', 'loading', 'done']);
    expect(s.view.daily).toMatchObject([{ name: 'Reaver Vandal', skinId: SKIN, cost: 1775, owned: true, watched: false }]);
    expect(s.view.wallet).toEqual({ vp: 4350, rad: 120, kc: 2800 });
    expect(s.view.bundles?.[0]).toMatchObject({ name: 'Altitude', items: [{ cost: 1509, baseCost: 1775, discountPercent: 15 }] });
    // Media URLs come from the platform (Android: the shell's /_sv/ path), never a desktop scheme.
    expect(s.view.bundles?.[0].icon).toMatch(/^\/_sv\/img\//);
    expect(platform.requests).toEqual([`GET https://valorant-api.com/v1/bundles/${BUNDLE}`]);
    expect(JSON.parse(platform.files.get('store-cache.json')!)[ME].daily).toHaveLength(1);
  });

  it('shows the cached store, labelled, when the next start fails', async () => {
    const platform = memoryPlatform(bundleRoute);
    const first = shop(platform, fakeApi(async () => storefront).api);
    await first.s.loadCache();
    first.s.start(ME);
    await until(() => first.s.view.status === 'done');

    const second = shop(platform, fakeApi(async () => Promise.reject(new HttpError(503, '/store/v3/storefront', 'down'))).api);
    await second.s.loadCache();
    second.s.start(ME);
    await until(() => second.s.view.status === 'error');
    expect(second.s.view.cached).toBe(true);
    expect(second.s.view.daily[0].name).toBe('Reaver Vandal');
    expect(second.s.view.error).toContain('error 503');
    expect(second.s.view.error).not.toContain('/pd/');
  });

  it('a store fetched for one account is dropped when the account changes mid-request', async () => {
    const platform = memoryPlatform(bundleRoute);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { api, session } = fakeApi(async () => {
      await gate;
      return storefront;
    });
    const { s } = shop(platform, api);
    s.start(ME);
    await until(() => s.view.status === 'loading');
    session.generation++;
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect(s.view.daily).toHaveLength(0);
    expect(platform.files.has('store-cache.json')).toBe(false);
  });

  it('Watch persists through the platform JSON files and marks the tile', async () => {
    const platform = memoryPlatform(bundleRoute);
    const { s } = shop(platform, fakeApi(async () => storefront).api);
    s.start(ME);
    await until(() => s.view.status === 'done');
    expect(await s.toggleWish(SKIN)).toEqual([SKIN]);
    expect(s.view.daily[0].watched).toBe(true);
    expect(platform.files.get('wishlist.json')).toContain(SKIN);
  });
});

describe('new bundles (Prime 3.0, 2026-12-01: skins newer than valorant-api.com)', () => {
  const NEW = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  const KUNAI = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const sf = {
    SkinsPanelLayout: { SingleItemOffers: [], SingleItemStoreOffers: [], SingleItemOffersRemainingDurationInSeconds: 3600 },
    FeaturedBundle: {
      Bundles: [
        {
          DataAssetID: BUNDLE,
          DurationRemainingInSeconds: 86400,
          Items: [
            // Riot's real shape: the melee is given away with the bundle (DiscountPercent 1, DiscountedPrice 0).
            { Item: { ItemTypeID: SKIN_TYPE, ItemID: KUNAI }, BasePrice: 4350, DiscountedPrice: 0, DiscountPercent: 1 },
            { Item: { ItemTypeID: SKIN_TYPE, ItemID: NEW }, BasePrice: 1775, DiscountedPrice: 1775, DiscountPercent: 0 },
          ],
        },
      ],
    },
  };

  it('prices a free bundle item at 0, not its base price', () => {
    const v = parseStorefront(sf, lookup);
    expect(v.bundles?.[0].items[0]).toMatchObject({ cost: 0, baseCost: 4350, discountPercent: 100 });
    expect(v.bundles?.[0].items[1]).toMatchObject({ cost: 1775 });
  });

  it('marks unknown skins pending, refetches the skin index by itself and fills them in', async () => {
    const known = new Set<string>();
    let refreshes = 0;
    const learning: SkinLookup = {
      skin: (id) => (id && known.has(id.toLowerCase()) ? { skinId: id, name: id === KUNAI ? 'Prime 3.0 Kunai' : 'Prime 3.0 Ghost' } : undefined),
      refresh: async () => {
        refreshes++;
        known.add(KUNAI);
        known.add(NEW);
        return true;
      },
    };
    expect(parseStorefront(sf, learning).bundles?.[0].items[0]).toMatchObject({ name: 'New skin', pending: true });
    const platform = memoryPlatform({ [`https://valorant-api.com/v1/bundles/${BUNDLE}`]: () => result(200, { data: { displayName: 'Prime 3.0' } }) });
    const wish = new WishlistStore('wishlist.json', platform.json);
    const s = new ShopService(fakeApi(async () => sf).api, learning, { onChange: () => undefined, onError: () => undefined, isOwnedLevel: () => false, onWishlistHit: () => undefined, afterRefresh: () => undefined }, wish, 'store-cache.json', platform);
    live.push(s);
    s.start(ME);
    await until(() => s.view.status === 'done');
    expect(refreshes).toBe(1);
    expect(s.view.bundles?.[0]).toMatchObject({ name: 'Prime 3.0', items: [{ name: 'Prime 3.0 Kunai' }, { name: 'Prime 3.0 Ghost' }] });
    expect(s.view.bundles?.[0].items.some((i) => i.pending)).toBe(false);
  });
});

it('disconnect cancels queued refreshes and prevents a late write without a generation change', async () => {
  const platform = memoryPlatform();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const { api } = fakeApi(async () => {
    calls++;
    await gate;
    return storefront;
  });
  const { s } = shop(platform, api);
  s.start(ME);
  await s.refresh();
  s.stop();
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(calls).toBe(1);
  expect(platform.files.has('store-cache.json')).toBe(false);
  expect(s.view.status).toBe('idle');
});

it('a failed refresh for a different player never carries over the previous wallet or daily offers', async () => {
  const { api, session } = fakeApi(async () => storefront);
  const { s } = shop(memoryPlatform(), api);
  s.start(ME);
  await until(() => s.view.status === 'done');
  s.stop();
  session.puuid = 'other';
  session.generation++;
  api.storefront = async () => { throw new Error('offline'); };
  await s.refresh();
  expect(s.view.daily).toEqual([]);
  expect(s.view.wallet).toBeNull();
});
