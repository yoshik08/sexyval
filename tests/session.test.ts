import { describe, expect, it } from 'vitest';
import { sessionSummary } from '../shared/session';

const NOW = new Date(2026, 11, 15, 22, 0).getTime();
const H = 3600_000;

describe('sessionSummary', () => {
  it("counts today's ranked games, the net RR and the current streak", () => {
    const h = [
      { t: NOW - 26 * H, tier: 21, rr: 40, delta: -15 }, // yesterday
      { t: NOW - 3 * H, tier: 21, rr: 60, delta: 20 },
      { t: NOW - 2 * H, tier: 21, rr: 80, delta: 20 },
      { t: NOW - 1 * H, tier: 21, rr: 66, delta: -14 },
      { t: NOW - 0.5 * H, tier: 21, rr: 66, delta: 0 }, // draw
    ];
    const s = sessionSummary(h, 21, 66, NOW);
    expect(s.games).toBe(4);
    expect(s.net).toBe(26);
    expect(s.wins).toBe(2);
    expect(s.losses).toBe(1);
    // Draws don't break or extend a streak: the newest decided game was a loss.
    expect(s.streak).toBe(-1);
    expect(s.toNext).toBe(34);
    expect(s.winsNeeded).toBe(2);
  });

  it('has no next rank at Immortal and above, and no pace when losing', () => {
    const h = [
      { t: NOW - 2 * H, tier: 24, rr: 80, delta: -20 },
      { t: NOW - 1 * H, tier: 24, rr: 60, delta: -20 },
    ];
    const s = sessionSummary(h, 24, 60, NOW);
    expect(s.toNext).toBeNull();
    expect(s.gamesNeeded).toBeNull();
    expect(s.streak).toBe(-2);
  });

  it('is empty without history', () => {
    const s = sessionSummary([], 0, 0, NOW);
    expect(s).toMatchObject({ games: 0, net: 0, streak: 0, toNext: null, winRate: null });
  });
});
