// Swipe between sub-tabs (docs/android-design.md C3: "Swiping the content left/right changes sub-tab on Store …
// and Profiles"). Pure: which tab a finished swipe lands on, or null when it wasn't a deliberate sideways swipe.

/** At least this far sideways, and clearly more sideways than down. */
export const SWIPE_MIN_PX = 64;

export function swipeTo(o: { dx: number; dy: number; ms: number; index: number; count: number }): number | null {
  const ax = Math.abs(o.dx);
  if (ax < SWIPE_MIN_PX && !(ax > 32 && ax / Math.max(1, o.ms) > 0.5)) return null;
  if (ax < Math.abs(o.dy) * 1.5) return null;
  const next = o.index + (o.dx < 0 ? 1 : -1);
  return next >= 0 && next < o.count ? next : null;
}
