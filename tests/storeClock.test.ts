import { describe, expect, it } from 'vitest';
import { resetState, stillOn } from '../shared/storeClock';

describe('store reset line (AND-005)', () => {
  const now = Date.UTC(2026, 11, 18, 12);
  it('counts down while the offers are current', () => {
    expect(resetState(now + 90_000, now, false)).toEqual({ kind: 'counting', ms: 90_000 });
  });
  it('never shows a 0:00 countdown on offers from before the reset', () => {
    expect(resetState(now - 1, now, true)).toEqual({ kind: 'updating' });
    expect(resetState(now - 10 * 3600_000, now, false)).toEqual({ kind: 'outdated' });
    expect(resetState(now, now, false)).toEqual({ kind: 'outdated' });
  });
  it('says nothing without an end time', () => {
    expect(resetState(undefined, now, false)).toEqual({ kind: 'none' });
    expect(resetState(NaN, now, true)).toEqual({ kind: 'none' });
  });
  it('drops a Night Market whose end has passed', () => {
    expect(stillOn(now + 1, now)).toBe(true);
    expect(stillOn(now - 1, now)).toBe(false);
    expect(stillOn(undefined, now)).toBe(true);
  });
});
