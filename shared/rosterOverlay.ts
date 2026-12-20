// Pure logic for the ranks overlay (main/rosterOverlay.ts): which panel shows when, where it goes on the
// screen, and what each row says. No Electron here so it can be tested.
import type { PlayerRow } from './types';
import { selectRank } from './pregameRoster';

/** Valorant lays its menus out on a 1920×1080 canvas; the positions below were measured there. */
export const CANVAS = { width: 1920, height: 1080 } as const;

/**
 * Where the 1920×1080 canvas lands on a display: scaled to fit and centred. Measured on 16:9 only;
 * other aspect ratios assume Valorant letterboxes its menus the same way (untested against the game).
 */
export function fitCanvas(display: { width: number; height: number }): { x: number; y: number; scale: number } {
  const scale = Math.min(display.width / CANVAS.width, display.height / CANVAS.height);
  return {
    x: Math.round((display.width - CANVAS.width * scale) / 2),
    y: Math.round((display.height - CANVAS.height * scale) / 2),
    scale,
  };
}

export type RosterPanel = 'agent-select' | 'loading' | 'scoreboard';

/**
 * Panel boxes on the canvas. Chosen to sit in space Valorant leaves empty on each screen:
 * - agent select: right of your team's cards, left of "Enemy team locked in";
 * - loading screen: under "VS", between the two teams' cards;
 * - scoreboard (Tab): left of the scoreboard, rows level with its two team blocks (y 340 and 570, 34 px rows).
 * Valorant's own rows can't be matched to players (the scoreboard re-sorts by combat score), so every
 * panel carries names and never claims to line up with a specific row.
 */
export const PANEL_BOX: Record<RosterPanel, { left: number; top: number; width: number }> = {
  'agent-select': { left: 1296, top: 822, width: 376 },
  loading: { left: 730, top: 640, width: 460 },
  scoreboard: { left: 150, top: 310, width: 410 },
};

/** Scoreboard rows, measured: header row 310-338, your team 340-508, the DEF/ATK strip, enemies 570-740. */
export const SCOREBOARD = { allyTop: 340, enemyTop: 570, row: 34 } as const;

/** One row the overlay draws. Plain data: it is JSON-encoded into the overlay page. */
export interface OverlayRow {
  key: string;
  name: string;
  me: boolean;
  agentIcon?: string;
  rank?: { name: string; icon?: string; color?: string; tier: number };
  /** Ranked rating, when Riot returned the player's current act. */
  rr?: number;
  peak?: { name: string; icon?: string; act?: string; tier: number };
  /** Rank and peak are still on their way. */
  loading: boolean;
  /** Riot answered but the player has no rank this act. */
  unrated: boolean;
  level?: number;
  /** Party letter (A, B…) for a group of 2+ queued together; undefined when solo or unknown. */
  party?: string;
}

/** Pure: a Live player row as an overlay row. */
export function overlayRow(p: PlayerRow): OverlayRow {
  const rank = selectRank(p);
  const done = p.mmr?.status === 'done';
  const peak = p.mmr?.peak?.rank;
  return {
    key: p.puuid,
    // Rule 1: the name whenever Riot gives it, hidden-name players included.
    name: p.name ? p.name : p.nameUnavailable ? 'Name hidden' : 'Player',
    me: p.isMe,
    agentIcon: p.agent?.icon,
    rank: rank ? { name: rank.name, icon: rank.icon, color: rank.color, tier: rank.tier } : undefined,
    rr: done && p.mmr?.current?.rank ? p.mmr.current.rr : undefined,
    peak: peak && peak.tier > 2 ? { name: peak.name, icon: peak.icon, act: p.mmr?.peak?.act, tier: peak.tier } : undefined,
    loading: !p.mmr || p.mmr.status === 'loading',
    unrated: done && !p.mmr?.current?.rank,
    level: p.accountLevel || undefined,
    party: p.partyGroup ? String.fromCharCode(65 + p.partyGroup.index) : undefined,
  };
}

/**
 * Pure: is the signed-in player on the loading screen, from their own decoded presence?
 * Community notes on the presence format say `partyOwnerMatchCurrentTeam` is an empty string while the
 * party owner is still loading. Unverified against the live game: undefined when the field is missing,
 * and callers fall back to a timer.
 */
export function presenceLoading(p: any): boolean | undefined {
  if (!p || typeof p !== 'object') return undefined;
  const v = p.partyPresenceData?.partyOwnerMatchCurrentTeam ?? p.matchPresenceData?.partyOwnerMatchCurrentTeam ?? p.partyOwnerMatchCurrentTeam;
  if (typeof v !== 'string') return undefined;
  return v === '';
}

/** Longest the loading-screen panel stays up without a presence answer, and in any case. */
export const LOADING_FALLBACK_MS = 30_000;
export const LOADING_MAX_MS = 90_000;

/**
 * Pure: show the enemy panel for the loading screen? Only in the first moments of a match: while the
 * presence says loading (capped), or for a short fallback when the presence says nothing.
 */
export function showLoadingPanel(o: { sinceMatchMs: number; loading?: boolean; roundsPlayed?: number }): boolean {
  if (o.sinceMatchMs < 0 || o.sinceMatchMs > LOADING_MAX_MS) return false;
  if ((o.roundsPlayed ?? 0) > 0) return false;
  if (o.loading === false) return false;
  if (o.loading === true) return true;
  return o.sinceMatchMs <= LOADING_FALLBACK_MS;
}
