// Double-tap detection for the bottom bar (2.3: double-tap More switches account). Pure: two taps on the same item
// within DOUBLE_TAP_MS count as one double tap; a third tap starts over.
export const DOUBLE_TAP_MS = 350;

export interface TapState {
  id: string;
  at: number;
}

export function tap(prev: TapState | null, id: string, at: number): { double: boolean; next: TapState | null } {
  if (prev && prev.id === id && at - prev.at <= DOUBLE_TAP_MS) return { double: true, next: null };
  return { double: false, next: { id, at } };
}

/** The account after the active one, wrapping around; null with fewer than two. */
export function nextAccount<T extends { id: string; active?: boolean }>(list: T[]): T | null {
  if (list.length < 2) return null;
  const i = list.findIndex((a) => a.active);
  return list[(i + 1) % list.length] ?? null;
}
