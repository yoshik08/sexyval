import type { ProfileView } from './features';
import { completeRows, isFull, mergeMatchPages } from './last5';
import { withPartyPenalty } from './mmr';

/** A header, deadline or missing history must not erase rows from the same player and queue. */
export function mergeProfile(old: ProfileView | null, next: ProfileView): ProfileView {
  if (!old || old.puuid !== next.puuid) return next;
  const partial = next.matchesLoading || (!next.matches.length && !!old.matches.length);
  return {
    ...next,
    rank: next.rank ?? old.rank,
    peak: next.peak ?? old.peak,
    rr: next.rr ?? old.rr,
    name: next.name ?? old.name,
    tag: next.name ? next.tag : old.tag,
    cardWide: next.cardWide ?? old.cardWide,
    level: next.level ?? old.level,
    rrHistory: next.rrHistory.length ? next.rrHistory : old.rrHistory,
    // A match Riot didn't answer for this time may be one that already shows, and a row that was complete stays so.
    matches: partial || next.missing ? mergeMatchPages(next.matches, old.matches) : completeRows(next.matches, old.matches),
    ahead: next.ahead ?? (partial ? old.ahead : undefined),
    matchesLoading: partial,
  };
}

/** One player and queue as shown: the profile with every page loaded so far, and where the next page starts. */
export interface SeenProfile {
  profile: ProfileView;
  cursor?: ProfileView['historyCursor'];
}

/**
 * A newer answer for the same player and queue. Rows already loaded further down stay, as long as the new first page
 * reaches them; when it doesn't (more games than a page since), the list starts over so no match is missing between.
 */
export function mergeFirstPage(old: SeenProfile | null, next: ProfileView): SeenProfile {
  if (!old || old.profile.puuid !== next.puuid) return { profile: next, cursor: next.historyCursor };
  const merged = mergeProfile(old.profile, next);
  if (next.matchesLoading || !next.matches.length) return { profile: merged, cursor: old.cursor ?? next.historyCursor };
  const shown = new Set(old.profile.matches.map((m) => m.matchId));
  if (!next.matches.some((m) => shown.has(m.matchId))) return { profile: { ...merged, matches: completeRows(next.matches, old.profile.matches) }, cursor: next.historyCursor };
  const further = (old.cursor?.nextIndex ?? 0) >= (next.historyCursor?.nextIndex ?? 0);
  return { profile: { ...merged, matches: mergeMatchPages(next.matches, old.profile.matches) }, cursor: further ? old.cursor : next.historyCursor };
}

export function homeRetry(count: number, loading: boolean, failed: boolean, complete: boolean) {
  if (loading) return count;
  return complete && !failed ? 0 : count;
}

