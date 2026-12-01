import { describe, expect, it } from 'vitest';
import { analyzeMatch, analyzeRound, attackersByRound, fitWinModel, PRIOR, summarizeForm, trackerStyleScore, trimRounds, winProb, type RoundRecord, type RoundState } from '../shared/rounds';

const A = ['a1', 'a2', 'a3', 'a4', 'a5'];
const D = ['d1', 'd2', 'd3', 'd4', 'd5'];
const roster = [...A, ...D];
const teamOf = (p: string) => (p.startsWith('a') ? 'Red' : 'Blue');
const full = (p: string, extra: Partial<RoundRecord['players'][number]> = {}) => ({ p, to: {}, head: 0, body: 0, legs: 0, loadout: 3900, spent: 3900, remaining: 0, score: 0, ...extra });
const kill = (t: number, killer: string, victim: string, assists: string[] = []) => ({ t, killer, victim, assists });

describe('win model anchors (145M-round study)', () => {
  const s = (att: number, def: number, extra: Partial<RoundState> = {}): RoundState => ({ att, def, planted: false, econ: 0, ...extra });
  it('starts near even, gives first blood ≈ 68%', () => {
    expect(winProb(s(5, 5))).toBeGreaterThan(0.44);
    expect(winProb(s(5, 5))).toBeLessThan(0.5);
    expect(winProb(s(5, 4))).toBeCloseTo(0.686, 1);
    expect(1 - winProb(s(4, 5))).toBeCloseTo(0.686, 1);
  });
  it('prices the buy gap: full vs eco ≈ 85%', () => {
    expect(winProb(s(5, 5, { econ: Math.log(19500 / 5000) }))).toBeCloseTo(0.85, 1);
    expect(winProb(s(5, 5, { econ: Math.log(5000 / 19500) }))).toBeLessThan(0.2);
  });
  it('decides finished rounds exactly and favours attackers after a plant', () => {
    expect(winProb(s(3, 0))).toBe(1);
    expect(winProb(s(0, 2))).toBe(0);
    expect(winProb(s(5, 5, { planted: true }))).toBeGreaterThan(0.65);
  });
});

describe('analyzeRound', () => {
  it('shares every swing so a team’s credits add up to its real change (no trades)', () => {
    const r: RoundRecord = {
      n: 1,
      winner: 'Red',
      kills: [kill(10_000, 'a1', 'd1'), kill(20_000, 'a2', 'd2'), kill(30_000, 'd3', 'a3'), kill(40_000, 'a1', 'd3'), kill(50_000, 'a4', 'd4'), kill(60_000, 'a5', 'd5')],
      players: roster.map((p) => full(p)),
    };
    const { round } = analyzeRound(r, 1, 'Red', teamOf, roster, PRIOR);
    const red = round.players.filter((p) => p.team === 'Red').reduce((a, p) => a + p.swing, 0);
    const blue = round.players.filter((p) => p.team === 'Blue').reduce((a, p) => a + p.swing, 0);
    expect(red).toBeCloseTo(1 - round.wpStart, 6);
    expect(blue).toBeCloseTo(-(1 - round.wpStart), 6);
    expect(round.players.find((p) => p.p === 'a1')!.tags).toContain('opening kill');
    expect(round.players.find((p) => p.p === 'd1')!.tags).toContain('opening death');
    expect(round.mvp).toBe('a1');
  });

  it('marks trades, refunds half the traded death, and splits kills by damage', () => {
    const r: RoundRecord = {
      n: 2,
      winner: 'Blue',
      kills: [kill(10_000, 'a1', 'd1'), kill(12_000, 'd2', 'a1'), kill(30_000, 'd2', 'a2'), kill(31_000, 'd3', 'a3'), kill(32_000, 'd3', 'a4'), kill(33_000, 'd4', 'a5')],
      players: roster.map((p) => full(p, p === 'd5' ? { to: { a1: 120 } } : p === 'd2' ? { to: { a1: 30 } } : {})),
    };
    const { round } = analyzeRound(r, 2, 'Red', teamOf, roster, PRIOR);
    const d1 = round.players.find((p) => p.p === 'd1')!;
    expect(d1.tags).toContain('traded');
    expect(round.players.find((p) => p.p === 'd2')!.tags).toContain('trade kill');
    // d5 did 80% of the damage to a1 and never got the kill: still credited for it
    expect(round.players.find((p) => p.p === 'd5')!.swing).toBeGreaterThan(0);
    expect(d1.kast).toBe(true);
  });

  it('finds clutches and exit frags', () => {
    const r: RoundRecord = {
      n: 3,
      winner: 'Red',
      kills: [kill(5_000, 'd1', 'a1'), kill(6_000, 'd1', 'a2'), kill(7_000, 'd2', 'a3'), kill(8_000, 'd3', 'a4'), kill(20_000, 'a5', 'd1'), kill(21_000, 'a5', 'd2'), kill(22_000, 'a5', 'd3'), kill(23_000, 'a5', 'd4'), kill(24_000, 'a5', 'd5')],
      players: roster.map((p) => full(p)),
    };
    const { round } = analyzeRound(r, 3, 'Red', teamOf, roster, PRIOR);
    const a5 = round.players.find((p) => p.p === 'a5')!;
    expect(a5.tags).toContain('clutch won');
    expect(a5.tags).toContain('ace');
    expect(a5.swing).toBeGreaterThan(0.6);
  });
});

