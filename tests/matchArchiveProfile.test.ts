// Career keeps scrolling past Riot's history window with matches kept on the device (Android 3.0), and other
// players' saved views last longer than your own.
import { describe, expect, it } from 'vitest';
import { installPlatform } from '../core/io';
import { MatchArchiveStore } from '../core/services/matchArchive';
import { ProfileService } from '../core/services/profiles';
import { ttlFor } from '../shared/savedViews';
import { memoryPlatform } from './platform/memory';

// The memory platform plus a small in-memory DataFiles for the archive's JSON file.
const disk = new Map<string, string>();
installPlatform({
  ...memoryPlatform(),
  files: {
    join: (...p: string[]) => p.join('/'),
    readJson: async <T>(f: string, fallback: T) => (disk.has(f) ? (JSON.parse(disk.get(f)!) as T) : fallback),
    writeJson: async (f: string, v: unknown) => void disk.set(f, JSON.stringify(v)),
  },
} as never);

const ME = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';
const all = Array.from({ length: 12 }, (_, i) => ({ MatchID: `m${String(i).padStart(2, '0')}`, GameStartTime: 1000 - i * 10, QueueID: i % 2 ? 'unrated' : 'competitive' }));

function service(window: number, calls: { history: number; details: string[] }) {
  const api = {
    session: { generation: 1, isCurrent: () => true, puuid: ME },
    history: async (_p: string, end: number, start: number) => {
      calls.history++;
      const h = all.slice(0, window);
      return { json: { Total: h.length, History: h.slice(start, end) } };
    },
    mmr: async () => ({ json: {} }),
    loadout: async () => null,
    competitiveUpdates: async () => ({ json: { Matches: [] } }),
  };
  const history = {
    getDetails: async (id: string) => {
      calls.details.push(id);
      const t = all.find((m) => m.MatchID === id)!;
      return { matchId: id, startTime: t.GameStartTime, queueId: t.QueueID, mapId: '/Game/Maps/Pitt/Pitt', players: [{ subject: ME, teamId: 'Red', characterId: 'x', stats: { kills: 1, deaths: 1, assists: 1, score: 100, roundsPlayed: 13 } }], teams: [{ teamId: 'Red', won: true, roundsWon: 13 }], rounds: [] };
    },
  };
  const names = { isMasked: () => false, waitFor: async () => undefined, get: () => ({ name: 'Me', tag: '1' }), entries: () => [] };
  const assets = { rank: () => undefined, agent: () => undefined, mapName: () => 'Pearl', map: () => undefined };
  const catalog = { browse: { seasons: [] }, catalog: { cards: [], titles: [] } };
  return new ProfileService(api as never, assets as never, catalog as never, history as never, names as never, archive);
}
const archive = new MatchArchiveStore('archive-test');

describe('Career past Riot\'s history window', () => {
  it('records what Riot returns, then pages kept matches once Riot\'s window shrank', async () => {
    const seen = { history: 0, details: [] as string[] };
    // Earlier: Riot returned all 12.
    const wide = service(12, seen);
    for (let start = 0, done = false; !done; ) {
      const p = await wide.more(ME, { startIndex: start, count: 5 });
      start = p.nextIndex;
      done = p.done;
    }
    // Later: Riot keeps only the newest 4. Career still reaches all 12, the last 8 without a history call.
    const calls = { history: 0, details: [] as string[] };
    const narrow = service(4, calls);
    const ids: string[] = [];
    let start = 0;
    for (let done = false, guard = 0; !done && guard < 10; guard++) {
      const p = await narrow.more(ME, { startIndex: start, count: 5 });
      ids.push(...p.matches.map((m) => m.matchId));
      start = p.nextIndex;
      done = p.done;
    }
    expect(ids).toEqual(all.map((m) => m.MatchID));
    expect(calls.history).toBe(1);
    // ...and the kept list reached the disk, so a restart keeps it.
    await new Promise((r) => setTimeout(r, 1700));
    expect(JSON.parse(disk.get(`archive-test/${ME}.json`)!).matches).toHaveLength(12);
  });

  it('keeps the queue filter past Riot\'s end', async () => {
    const calls = { history: 0, details: [] as string[] };
    const narrow = service(4, calls);
    const ids: string[] = [];
    let start = 0;
    for (let done = false, guard = 0; !done && guard < 10; guard++) {
      const p = await narrow.more(ME, { startIndex: start, count: 5, queue: 'competitive' });
      ids.push(...p.matches.map((m) => m.matchId));
      start = p.nextIndex;
      done = p.done;
    }
    // Riot's fake ignores the queue for its 4; past its end only kept competitive matches older than its oldest.
    expect(ids.slice(4)).toEqual(all.slice(4).filter((m) => m.QueueID === 'competitive').map((m) => m.MatchID));
  });

  it('a restart with a cursor from a saved view goes on after the last match shown', async () => {
    const fresh = service(4, { history: 0, details: [] }); // no page asked in this run: it doesn't know where Riot ended
    const p = await fresh.more(ME, { startIndex: 4, count: 5 });
    expect(p.matches.map((m) => m.matchId)).toEqual(['m04', 'm05', 'm06', 'm07', 'm08']);
    const empty = await fresh.more(ME, { startIndex: p.nextIndex, count: 5 });
    expect(empty.matches.map((m) => m.matchId)).toEqual(['m09', 'm10', 'm11']);
    expect(empty.done).toBe(true);
  });

  it('the first page says there is more when only kept matches follow', async () => {
    const v = await service(4, { history: 0, details: [] }).profile(ME, { count: 5 });
    expect(v.historyCursor).toEqual({ nextIndex: 4, done: false });
  });

  it('a kept match Riot deleted is skipped; one Riot was too busy for fails the page instead of vanishing', async () => {
    const gone = service(4, { history: 0, details: [] });
    const h = (gone as any).history;
    const real = h.getDetails;
    h.getDetails = async (id: string, o: unknown) => (id === 'm05' ? null : real(id, o));
    expect((await gone.more(ME, { startIndex: 4, count: 5 })).matches.map((m) => m.matchId)).toEqual(['m04', 'm06', 'm07', 'm08']);
    h.getDetails = async (id: string, o: unknown) => { if (id === 'm05') throw new Error('429'); return real(id, o); };
    await expect(gone.more(ME, { startIndex: 4, count: 5 })).rejects.toThrow(/busy/);
  });

  it('other players\' saved views last 15 minutes, your own keep their short window', () => {
    expect(ttlFor('profile:get', [ME], ME)).toBe(60_000);
    expect(ttlFor('profile:get', [OTHER], ME)).toBe(15 * 60_000);
    expect(ttlFor('profile:get', ['Someone#TAG'], ME)).toBe(15 * 60_000);
    expect(ttlFor('loadout:get', [], ME)).toBe(60_000);
    expect(ttlFor('nope:get', [OTHER], ME)).toBe(0);
  });
});
