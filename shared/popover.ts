// Where a dropdown or popover anchored to a button goes (Android audit AND-010). On a phone the bottom navigation
// covers the last ~80 px, and the Collection Filters popover (max 80% of the window, placed under its button) ran
// under the navigation and off the screen. The popover opens below its button when enough fits there, else above
// it, and is never taller than the room on the side it opens to.

export interface Placement {
  /** Distance from the top of the window (opening downwards) … */
  top?: number;
  /** … or from the bottom of the window (opening upwards). */
  bottom?: number;
  maxHeight: number;
  up: boolean;
}

/**
 * `anchor`: the button's top and bottom; `viewport`: the window height; `floor`: the lowest y the popover may reach
 * (the top of a bottom navigation, else the window height); `want`: the height it would like; `min`: below this much
 * room it opens on the other side if that side has more.
 */
export function placePopover(anchor: { top: number; bottom: number }, viewport: number, floor: number, want: number, min = 280, gap = 8, margin = 8): Placement {
  const below = Math.max(0, Math.min(floor, viewport) - margin - (anchor.bottom + gap));
  const above = Math.max(0, anchor.top - gap - margin);
  const up = below < Math.min(want, min) && above > below;
  if (up) return { bottom: viewport - anchor.top + gap, maxHeight: Math.min(want, above), up };
  return { top: anchor.bottom + gap, maxHeight: Math.min(want, below), up };
}
