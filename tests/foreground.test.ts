import { describe, expect, it } from 'vitest';
import { onResume, pollWhileHidden } from '../shared/foreground';

describe('foreground rules', () => {
  it('polls in the background only while a match is coming or running', () => {
    expect(pollWhileHidden('idle')).toBe(false);
    expect(pollWhileHidden('queue')).toBe(true);
    expect(pollWhileHidden('pregame')).toBe(true);
    expect(pollWhileHidden('ingame')).toBe(true);
  });

  it('ticks at once on resume and refreshes the store only when it rotated', () => {
    const now = 1_000_000;
    expect(onResume({ now, hiddenAt: now - 600_000, dailyEndsAt: now + 1, fetchedAt: now - 700_000 })).toEqual({ tick: true, refreshShop: false });
    expect(onResume({ now, hiddenAt: now - 600_000, dailyEndsAt: now - 1, fetchedAt: now - 700_000 })).toEqual({ tick: true, refreshShop: true });
    expect(onResume({ now, hiddenAt: now - 1, dailyEndsAt: now + 1, nightEndsAt: now - 5, fetchedAt: now - 9 })).toEqual({ tick: true, refreshShop: true });
    expect(onResume({ now, hiddenAt: now - 1000 })).toEqual({ tick: true, refreshShop: true });
  });
});
