import { expect, it } from 'vitest';
import { sheetStop } from '../shared/sheetDetents';

it('settles a dragged sheet on the nearest stop, carried by the flick', () => {
  const h = 800;
  expect(sheetStop({ pos: 100, v: 0, height: h, half: false })).toBe('full');
  expect(sheetStop({ pos: 300, v: 0, height: h, half: false })).toBe('close');
  expect(sheetStop({ pos: 40, v: 1, height: h, half: false })).toBe('close');
  expect(sheetStop({ pos: 380, v: 0, height: h, half: true })).toBe('half');
  expect(sheetStop({ pos: 380, v: -2, height: h, half: true })).toBe('full');
  expect(sheetStop({ pos: 450, v: 2, height: h, half: true })).toBe('close');
  expect(sheetStop({ pos: 120, v: 0, height: h, half: true })).toBe('full');
});
