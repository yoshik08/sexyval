// Saved views around the app's RPCs, shared by desktop (main/main.ts) and Android (mobile/app.ts): a saved answer is
// served while it is fresh, a stale or offline one is shown with its time, writes drop what they changed, and nothing
// crosses accounts. Extracted from mobile/app.ts (Android 3.0), so both apps keep one copy of each rule.
import { CACHE_LIMITS } from '../shared/cacheStorage';
import type { CacheStats } from '../shared/savedViews';
import { ruleFor, ttlFor, withLivePenalty } from '../shared/savedViews';
import type { AppState, ShopView } from '../shared/types';
import { careerQueue } from '../shared/career';
import type { App } from './app';
import { getSettings } from './settings';
import type { ViewCache } from './services/viewCache';

const NO_ITEMS = { levels: [], chromas: [], buddies: [], sprays: [], cards: [], titles: [], agents: [], buddyInstances: {}, shapes: {} };
export const EMPTY_OWNED = { status: 'idle', ...NO_ITEMS };
const EMPTY_SHOP: ShopView = { status: 'idle', daily: [], wallet: null };

/** What a write changes: those saved views go, so the next read shows the result. */
const WRITES: Record<string, string[]> = {
  'progress:activate': ['progress:get'],
  'loadout:apply': ['loadout:get', 'profile:get', 'owned:get'],
  'hub:friendRequest': ['hub:friends'],
  'hub:cancelRequest': ['hub:friends'],
};
/** Actions that need a live session for the account on screen. */
const NEEDS_SESSION = new Set([...Object.keys(WRITES), 'wishlist:toggle', 'party:action']);
/** Reads whose first argument is a player: a Riot ID becomes the PUUID, so both share one saved view. */
const BY_PLAYER = new Set(['profile:get', 'profile:viewing', 'profile:header', 'profile:more', 'mmr:chip', 'mmr:get', 'mmr:team', 'perf:form', 'lifetime:get']);
const PUUID = /^[0-9a-f-]{36}$/i;

export interface SavedAppOptions {
  /** Keeps a test server's views apart from Riot's: 'riot', or the mock server. */
  prefix: string;
  emit(event: string, value: unknown): void;
  /** The device has a network. */
  online(): boolean;
  /**
   * Startup: waits (briefly, capped by the shell) while the first sign-in check is still running. 'owner': until it is
   * known whose data to show; 'session': until that account can make requests. Android knows its account at once.
   */
  settle?(until: 'owner' | 'session'): Promise<void>;
  /** The watchlist can be changed with nobody signed in: it is a local list (desktop). */
  localWishlist?: boolean;
  /** Not now for work nobody asked for (Valorant is running). */
  busy?(): boolean;
  /** Someone is looking (Android rests in the background). */
  visible?(): boolean;
  /** Usage by category; clears one ('all': every one) or changes the limit first. */
  storage(clear?: string, limitMb?: number): Promise<CacheStats>;
  /** A saved sign-in was removed, its saved views with it. */
  onRemoved?(puuid: string): void;
  /** The error for a method this platform doesn't have. */
  missing(method: string): string;
  /** Riot ID -> PUUID, learned from answers and kept across restarts. */
  ids?: { load(): Promise<Record<string, string>>; save(v: Record<string, string>): void };
}

export class SavedApp {
  owner: string | undefined;
  private app: App | null = null;
  private offlineOwned: unknown;
  private matchActive = false;
  private ids = new Map<string, string>();

  constructor(readonly cache: ViewCache, private readonly o: SavedAppOptions) {
    void o.ids?.load().then((v) => {
      for (const [k, p] of Object.entries(v ?? {})) if (PUUID.test(p) && !this.ids.has(k)) this.ids.set(k, p);
    }).catch(() => undefined);
  }

  attach(app: App): void {
    this.app = app;
  }

