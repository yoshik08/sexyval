// What the phone says about a match running on the PC (docs/android-design.md C8): a heads-up "Match found" the
// moment a Competitive map and side are known, an ongoing notification through agent select and the match ("Pearl · ATK first" with
// the agent-select countdown), and nothing once the game is back in the menus. Pure: the Android shell turns these
// into SvNotify calls; desktop never uses it.
import { getStartSide } from './side';
import type { AppState, Phase } from './types';

export type LiveNotice =
  | { kind: 'match-found'; title: string; body: string }
  | { kind: 'ongoing'; title: string; body: string; endsAt?: number; accent: 'atk' | 'def' | null; key: string }
  | { kind: 'clear' };


/**
 * The notices for one state update, given the phase the previous update had. `lastKey` is the ongoing notice
 * already shown, so the same one isn't posted every second.
 */
export function liveNotices(prev: Phase, s: Pick<AppState, 'phase' | 'pregame' | 'coregame'>, lastKey: string | null): LiveNotice[] {
  const clear: LiveNotice[] = lastKey ? [{ kind: 'clear' }] : [];
  const pre = s.phase === 'pregame' ? s.pregame : undefined;
  const core = s.phase === 'ingame' ? s.coregame : undefined;
  const match = pre ?? core;
  if (!match?.matchId || match.queueId?.trim().toLowerCase() !== 'competitive') return clear;

  const map = match.map?.name?.trim();
  const side = pre ? pre.side?.side : getStartSide(core?.myTeamId, match.queueId, match.mode);
  const prefix = `${s.phase}:${match.matchId}:`;
  // Wait for the actual map and side, even if the first pregame poll was incomplete.
  if (!map || !side) return lastKey?.startsWith(prefix) ? [] : clear;
  const key = `${prefix}${map}:${side}`;
  if (key === lastKey) return [];

  const out: LiveNotice[] = [];
  const body = `${side} first`;
  if (pre && !lastKey?.startsWith(prefix) && !(prev === 'ingame' && lastKey?.startsWith(`ingame:${match.matchId}:`))) {
    out.push({ kind: 'match-found', title: 'Competitive', body: `${map} · ${body}` });
  }
  out.push({
    kind: 'ongoing', title: `${map} · ${pre ? 'agent select' : 'in match'}`,
    body: `Competitive · ${body}`, endsAt: pre?.phaseEndsAt, accent: side === 'ATK' ? 'atk' : 'def', key,
  });
  return out;
}
