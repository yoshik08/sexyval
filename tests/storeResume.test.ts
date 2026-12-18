// Android 2.3.2: back on screen after the daily reset, the Store stayed on "Saved store, fetched 10 h ago" with
// "Resets in 0:00". The tokens had expired while the app was hidden, so storefront and wallet both got a 401:
// - only one of them refreshed the tokens; the other failed on the half-refreshed session (core/riot/api.ts);
// - the silent re-auth for the same account bumped the session generation, so the store threw its fresh answer
//   away as "another account's" and was left on "loading" (refresh button disabled) with nothing scheduled.
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMockServer, type MockHandle } from '../mock/server';
import { ME } from '../mock/data';
import { SIGNIN_ACCESS } from '../mock/extra';
import { RiotSession } from '../main/riot/session';
import { RiotApi } from '../main/riot/api';
import { ShopService, type StoreApi } from '../core/services/shop';
import { WishlistStore } from '../core/services/wishlist';
import type { ShopView } from '../shared/types';
import { memoryPlatform, result } from './platform/memory';

const ENT = 'eyJhbGciOiJSUzI1NiJ9.eyJtb2NrIjp0cnVlfQ.bW9ja3NpZw';

const until = async (fn: () => boolean, ms = 4000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** A phone's session: no Riot Client, tokens from the saved sign-in only. */
function phoneSession(mock: MockHandle) {
  let reauths = 0;
  const session = new RiotSession({
    lockfilePath: path.join(os.tmpdir(), 'no-such-lockfile'),
    overridePd: `${mock.base}/pd`,
    overrideGlz: `${mock.base}/glz`,
    overrideShared: `${mock.base}/shared`,
    loadCache: async () => ({ version: 'release-09.10-shipping-1-1' }),
    signin: {
      hasAccount: () => true,
      reauth: async () => (reauths++, true),
      getTokens: async () => ({ accessToken: SIGNIN_ACCESS, entitlement: ENT, subject: ME, region: 'eu', label: 'Vibe#0001' }),
    },
  });
  return { session, reauths: () => reauths };
}

/** What a night in the background leaves: the same account, its access token no longer accepted. */
const expireToken = (s: RiotSession) => ((s as any).active.accessToken = 'expired-overnight');

describe('store after the tokens expired in the background (mock server)', () => {
  let mock: MockHandle;
  beforeAll(async () => {
    mock = await startMockServer({ quiet: true, lockDir: path.join(os.tmpdir(), `sexyval-test-resume-${process.pid}`) });
    mock.setPhase('idle');
  });
  afterAll(() => mock.close());

  it('new tokens for the same account after a 401 are not an account switch', async () => {
    const { session, reauths } = phoneSession(mock);
    await session.ensure();
    const gen = session.generation;
    expireToken(session);
    const w = await new RiotApi(session, () => undefined).wallet(ME);
    expect(w.status).toBe(200);
    expect(reauths()).toBe(1);
    expect(session.puuid).toBe(ME);
    expect(session.isCurrent(gen)).toBe(true);
  });

  it('the store loads the new rotation instead of staying on the saved one', async () => {
    const { session } = phoneSession(mock);
    await session.ensure();
    const platform = memoryPlatform();
    // Yesterday's store, saved before the app went to the background.
    const yesterday: ShopView = { status: 'done', daily: [{ offerId: 'old', levelId: 'old', name: 'Prime Axe', cost: 3550 }], dailyEndsAt: Date.now() - 60_000, fetchedAt: Date.now() - 10 * 3600_000, wallet: null, puuid: ME };
    platform.files.set('store-cache.json', JSON.stringify({ [ME]: yesterday }));
    const shop = new ShopService(
      new RiotApi(session, () => undefined) as unknown as StoreApi,
      { skin: () => undefined },
      { onChange: () => undefined, onError: () => undefined, isOwnedLevel: () => false, onWishlistHit: () => undefined, afterRefresh: () => undefined },
      new WishlistStore('wishlist.json', platform.json),
      'store-cache.json',
      platform,
    );
    await shop.loadCache();
    expireToken(session);
    try {
      shop.start(ME);
      expect(shop.view.cached).toBe(true);
      await until(() => shop.view.status !== 'loading' && !shop.view.cached);
      expect(shop.view.status).toBe('done');
      expect(shop.view.daily.length).toBeGreaterThan(0);
      expect(shop.view.daily.map((i) => i.offerId)).not.toContain('old');
      expect(shop.view.dailyEndsAt!).toBeGreaterThan(Date.now());
    } finally {
      shop.stop();
    }
  });
});

describe('a store answer dropped after a real account change', () => {
  it('never leaves the store on "loading" with nothing scheduled', async () => {
    const ME2 = '11111111-1111-1111-1111-111111111111';
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const session = { puuid: ME2 as string | null, generation: 1, isCurrent: (g: number) => g === session.generation };
    const api: StoreApi = {
      session,
      storefront: async () => {
        await gate;
        return { res: result(200, { SkinsPanelLayout: { SingleItemOffers: [], SingleItemStoreOffers: [], SingleItemOffersRemainingDurationInSeconds: 3600 } }), source: 'v3', v2Status: 0 };
      },
      wallet: async () => result(200, { Balances: {} }),
    };
    const platform = memoryPlatform();
    const statuses: string[] = [];
    const shop = new ShopService(api, { skin: () => undefined }, { onChange: (v) => statuses.push(v.status), onError: () => undefined, isOwnedLevel: () => false, onWishlistHit: () => undefined, afterRefresh: () => undefined }, new WishlistStore('w.json', platform.json), 's.json', platform);
    try {
      shop.start(ME2);
      await until(() => shop.view.status === 'loading');
      session.generation++;
      release();
      await until(() => shop.view.status !== 'loading');
      expect(shop.view.status).toBe('idle');
      expect(statuses.at(-1)).toBe('idle');
      // Same account still shown: another fetch is scheduled.
      expect((shop as any).timer).not.toBeNull();
    } finally {
      shop.stop();
    }
  });
});

describe('two signed-in accounts after the reset (mock server)', () => {
  let mock: MockHandle;
  beforeAll(async () => {
    mock = await startMockServer({ quiet: true, lockDir: path.join(os.tmpdir(), `sexyval-test-resume2-${process.pid}`) });
    mock.setPhase('idle');
  });
  afterAll(() => mock.close());

  it('each account gets its own new store, a switch never shows the other one, and the widget follows', async () => {
    const A = ME;
    const B = 'b2b2b2b2-0000-4000-8000-0000000000b2';
    const label: Record<string, string> = { [A]: 'Vibe#0001', [B]: 'Second#0002' };
    let active = A;
    const session = new RiotSession({
      lockfilePath: path.join(os.tmpdir(), 'no-such-lockfile'),
      overridePd: `${mock.base}/pd`,
      overrideGlz: `${mock.base}/glz`,
      overrideShared: `${mock.base}/shared`,
      loadCache: async () => ({ version: 'release-09.10-shipping-1-1' }),
      signin: {
        hasAccount: () => true,
        reauth: async () => true,
        getTokens: async () => ({ accessToken: SIGNIN_ACCESS, entitlement: ENT, subject: active, region: 'eu', label: label[active] }),
      },
    });
    const api = new RiotApi(session, () => undefined);
    // A gate in front of the storefront, to switch accounts while a request is in flight.
    let gate: Promise<void> = Promise.resolve();
    const gated: StoreApi = { session, storefront: async (p) => (await gate, api.storefront(p)), wallet: (p) => api.wallet(p) };

    const platform = memoryPlatform();
    const yesterday = (puuid: string, offer: string): ShopView => ({ status: 'done', daily: [{ offerId: offer, levelId: offer, name: offer, cost: 1775 }], dailyEndsAt: Date.now() - 60_000, fetchedAt: Date.now() - 10 * 3600_000, wallet: null, puuid });
    platform.files.set('store-cache.json', JSON.stringify({ [A]: yesterday(A, 'A-yesterday'), [B]: yesterday(B, 'B-yesterday') }));

    const widgetStores: { puuid: string; label: string; items: string[] }[] = [];
    const { WidgetFeed } = await import('../mobile/live/widget');
    const widget = new WidgetFeed(
      { setStore: async (o) => void widgetStores.push(((j) => ({ puuid: j.puuid, label: j.label, items: j.items.map((i: any) => i.levelId) }))(JSON.parse(o.json))), setSkins: async () => undefined, configure: async () => undefined, clear: async () => undefined, takeCaptures: async () => ({ json: '[]' }) },
      { active: () => ({ id: active, puuid: active, region: 'eu', label: label[active] }) } as any,
      { info() {}, warn() {}, error() {}, debug() {} },
    );
    const emitted: { shown: string; puuid?: string; offers: string[] }[] = [];
    let shown = A;
    const shop = new ShopService(
      gated,
      { skin: () => undefined },
      {
        onChange: (v) => {
          emitted.push({ shown, puuid: v.puuid, offers: v.daily.map((i) => i.offerId) });
          widget.shop(v);
        },
        onError: () => undefined,
        isOwnedLevel: () => false,
        onWishlistHit: () => undefined,
        afterRefresh: () => undefined,
      },
      new WishlistStore('wishlist.json', platform.json),
      'store-cache.json',
      platform,
    );
    await shop.loadCache();
    const fresh = (puuid: string) => shop.view.status === 'done' && !shop.view.cached && shop.view.puuid === puuid;
    /** What the game loop does when it connects as `who` (core/loop.ts onConnected), after a night away. */
    const connect = async (who: string, overnight = false) => {
      active = who;
      shown = who;
      await session.ensure();
      expect(session.puuid).toBe(who);
      if (overnight) {
        expireToken(session);
        (api as any).lastForcedRefresh = 0; // hours since the last forced refresh
      }
      shop.start(who);
    };
    try {
      // Account A after the reset: its own saved store first, then today's.
      await connect(A, true);
      expect(shop.view).toMatchObject({ puuid: A, cached: true, daily: [{ offerId: 'A-yesterday' }] });
      await until(() => fresh(A));
      const genA = session.generation;

      // Switch to B (fresh tokens, as a switch mints them): B's saved store at once (never A's), then B's new one.
      await connect(B);
      expect(session.isCurrent(genA)).toBe(false); // a real switch still is one
      expect(shop.view).toMatchObject({ puuid: B, cached: true, daily: [{ offerId: 'B-yesterday' }] });
      await until(() => fresh(B));
      expect(shop.view.dailyEndsAt!).toBeGreaterThan(Date.now());

      // B left open overnight: its tokens expire too, and the store still comes back fresh on resume.
      expireToken(session);
      (api as any).lastForcedRefresh = 0;
      const genB = session.generation;
      await shop.refresh();
      expect(fresh(B)).toBe(true);
      expect(session.isCurrent(genB)).toBe(true);

      // Back to A, and to B again while A's request is still in flight: A's answer is never shown for B.
      let release!: () => void;
      gate = new Promise<void>((r) => (release = r));
      await connect(A);
      await until(() => shop.view.status === 'loading');
      await connect(B);
      release();
      await until(() => fresh(B));
      await new Promise((r) => setTimeout(r, 50));
      expect(shop.view.puuid).toBe(B);

      // Every view sent to the screen belonged to the account shown at the time.
      for (const e of emitted) expect(e.puuid).toBe(e.shown);
      // The widget only ever got the active account's store, never yesterday's after today's, and ends on B's.
      expect(widgetStores.length).toBeGreaterThan(0);
      for (const w of widgetStores) expect(w.label).toBe(label[w.puuid]);
      expect(widgetStores.at(-1)).toMatchObject({ puuid: B });
      expect(widgetStores.at(-1)!.items).not.toContain('b-yesterday');
      const lastA = widgetStores.filter((w) => w.puuid === A).at(-1)!;
      expect(lastA.items).not.toContain('a-yesterday');
    } finally {
      shop.stop();
    }
  });
});
