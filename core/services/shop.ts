import type { ShopItem, ShopView } from '../../shared/types';
import { HttpError, type HttpResult, type Platform } from '../platform';
import { nextFetchAt } from '../../shared/storeArchive';
import { storeErrorText } from '../../shared/storeErrors';
import type { WishlistStore } from './wishlist';
import type { WishHit } from '../../shared/wishlist';
import { sharedNamePrefix } from '../../shared/contentNames';

export const VP = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741';
export const RAD = 'e59aa87c-4cbf-517a-5983-6e81511be9b7';
export const KC = '85ca954a-41f2-ce94-9b45-8ca3dd39a00d';
const SKIN_TYPE = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';

/** The Riot calls the store needs. Desktop: RiotApi (main/riot/api.ts); its session decides whose store it is. */
export interface StoreApi {
  readonly session: { readonly puuid: string | null; readonly generation: number; isCurrent(gen: number): boolean };
  storefront(puuid: string): Promise<{ res: HttpResult; source: string; v2Status: number }>;
  wallet(puuid: string): Promise<HttpResult>;
}

/** Store offers name level ids; this resolves one to its skin. Desktop: AssetService (main/services/assets.ts). */
export interface SkinLookup {
  /** `partial`: a name only (Riot's content list), no picture yet; the item stays pending so the shop keeps checking. */
  skin(levelId: string | null | undefined): { skinId?: string; name: string; icon?: string; iconAlts?: string[]; tier?: { name: string; icon?: string; color?: string }; partial?: boolean } | undefined;
  /** Re-download the skin index (throttled by the implementation); true when it learned new skins. */
  refresh?(): Promise<boolean>;
}

export type ShopPlatform = Pick<Platform, 'http' | 'json' | 'log' | 'assetUrl'>;

function costOf(cost: any, currency = VP): number {
  if (!cost || typeof cost !== 'object') return 0;
  const v = cost[currency];
  if (typeof v === 'number') return v;
  const first = Object.values(cost).find((x) => typeof x === 'number');
  return typeof first === 'number' ? first : 0;
}

function secs(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Date.now() + n * 1000 : undefined;
}

function item(assets: SkinLookup, offerId: string, levelId: string, extra: Partial<ShopItem>): ShopItem {
  const skin = assets.skin(levelId);
  return { offerId, levelId: levelId.toLowerCase(), skinId: skin?.skinId, name: skin?.name ?? 'New skin', icon: skin?.icon, iconAlts: skin?.iconAlts, tier: skin?.tier, cost: 0, ...(skin && !skin.partial ? {} : { pending: true }), ...extra };
}

/**
 * One v2 bundle entry. A 0 DiscountedPrice is real: Riot gives some items away with the bundle (Prime 3.0's
 * Kunai is DiscountPercent 1 = 100% off), so 0 must not fall back to the base price.
 */
function bundleItem(assets: SkinLookup, x: any): ShopItem {
  const base = Number(x?.BasePrice) || 0;
  const raw = Number(x?.DiscountPercent) || 0;
  const pct = Math.round(raw * (raw <= 1 ? 100 : 1));
  const dp = x?.DiscountedPrice;
  const cost = typeof dp === 'number' && Number.isFinite(dp) && (dp > 0 || pct >= 100) ? dp : pct >= 100 ? 0 : base;
  return item(assets, String(x.Item.ItemID), String(x.Item.ItemID), { cost, baseCost: base || undefined, discountPercent: pct || undefined });
}

