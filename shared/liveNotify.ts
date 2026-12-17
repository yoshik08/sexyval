// What the phone says about a match running on the PC (docs/android-design.md C8): a heads-up "Match found" the
// moment the queue pops, an ongoing notification through agent select and the match ("Pearl · Attack first" with
// the agent-select countdown), and nothing once the game is back in the menus. Pure: the Android shell turns these
// into SvNotify calls; desktop never uses it.
import type { AppState, Phase } from './types';

export type LiveNotice =
  | { kind: 'match-found'; title: string; body: string }
  | { kind: 'ongoing'; title: string; body: string; endsAt?: number; accent: 'atk' | 'def' | null; key: string }
  | { kind: 'clear' };

const SIDE = { ATK: 'Attack first', DEF: 'Defense first' } as const;

/**
 * The notices for one state update, given the phase the previous update had. `lastKey` is the ongoing notice
 * already shown, so the same one isn't posted every second.
 */
export function liveNotices(prev: Phase, s: Pick<AppState, 'phase' | 'pregame' | 'coregame'>, lastKey: string | null): LiveNotice[] {
  const out: LiveNotice[] = [];
  const phase = s.phase;
  if (phase === 'pregame' && prev !== 'pregame' && prev !== 'ingame') {
    const map = s.pregame?.map?.name;
    out.push({ kind: 'match-found', title: 'Match found', body: map ? `${map} · ${s.pregame?.modeName || 'agent select'}` : 'Agent select is starting' });
  }
  if (phase === 'pregame' && s.pregame) {
    const side = s.pregame.side?.side ?? null;
    const map = s.pregame.map?.name;
    const body = [side ? SIDE[side] : null, s.pregame.modeName || null].filter(Boolean).join(' · ') || 'Agent select';
    const key = `pregame:${s.pregame.matchId}:${map ?? ''}:${side ?? ''}:${s.pregame.phaseEndsAt ?? ''}`;
    if (key !== lastKey) out.push({ kind: 'ongoing', title: map ? `${map} · agent select` : 'Agent select', body, endsAt: s.pregame.phaseEndsAt, accent: side === 'ATK' ? 'atk' : side === 'DEF' ? 'def' : null, key });
  } else if (phase === 'ingame' && s.coregame) {
    const map = s.coregame.map?.name ?? 'Match';
    const key = `ingame:${s.coregame.matchId}:${map}`;
    if (key !== lastKey) out.push({ kind: 'ongoing', title: `${map} · in match`, body: s.coregame.modeName || 'Match in progress', accent: null, key });
  } else if ((phase === 'idle' || phase === 'queue') && lastKey) {
    out.push({ kind: 'clear' });
  }
  return out;
}
