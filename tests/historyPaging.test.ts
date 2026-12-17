// Career's endless match list (Android 2.3): the next-page decision, merging pages and the competitive filter.
import { describe, expect, it } from 'vitest';
import { competitiveOnly, HISTORY_PAGE, historyPage, isCompetitive, mergeMatchPages, pageRetryDelay, shouldLoadMore } from '../shared/last5';

const entry = (i: number, t = 1000 - i) => ({ MatchID: `m${i}`, GameStartTime: t, QueueID: 'competitive' });

describe('historyPage', () => {
  it('a full page with more behind it is not the end', () => {
    const p = historyPage({ Total: 130, History: Array.from({ length: 20 }, (_, i) => entry(15 + i)) }, 15);
    expect(p.ids).toHaveLength(20);
    expect(p.ids[0]).toBe('m15');
    expect(p.nextIndex).toBe(35);
    expect(p.done).toBe(false);
  });

  it('a short page is the end, Total or not', () => {
    expect(historyPage({ History: [entry(1), entry(2)] }, 120).done).toBe(true);
    expect(historyPage({ Total: 999, History: [entry(1)] }, 120)).toMatchObject({ nextIndex: 121, done: true });
  });

  it('reaching Total is the end even on a full page', () => {
    const p = historyPage({ Total: 40, History: Array.from({ length: 20 }, (_, i) => entry(20 + i)) }, 20);
    expect(p).toMatchObject({ nextIndex: 40, done: true });
  });

  it('an empty or malformed answer ends history without throwing', () => {
    for (const bad of [null, undefined, {}, { History: null }, { History: 'x' }, { History: [] }]) {
      expect(historyPage(bad, 60)).toEqual({ ids: [], nextIndex: 60, done: true });
    }
  });

  it('counts raw entries for the next index, even when ids repeat or lack MatchID', () => {
    const list = [entry(1), entry(1), { GameStartTime: 5 }, ...Array.from({ length: 17 }, (_, i) => entry(10 + i))];
    const p = historyPage({ History: list }, 0, HISTORY_PAGE);
    expect(p.nextIndex).toBe(20);
    expect(p.done).toBe(false);
    expect(new Set(p.ids).size).toBe(p.ids.length);
    expect(p.ids).not.toContain(undefined);
  });

  it('respects a smaller page size (Live asks for five)', () => {
    const p = historyPage({ History: Array.from({ length: 5 }, (_, i) => entry(i)) }, 0, 5);
    expect(p).toMatchObject({ nextIndex: 5, done: false });
    expect(p.ids).toHaveLength(5);
  });
});

describe('competitive filter', () => {
  it('keeps competitive only, in order, whatever the case', () => {
    const rows = [
      { matchId: 'a', queueId: 'competitive' },
      { matchId: 'b', queueId: 'unrated' },
      { matchId: 'c', queueId: 'Competitive' },
      { matchId: 'd', queueId: '' },
      { matchId: 'e', queueId: undefined },
      { matchId: 'f', queueId: 'premier' },
    ];
    expect(competitiveOnly(rows).map((r) => r.matchId)).toEqual(['a', 'c']);
    expect(isCompetitive({ queueId: null })).toBe(false);
  });
});

describe('mergeMatchPages', () => {
  it('appends older rows, drops a repeat from an index shift, keeps newest first', () => {
    const shown = [
      { matchId: 'x3', startTime: 30 },
      { matchId: 'x2', startTime: 20 },
    ];
    const page = [
      { matchId: 'x2', startTime: 20 },
      { matchId: 'x1', startTime: 10 },
      { matchId: 'x0', startTime: 5 },
    ];
    expect(mergeMatchPages(shown, page).map((m) => m.matchId)).toEqual(['x3', 'x2', 'x1', 'x0']);
    expect(shown).toHaveLength(2);
  });
});

describe('shouldLoadMore', () => {
  const base = { nearEnd: true, inFlight: false, done: false, waitingForFirstPage: false };
  it('loads near the end when nothing is in flight and history goes on', () => {
    expect(shouldLoadMore(base)).toBe(true);
  });
  it('one page at a time, never past the end, never before the first page finished', () => {
    expect(shouldLoadMore({ ...base, inFlight: true })).toBe(false);
    expect(shouldLoadMore({ ...base, done: true })).toBe(false);
    expect(shouldLoadMore({ ...base, nearEnd: false })).toBe(false);
    expect(shouldLoadMore({ ...base, waitingForFirstPage: true })).toBe(false);
  });
  it('waits out a back-off after a failed page', () => {
    expect(shouldLoadMore({ ...base, retryAt: 5000 }, 4000)).toBe(false);
    expect(shouldLoadMore({ ...base, retryAt: 5000 }, 5000)).toBe(true);
  });
  it('backs off 4, 8, 16 s, capped at 30 s', () => {
    expect([1, 2, 3, 4, 9].map(pageRetryDelay)).toEqual([4000, 8000, 16000, 30000, 30000]);
  });
});
