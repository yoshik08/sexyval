import { expect, it } from 'vitest';
import { isLowEndDevice } from '../shared/lowEnd';

it('turns lightweight mode on for phones with 4 GB or less, or 4 cores or fewer', () => {
  expect(isLowEndDevice({ deviceMemory: 8, cores: 8 })).toBe(false);
  expect(isLowEndDevice({ deviceMemory: 4, cores: 8 })).toBe(true);
  expect(isLowEndDevice({ deviceMemory: 8, cores: 4 })).toBe(true);
  expect(isLowEndDevice({})).toBe(false);
});