  /** The account whose data is on screen. Everything saved for the last one stops here. */
  select(next: string | undefined): boolean {
    if (this.owner === next) return false;
    this.owner = next;
    this.matchActive = false;
    this.cache.select(next ? `${this.o.prefix}:${next}` : '', next);
    this.offlineOwned = undefined;
    const app = this.app;
    if (app) {
      this.o.emit('owned', EMPTY_OWNED);
      this.o.emit('wishlist', next ? app.shop.wish.ids(next) : []);
      this.o.emit('shop', (next && app.shop.saved(next)) || EMPTY_SHOP);
    }
    if (next) void this.cache.peek('owned:get', []).then((e) => {
      if (!e || this.owner !== next || (this.app?.owned.account === next && this.app.owned.state.status === 'ready' && !this.app.owned.state.error)) return;
      this.offlineOwned = { ...e.data, savedAt: e.at };
      this.o.emit('owned', this.offlineOwned);
    });
    return true;
  }

  /** An event on its way to the UI: saved where it is a full answer, replaced by the saved one where it is empty. */
  outgoing(event: string, v: unknown): { send: boolean; value?: unknown } {
    const { app, owner } = this;
    if (!app || !owner) return { send: true, value: v };
    if (event === 'mmr-team' && app.session.puuid === owner) {
      const team = v as { puuid: string };
      void this.cache.save('mmr:team', [team.puuid], team);
    }
    if (event === 'owned' && v === app.owned.state) {
      const state = app.owned.state;
      if (app.owned.account === owner && state.status === 'ready' && !state.error && state.levels.length) {
        this.offlineOwned = undefined;
        void this.cache.save('owned:get', [], state);
      } else if (this.offlineOwned) return { send: true, value: this.offlineOwned };
      else if (app.owned.account && app.owned.account !== owner) return { send: false };
    }
    if (event === 'shop') {
      const shop = v as ShopView;
      if (shop.puuid && shop.puuid !== owner) return { send: false };
      if (!shop.daily.length && !shop.error) return { send: true, value: app.shop.saved(owner) ?? v };
    }
    return { send: true, value: v };
  }

  /** Every game state: a match that just ended changes your rank, history and progress. */
  onState(s: AppState): void {
    if (this.matchActive && s.phase === 'idle' && this.owner && s.conn.puuid === this.owner) {
      this.cache.expire();
      this.app?.api?.forget?.(this.owner);
      this.o.emit('cache:expired', this.owner);
    }
    this.matchActive = s.phase === 'ingame';
  }

  shop(): ShopView {
    const v = this.app!.shop.view;
    return this.owner && v.puuid !== this.owner ? this.app!.shop.saved(this.owner) ?? EMPTY_SHOP : v;
  }

  private owned(): unknown {
    const a = this.app!;
    if (a.owned.account === this.owner && a.owned.state.status === 'ready' && !a.owned.state.error) return a.owned.state;
    return this.offlineOwned ?? (a.owned.account === this.owner ? a.owned.state : EMPTY_OWNED);
  }

  async info(clear?: string, limitMb?: number): Promise<CacheStats> {
    const limit = limitMb && CACHE_LIMITS.includes(limitMb) ? limitMb : undefined;
    // Only that category: other screens keep what they are reading and what waits to be saved.
    if (clear) {
      // Riot IDs learned from answers are part of Players; their file goes with the rest.
      if (clear === 'all' || clear === 'Players') this.ids.clear();
      await this.app?.forgetCached?.(clear);
      await this.cache.cleared(clear);
    }
    if (clear === 'all' || clear === 'Collection') this.offlineOwned = undefined;
    if (clear === 'all' || clear === 'Store') this.app?.shop.clearSaved();
    return this.o.storage(clear, limit);
  }

