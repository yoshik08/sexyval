import { describe, expect, it } from 'vitest';
import { placePopover } from '../shared/popover';

describe('popover placement (AND-010)', () => {
  // Nord 4: 804 px tall window, the bottom navigation starts at 724.
  it('stays above the bottom navigation when it opens downwards', () => {
    const p = placePopover({ top: 345, bottom: 381 }, 804, 724, 560);
    expect(p).toEqual({ top: 389, maxHeight: 724 - 8 - 389, up: false });
    expect(p.top! + p.maxHeight).toBeLessThanOrEqual(724);
  });
  it('opens upwards when there is too little room below', () => {
    const p = placePopover({ top: 600, bottom: 636 }, 804, 724, 320);
    expect(p.up).toBe(true);
    expect(p.bottom).toBe(804 - 600 + 8);
    expect(p.maxHeight).toBe(320);
  });
  it('keeps desktop placement when everything fits', () => {
    expect(placePopover({ top: 100, bottom: 136 }, 1000, 1000, 320)).toEqual({ top: 144, maxHeight: 320, up: false });
  });
  it('never returns a negative height', () => {
    expect(placePopover({ top: 4, bottom: 800 }, 804, 804, 300).maxHeight).toBeGreaterThanOrEqual(0);
  });
});
