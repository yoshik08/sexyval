import { expect, it } from 'vitest';
import { nextAccount, tap } from '../shared/doubleTap';

it('counts two quick taps on the same tab as a double tap', () => {
  const a = tap(null, 'more', 1000);
  expect(a.double).toBe(false);
  expect(tap(a.next, 'more', 1300).double).toBe(true);
  expect(tap(a.next, 'more', 1400).double).toBe(false); // too slow
  expect(tap(a.next, 'store', 1100).double).toBe(false); // another tab
  const b = tap(a.next, 'more', 1200);
  expect(tap(b.next, 'more', 1250).double).toBe(false); // a third tap starts over
});

it('switches to the next account, wrapping, only with two or more', () => {
  expect(nextAccount([{ id: 'a', active: true }])).toBeNull();
  expect(nextAccount([{ id: 'a', active: true }, { id: 'b' }])?.id).toBe('b');
  expect(nextAccount([{ id: 'a' }, { id: 'b' }, { id: 'c', active: true }])?.id).toBe('a');
});