  private learn(query: unknown, v: any): void {
    if (!v || typeof v !== 'object' || typeof v.puuid !== 'string' || !PUUID.test(v.puuid)) return;
    const names = [v.name && `${v.name}#${v.tag ?? ''}`, typeof query === 'string' && !PUUID.test(query) && (!v.name || query.trim().toLowerCase() === `${v.name}#${v.tag ?? ''}`.toLowerCase()) && query.trim()];
    let changed = false;
    for (const n of names) {
      if (!n) continue;
      const key = n.toLowerCase();
      if (this.ids.get(key) === v.puuid) continue;
      this.ids.delete(key);
      this.ids.set(key, v.puuid);
      changed = true;
    }
    while (this.ids.size > 300) this.ids.delete(this.ids.keys().next().value!);
    if (changed) this.o.ids?.save(Object.fromEntries(this.ids));
  }

  async rpc(method: string, ...args: unknown[]): Promise<any> {
    const peek = method === 'cache:peek';
    const force = method === 'cache:refresh';
    if (peek || force) {
      method = String(args.shift());
      if (!ruleFor(method)) return null;
    }
    if (!this.owner && (ruleFor(method) || method === 'wishlist:get')) await this.o.settle?.('owner');
    if (method === 'profile:warm') return this.warm(args[0], args[1]);
    if ((method === 'profile:get' || method === 'profile:viewing') && args[1] == null) args[1] = careerQueue(getSettings().historyQueue);
    // "Name#TAG" and the PUUID are the same player: one saved view, one request in flight. The Riot ID is looked up
    // again when the answer turns out to carry another name (IDs can change hands).
    let typed: string | undefined;
    if (BY_PLAYER.has(method) && typeof args[0] === 'string' && !PUUID.test(args[0])) {
      const known = this.ids.get(args[0].trim().toLowerCase());
      if (known) {
        typed = args[0];
        args[0] = known;
      }
    }
    if (peek) {
      const entry = await this.cache.peek(method, args);
      return entry ? this.now(method, { ...entry.data, savedAt: entry.at }) : null;
    }
    const a = this.app!;
    if (method === 'cache:info') return this.info(args[0] as string | undefined, args[1] as number | undefined);
    if (method === 'cache:sync') return this.sync();
    if (method === 'wishlist:get' && this.owner) return a.shop.wish.ids(this.owner);
    if (method === 'owned:get') return this.owned();
    if (!Object.prototype.hasOwnProperty.call(a.rpc, method)) throw new Error(this.o.missing(method));
    const who = this.owner;
    let gen = a.session.generation;
    // Still signing in (or offline) when this started: the first session for the same account is not a switch.
    let early = !!who && a.session.puuid !== who;
    const current = () => {
      if (this.owner !== who) return false;
      if (early && a.session.puuid === who) {
        early = false;
        gen = a.session.generation;
      }
      return a.session.isCurrent(gen);
    };
    const run = async () => {
      if (early && ruleFor(method)) await this.o.settle?.('session');
      if (ruleFor(method) && method !== 'lineups:library' && (!who || a.session.puuid !== who || !(this.o.visible?.() ?? true) || !this.o.online())) throw new Error('Offline. Try again when connected.');
      return a.rpc[method](...args);
    };
    if (ruleFor(method)) {
      if (force) {
        // Past every cache on the way: the reads shared for 45 s, and the services' own five minutes.
        if (BY_PLAYER.has(method) && typeof args[0] === 'string' && PUUID.test(args[0])) a.api?.forget?.(args[0]);
        const flag = ruleFor(method)!.force;
        if (flag != null) args[flag] = true;
      }
      const v = await this.cache.read(method, args, run, current, force);
      if (typed && v?.name && `${v.name}#${v.tag ?? ''}`.toLowerCase() !== typed.trim().toLowerCase()) {
        this.ids.delete(typed.trim().toLowerCase());
        return this.rpc(force ? 'cache:refresh' : method, ...(force ? [method] : []), typed, ...args.slice(1));
      }
      if (method.startsWith('profile:')) this.learn(typed ?? args[0], v);
      return this.now(method, v);
    }
    if (method === 'wishlist:toggle' && this.o.localWishlist && who) return a.shop.toggleWish(String(args[0] ?? '').slice(0, 64), who);
    if (NEEDS_SESSION.has(method) && (!who || a.session.puuid !== who || !this.o.online())) throw new Error('Reconnect before making changes.');
    const gone = method === 'accounts:remove' ? a.rpc['accounts:list']() as { id: string; puuid?: string }[] : [];
    const result = await run();
    const written = WRITES[method];
    if (written) {
      const changed = () => !current();
      if (changed()) throw new Error('Account changed.');
      await this.cache.invalidate(written);
      if (changed()) throw new Error('Account changed.');
      if (method === 'loadout:apply' || method === 'progress:activate') await this.cache.save(written[0], [], result);
    }
    // Whose rows to expect, when a Riot ID is already known.
    if (method === 'profile:viewing') return PUUID.test(String(args[0])) ? args[0] : null;
    const removed = gone.find((x) => x.id === args[0])?.puuid;
    if (removed) {
      await this.cache.forget(`${this.o.prefix}:${removed}`);
      this.o.onRemoved?.(removed);
    }
    return result;
  }

