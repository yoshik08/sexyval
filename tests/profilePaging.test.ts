// ProfileService.more (Android 2.3): Career's older pages. One history request per page through the api (its pd
// limiter), cached details reused, RR from competitive updates read only as far as needed, and a page with a failed
// detail is refused so the caller retries it instead of skipping matches.
import { describe, expect, it } from 'vitest';
import { ProfileService } from '../core/services/profiles';
import { installPlatform } from '../core/io';
import { memoryPlatform } from './platform/memory';

installPlatform(memoryPlatform() as never);

const ME = '11111111-2222-3333-4444-555555555555';
const N = 130;
// Newest first; every third match unrated.
const all = Array.from({ length: N }, (_, i) => ({ MatchID: `m${i}`, GameStartTime: 1_000_000 - i * 1000, QueueID: i % 3 === 2 ? 'unrated' : 'competitive' }));

function service(opts: { failDetail?: string } = {}) {
  const calls: string[] = [];
  const api = {
    session: { generation: 1, isCurrent: () => true, puuid: ME },
    mmr: async () => ({ json: {} }),
    loadout: async () => ({ json: {} }),
    history: async (_p: string, end: number, start: number, queue?: string) => {
      calls.push(`history ${start}-${end}${queue ? ` ${queue}` : ''}`);
      const list = all.filter((h) => !queue || h.QueueID === queue);
      return { json: { Total: list.length, History: list.slice(start, end) } };
    },
    competitiveUpdates: async (_p: string, end: number, _q: string, start: number) => {
      calls.push(`updates ${start}-${end}`);
      const comp = all.filter((h) => h.QueueID === 'competitive');
      return { json: { Matches: comp.slice(start, end).map((h) => ({ MatchID: h.MatchID, RankedRatingEarned: 17, TierAfterUpdate: 20 })) } };
    },
  };
  const history = {
    getDetails: async (id: string) => {
      calls.push(`details ${id}`);
      if (id === opts.failDetail) throw new Error('429');
      const h = all.find((x) => x.MatchID === id)!;
      return { matchId: id, startTime: h.GameStartTime, queueId: h.QueueID, mapId: '/Game/Maps/Pitt/Pitt', players: [{ subject: ME, teamId: 'Red', characterId: 'x', kills: 10, deaths: 5, assists: 3, score: 3000, roundsPlayed: 13 }], teams: [{ teamId: 'Red', won: true, roundsWon: 13 }, { teamId: 'Blue', won: false, roundsWon: 5 }], roundResults: [] };
    },
  };
  const names = { isMasked: () => false, waitFor: async () => undefined, get: () => ({ name: 'Me', tag: '1' }), entries: () => [] };
  const assets = { rank: () => undefined, agent: () => undefined, mapName: () => 'Pearl', map: () => undefined };
  const catalog = { browse: { seasons: [] }, catalog: { cards: [], titles: [] } };
  return { svc: new ProfileService(api as never, assets as never, catalog as never, history as never, names as never), calls };
}

describe('ProfileService.more', () => {
  it('requests competitive from the first page through the final partial page', async () => {
    const { svc, calls } = service();
    const view = await svc.profile(ME, { queue: 'competitive' });
    expect(calls).toContain('history 0-15 competitive');
    expect(view.historyCursor).toEqual({ nextIndex: 15, done: false });
    const rows = [...view.matches];
    let cursor = view.historyCursor!;
    for (let i = 0; i < 10 && !cursor.done; i++) {
      const page = await svc.more(ME, { startIndex: cursor.nextIndex, queue: 'competitive' });
      rows.push(...page.matches);
      cursor = page;
    }
    expect(cursor.done).toBe(true);
    expect(rows.map((m) => m.matchId)).toEqual(all.filter((m) => m.QueueID === 'competitive').map((m) => m.MatchID));
  });

  it('walks every match to the end of history, one page per call', async () => {
    const { svc, calls } = service();
    let start = 15;
    const seen: string[] = [];
    for (let guard = 0; guard < 20; guard++) {
      const page = await svc.more(ME, { startIndex: start });
      seen.push(...page.matches.map((m) => m.matchId));
      start = page.nextIndex;
      if (page.done) break;
    }
    expect(start).toBe(N);
    expect(seen).toHaveLength(N - 15);
    expect(new Set(seen).size).toBe(seen.length);
    expect(calls.filter((c) => c.startsWith('history'))).toEqual(['history 15-35', 'history 35-55', 'history 55-75', 'history 75-95', 'history 95-115', 'history 115-135']);
  });

  it('gives older competitive rows their RR, reading competitive updates only as far as needed', async () => {
    const { svc, calls } = service();
    const p1 = await svc.more(ME, { startIndex: 15 });
    expect(p1.matches.filter((m) => m.queueId === 'competitive').every((m) => m.rrChange === 17)).toBe(true);
    expect(p1.matches.filter((m) => m.queueId === 'unrated').every((m) => m.rrChange == null)).toBe(true);
    const reads = calls.filter((c) => c.startsWith('updates')).length;
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(3);
    // The same page again: RR already known, no new updates read.
    await svc.more(ME, { startIndex: 15 });
    expect(calls.filter((c) => c.startsWith('updates')).length).toBe(reads);
  });

  it('passes the queue through and caps the page at 20', async () => {
    const { svc, calls } = service();
    const p = await svc.more(ME, { startIndex: 0, queue: 'competitive', count: 50 });
    expect(calls[0]).toBe('history 0-20 competitive');
    expect(p.matches).toHaveLength(20);
    expect(p.matches.every((m) => m.queueId === 'competitive')).toBe(true);
    const five = await svc.more(ME, { startIndex: 0, queue: 'competitive', count: 5 });
    expect(five.matches.map((m) => m.matchId)).toEqual(['m0', 'm1', 'm3', 'm4', 'm6']);
  });

  it('refuses a page whose details Riot did not answer, so it is asked for again', async () => {
    const { svc } = service({ failDetail: 'm20' });
    await expect(svc.more(ME, { startIndex: 15 })).rejects.toThrow(/busy/);
  });

  it('a start past the end is simply the end', async () => {
    const { svc } = service();
    const p = await svc.more(ME, { startIndex: 500 });
    expect(p).toMatchObject({ matches: [], nextIndex: 500, done: true });
  });
});
