import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataFiles } from '../core/platform';
import { ViewCache } from '../core/services/viewCache';
import { cacheGroup, evict } from '../shared/cacheStorage';
import { homeRetry, mergeProfile, ruleFor } from '../shared/savedViews';
import { memoryPlatform } from './platform/memory';

function fixture() {
  const m = memoryPlatform();
  const files = { ...m.json, removeDir: async (path: string) => {
    for (const key of m.files.keys()) if (key.startsWith(path + '/')) m.files.delete(key);
  } } as DataFiles;
  function open() {
    const cache = new ViewCache(files);
    cache.select('me');
    return cache;
  }
  return { disk: m.files, cache: open(), open, files };
}
const method = 'hub:leaderboard';
const good = { status: 'ready', players: [{ rank: 1 }] };
const current = () => true;
const offline = async () => { throw new Error('offline'); };
afterEach(() => vi.useRealTimers());

describe('saved Android display models', () => {
  it('shares concurrent work, serves memory then disk after restart and refreshes at expiry', async () => {
    vi.useFakeTimers();
    const { cache, open, files } = fixture();
    const read = vi.spyOn(files, 'readJson');
    const fetch = vi.fn(async () => good);
    await Promise.all([1, 2, 3].map(() => cache.read(method, [], fetch, current)));
    expect(fetch).toHaveBeenCalledTimes(1);
    await cache.read(method, [], fetch, current);
    expect(read).toHaveBeenCalledTimes(1);
    const second = open();
    expect(await second.read(method, [], fetch, current)).toMatchObject({ ...good, savedAt: Date.now() });
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5 * 60_000);
    await second.read(method, [], fetch, current);
    expect(fetch).toHaveBeenCalledTimes(2);
    await second.read(method, [], fetch, current, true);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('separates arguments and accounts, even A to B to A while loading', async () => {
    const { cache, open } = fixture();
    let finish!: (v: unknown) => void;
    const gate = new Promise(resolve => { finish = resolve; });
    const fetch = vi.fn(() => gate);
    const pending = cache.read(method, ['a'], fetch, current);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    cache.select('other');
    await cache.save(method, ['a'], good);
    cache.select('me');
    expect(await cache.peek(method, ['a'])).toBeNull();
    await cache.save(method, ['a'], { ...good, players: [{ rank: 2 }] });
    finish(good);
    await expect(pending).rejects.toThrow(/changed/);
    expect((await open().peek(method, ['a']))?.data.players[0].rank).toBe(2);
    expect(await open().peek(method, ['b'])).toBeNull();
  });

  it('a clear waits for the write under way and drops the ones behind it', async () => {
    const { files, disk } = fixture();
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const writes: string[] = [];
    const cache = new ViewCache({ ...files, writeJson: async (f: string, v: unknown) => { writes.push(f); await slow; await files.writeJson(f, v); } } as DataFiles, undefined, { delayMs: 60_000 });
    cache.select('me');
    await cache.save(method, [], good);
    await cache.save(method, ['eu'], good);
    const flushing = cache.flush();
    let cleared = false;
    const clearing = cache.cleared().then(() => (cleared = true));
    await Promise.resolve();
    expect(cleared).toBe(false);
    release();
    await Promise.all([flushing, clearing]);
    expect(writes).toHaveLength(1);
    expect(disk.size).toBe(1); // on disk before the caller deletes the files, never after
  });

  it('does not resurrect a cleared entry or let old work delete the new inflight promise', async () => {
    const { cache, open } = fixture();
    await cache.save(method, [], good);
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const old = vi.fn(async () => { await gate; return good; });
    const task = cache.read(method, [], old, current, true);
    await vi.waitFor(() => expect(old).toHaveBeenCalled());
    await cache.invalidate([method]);
    finish();
    await expect(task).rejects.toThrow();
    expect(await open().peek(method, [])).toBeNull();
  });

  it('keeps the last good response across empty, failed and malformed results', async () => {
    const { cache, open } = fixture();
    await cache.save(method, [], good);
    for (const fetch of [offline, async () => null, async () => ({ status: 'ready', players: [] }), async () => ({ status: 'error' })]) {
      expect(await cache.read(method, [], fetch, current, true)).toMatchObject({ ...good, refreshFailed: true });
      expect((await open().peek(method, []))?.data).toEqual(good);
    }
  });

  it('does not trust outdated, corrupted or future disk records, tolerates write failures', async () => {
    const { cache, open, files, disk } = fixture();
    await cache.save(method, [], good);
    for (const record of ['{', '{}', JSON.stringify({ version: 0, data: good, at: 42 }), JSON.stringify({ version: 1, at: Date.now() + 100000, data: good })]) {
      disk.set([...disk.keys()][0], record);
      expect(await open().peek(method, [])).toBeNull();
    }
    vi.spyOn(files, 'writeJson').mockRejectedValue(new Error('quota'));
    expect(await open().read(method, [], async () => good, current)).toEqual(good);
  });

  it('allows only display reads, excludes sensitive fields and strips presence and live penalty', async () => {
    const { cache, disk } = fixture();
    for (const m of ['party:get', 'party:action', 'progress:activate', 'loadout:apply', 'auth', 'debug:get', 'accounts:list', 'constructor']) {
      expect(ruleFor(m)).toBeUndefined();
      await cache.save(m, [], good);
    }
    for (const k of ['Authorization', 'entitlement', 'headers', 'accessToken', 'access_token', 'cookie', 'id_token']) {
      await cache.save(method, [], { ...good, nested: [{ [k]: 'secret' }] });
    }
    expect(disk.size).toBe(0);
    await cache.save('hub:friends', [], { friends: [{ puuid: 'one', name: 'A', online: true, platform: 'valorant', note: 'private' }], requests: [{ puuid: 'two' }] });
    expect((await cache.peek('hub:friends', []))?.data).toEqual({ friends: [{ puuid: 'one', name: 'A' }], requests: [], saved: true });
    await cache.save('mmr:team', ['me', true], { puuid: 'me', livePenalty: 1, squad: [], lookups: { done: 1, total: 1 }, solo: { estimate: {} }, team: { estimate: {} } });
    expect((await cache.peek('mmr:team', ['me']))?.data).not.toHaveProperty('livePenalty', 1);
    expect(JSON.stringify([...disk.values()])).not.toMatch(/livePenalty|private|online|valorant/);
  });

  it('retains matches across a header, partial history or missing rank without mixing players', async () => {
    const { cache, open } = fixture();
    const profile = { status: 'ready', puuid: 'me', rank: { tier: 5 }, matches: [{ matchId: 'a', startTime: 1 }], matchesLoading: false, rrHistory: [] };
    await cache.save('profile:get', [], profile);
    const partial = { ...profile, matchesLoading: true, rank: undefined, matches: [{ matchId: 'b', startTime: 2 }] };
    const got = await cache.read('profile:get', [], async () => partial, current, true);
    expect(got.matches.map((m: any) => m.matchId)).toEqual(['b', 'a']);
    expect(got.rank).toEqual(profile.rank);
    expect(mergeProfile(got, { ...got, matches: [] }).matches).toHaveLength(2);
    expect(mergeProfile(got, { ...got, puuid: 'other', matches: [] }).matches).toHaveLength(0);
    expect((await open().peek('profile:get', []))?.data).toEqual(profile);
  });

  it('resets the Home retry budget only after successful recovery', () => {
    expect(homeRetry(3, true, false, true)).toBe(3);
    expect(homeRetry(3, false, true, true)).toBe(3);
    expect(homeRetry(3, false, false, false)).toBe(3);
    expect(homeRetry(3, false, false, true)).toBe(0);
  });

  it('clears by category and evicts least recently used files without touching archives or settings', () => {
    for (const p of ['vault/matches/x', 'accounts.json', 'settings.json', 'wishlist.json', 'loadout-presets.json', 'lineups/a', 'lineups.json', 'spending.json', 'store-history.json', 'cache-limit.json']) expect(cacheGroup(p)).toBeUndefined();
    const entries = ['views/Players/a', 'catalog/b', 'views/Players/c'].map((path, i) => ({ path, bytes: 4, used: [2, 3, 1][i], group: cacheGroup(path)! }));
    expect(evict(entries, 8)).toEqual(['views/Players/c']);
    expect(evict(entries, 20, 'Players')).toEqual(['views/Players/c', 'views/Players/a']);
    expect(evict(entries, 20, 'all')).toHaveLength(3);
  });
});