describe('sides and parsing', () => {
  it('reads the half from plants (Swiftplay: 4)', () => {
    const rounds: RoundRecord[] = Array.from({ length: 9 }, (_, n) => ({ n, kills: [], players: [], planter: n < 4 ? 'b1' : n < 8 ? 'r1' : undefined }));
    const { sides, half } = attackersByRound(rounds, (p) => (p.startsWith('r') ? 'Red' : 'Blue'), ['Blue', 'Red']);
    expect(half).toBe(4);
    expect(sides.slice(0, 4).every((s) => s === 'Blue')).toBe(true);
    expect(sides.slice(4, 8).every((s) => s === 'Red')).toBe(true);
  });

  it('reads both kill layouts once', () => {
    const raw = {
      roundResults: [
        {
          roundNum: 0,
          winningTeam: 'Red',
          roundResultCode: 'Elimination',
          playerStats: [{ subject: 'a1', kills: [{ roundTime: 5000, killer: 'a1', victim: 'd1', assistants: ['a2'], finishingDamage: { damageType: 'Ability' } }], damage: [{ receiver: 'd1', damage: 150, headshots: 1, bodyshots: 2, legshots: 0 }], economy: { loadoutValue: 800, spent: 800, remaining: 0 }, score: 200 }],
        },
      ],
      kills: [{ round: 0, roundTime: 5000, killer: 'a1', victim: 'd1', assistants: ['a2'] }, { round: 0, roundTime: 9000, killer: 'a2', victim: 'd2', assistants: [] }],
      players: [{ subject: 'a1', stats: { abilityCasts: { grenadeCasts: 3, ability1Casts: 2, ability2Casts: 1, ultimateCasts: 0 } }, behaviorFactors: { afkRounds: 0, stayedInSpawnRounds: 2, friendlyFireOutgoing: 0, friendlyFireIncoming: 0 } }],
    };
    const t = trimRounds(raw)!;
    expect(t.rounds[0].kills.map((k) => k.victim)).toEqual(['d1', 'd2']);
    expect(t.rounds[0].kills[0].how).toBe('Ability');
    expect(t.rounds[0].players[0].to.d1).toBe(150);
    expect(t.extras.casts?.a1.grenade).toBe(3);
    expect(t.extras.behavior?.a1.spawn).toBe(2);
  });
});

