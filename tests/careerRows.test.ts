// Career's list from Riot's two sources (match history and competitive updates), shared by both apps.
import { describe, expect, it, vi } from 'vitest';
import { installPlatform } from '../core/io';
import { PRIORITY } from '../core/riot/api';
import { MatchRowStore, rankedLine, type SavedRow } from '../core/services/matchRows';
import { ProfileService } from '../core/services/profiles';
import { applyLate, applyPage, careerQueue, careerRows } from '../shared/career';
import type { CareerRow, MatchRow, PendingRow, ProfileView } from '../shared/features';
import { betterRow, mergeMatchPages, mergeSources } from '../shared/last5';
import { parseUpdate } from '../shared/mmr';
import { sessionSummary } from '../shared/session';
import { analyzeMatches } from '../shared/stats';
import { memoryPlatform } from './platform/memory';

const memory = memoryPlatform();
installPlatform({ ...memory, files: { ...memory.json, join: (...p: string[]) => p.join('/'), dirname: (p: string) => p } } as never);
const ME = '11111111-2222-3333-4444-555555555555';
const OTHER = '22222222-2222-3333-4444-555555555555';
const pending = (matchId: string, startTime: number, rrChange = 18): PendingRow => ({ pending: true, matchId, startTime, queueId: 'competitive', queueTag: 'Competitive', rrChange, tierAfter: 15, rrAfter: 40 });
const full = (matchId: string, startTime: number): MatchRow => ({ matchId, startTime, queueId: 'competitive', queueTag: 'Competitive', agentId: 'a', result: 'L', score: '9-13', kills: 10, deaths: 20, assists: 1, acs: 150, adr: null, hsPct: null });
const view = (matches: CareerRow[], over: Partial<ProfileView> = {}): ProfileView => ({ status: 'ready', puuid: ME, isMe: true, rrHistory: [], matches, matchesLoading: false, ...over });
const update = (id: string, t: number) => ({ MatchID: id, MapID: '/Game/Maps/Pitt/Pitt', MatchStartTime: t, TierBeforeUpdate: 14, TierAfterUpdate: 15, RankedRatingBeforeUpdate: 90, RankedRatingAfterUpdate: 12, RankedRatingEarned: 22, RankedRatingPerformanceBonus: 3 });

describe('merging the two sources', () => {
  it('history decides order and page; a ranked match it left out keeps its place; older ones wait below', () => {
    const page = [{ id: 'c', t: 30 }, { id: 'a', t: 10 }];
    const ranked = [{ matchId: 'd', startTime: 40 }, { matchId: 'c', startTime: 30 }, { matchId: 'b', startTime: 20 }, { matchId: 'z', startTime: 5 }];
    expect(mergeSources(page, ranked)).toEqual({ ids: ['d', 'c', 'b', 'a'], ahead: ['z'] });
    // Nothing older will be paged in: they are the end of the list.
    expect(mergeSources(page, ranked, true)).toEqual({ ids: ['d', 'c', 'b', 'a', 'z'], ahead: [] });
    expect(mergeSources(null, ranked).ids).toEqual(['d', 'c', 'b', 'z']);
  });

  it('a pending row never replaces a complete one, in either order, and adds its RR', () => {
    for (const row of [betterRow<CareerRow>(full('a', 1), pending('a', 1)), betterRow<CareerRow>(pending('a', 1), full('a', 1)), mergeMatchPages<CareerRow>([full('a', 1)], [pending('a', 1)])[0]])
      expect(row).toMatchObject({ result: 'L', kills: 10, rrChange: 18, tierAfter: 15 });
  });

  it('the cursor counts history only: a page is taken once, and one asked for from elsewhere is ignored', () => {
    const s = { profile: view([full('c', 30)], { ahead: [pending('b', 20)] }), cursor: { nextIndex: 15, done: false } };
    expect(careerRows(s).map((m) => m.matchId)).toEqual(['c', 'b']);
    const next = applyPage(s, 15, { puuid: ME, matches: [full('b', 20), full('a', 10)], nextIndex: 35, done: false })!;
    expect(next.cursor).toEqual({ nextIndex: 35, done: false });
    expect(careerRows(next).map((m) => [m.matchId, !!m.pending])).toEqual([['c', false], ['b', false], ['a', false]]);
    expect(applyPage(next, 15, { puuid: ME, matches: [full('x', 1)], nextIndex: 35, done: false })).toBe(next);
  });
});