export function parseStorefront(sf: any, assets: SkinLookup): Pick<ShopView, 'daily' | 'dailyEndsAt' | 'night' | 'bundles'> {
  const panel = sf?.SkinsPanelLayout ?? {};
  const ids: string[] = Array.isArray(panel.SingleItemOffers) ? panel.SingleItemOffers : [];
  const offers: any[] = Array.isArray(panel.SingleItemStoreOffers) ? panel.SingleItemStoreOffers : [];
  const daily: ShopItem[] = (ids.length ? ids : offers.map((o) => o?.OfferID))
    .filter(Boolean)
    .map((id: string) => {
      const offer = offers.find((o) => o?.OfferID === id);
      return item(assets, id, offer?.Rewards?.[0]?.ItemID ?? id, { cost: costOf(offer?.Cost) });
    });

  let night: ShopView['night'];
  const bonus = sf?.BonusStore;
  const bonusOffers: any[] = Array.isArray(bonus?.BonusStoreOffers) ? bonus.BonusStoreOffers : [];
  if (bonusOffers.length) {
    night = {
      endsAt: secs(bonus?.BonusStoreRemainingDurationInSeconds),
      items: bonusOffers.map((b) => {
        const offer = b?.Offer ?? {};
        const levelId = offer?.Rewards?.[0]?.ItemID ?? offer?.OfferID ?? '';
        const base = costOf(offer?.Cost);
        return item(assets, String(b?.BonusOfferID ?? offer?.OfferID ?? levelId), levelId, {
          cost: costOf(b?.DiscountCosts) || base,
          baseCost: base,
          discountPercent: Number(b?.DiscountPercent) || undefined,
        });
      }),
    };
  }

  // Bundles: Storefront.ts bundleSchema. Items[] (v2) or ItemOffers[] (nullable).
  const bundlesRaw: any[] = Array.isArray(sf?.FeaturedBundle?.Bundles) ? sf.FeaturedBundle.Bundles : sf?.FeaturedBundle?.Bundle ? [sf.FeaturedBundle.Bundle] : [];
  const bundles = bundlesRaw.map((b) => {
    let items: ShopItem[] = [];
    if (Array.isArray(b?.Items) && b.Items.length) {
      items = b.Items.filter((x: any) => String(x?.Item?.ItemTypeID ?? '').toLowerCase() === SKIN_TYPE).map((x: any) =>
        bundleItem(assets, x),
      );
    } else if (Array.isArray(b?.ItemOffers)) {
      items = b.ItemOffers.filter((x: any) => String(x?.Offer?.Rewards?.[0]?.ItemTypeID ?? '').toLowerCase() === SKIN_TYPE).map((x: any) => {
        const lvl = String(x.Offer.Rewards[0].ItemID);
        const base = costOf(x.Offer?.Cost);
        const pct = Number(x.DiscountPercent) || 0;
        return item(assets, String(x.BundleItemOfferID ?? lvl), lvl, { cost: pct >= 100 ? 0 : costOf(x.DiscountedCost) || base, baseCost: base, discountPercent: pct || undefined });
      });
    }
    return {
      id: String(b?.DataAssetID ?? b?.ID ?? ''),
      name: 'Featured bundle',
      endsAt: secs(b?.DurationRemainingInSeconds),
      items,
      total: costOf(b?.TotalDiscountedCost) || undefined,
      totalBase: costOf(b?.TotalBaseCost) || undefined,
    };
  });
  return { daily, dailyEndsAt: secs(panel.SingleItemOffersRemainingDurationInSeconds), night, bundles };
}

const PENDING_RETRY_MS = 30 * 60 * 1000;

function hasPending(v: Pick<ShopView, 'daily' | 'night' | 'bundles'>): boolean {
  return v.daily.some((i) => i.pending) || !!v.night?.items.some((i) => i.pending) || !!v.bundles?.some((b) => b.items.some((i) => i.pending));
}

export interface ShopHooks {
  onChange: (v: ShopView) => void;
  onError: (msg: string) => void;
  isOwnedLevel: (levelId: string) => boolean;
  onWishlistHit: (hits: WishHit[], puuid: string) => void;
  /** Fresh storefront parsed and decorated (feeds the price book). */
  onLoaded?: (view: ShopView) => void;
  /** The raw storefront JSON for this account (feeds the bundle archive and shop history). */
  onRaw?: (sf: any, puuid: string) => void;
  /** Called after any successful refresh (owned items may have changed after a purchase). */
  afterRefresh: (walletChanged: boolean) => void;
}

