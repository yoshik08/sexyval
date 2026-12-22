// Career loading and the saved views around it: one check per bug fixed on 2026-12-22.
import { describe, expect, it, vi } from 'vitest';
import { installPlatform } from '../core/io';
import type { DataFiles } from '../core/platform';
import { MatchArchiveStore } from '../core/services/matchArchive';
import { ProfileService } from '../core/services/profiles';
import { ViewCache } from '../core/services/viewCache';
import { withPartyPenalty } from '../shared/mmr';
import { CancelledError, RateLimiter } from '../shared/rateLimit';
import { eligible, savedModel, withLivePenalty } from '../shared/savedViews';
import { levelVideos } from '../shared/collection';
import { memoryPlatform } from './platform/memory';

const memory = memoryPlatform();
installPlatform({ ...memory, files: { ...memory.json, join: (...p: string[]) => p.join('/') } } as never);
const ME = '11111111-2222-3333-4444-555555555555';
const match = (id: string, t: number) => ({ matchId: id, startTime: t, queueId: 'competitive', mapId: '', players: [{ subject: ME, teamId: 'Red', characterId: 'x', kills: 1, deaths: 1, assists: 1, score: 100, roundsPlayed: 13 }], teams: [{ teamId: 'Red', won: true, roundsWon: 13 }], roundResults: [] });

function profiles(history: unknown, getDetails: (id: string) => Promise<unknown>, archive?: MatchArchiveStore) {
  const api = { session: { generation: 1, isCurrent: () => true, puuid: ME }, mmr: async () => ({ json: {} }), competitiveUpdates: async () => ({ json: { Matches: [] } }), history: async () => ({ json: history }), loadout: async () => null };
  const names = { waitFor: async () => undefined, get: () => ({ name: 'Me', tag: '1' }), entries: () => [] };
  const assets = { rank: () => undefined, agent: () => undefined, mapName: () => 'Pearl' };
  return new ProfileService(api as never, assets as never, { browse: { seasons: [] }, catalog: { cards: [], titles: [] } } as never, { getDetails } as never, names as never, archive);
}

function cacheOf() {
  const files = { ...memoryPlatform().json, removeDir: async () => undefined } as unknown as DataFiles;
  const write = vi.fn(files.writeJson.bind(files));
  const cache = new ViewCache({ ...files, writeJson: write } as DataFiles, undefined, { delayMs: 60_000 });
  cache.select('me');
  return { cache, write };
}
const board = (rank: number) => ({ status: 'ready', players: [{ rank }] });

describe('Career', () => {
  it('shows kept matches when Riot has none, and pages on from them', async () => {
    const archive = new MatchArchiveStore('archive');
    await archive.record(ME, { History: Array.from({ length: 30 }, (_, i) => ({ MatchID: `m${i}`, GameStartTime: 1000 - i, QueueID: 'competitive' })) });
    const s = profiles({ History: [], Total: 0 }, async (id) => match(id, 1000 - Number(id.slice(1))), archive);
    const v = await s.profile(ME, { count: 15, queue: 'competitive' });
    expect(v.matches.map((m) => m.matchId)).toEqual(Array.from({ length: 15 }, (_, i) => `m${i}`));
    expect(v.historyCursor).toEqual({ nextIndex: 15, done: false });
    const next = await s.more(ME, { startIndex: 15, queue: 'competitive' });
    expect(next.matches).toHaveLength(15);
    expect(next.done).toBe(true);
  });

  it('one match Riot does not answer for leaves the rest complete and says so', async () => {
    const s = profiles({ History: [{ MatchID: 'a', GameStartTime: 2 }, { MatchID: 'b', GameStartTime: 1 }] }, async (id) => { if (id === 'b') throw new Error('HTTP 500'); return match(id, 2); });
    const v = await s.profile(ME, { count: 15 });
    expect(v).toMatchObject({ missing: 1, matchesLoading: false });
    expect(eligible('profile:get', v)).toBe(true);
  });

  it('opening another player ends a read nobody is looking at', async () => {
    const ac = new AbortController();
    const job = profiles({ History: [{ MatchID: 'a', GameStartTime: 2 }] }, () => new Promise(() => undefined)).profile(ME, { signal: ac.signal });
    setTimeout(() => ac.abort(), 10);
    await expect(job).rejects.toBeInstanceOf(CancelledError);
  });
});