// Only parsed display models. Auth, diagnostics, raw HTTP, writes and live state never enter this table.
const minute = 60_000;
const day = 1440 * minute;
const rows = (a: unknown) => Array.isArray(a) && a.length > 0 && a.every(x => x && typeof x === 'object');
const profile = (v: ProfileView) => !!v.puuid && Array.isArray(v.matches) && Array.isArray(v.rrHistory);
// `otherTtl`: how long another player's saved view is used (args[0] is not the signed-in account). Your own data
// stays short and is also expired when a match ends; other players change only when they play, so opening the same
// profile again within 15 minutes costs Riot nothing (Android 3.0).
// `model`: raised when the maths behind a view changes, so an answer the old model saved is never shown as the new one's.
// `regional`: the view shows the account's region, not the account.
type Rule = { group: string; ttl: number; otherTtl?: number; valid: (v: any) => boolean; force?: number; model?: number; regional?: boolean };
/** Estimated MMR: 2 = the label is measured from the estimate on screen (3.0.0, AND-026). */
const MMR_MODEL = 2;
export const viewRules: Record<string, Rule> = {
  'profile:get': { group: 'Players', ttl: minute, otherTtl: 15 * minute, valid: v => profile(v) && !v.matchesLoading && rows(v.matches) && v.matches.every((m: any) => !!m.matchId) && v.matches.some(isFull) },
  'profile:header': { group: 'Players', ttl: minute, otherTtl: 15 * minute, valid: v => profile(v) && !!v.rank },
  'profile:more': { group: 'Matches', ttl: 5 * minute, otherTtl: 15 * minute, valid: v => !!v.puuid && rows(v.matches) && Number.isInteger(v.nextIndex) },
  'profile:match': { group: 'Matches', ttl: 30 * day, valid: v => !!v.matchId && rows(v.rows) && Array.isArray(v.teams) && Array.isArray(v.rounds) },
  'profile:peaks': { group: 'Players', ttl: 10 * minute, otherTtl: 15 * minute, valid: v => Object.values(v).length > 0 && Object.values(v).every((x: any) => x?.status === 'done') },
  'mmr:chip': { group: 'Players', model: MMR_MODEL, ttl: 5 * minute, otherTtl: 15 * minute, valid: v => !!v.puuid && !!v.usable && !!v.est },
  'mmr:get': { group: 'Players', model: MMR_MODEL, ttl: 5 * minute, otherTtl: 15 * minute, force: 1, valid: v => !!v.puuid && !!v.estimate },
  'mmr:team': { group: 'Players', model: MMR_MODEL, ttl: 5 * minute, otherTtl: 15 * minute, force: 1, valid: v => !!v.puuid && !!v.solo?.estimate && !!v.team?.estimate && Array.isArray(v.squad) && v.lookups?.done === v.lookups?.total },
  'perf:match': { group: 'Matches', ttl: 30 * day, valid: v => !!v.matchId && rows(v.players) && rows(v.rounds) },
  'perf:form': { group: 'Players', ttl: 5 * minute, otherTtl: 15 * minute, force: 1, valid: v => !!v.puuid && v.rounds > 0 },
  'lifetime:get': { group: 'Players', ttl: 10 * minute, otherTtl: 15 * minute, valid: v => !!v.puuid && !!v.totals && rows(v.matches) && v.loaded > 0 },
  'loadout:get': { group: 'Collection', ttl: minute, valid: v => rows(v.guns) && v.guns.every((g: any) => g.weaponId && g.skinId) && Array.isArray(v.sprays) },
  'owned:get': { group: 'Collection', ttl: 10 * minute, valid: v => ['levels', 'chromas', 'buddies', 'sprays', 'cards', 'titles', 'agents'].every(k => Array.isArray(v[k])) && v.levels.length > 0 },
  'progress:get': { group: 'Missions', ttl: 2 * minute, valid: v => Array.isArray(v.weeklies) && Array.isArray(v.dailies) && Array.isArray(v.queuedWeeklies) && (rows(v.agentContracts) || rows(v.weeklies) || rows(v.dailies) || !!v.dailyTicket) },
  'hub:friends': { group: 'Social', ttl: 0, force: 0, valid: v => Array.isArray(v.friends) && Array.isArray(v.requests) && v.friends.every((f: any) => !!f?.puuid) }, // an empty list is an answer too
  'hub:leaderboard': { group: 'Social', regional: true, ttl: 5 * minute, valid: v => rows(v.players) && v.players.every((p: any) => Number.isFinite(p.rank)) },
  'warehouse:get': { group: 'Players', ttl: 5 * minute, valid: v => !!v.puuid && v.total > 0 && Array.isArray(v.agents) && Array.isArray(v.maps) },
  'lineups:library': { group: 'Lineups', ttl: day, force: 2, valid: v => !!v.agent && !!v.map && rows(v.lineups) },
  'replays:list': { group: 'Replays', ttl: 5 * minute, valid: v => rows(v.items) },
};

/** Folders under views/, also the categories in Settings. */
export const viewGroups = [...new Set(Object.values(viewRules).map((r) => r.group))];

/** The refresh window for a saved view: other players' views (args[0] is not `owner`) use `otherTtl` when set. */
export function ttlFor(method: string, args: readonly unknown[], owner: string): number {
  const rule = ruleFor(method);
  if (!rule) return 0;
  // Only a player's id or Riot ID says whose view it is.
  const who = typeof args[0] === 'string' ? args[0] : undefined;
  return rule.otherTtl != null && who && who.toLowerCase() !== owner.toLowerCase() ? rule.otherTtl : rule.ttl;
}

export function ruleFor(method: string): Rule | undefined {
  return Object.prototype.hasOwnProperty.call(viewRules, method) ? viewRules[method] : undefined;
}

export function savedModel(method: string, v: any) {
  if (method === 'hub:friends') {
    return { friends: v.friends.map(({ puuid, name, tag, rank, level }: any) => ({ puuid, name, tag, rank, level })), requests: [], saved: true };
  }
  if (method === 'owned:get') return { ...v, buddyInstances: {}, shapes: {} };
  // Saved without your party's penalty; it goes back on, as it is then, when the view is read (withLivePenalty).
  if (method === 'mmr:team') return withLivePenalty(v, undefined);
  return v;
}

/** A team MMR view with your current party's RR penalty, or none: the number and the forecast made with it together. */
export function withLivePenalty<T extends { livePenalty?: number; team: { estimate: any } }>(v: T, penalty: number | undefined): T {
  if (!v?.team?.estimate?.forecast) return { ...v, livePenalty: penalty };
  return { ...v, livePenalty: penalty, team: { ...v.team, estimate: withPartyPenalty(v.team.estimate, penalty) } };
}

export function eligible(method: string, v: any): boolean {
  return !!v && !v.error && !v.stale && (!v.status || v.status === 'ready') && !!ruleFor(method)?.valid(v);
}

export interface CacheStats {
  groups: Record<string, number>;
  limitMb: number;
  synced: number;
  /** After a clear: files that couldn't go (open, or locked by another program). 0 files with bytes: how many isn't known. */
  kept?: { files: number; bytes: number };
}
