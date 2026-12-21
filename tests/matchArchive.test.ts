// Matches kept past Riot's history window (shared/matchArchive.ts).
import { describe, expect, it } from 'vitest';
import { ARCHIVE_MAX, archivePage, oldestIn, recordHistory } from '../shared/matchArchive';

const page = (...rows: [string, number, string][]) => ({ History: rows.map(([MatchID, GameStartTime, QueueID]) => ({ MatchID, GameStartTime, QueueID })) });

describe('match archive', () => {
  it('records Riot pages newest first without duplicates and keeps what Riot later drops', () => {
    let kept = recordHistory([], page(['a', 100, 'competitive'], ['b', 90, 'unrated']));
    kept = recordHistory(kept, page(['c', 110, 'competitive'], ['a', 100, 'competitive']));
    expect(kept.map((m) => m.id)).toEqual(['c', 'a', 'b']);
    // Riot's window moves on: 'b' is no longer returned but stays kept.
    kept = recordHistory(kept, page(['d', 120, 'competitive'], ['c', 110, 'competitive']));
    expect(kept.map((m) => m.id)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('returns the same array when nothing changed and ignores malformed entries', () => {
    const kept = recordHistory([], page(['a', 100, 'competitive']));
    expect(recordHistory(kept, page(['a', 100, 'competitive']))).toBe(kept);
    expect(recordHistory(kept, { History: [null, { MatchID: 3 }, {}] })).toBe(kept);
    expect(recordHistory(kept, null)).toBe(kept);
  });

  it('is bounded', () => {
    const many = { History: Array.from({ length: ARCHIVE_MAX + 50 }, (_, i) => ({ MatchID: 'm' + i, GameStartTime: i + 1, QueueID: 'q' })) };
    const kept = recordHistory([], many);
    expect(kept).toHaveLength(ARCHIVE_MAX);
    expect(kept[0].id).toBe('m' + (ARCHIVE_MAX + 49)); // newest kept
  });

  it('pages only matches older than Riot\'s oldest, by queue, until the end', () => {
    const kept = recordHistory([], page(['n', 300, 'competitive'], ['o1', 200, 'competitive'], ['o2', 150, 'unrated'], ['o3', 100, 'competitive'], ['z', 0, 'competitive']));
    expect(archivePage(kept, { before: 250, offset: 0, size: 1 })).toEqual({ ids: ['o1'], done: false });
    expect(archivePage(kept, { before: 250, offset: 1, size: 5 })).toEqual({ ids: ['o2', 'o3'], done: true });
    expect(archivePage(kept, { before: 250, queue: 'Competitive', offset: 0, size: 5 })).toEqual({ ids: ['o1', 'o3'], done: true });
    expect(archivePage(kept, { before: 50, offset: 0, size: 5 })).toEqual({ ids: [], done: true });
  });

  it('finds the oldest start time in a page', () => {
    expect(oldestIn(page(['a', 100, 'x'], ['b', 40, 'x']))).toBe(40);
    expect(oldestIn({ History: [] })).toBeUndefined();
  });
});