export class ShopService {
  view: ShopView = { status: 'idle', daily: [], wallet: null };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private puuid: string | null = null;
  private bundleNames = new Map<string, { name: string; icon?: string }>();
  /** Last good store per account (store-cache.json): shown, labeled with its time, when a refresh fails. */
  private cache: Record<string, ShopView> = {};

  constructor(
    private readonly api: StoreApi,
    private readonly assets: SkinLookup,
    private readonly hooks: ShopHooks,
    readonly wish: WishlistStore,
    private readonly cacheFile: string,
    private readonly platform: ShopPlatform,
  ) {}

  async loadCache(): Promise<void> {
    const c = await this.platform.json.readJson<Record<string, ShopView>>(this.cacheFile, {});
    this.cache = c && typeof c === 'object' && !Array.isArray(c) ? c : {};
    for (const p of Object.keys(this.cache)) if (!this.saved(p)) delete this.cache[p];
  }

  saved(puuid: string): ShopView | undefined {
    const c = this.cache[puuid];
    if (c?.puuid !== puuid || !Array.isArray(c.daily) || !c.daily.length || !c.daily.every(i => i && typeof i === 'object')) return;
    if (c.bundles && (!Array.isArray(c.bundles) || !c.bundles.every(b => Array.isArray(b?.items)))) return;
    if (c.night && !Array.isArray(c.night.items)) return;
    return { ...c, status: 'done', cached: true, error: undefined };
  }

  clearSaved() {
    this.cache = {};
    this.lifecycle++;
  }

  private get who(): string | null {
    return this.puuid ?? this.api.session.puuid;
  }

  /** `account`: whose watchlist, when nobody is signed in right now (the list itself is local). */
  async toggleWish(skinId: string, account?: string): Promise<string[]> {
    const puuid = account ?? this.who;
    if (!puuid) return this.wish.ids(null);
    const ids = await this.wish.toggle(puuid, skinId);
    this.decorate();
    this.hooks.onChange(this.view);
    return ids;
  }

  get wishlistIds(): string[] {
    return this.wish.ids(this.who);
  }

  start(puuid: string): void {
    if (this.puuid === puuid && this.view.status !== 'idle') return;
    const switched = this.puuid !== puuid;
    this.puuid = puuid;
    // Another account's failures are news again.
    if (switched) this.lastToast = null;
    // Another account: its own cached store (or nothing) right away, never the previous account's.
    if (switched) {
      const c = this.saved(puuid);
      this.view = c ? { ...c, status: 'done', cached: true, error: undefined } : { status: 'idle', daily: [], wallet: null };
      this.decorate();
      this.hooks.onChange(this.view);
    }
    void this.refresh();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.puuid = null;
    this.lifecycle++;
    this.queued = false;
    if (this.view.status !== 'idle') {
      this.view = { status: 'idle', daily: [], wallet: null };
      this.hooks.onChange(this.view);
    }
  }

  /** Cached valorant-api bundle name/art, if known. */
  bundleInfo(id: string): { name: string; icon?: string } | undefined {
    return this.bundleNames.get(id);
  }

  /** After a game update: new bundles get their names from a fresh lookup. */
  clearBundleNames(): void {
    for (const [k, v] of this.bundleNames) if (v.name === 'Featured bundle') this.bundleNames.delete(k);
  }

  async bundleName(id: string): Promise<{ name: string; icon?: string }> {
    const hit = this.bundleNames.get(id);
    if (hit) return hit;
    try {
      const r = await this.platform.http.request(`https://valorant-api.com/v1/bundles/${id}`, { timeoutMs: 10000 });
      const v = { name: r.json?.data?.displayName ?? 'Featured bundle', icon: this.platform.assetUrl(r.json?.data?.displayIcon) };
      // A 404 (bundle newer than valorant-api.com) is retried after the next game update, not cached for good.
      if (r.status === 200) this.bundleNames.set(id, v);
      return v;
    } catch {
      return { name: 'Featured bundle' };
    }
  }