describe('learning and scores', () => {
  it('keeps the prior with little data and moves toward what it sees', () => {
    expect(fitWinModel([])).toEqual(PRIOR);
    // a lobby where attackers win every 5v4 (both from first blood and late)
    const rows = Array.from({ length: 400 }, (_, i) => ({ s: { att: 5, def: 4, planted: false, econ: 0 }, y: (i % 10 < 9 ? 1 : 0) as 0 | 1 }));
    const m = fitWinModel(rows);
    expect(winProb({ att: 5, def: 4, planted: false, econ: 0 }, m)).toBeGreaterThan(winProb({ att: 5, def: 4, planted: false, econ: 0 }));
  });

  it('scores ≈ Tracker Score on 0-1000', () => {
    const avg = trackerStyleScore({ won: false, roundShare: 0.5, kast: 0.7, acs: 205, ddelta: 0 });
    expect(avg).toBeGreaterThan(400);
    expect(avg).toBeLessThan(520);
    expect(trackerStyleScore({ won: true, roundShare: 0.65, kast: 0.85, acs: 320, ddelta: 60 })).toBeGreaterThan(850);
    expect(trackerStyleScore({ won: false, roundShare: 0.3, kast: 0.5, acs: 110, ddelta: -50 })).toBeLessThan(150);
  });

  it('explains a match with praise, blame and a story, and folds matches into form', () => {
    const rounds: RoundRecord[] = Array.from({ length: 13 }, (_, n) => ({
      n,
      winner: n < 9 ? 'Red' : 'Blue',
      kills: n < 9 ? [kill(5000, 'a1', 'd1'), kill(9000, 'a1', 'd2'), kill(12_000, 'a1', 'd3'), kill(14_000, 'a2', 'd4'), kill(16_000, 'a3', 'd5')] : [kill(5000, 'd1', 'a5'), kill(7000, 'd1', 'a4'), kill(9000, 'd2', 'a3'), kill(11_000, 'd2', 'a2'), kill(13_000, 'd3', 'a1')],
      players: roster.map((p) => full(p, p === 'a1' ? { to: { d1: 150, d2: 150, d3: 150 } } : {})),
    }));
    const players = roster.map((p) => ({ subject: p, teamId: teamOf(p), score: p === 'a1' ? 13 * 330 : 13 * 180, roundsPlayed: 13, kills: 0, deaths: 0, assists: 0 }));
    const m = analyzeMatch({ rounds, players, teams: [{ teamId: 'Red', won: true, roundsWon: 9 }, { teamId: 'Blue', won: false, roundsWon: 4 }] });
    const a1 = m.players.find((p) => p.p === 'a1')!;
    const a5 = m.players.find((p) => p.p === 'a5')!;
    expect(a1.swing).toBeGreaterThan(a5.swing);
    expect(a1.rating).toBeGreaterThan(1);
    expect(a1.praise[0].text).toMatch(/Most round impact|opening duels|3\+ kills/);
    expect(a5.blame.some((b) => /Died first/.test(b.text))).toBe(true);
    expect(m.story.Red.length).toBeGreaterThan(0);
    const form = summarizeForm([a1, a1, a1]);
    expect(form?.strengths.length).toBeGreaterThan(0);
    expect(form?.trs).toBe(a1.trs);
  });
});

describe('form reasons', () => {
  it('averages every number of a recurring reason', () => {
    const mk = (w: number, l: number) => ({ p: 'x', team: 'Red', rounds: 20, swing: 0, rating: 1, kast: 0.7, kills: 0, deaths: 0, assists: 0, adr: 0, ddelta: 0, acs: 0, openingWins: 0, openingLosses: 0, trades: 0, tradedDeaths: 0, untradedDeaths: 0, clutchesWon: 0, clutchesLost: 0, multiKills: 0, exitFrags: 0, utilKills: 0, plants: 0, defuses: 0, dmgPerK: 0, wastedBuys: 0, ecoHero: 0, trs: 500, praise: [{ weight: 1, text: `Won ${w} of ${w + l} opening duels` }], blame: [] });
    const f = summarizeForm([mk(4, 1), mk(6, 1)])!;
    expect(f.strengths.find((r) => r.text.startsWith('Won'))?.text).toBe('Won 5 of 6 opening duels on average (in 2 of 2 matches)');
  });
});