describe('saved views', () => {
  it('an empty friends list with a request is saved like any other', () => {
    expect(eligible('hub:friends', { friends: [], requests: [{ puuid: 'x' }] })).toBe(true);
    expect(eligible('hub:friends', { friends: null, requests: [] })).toBe(false);
  });

  it('a forced refresh asks again while an ordinary read is running, and the older answer is not kept over it', async () => {
    const { cache } = cacheOf();
    let first!: (v: unknown) => void;
    const slow = cache.read('hub:leaderboard', [], () => new Promise((r) => (first = r)), () => true);
    await vi.waitFor(() => expect(first).toBeTypeOf('function'));
    const fetch = vi.fn(async () => board(2));
    await cache.read('hub:leaderboard', [], fetch, () => true, true);
    expect(fetch).toHaveBeenCalledTimes(1);
    first(board(1));
    await slow;
    expect((await cache.peek('hub:leaderboard', []))?.data).toEqual(board(2));
  });

  it('clearing one category keeps what others wait to write or are reading', async () => {
    const { cache, write } = cacheOf();
    let done!: (v: unknown) => void;
    const reading = cache.read('replays:list', [], () => new Promise((r) => (done = r)), () => true);
    await vi.waitFor(() => expect(done).toBeTypeOf('function'));
    await cache.save('hub:leaderboard', [], board(1));
    await cache.cleared('Players');
    done({ items: [{ startTime: 1 }] });
    await expect(reading).resolves.toBeTruthy();
    await cache.flush();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('a saved team estimate carries no penalty; the current one changes the number and the forecast together', () => {
    const estimate = { myTier: 12, forecast: { winsToNext: 10, lossCost: 10, nextTier: 13, skipPossible: false, rrFactor: 0.5, base: { win: 20, loss: 20, rr: 0 } }, team: { stackPenalty: { party: 0.5, source: 'party-field' } } } as never;
    const saved = savedModel('mmr:team', { livePenalty: 0.5, team: { estimate } });
    expect(saved.livePenalty).toBeUndefined();
    expect(saved.team.estimate.forecast).toMatchObject({ winsToNext: 5, lossCost: 20 });
    expect(saved.team.estimate.forecast.rrFactor).toBeUndefined();
    const now = withLivePenalty(saved, 0.25);
    expect(now.team.estimate.forecast).toMatchObject({ winsToNext: 7, lossCost: 15, rrFactor: 0.75 });
    // Saved by an older version, without the base: the outdated numbers go.
    expect(withPartyPenalty({ myTier: 12, forecast: { winsToNext: 10, lossCost: 10, skipPossible: false, rrFactor: 0.5 } } as never, undefined).forecast).toEqual({ skipPossible: false, winsToNext: undefined, lossCost: undefined });
  });
});

describe('request slots', () => {
  it('background work leaves slots free, and a hanging request gives its slot back', async () => {
    const lim = new RateLimiter({ concurrency: 2, background: 1, stuckMs: 20 });
    const hang = () => new Promise<void>(() => undefined);
    void lim.schedule(hang, -1);
    void lim.schedule(hang, -1);
    expect(lim.running).toBe(1);
    void lim.schedule(hang, 1);
    await expect(lim.schedule(async () => 'answered', 1)).resolves.toBe('answered');
  });

  it('a waiting request nobody needs is dropped', async () => {
    const lim = new RateLimiter({ concurrency: 1 });
    void lim.schedule(() => new Promise<void>(() => undefined));
    const waiting = lim.schedule(async () => 1, 0, 'x');
    expect(lim.cancel('x')).toBe(true);
    await expect(waiting).rejects.toBeInstanceOf(CancelledError);
  });
});

it('a card previews the level the skin opens on, then lower ones, never a variant', () => {
  const level = (video?: string) => ({ id: video ?? '-', name: '', video });
  expect(levelVideos({ levels: [level('1'), level('2'), level('3'), level()] } as never)).toEqual(['3', '2', '1']);
  expect(levelVideos({ levels: [level()], chromas: [{ video: 'red' }] } as never)).toEqual([]);
});