describe('no result from RR', () => {
  it('counts nothing until the details are in', () => {
    const row = pending('a', 1, 25);
    expect(row.result).toBeUndefined();
    expect(analyzeMatches([row]).byAgent).toEqual([]);
    const now = Date.now();
    const s = sessionSummary([{ t: now, tier: 15, rr: 40, delta: 25, matchId: 'a' }], 15, 40, now, new Map());
    expect(s).toMatchObject({ games: 1, net: 25, wins: 0, losses: 0, streak: 0, winRate: null });
    // A win can cost RR and a loss can give some: the result comes from the match.
    expect(sessionSummary([{ t: now, tier: 15, rr: 40, delta: 25, matchId: 'a' }], 15, 40, now, new Map([['a', 'L']]))).toMatchObject({ wins: 0, losses: 1 });
  });
});

describe('late answers', () => {
  const s = { profile: view([full('a', 10)], { matchesLoading: true, rank: { tier: 15 } as never }), cursor: undefined };
  it('fill the player on screen without replacing anything', () => {
    const v = applyLate(s, view([pending('a', 10), full('b', 5)], { rank: { tier: 3 } as never }), false)!;
    expect(v.profile).toMatchObject({ rank: { tier: 15 }, matchesLoading: false });
    expect(v.profile.matches.map((m) => [m.matchId, !!m.pending])).toEqual([['a', false], ['b', false]]);
  });
  it('of another player change nothing', () => expect(applyLate(s, view([full('x', 1)], { puuid: OTHER }), false)).toBe(s));
});

it('Career opens on Competitive unless another queue was picked', () => {
  expect([careerQueue(), careerQueue(''), careerQueue('all'), careerQueue('unrated')]).toEqual(['competitive', 'competitive', '', 'unrated']);
});

it('the live game goes before the profile on screen, and the estimate behind it', () => {
  expect(PRIORITY.live - 4 / 5).toBeGreaterThan(PRIORITY.rank);
  expect([PRIORITY.rank, PRIORITY.list, PRIORITY.first, PRIORITY.row, PRIORITY.page, PRIORITY.mmr, PRIORITY.detail, PRIORITY.idle]).toEqual([PRIORITY.rank, PRIORITY.list, PRIORITY.first, PRIORITY.row, PRIORITY.page, PRIORITY.mmr, PRIORITY.detail, PRIORITY.idle].sort((a, b) => b - a));
});

it('saved lines: a ranked line adds its RR to a complete one and never takes its place, also after a restart', async () => {
  const line = rankedLine(parseUpdate(update('m1', 10))!);
  const done: SavedRow = { matchId: 'm1', startTime: 10, result: 'W', kills: 9, deaths: 1, assists: 0, acs: 300, queueId: 'competitive', queueTag: 'Competitive', score: '13-2', trs: 700 };
  const store = new MatchRowStore('rows');
  await store.putRanked(ME, [line, rankedLine(parseUpdate(update('m2', 20))!)]);
  await store.put(ME, done);
  await store.putRanked(ME, [line]);
  await store.flush();
  const again = new MatchRowStore('rows');
  expect((await again.get(ME)).get('m1')).toMatchObject({ kills: 9, rr: { delta: 22, tierBefore: 14, rrAfter: 12, bonus: 3 } });
  expect([...(await again.ranked(ME)).keys()]).toEqual(['m2']);
  await again.forget();
});

