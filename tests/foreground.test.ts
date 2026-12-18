import { describe, expect, it } from 'vitest';
import { onOnline, onResume, pollWhileHidden } from '../shared/foreground';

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

describe('back online (AND-008)', () => {
  it('fetches a failed or saved store at once and leaves a good one alone', () => {
    expect(onOnline({ status: 'error', cached: true })).toEqual({ tick: true, refreshShop: true });
    expect(onOnline({ status: 'done', cached: true })).toEqual({ tick: true, refreshShop: true });
    expect(onOnline({ status: 'done' })).toEqual({ tick: true, refreshShop: false });
    expect(onOnline({ status: 'loading' })).toEqual({ tick: true, refreshShop: false });
    expect(onOnline(null).refreshShop).toBe(false);
  });
});
