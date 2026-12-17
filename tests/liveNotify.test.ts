import { describe, expect, it } from 'vitest';
import { liveNotices } from '../shared/liveNotify';

const pregame = { matchId: 'm1', map: { id: 'pearl', name: 'Pearl' }, mode: 'c', modeName: 'Competitive', queueId: 'competitive', queueTag: 'C', phaseEndsAt: 1_000_000, allyTeamId: 'Red', allies: [], enemySize: 5, enemyLocked: 0, side: { side: 'ATK' as const, verified: true } };
const coregame = { matchId: 'm1', map: { id: 'pearl', name: 'Pearl' }, mode: 'c', modeName: 'Competitive', queueId: 'competitive', queueTag: 'C', myTeamId: 'Red', myTeam: [], enemyTeam: [] };

describe('liveNotices', () => {
  it('says Match found once when the queue pops, then keeps one ongoing notice per phase', () => {
    const a = liveNotices('queue', { phase: 'pregame', pregame }, null);
    expect(a[0]).toEqual({ kind: 'match-found', title: 'Match found', body: 'Pearl · Competitive' });
    expect(a[1]).toMatchObject({ kind: 'ongoing', title: 'Pearl · agent select', body: 'Attack first · Competitive', endsAt: 1_000_000, accent: 'atk' });
    const key = (a[1] as { key: string }).key;
    expect(liveNotices('pregame', { phase: 'pregame', pregame }, key)).toEqual([]);
    const b = liveNotices('pregame', { phase: 'ingame', coregame }, key);
    expect(b).toEqual([expect.objectContaining({ kind: 'ongoing', title: 'Pearl · in match', accent: null })]);
    expect(liveNotices('ingame', { phase: 'idle' }, 'ingame:m1:Pearl')).toEqual([{ kind: 'clear' }]);
  });

  it('never says Match found when the app opens mid-match, and stays quiet in the menus', () => {
    expect(liveNotices('idle', { phase: 'ingame', coregame }, null).map((n) => n.kind)).toEqual(['ongoing']);
    expect(liveNotices('idle', { phase: 'idle' }, null)).toEqual([]);
    expect(liveNotices('idle', { phase: 'queue' }, null)).toEqual([]);
  });

  it('falls back when Riot leaves the map or side out', () => {
    const p = { ...pregame, map: undefined, side: { side: null, verified: false }, modeName: '' };
    const n = liveNotices('queue', { phase: 'pregame', pregame: p }, null);
    expect(n[0]).toMatchObject({ body: 'Agent select is starting' });
    expect(n[1]).toMatchObject({ title: 'Agent select', body: 'Agent select', accent: null });
  });
});