  /** Owned + wishlist flags on every item. */
  private decorate(): void {
    const wish = new Set(this.wish.ids(this.who));
    const mark = (i: ShopItem) => {
      i.owned = i.levelId ? this.hooks.isOwnedLevel(i.levelId) : false;
      i.watched = !!i.skinId && wish.has(i.skinId);
    };
    this.view.daily.forEach(mark);
    this.view.night?.items.forEach(mark);
    this.view.bundles?.forEach((b) => b.items.forEach(mark));
  }

  refreshOwnedFlags(): void {
    this.decorate();
    this.hooks.onChange(this.view);
  }

  private lifecycle = 0;
  /** The failure last shown as a toast, cleared by a successful refresh. */
  private lastToast: string | null = null;
  private running = false;
  private queued = false;

  /**
   * Overlapping calls coalesce: one more refresh runs right after the current one. `minAgeMs` (the refresh button):
   * a store fetched for this account less than that long ago is the answer, so tapping Refresh again and again
   * doesn't send Riot a storefront and a wallet call per tap (AND-007).
   */
  async refresh(opts: { minAgeMs?: number } = {}): Promise<ShopView> {
    const who = this.puuid ?? this.api.session.puuid;
    if (opts.minAgeMs && this.view.status === 'done' && !this.view.cached && who && this.view.puuid === who && Date.now() - (this.view.fetchedAt ?? 0) < opts.minAgeMs) {
      this.hooks.onChange(this.view);
      return this.view;
    }
    // A press of the refresh button always gets told how it went, even if the same failure was shown before.
    if (opts.minAgeMs) this.lastToast = null;
    if (this.running) {
      this.queued = true;
      return this.view;
    }
    this.running = true;
    try {
      return await this.doRefresh();
    } finally {
      this.running = false;
      if (this.queued) {
        this.queued = false;
        void this.refresh();
      }
    }
  }

  /** The asset index loads in parallel with the first storefront; names and art are filled in by one more pass. */
  reresolve(): void {
    if (this.view.status !== 'idle') void this.refresh();
  }

