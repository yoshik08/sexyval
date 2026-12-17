// Where a dragged sheet settles (docs/android-design.md C5): full, half (content sheets that open half-way), or
// closed. Pure. `pos` is how far down the sheet is (0 = full), `v` the finger's speed in px/ms (down positive).

export type SheetStop = 'full' | 'half' | 'close';

export function sheetStop(o: { pos: number; v: number; height: number; half: boolean }): SheetStop {
  const { pos, v, height } = o;
  if (!o.half) {
    // A full-only sheet: past a quarter, or a downward flick, closes it (the 2.0 behaviour).
    return pos > height * 0.25 || (v > 0.5 && pos > 24) ? 'close' : 'full';
  }
  // Where it would coast to in ~150 ms, then the nearest stop.
  const aim = pos + v * 150;
  const stops: [SheetStop, number][] = [
    ['full', 0],
    ['half', height / 2],
    ['close', height],
  ];
  let best = stops[0];
  for (const s of stops) if (Math.abs(aim - s[1]) < Math.abs(aim - best[1])) best = s;
  return best[0];
}
