// Android's Career deadline (2.2.1): a profile answers with what Riot sent in time instead of waiting forever on a
// match whose details never come (a starved rate limiter). Desktop passes no deadline and keeps waiting.
import { describe, expect, it } from 'vitest';
import { ProfileService } from '../core/services/profiles';
import { installPlatform } from '../core/io';
import { memoryPlatform } from './platform/memory';

installPlatform(memoryPlatform() as never);

const ME = '11111111-2222-3333-4444-555555555555';
const never = new Promise<never>(() => undefined);

function service(over: Record<string, unknown> = {}) {
  const api = {
    session: { generation: 1, isCurrent: () => true, puuid: ME },
    mmr: async () => ({ json: {} }),
    competitiveUpdates: async () => ({ json: { Matches: [] } }),
    history: async () => ({ json: { History: [{ MatchID: 'fast', GameStartTime: 2 }, { MatchID: 'stuck', GameStartTime: 1 }] } }),
    loadout: async () => null,
    ...over,
  };
  const history = {
    getDetails: (id: string) =>
      id === 'stuck'
        ? never
        : Promise.resolve({ matchId: id, startTime: 2, queueId: 'competitive', mapId: '/Game/Maps/Pitt/Pitt', players: [{ subject: ME, teamId: 'Red', characterId: 'x', stats: { kills: 10, deaths: 5, assists: 3, score: 3000, roundsPlayed: 13 } }], teams: [{ teamId: 'Red', won: true, roundsWon: 13 }], rounds: [] }),
  };
  const names = { isMasked: () => false, waitFor: async () => undefined, get: () => ({ name: 'Me', tag: '1' }), entries: () => [] };
  const assets = { rank: () => undefined, agent: () => undefined, mapName: () => 'Pearl', map: () => undefined };
  const catalog = { browse: { seasons: [] }, catalog: { cards: [], titles: [] } };
  return new ProfileService(api as never, assets as never, catalog as never, history as never, names as never);
}

describe('ProfileService deadline', () => {
  it('returns at the deadline with the matches that arrived, and says more are coming', async () => {
    const t0 = Date.now();
    const view = await service().profile(ME, { count: 15, deadlineMs: 200 });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(view.matchesLoading).toBe(true);
    expect(view.matches.length).toBeLessThanOrEqual(1);
  });

  it('without a deadline (desktop) it keeps waiting', async () => {
    const r = await Promise.race([service().profile(ME, { count: 15 }).then(() => 'answered'), new Promise((res) => setTimeout(() => res('still waiting'), 400))]);
    expect(r).toBe('still waiting');
  });
});

// Nord 4 in airplane mode: every Riot call failed and Career swapped the saved profile for "Unranked, 0 matches".
describe('ProfileService offline', () => {
  const offline = async () => { throw new Error('UnknownHostException'); };
  it('throws when neither the rank nor the history answered, so Career keeps what it shows', async () => {
    await expect(service({ mmr: offline, competitiveUpdates: offline, history: offline }).profile(ME, { count: 15, deadlineMs: 2000 })).rejects.toThrow('UnknownHostException');
  });
  it('still answers with the rank when only the history failed', async () => {
    const view = await service({ history: offline }).profile(ME, { count: 15, deadlineMs: 2000 });
    expect(view.matches).toEqual([]);
  });
});

describe('ProfileService deadline with nothing answered', () => {
  it('throws instead of returning an empty Unranked view', async () => {
    await expect(service({ mmr: () => never, competitiveUpdates: () => never, history: () => never }).profile(ME, { count: 15, deadlineMs: 150 })).rejects.toThrow(/answering slowly/);
  });
});

describe('ProfileService with a match that has no row for the player', () => {
  it('is complete, not loading', async () => {
    const history = { History: [{ MatchID: 'fast', GameStartTime: 2 }, { MatchID: 'other', GameStartTime: 1 }] };
    const s = service({ history: async () => ({ json: history }) });
    // 'other' has details, but this player isn't in them: no row, nothing missing.
    (s as any).history.getDetails = async (id: string) => ({ matchId: id, startTime: 1, queueId: 'competitive', mapId: '/Game/Maps/Pitt/Pitt', players: id === 'other' ? [] : [{ subject: ME, teamId: 'Red', characterId: 'x', stats: { kills: 1, deaths: 1, assists: 1, score: 100, roundsPlayed: 13 } }], teams: [{ teamId: 'Red', won: true, roundsWon: 13 }], rounds: [] });
    const view = await s.profile(ME, { count: 15, deadlineMs: 2000 });
    expect(view.matches.map((m) => m.matchId)).toEqual(['fast']);
    expect(view.matchesLoading).toBe(false);
  });
});