  private async doRefresh(): Promise<ShopView> {
    const puuid = this.puuid ?? this.api.session.puuid;
    if (!puuid) {
      this.view = { ...this.view, status: 'error', error: 'Not signed in: start the Riot Client or sign in (Settings > Accounts)' };
      this.hooks.onChange(this.view);
      return this.view;
    }
    // A manual refresh can arrive before start() has installed the new account's view.
    if (this.view.puuid && this.view.puuid !== puuid) {
      this.view = { status: 'idle', daily: [], wallet: null };
    }
    const lifecycle = this.lifecycle;
    const prevVp = this.view.wallet?.vp;
    const gen = this.api.session.generation;
    // A result for another account than the one now shown is never committed (switch mid-request).
    const stale = () => lifecycle !== this.lifecycle || !this.api.session.isCurrent(gen) || (!!this.puuid && this.puuid !== puuid);
    const before = this.view;
    const loading: ShopView = { ...before, status: 'loading', error: undefined };
    this.view = loading;
    this.hooks.onChange(this.view);
    // A dropped answer must not leave the store on "loading" with nothing scheduled: the refresh button is
    // disabled while loading, so the old store would stay up until the app restarts. If nothing else has
    // replaced the view (start() for another account does), put it back and, for the same account, look again.
    const discard = (): ShopView => {
      this.platform.log.info('store: account changed during refresh, discarding');
      if (this.view !== loading) return this.view;
      this.view = before;
      this.hooks.onChange(this.view);
      if (this.puuid === puuid) {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.refresh(), 5_000);
      }
      return this.view;
    };
    try {
      const [{ res, source, v2Status }, wallet] = await Promise.all([
        this.api.storefront(puuid),
        this.api.wallet(puuid).catch((e) => {
          this.platform.log.warn('wallet failed', e);
          return null;
        }),
      ]);
      if (stale()) return discard();
      let parsed = parseStorefront(res.json, this.assets);
      // A skin the index doesn't know (a bundle that dropped after the cached copy): fetch the index again
      // right away instead of waiting out its 24 h cache. If valorant-api.com itself hasn't added the skin yet,
      // schedule() keeps re-checking every 30 minutes until it has.
      if (hasPending(parsed) && this.assets.refresh && (await this.assets.refresh().catch(() => false))) parsed = parseStorefront(res.json, this.assets);
      for (const b of parsed.bundles ?? []) {
        const n = await this.bundleName(b.id);
        // Not on valorant-api.com yet: name it after what its skins' names share ("Prime Warden", "Prime Ghost" → "Prime").
        const known = b.items.filter((i) => i.name !== 'New skin').map((i) => i.name);
        b.name = this.bundleNames.has(b.id) ? n.name : (sharedNamePrefix(known) ?? n.name);
        b.icon = n.icon;
      }
      if (stale()) return discard();
      const previous = this.saved(puuid);
      if ((!parsed.daily.length && !parsed.bundles?.length && !parsed.night?.items.length) || (previous && parsed.daily.length < previous.daily.length)) throw new Error('Incomplete store. Try again shortly.');
      const bal = wallet?.json?.Balances ?? null;
      if (previous?.wallet && (!bal || bal[VP] == null)) throw new Error('Wallet unavailable. Try again shortly.');
      this.view = {
        status: 'done',
        ...parsed,
        wallet: bal ? { vp: Number(bal[VP]) || 0, rad: Number(bal[RAD]) || 0, kc: Number(bal[KC]) || 0 } : null,
        fetchedAt: Date.now(),
        source,
        v2Status,
        puuid,
      };
      this.cache[puuid] = { ...this.view, wallet: this.view.wallet };
      this.lastToast = null;
      void this.platform.json.writeJson(this.cacheFile, this.cache);
      this.decorate();
      this.hooks.onLoaded?.(this.view);
      this.hooks.onRaw?.(res.json, puuid);
      this.checkWishlist(puuid);
      this.schedule();
      this.hooks.afterRefresh(prevVp != null && this.view.wallet?.vp !== prevVp);
    } catch (e) {
      if (stale()) return discard();
      // Riot's raw answer (path with the puuid, JSON) goes to the log and Debug, the player gets plain copy (AND-006).
      this.platform.log.warn(e instanceof HttpError ? `store refresh failed: HTTP ${e.status} on ${e.path}` : 'store refresh failed', e instanceof HttpError ? e.body.slice(0, 160) : e);
      const msg = storeErrorText(e instanceof HttpError ? e.status : undefined, (e as Error)?.message);
      // Keep the last good items on screen (this account's cache if nothing is showing); never a blank page.
      const base = this.view.daily.length || !this.cache[puuid] ? this.view : this.cache[puuid];
      this.view = { ...base, status: 'error', cached: base.daily.length > 0, error: msg };
      // The minute-by-minute retries of one outage toast once, not every minute (a new kind of failure toasts again).
      if (msg !== this.lastToast) this.hooks.onError(msg);
      this.lastToast = msg;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.refresh(), 60_000);
    }
    this.hooks.onChange(this.view);
    return this.view;
  }

  /** Fresh data only (this runs after a successful fetch); deduplicated per store appearance. */
  private checkWishlist(puuid: string): void {
    const hits = this.wish.check(puuid, this.view, true);
    if (hits.length) this.hooks.onWishlistHit(hits, puuid);
  }

  /** A minute after the next daily / bundle / night market rotation, and at least hourly (shared/storeArchive.ts). */
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    const now = Date.now();
    const ends = [this.view.dailyEndsAt, this.view.night?.endsAt, ...(this.view.bundles ?? []).map((b) => b.endsAt)];
    let delay = Math.min(Math.max(nextFetchAt(now, ends, this.view.fetchedAt ?? now) - now, 10_000), 2 ** 31 - 1);
    // Unnamed skins or bundle: look again in 30 minutes (the asset refresh is throttled to 15).
    if (hasPending(this.view) || this.view.bundles?.some((b) => !this.bundleNames.has(b.id))) delay = Math.min(delay, PENDING_RETRY_MS);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }
}
