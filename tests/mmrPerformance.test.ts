import { describe, expect, it } from 'vitest';
import { applyPerformance, PERF_MAX_DIV, type MmrEstimate } from '../shared/mmr';

const base = (myTier: number) => ({ usable: 12, estTierDecimal: myTier + 0.5, estTier: myTier + 1, gapDivisions: 0.5, label: 'at rank', myTier } as unknown as MmrEstimate);
const lines = (n: number, swing: number) => Array.from({ length: n }, () => ({ swing, rating: 1 + swing * 5, trs: 600, kast: 0.75, rounds: 22 }));

describe('applyPerformance', () => {
  it('moves the estimate with round impact, keeps the base, and explains it', () => {
    const e = applyPerformance(base(15), lines(15, 0.03));
    expect(e.performance?.offset).toBeCloseTo(0.5, 1);
    expect(e.estTierDecimal).toBeCloseTo(16, 1);
    expect(e.performance?.baseTierDecimal).toBe(15.5);
    expect(e.performance?.note).toMatch(/more rounds/);
  });
  it('caps, shrinks with few matches and counts less at Immortal and up', () => {
    expect(applyPerformance(base(15), lines(15, 0.5)).performance?.offset).toBe(PERF_MAX_DIV);
    expect(Math.abs(applyPerformance(base(15), lines(5, -0.03)).performance!.offset)).toBeLessThan(0.5 / 2);
    expect(applyPerformance(base(25), lines(15, 0.03)).performance!.offset).toBeLessThan(0.25);
    expect(applyPerformance(base(15), lines(2, 0.1)).performance).toBeUndefined();
  });
});
