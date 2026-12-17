import { expect, it } from 'vitest';
import { swipeTo } from '../shared/swipe';

it('turns a deliberate sideways swipe into the next or previous tab', () => {
  expect(swipeTo({ dx: -90, dy: 10, ms: 300, index: 0, count: 3 })).toBe(1);
  expect(swipeTo({ dx: 90, dy: 10, ms: 300, index: 1, count: 3 })).toBe(0);
  expect(swipeTo({ dx: 90, dy: 10, ms: 300, index: 0, count: 3 })).toBeNull(); // no tab before the first
  expect(swipeTo({ dx: -90, dy: 80, ms: 300, index: 0, count: 3 })).toBeNull(); // a scroll, not a swipe
  expect(swipeTo({ dx: -40, dy: 0, ms: 400, index: 0, count: 3 })).toBeNull(); // too short and slow
  expect(swipeTo({ dx: -40, dy: 0, ms: 50, index: 0, count: 3 })).toBe(1); // a flick
});
