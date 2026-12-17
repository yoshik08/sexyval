// Home's "Since you last looked" (2.1 brief P4): what changed between two glances, from data already on the device.
// Pure: the renderer saves a glance when the app goes to the background and compares the next time Home shows.

export interface Glance {
  at: number;
  puuid: string;
  storeEndsAt?: number;
  tier?: number;
  rr?: number;
  rankName?: string;
  /** Missions completed (dailies, checkpoints and weeklies together). */
  missionsDone?: number;
}

/** A glance counts as "last looked" only if it's at least this old. */
export const MIN_AWAY_MS = 10 * 60_000;

export function sinceLast(prev: Glance | null | undefined, now: Glance): string[] {
  if (!prev || prev.puuid !== now.puuid || now.at - prev.at < MIN_AWAY_MS) return [];
  const out: string[] = [];
  if (prev.storeEndsAt && now.storeEndsAt && now.storeEndsAt > prev.storeEndsAt) out.push('Your store has new skins');
  if (prev.tier != null && now.tier != null && prev.rr != null && now.rr != null) {
    if (now.tier > prev.tier) out.push(`Ranked up to ${now.rankName ?? 'a new rank'}`);
    else if (now.tier < prev.tier) out.push(`Dropped to ${now.rankName ?? 'a lower rank'}`);
    else if (now.rr !== prev.rr) out.push(`${now.rr > prev.rr ? '+' : ''}${now.rr - prev.rr} RR`);
  }
  if (prev.missionsDone != null && now.missionsDone != null && now.missionsDone > prev.missionsDone) {
    const n = now.missionsDone - prev.missionsDone;
    out.push(`${n} ${n === 1 ? 'mission' : 'missions'} completed`);
  }
  return out;
}