  /** Match rows saved before their details came are completed from this device. A saved team estimate carries no party penalty: yours, as it is now, goes on when it is read. */
  private async now(method: string, v: any): Promise<any> {
    if ((method === 'profile:get' || method === 'profile:more') && Array.isArray(v?.matches)) return (await this.app?.completeRows?.(v)) ?? v;
    if (method !== 'mmr:team' || !v) return v;
    const mine = v.puuid === this.owner && this.app?.session.puuid === this.owner;
    return withLivePenalty(v, mine ? this.app?.partyPenalty?.() : undefined);
  }

  /**
   * Career is idle: the players you looked up last are read from disk into memory, so opening one is instant, and the
   * first two whose copy is old are refreshed, one after the other, behind everything else.
   */
  private async warm(ids: unknown, queue: unknown): Promise<number> {
    const list = (Array.isArray(ids) ? ids : []).slice(0, 5).map((x) => String(x).slice(0, 64));
    const q = typeof queue === 'string' ? queue : careerQueue(getSettings().historyQueue);
    const who = this.owner;
    const stale: string[] = [];
    let warmed = 0;
    for (const x of list) {
      const id = PUUID.test(x) ? x : this.ids.get(x.trim().toLowerCase());
      if (!id || id === who || this.owner !== who) continue;
      const hit = await this.cache.peek('profile:get', [id, q]);
      if (hit) warmed++;
      if (hit && Date.now() - hit.at > ttlFor('profile:get', [id, q], who ?? '')) stale.push(id);
    }
    void (async () => {
      for (const id of stale.slice(0, 2)) {
        if (this.owner !== who || !this.o.online() || this.o.busy?.()) return;
        this.app?.idleProfile?.(id, q);
        await this.rpc('profile:get', id, q).catch(() => undefined);
      }
    })();
    return warmed;
  }

  /** Settings › Refresh now: profile, missions, loadout, store and collection. Answers how many of the five worked. */
  private async sync(): Promise<number> {
    const a = this.app!;
    const p = this.owner;
    if (!p || p !== a.session.puuid || !this.o.online()) throw new Error('Reconnect to refresh.');
    const result = await Promise.allSettled([
      this.rpc('cache:refresh', 'profile:get', p),
      this.rpc('cache:refresh', 'progress:get'),
      this.rpc('cache:refresh', 'loadout:get'),
      a.channels['shop:refresh'](),
      a.owned.refresh(),
    ]);
    if (p !== this.owner) throw new Error('Account changed.');
    return result.filter((r) => r.status === 'fulfilled' && !(r.value as any)?.refreshFailed && !(r.value as any)?.error && !(r.value as any)?.matchesLoading).length;
  }
}