describe('ProfileService with both sources', () => {
  function service(o: { history: () => Promise<unknown>; details?: (id: string) => Promise<unknown> }) {
    const asked: string[] = [];
    const api = { session: { generation: 1, isCurrent: () => true, puuid: ME }, mmr: async () => ({ json: {} }), loadout: async () => null, history: o.history, competitiveUpdates: async () => ({ json: { Matches: [update('m3', 30), update('m2', 20)] } }) };
    const details = async (id: string) => {
      asked.push(id);
      return o.details ? o.details(id) : { matchId: id, startTime: Number(id.slice(1)) * 10, queueId: 'competitive', players: [{ subject: ME, teamId: 'Red', kills: 1, deaths: 1, assists: 1, score: 100, roundsPlayed: 13 }], teams: [{ teamId: 'Red', won: false, roundsWon: 5 }, { teamId: 'Blue', won: true, roundsWon: 13 }], roundResults: [] };
    };
    const names = { waitFor: async () => undefined, get: () => ({ name: 'Me', tag: '1' }), entries: () => [] };
    const svc = new ProfileService(api as never, { rank: () => undefined, agent: () => undefined, mapName: () => 'Pearl' } as never, { browse: { seasons: [] }, catalog: { cards: [], titles: [] } } as never, { getDetails: details } as never, names as never);
    return { svc, asked };
  }

  it('shows ranked rows before the history answers and asks for each match once', async () => {
    let answer!: (v: unknown) => void;
    const { svc, asked } = service({ history: () => new Promise((r) => (answer = r)) });
    const parts: ProfileView[] = [];
    const job = svc.profile(ME, { queue: 'competitive', onPart: (v) => parts.push(v) });
    await vi.waitFor(() => expect(parts.some((v) => v.matches.length === 2)).toBe(true));
    expect(parts.find((v) => v.matches.length)!.matches[0]).toMatchObject({ pending: true, matchId: 'm3', mapName: 'Pearl', rrChange: 22, tierBefore: 14, rrBefore: 90, perfBonus: 3 });
    await vi.waitFor(() => expect(asked).toEqual(['m3', 'm2']));
    answer({ json: { Total: 3, History: [{ MatchID: 'm3', GameStartTime: 30 }, { MatchID: 'm1', GameStartTime: 10 }] } });
    const v = await job;
    // 22 RR up, and still a loss: the details say so.
    expect(v.matches.map((m) => [m.matchId, m.result])).toEqual([['m3', 'L'], ['m2', 'L'], ['m1', 'L']]);
    expect(asked.sort()).toEqual(['m1', 'm2', 'm3']);
    expect(v.historyCursor?.nextIndex).toBe(2);
  });

  it('what comes after the deadline goes to onLate, not into the answer', async () => {
    let send!: (v: unknown) => void;
    const slow = new Promise((r) => (send = r));
    const { svc } = service({ history: async () => ({ json: { Total: 1, History: [{ MatchID: 'm3', GameStartTime: 30 }] } }), details: (id) => (id === 'm3' ? slow : Promise.resolve(null)) });
    const late: ProfileView[] = [];
    const v = await svc.profile(ME, { queue: 'competitive', deadlineMs: 40, onLate: (x) => late.push(x) });
    expect(v.matchesLoading).toBe(true);
    expect(v.matches[0].pending).toBe(true);
    send({ matchId: 'm3', startTime: 30, queueId: 'competitive', players: [{ subject: ME, teamId: 'Red', kills: 7, deaths: 1, assists: 1, score: 100, roundsPlayed: 13 }], teams: [], roundResults: [] });
    await vi.waitFor(() => expect(late.at(-1)).toMatchObject({ matchesLoading: false }));
    expect(late.at(-1)!.matches[0]).toMatchObject({ matchId: 'm3', kills: 7, rrChange: 22 });
    expect(v.matches[0].pending).toBe(true);
  });
});
