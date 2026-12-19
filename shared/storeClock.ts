// What the store's reset line says (Android audit AND-005). A store saved before the last reset used to read
// "Resets in 0:00" on Home and the Store tab, which looks like a live countdown on today's offers. Once the reset has
// passed, the line says the offers are from the previous rotation and whether a refresh is on its way.

export type ResetState = { kind: 'counting'; ms: number } | { kind: 'updating' } | { kind: 'outdated' } | { kind: 'none' };

/** `endsAt` of the shown offers, the clock, and whether a store refresh is running right now. */
export function resetState(endsAt: number | undefined, now: number, refreshing: boolean): ResetState {
  if (!endsAt || !Number.isFinite(endsAt)) return { kind: 'none' };
  if (endsAt > now) return { kind: 'counting', ms: endsAt - now };
  return refreshing ? { kind: 'updating' } : { kind: 'outdated' };
}

/** The Night Market (or a bundle) whose end time has passed isn't on sale any more and shouldn't be offered. */
export function stillOn(endsAt: number | undefined, now: number): boolean {
  return !endsAt || endsAt > now;
}

/** UI copy for the states that replace the countdown. */
export const RESET_COPY = { updating: 'Updating…', outdated: 'Out of date', ended: 'Ended' } as const;
