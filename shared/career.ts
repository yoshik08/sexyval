// How Career's list changes as Riot answers, for both apps (renderer/src/lib/useCareer.ts): parts while a profile
// loads, the finished answer, older pages, and what arrives after the deadline. Rows are one per match id, a complete
// row never goes back to a pending one, and nothing of another player gets in.
import type { CareerRow, ProfileView } from './features';
import { completeRows, isFull, mergeMatchPages, type ProfilePage } from './last5';
import { mergeFirstPage, mergeProfile, type SeenProfile } from './savedViews';

/**
 * The queue Career and other players' profiles open on: Competitive, unless you picked another one in Settings
 * ('all' = every queue). An empty setting is the old default, not a choice. Riot's "every queue" is ''.
 */
export function careerQueue(setting?: string | null): string {
  return setting === 'all' ? '' : setting || 'competitive';
}

/** The queues Career offers. Riot has no list of them. */
export const CAREER_QUEUES = ['competitive', 'unrated', 'swiftplay', 'spikerush', 'deathmatch', 'hurm', 'ggteam', 'premier'];

/** The same row object as before when nothing about it changed, so the list doesn't draw it again. */
export function sameRows(old: readonly CareerRow[], next: CareerRow[]): CareerRow[] {
  const by = new Map(old.map((m) => [m.matchId, m]));
  return next.map((m) => {
    const o = by.get(m.matchId);
    return o && o.pending === m.pending && o.rrChange === m.rrChange && o.tierAfter === m.tierAfter && o.rrAfter === m.rrAfter && o.trs === m.trs && o.agentIcon === m.agentIcon && o.mapName === m.mapName && o.startTime === m.startTime ? o : m;
  });
}

/** Every row to show: the list, then ranked matches whose page hasn't arrived, and an older page as it loads. */
export function careerRows(s: SeenProfile | null, loading: readonly CareerRow[] = []): CareerRow[] {
  if (!s) return [];
  const { matches, ahead } = s.profile;
  return ahead?.length || loading.length ? mergeMatchPages(mergeMatchPages(matches, loading), ahead ?? []) : matches;
}

/** What Riot has sent so far, over what the screen already has for the same player and queue. */
export function applyPart(s: SeenProfile | null, v: ProfileView): SeenProfile {
  if (!s) return { profile: v, cursor: v.historyCursor };
  if (s.profile.puuid !== v.puuid) return s;
  const old = s.profile.matches;
  if (!s.profile.matchesLoading) {
    // A finished or saved list keeps its shape until the new answer is complete. Its rows fill in, and new matches go
    // on top once Riot's list is seen to join up with it (otherwise there could be others in between).
    const joins = v.listed?.some((id) => old.some((m) => m.matchId === id));
    const head = mergeProfile(s.profile, { ...v, matches: [], ahead: undefined });
    const matches = joins ? mergeMatchPages(old, v.matches) : completeRows(old, v.matches);
    return { profile: { ...head, matches: sameRows(old, matches), listed: undefined, matchesLoading: false, savedAt: s.profile.savedAt, missing: s.profile.missing, refreshFailed: s.profile.refreshFailed }, cursor: s.cursor };
  }
  // Once Riot's list is known, rows shown from this device that aren't on it go: there could be newer matches between.
  const paged = !!s.cursor?.nextIndex;
  const kept = old.filter((m) => (paged ? isFull(m) : !v.listed || v.listed.includes(m.matchId)));
  const next = mergeProfile(s.profile, v);
  return { profile: { ...next, listed: v.listed, ahead: v.ahead, matches: sameRows(old, mergeMatchPages(v.matches, kept)) }, cursor: paged ? s.cursor : (v.historyCursor ?? s.cursor) };
}

/** The finished answer. */
export function applyAnswer(s: SeenProfile | null, v: ProfileView): SeenProfile {
  // Rows that came in just now are this very answer: nothing to line up with.
  const fresh = !!s && s.profile.matchesLoading && !s.profile.savedAt && !s.cursor?.nextIndex && s.profile.puuid === v.puuid;
  const next = fresh ? { profile: mergeProfile(s!.profile, v), cursor: v.historyCursor } : mergeFirstPage(s, v);
  return { ...next, profile: { ...next.profile, listed: undefined, missing: v.missing, matches: sameRows(s?.profile.matches ?? [], next.profile.matches) } };
}

/** An answer that came after the deadline: fills what is missing, replaces nothing. `busy`: a newer read is running. */
export function applyLate(s: SeenProfile | null, v: ProfileView, busy: boolean): SeenProfile | null {
  if (!s) return busy ? s : { profile: { ...v, listed: undefined }, cursor: v.historyCursor };
  const p = s.profile;
  if (p.puuid !== v.puuid) return s;
  // Over a list that was finished or saved, new rows only go in where the two join up.
  const joins = (p.matchesLoading && !p.savedAt) || v.matches.some((m) => p.matches.some((x) => x.matchId === m.matchId));
  const flags = busy || (!p.matchesLoading && !p.missing) ? {} : { matchesLoading: v.matchesLoading, missing: v.missing };
  return {
    profile: {
      ...p,
      rank: p.rank ?? v.rank, rr: p.rank ? p.rr : v.rr, peak: p.peak ?? v.peak, leaderboardRank: p.leaderboardRank ?? v.leaderboardRank,
      name: p.name ?? v.name, tag: p.name ? p.tag : v.tag, level: p.level ?? v.level, title: p.title ?? v.title, cardWide: p.cardWide ?? v.cardWide,
      rrHistory: p.rrHistory.length ? p.rrHistory : v.rrHistory,
      ahead: p.ahead ?? v.ahead,
      matches: sameRows(p.matches, joins ? mergeMatchPages(p.matches, v.matches) : completeRows(p.matches, v.matches)),
      ...flags,
    },
    cursor: s.cursor?.nextIndex ? s.cursor : (v.historyCursor ?? s.cursor),
  };
}

/** One older page, asked for from `start`. If the list has moved on since (it started over), the page isn't its next one. */
export function applyPage(s: SeenProfile | null, start: number, page: ProfilePage): SeenProfile | null {
  if (!s || s.profile.puuid !== page.puuid || s.cursor?.nextIndex !== start) return s;
  // A cursor that didn't move would ask for the same page forever.
  return { profile: { ...s.profile, matches: mergeMatchPages(s.profile.matches, page.matches) }, cursor: { nextIndex: Math.max(start, page.nextIndex), done: page.done || page.nextIndex <= start } };
}
