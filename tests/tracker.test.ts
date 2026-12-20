import { expect, test } from 'vitest';
import { recentTrackerEstimate } from '../shared/tracker';

test('short histories include zero and ignore unavailable scores', () => {
  expect(recentTrackerEstimate([{}])).toBeUndefined();
  expect(recentTrackerEstimate([{ trs: 0 }])).toBe(0);
  expect(recentTrackerEstimate([{ trs: 0 }, {}, { trs: 901 }])).toBe(451);
});
