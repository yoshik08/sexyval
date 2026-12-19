import { describe, expect, it } from 'vitest';
import { liveNotices } from '../shared/liveNotify';

const pregame = { matchId: 'm1', map: { id: 'pearl', name: 'Pearl' }, mode: 'c', modeName: 'Competitive', queueId: 'competitive', queueTag: 'C', phaseEndsAt: 1_000_000, allyTeamId: 'Red', allies: [], enemySize: 5, enemyLocked: 0, side: { side: 'ATK' as const, verified: true } };
const coregame = { matchId: 'm1', map: { id: 'pearl', name: 'Pearl' }, mode: 'c', modeName: 'Competitive', queueId: 'competitive', queueTag: 'C', myTeamId: 'Red', myTeam: [], enemyTeam: [] };

describe('liveNotices', () => {
  it('says Match found once when the queue pops, then keeps one ongoing notice per phase', () => {
    const a = liveNotices('queue', { phase: 'pregame', pregame }, null);
    expect(a[0]).toEqual({ kind: 'match-found', title: 'Competitive', body: 'Pearl · ATK first' });
    expect(a[1]).toMatchObject({ kind: 'ongoing', title: 'Pearl · agent select', body: 'Competitive · ATK first', endsAt: 1_000_000, accent: 'atk' });
    const key = (a[1] as { key: string }).key;
    expect(liveNotices('pregame', { phase: 'pregame', pregame }, key)).toEqual([]);
    const b = liveNotices('pregame', { phase: 'ingame', coregame }, key);
    expect(b).toEqual([expect.objectContaining({ kind: 'ongoing', title: 'Pearl · in match', body: 'Competitive · ATK first', accent: 'atk' })]);
    expect(liveNotices('ingame', { phase: 'idle' }, 'ingame:m1:Pearl')).toEqual([{ kind: 'clear' }]);
  });

  it('never says Match found when the app opens mid-match, and stays quiet in the menus', () => {
    expect(liveNotices('idle', { phase: 'ingame', coregame }, null).map((n) => n.kind)).toEqual(['ongoing']);
    expect(liveNotices('idle', { phase: 'idle' }, null)).toEqual([]);
    expect(liveNotices('idle', { phase: 'queue' }, null)).toEqual([]);
  });

  it('waits for the map and side, then alerts once even if the timer drifts', () => {
    expect(liveNotices('queue', { phase: 'pregame', pregame: { ...pregame, map: undefined } }, null)).toEqual([]);
    expect(liveNotices('pregame', { phase: 'pregame', pregame: { ...pregame, side: { side: null, verified: false } } }, null)).toEqual([]);
    const blue = { ...pregame, allyTeamId: 'Blue', side: { side: 'DEF' as const, verified: true } };
    const n = liveNotices('pregame', { phase: 'pregame', pregame: blue }, null);
    expect(n[0]).toMatchObject({ kind: 'match-found', body: 'Pearl · DEF first' });
    expect(n[1]).toMatchObject({ kind: 'ongoing', accent: 'def' });
    const key = (n[1] as { key: string }).key;
    expect(liveNotices('pregame', { phase: 'pregame', pregame: { ...blue, phaseEndsAt: 999999 } }, key)).toEqual([]);
    expect(liveNotices('pregame', { phase: 'ingame', coregame: { ...coregame, myTeamId: 'Blue' } }, key)[0]).toMatchObject({ body: 'Competitive · DEF first' });
  });

  it.each(['unrated', 'premier', 'swiftplay', 'spikerush', 'deathmatch', 'hurm', 'custom', '', 'unknown'])('keeps %s quiet even with a valid map and team', (queueId) => {
    const state = { phase: 'pregame' as const, pregame: { ...pregame, queueId } };
    expect(liveNotices('queue', state, null)).toEqual([]);
    expect(liveNotices('pregame', { phase: 'ingame', coregame: { ...coregame, queueId } }, null)).toEqual([]);
    expect(liveNotices('ingame', state, 'ingame:old:Pearl:ATK')).toEqual([{ kind: 'clear' }]);
  });
});
