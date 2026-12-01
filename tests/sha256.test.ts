import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../shared/sha256';

describe('sha256Hex', () => {
  it('matches node:crypto on edge lengths and UTF-8', () => {
    const cases = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), '₹ Prime Vandal 🎯', JSON.stringify({ x: Array.from({ length: 500 }, (_, i) => i) })];
    for (const c of cases) expect(sha256Hex(c)).toBe(createHash('sha256').update(c).digest('hex'));
  });
});
