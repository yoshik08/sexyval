import { analyzeMatch, trimRounds, type MatchExtras, type RoundRecord } from './rounds';
import type { MatchResult, PlayerSummary } from './types';
import type { CareerRow, MatchRow } from './features';
import { queueTag } from './queues';

/** Trimmed match-details we persist forever (no round-by-round economy etc). */
export interface TrimmedDetails {
  matchId: string;
  mapId?: string;
  queueId?: string;
  gameMode?: string;
  startTime: number;
  lengthMs?: number;
  players: {
    subject: string;
    teamId: string;
    characterId?: string;
    score: number;
    roundsPlayed: number;
    kills: number;
    deaths: number;
    assists: number;
    gameName?: string;
    tagLine?: string;
    tier?: number;
    cardId?: string;
    titleId?: string;
    level?: number;
    /** Party the player queued with (match-details players[].partyId); absent in details cached before 1.3. */
    partyId?: string;
    /** Derived from roundResults[].playerStats; null when the match has no round data. */
    adr?: number | null;
    hsPct?: number | null;
    firstBloods?: number | null;
    /** 1.7+: rounds where this player died first (opening duel lost). Absent in older cached details. */
    firstDeaths?: number | null;
    avgLoadout?: number | null;
    avgSpent?: number | null;
  }[];
  teams: { teamId: string; won: boolean; roundsWon: number }[];
  roundResults: { roundNum: number; winningTeam?: string; bombPlanter?: string }[];
  /** 1.4+: whether Riot's details carried partyId. Undefined = cached by an older version that didn't keep it. */
  partyData?: boolean;
  /** 2.5+: every round's kills, damage, economy, plant and defuse (shared/rounds.ts). Absent in older cached details. */
  rounds?: RoundRecord[];
  extras?: MatchExtras;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

interface Adv {
  dmg: number;
  head: number;
  shots: number;
  fb: number;
  fd: number;
  loadout: number;
  spent: number;
  econRounds: number;
}

/** Per-player damage, headshots, first bloods and economy from round data. */
function advancedStats(rounds: any[]): Map<string, Adv> {
  const m = new Map<string, Adv>();
  const get = (p: string) => {
    let a = m.get(p);
    if (!a) m.set(p, (a = { dmg: 0, head: 0, shots: 0, fb: 0, fd: 0, loadout: 0, spent: 0, econRounds: 0 }));
    return a;
  };
  for (const r of rounds) {
    const stats: any[] = Array.isArray(r?.playerStats) ? r.playerStats : [];
    let first: { killer: string; victim?: string; t: number } | null = null;
    for (const ps of stats) {
      if (typeof ps?.subject !== 'string') continue;
      const a = get(ps.subject);
      for (const d of Array.isArray(ps.damage) ? ps.damage : []) {
        a.dmg += num(d?.damage);
        a.head += num(d?.headshots);
        a.shots += num(d?.headshots) + num(d?.bodyshots) + num(d?.legshots);
      }
      if (ps.economy && typeof ps.economy === 'object') {
        a.loadout += num(ps.economy.loadoutValue);
        a.spent += num(ps.economy.spent);
        a.econRounds++;
      }
      for (const k of Array.isArray(ps.kills) ? ps.kills : []) {
        const t = num(k?.roundTime);
        if (typeof k?.killer === 'string' && (!first || t < first.t)) first = { killer: k.killer, victim: typeof k?.victim === 'string' ? k.victim : undefined, t };
      }
    }
    if (first) {
      get(first.killer).fb++;
      if (first.victim) get(first.victim).fd++;
    }
  }
  return m;
}

export function trimDetails(raw: any, fallbackId?: string): TrimmedDetails {
  const info = raw?.matchInfo ?? {};
  const players: any[] = Array.isArray(raw?.players) ? raw.players : [];
  const teams: any[] = Array.isArray(raw?.teams) ? raw.teams : [];
  const rounds: any[] = Array.isArray(raw?.roundResults) ? raw.roundResults : [];
  const adv = advancedStats(rounds);
  const hasRounds = rounds.some((r) => Array.isArray(r?.playerStats) && r.playerStats.length);
  return {
    matchId: String(info.matchId ?? fallbackId ?? ''),
    mapId: info.mapId ?? undefined,
    queueId: info.queueID ?? info.queueId ?? undefined,
    gameMode: info.gameMode ?? undefined,
    startTime: num(info.gameStartMillis),
    lengthMs: info.gameLengthMillis != null ? num(info.gameLengthMillis) : undefined,
    players: players
      .filter((p) => p && typeof p.subject === 'string')
      .map((p) => ({
        subject: p.subject,
        teamId: String(p.teamId ?? ''),
        characterId: p.characterId ?? undefined,
        score: num(p.stats?.score),
        roundsPlayed: num(p.stats?.roundsPlayed),
        kills: num(p.stats?.kills),
        deaths: num(p.stats?.deaths),
        assists: num(p.stats?.assists),
        gameName: typeof p.gameName === 'string' ? p.gameName : undefined,
        tagLine: typeof p.tagLine === 'string' ? p.tagLine : undefined,
        tier: p.competitiveTier != null ? num(p.competitiveTier) : undefined,
        cardId: typeof p.playerCard === 'string' ? p.playerCard : undefined,
        titleId: typeof p.playerTitle === 'string' ? p.playerTitle : undefined,
        level: p.accountLevel != null ? num(p.accountLevel) : undefined,
        partyId: typeof p.partyId === 'string' && p.partyId ? p.partyId : undefined,
        ...(() => {
          const a = adv.get(p.subject);
          const rp = num(p.stats?.roundsPlayed);
          if (!hasRounds) return { adr: null, hsPct: null, firstBloods: null, firstDeaths: null, avgLoadout: null, avgSpent: null };
          if (!a) return { adr: null, hsPct: null, firstBloods: 0, firstDeaths: 0, avgLoadout: null, avgSpent: null };
          return {
            adr: rp > 0 ? Math.round(a.dmg / rp) : null,
            hsPct: a.shots > 0 ? Math.round((a.head / a.shots) * 100) : null,
            firstBloods: a.fb,
            firstDeaths: a.fd,
            avgLoadout: a.econRounds ? Math.round(a.loadout / a.econRounds) : null,
            avgSpent: a.econRounds ? Math.round(a.spent / a.econRounds) : null,
          };
        })(),
      })),
    teams: teams
      .filter((t) => t && t.teamId != null)
      .map((t) => ({ teamId: String(t.teamId), won: t.won === true, roundsWon: num(t.roundsWon) })),
    roundResults: rounds.map((r) => ({
      roundNum: num(r?.roundNum),
      winningTeam: r?.winningTeam ?? undefined,
      bombPlanter: r?.bombPlanter ?? undefined,
    })),
    partyData: players.some((p) => typeof p?.partyId === 'string' && p.partyId),
    ...(() => {
      const r = hasRounds ? trimRounds(raw) : null;
      return r ? { rounds: r.rounds, extras: r.extras } : {};
    })(),
  };
}

/** Round-based match whose details were cached before rounds were kept (2.5): fetch once more to analyse it. */
export function lacksRounds(d: TrimmedDetails): boolean {
  return !d.rounds && d.roundResults.length >= 3;
}

/** Cached by a version that trimmed partyId away (before 1.3): a team match with no party data and no flag. */
export function lacksPartyData(d: TrimmedDetails): boolean {
  return d.partyData === undefined && d.teams.length === 2 && d.players.length > 2 && !d.players.some((p) => p.partyId);
}

/** Match row before asset resolution. */
export interface RawMatchSummary {
  matchId: string;
  startTime: number;
  result: MatchResult;
  characterId?: string;
  kills: number;
  deaths: number;
  assists: number;
  acs: number;
  mapId?: string;
  queueId?: string;
  queueTag: string;
  score: string;
  /** For SV Score (shared/score.ts). adr/firstBloods are null when the match has no round data. */
  rounds?: number;
  adr?: number | null;
  hsPct?: number | null;
  firstBloods?: number | null;
  /** 2.5: round analysis (shared/rounds.ts), when the match has round data. */
  trs?: number;
  rating?: number;
  swing?: number;
}

/** Extracts one player's line from a match. Returns null if they aren't in it. */
/** ACS needs real rounds: DM/TDM count the whole match as one. */
export const isRoundBased = (roundsPlayed: number) => roundsPlayed >= 3;

export function summarizeMatch(d: TrimmedDetails, puuid: string): RawMatchSummary | null {
  const p = d.players.find((x) => x.subject === puuid);
  if (!p) return null;
  const isTeamMode = p.teamId === 'Blue' || p.teamId === 'Red';
  const mine = isTeamMode ? d.teams.find((t) => t.teamId === p.teamId) : undefined;
  const other = isTeamMode ? d.teams.find((t) => t.teamId !== p.teamId) : undefined;
  let result: MatchResult = '-';
  if (mine) {
    if (mine.won) result = 'W';
    else if (other?.won) result = 'L';
    else if (other && mine.roundsWon === other.roundsWon) result = 'D';
    else result = 'L';
  }
  const score = mine && other ? `${mine.roundsWon}-${other.roundsWon}` : '-';
  // Deathmatch / Team Deathmatch report the whole match as one "round": score ÷ rounds would be the total
  // score (thousands). ACS only exists for round-based modes; elsewhere it's 0 and shown as "–".
  const roundBased = isRoundBased(p.roundsPlayed);
  return {
    matchId: d.matchId,
    startTime: d.startTime,
    result,
    characterId: p.characterId,
    kills: p.kills,
    deaths: p.deaths,
    assists: p.assists,
    acs: roundBased ? Math.round(p.score / p.roundsPlayed) : 0,
    mapId: d.mapId,
    queueId: d.queueId,
    queueTag: queueTag(d.queueId),
    score,
    rounds: roundBased ? p.roundsPlayed : 0,
    adr: p.adr ?? null,
    hsPct: p.hsPct ?? null,
    firstBloods: p.firstBloods ?? null,
    ...roundLine(d, puuid),
  };
}

// Trimmed matches are immutable. Keep just the player lines so one shared
// game only needs one analysis regardless of how many players appear in Live.
const roundLines = new WeakMap<TrimmedDetails, ReturnType<typeof analyzeMatch>['players']>();

/** This player's ≈ Tracker Score, rating and round swing in a match with round data. */
export function roundLine(d: TrimmedDetails, puuid: string): { trs?: number; rating?: number; swing?: number } {
  if (!d.rounds?.length || !isRoundBased(d.players.find((x) => x.subject === puuid)?.roundsPlayed ?? 0)) return {};
  try {
    let lines = roundLines.get(d);
    if (!lines) {
      lines = analyzeMatch({ rounds: d.rounds, extras: d.extras, players: d.players, teams: d.teams }).players;
      roundLines.set(d, lines);
    }
    const me = lines.find((x) => x.p === puuid);
    return me ? { trs: me.trs, rating: Math.round(me.rating * 100) / 100, swing: me.swing } : {};
  } catch {
    return {};
  }
}

export function summarizePlayer(rows: { result: MatchResult; kills: number; deaths: number; acs: number }[]): PlayerSummary {
  const wins = rows.filter((r) => r.result === 'W').length;
  const losses = rows.filter((r) => r.result === 'L').length;
  const kills = rows.reduce((a, r) => a + r.kills, 0);
  const deaths = rows.reduce((a, r) => a + r.deaths, 0);
  const withAcs = rows.filter((r) => r.acs > 0);
  const acs = withAcs.length ? Math.round(withAcs.reduce((a, r) => a + r.acs, 0) / withAcs.length) : 0;
  const kd = deaths > 0 ? Math.round((kills / deaths) * 100) / 100 : kills;
  return { count: rows.length, wins, losses, kd, acs };
}

/** History list -> sorted unique match ids (newest first), max n. */
export function pickHistoryIds(history: any, n = 5): string[] {
  const list: any[] = Array.isArray(history?.History) ? history.History : [];
  const seen = new Set<string>();
  return list
    .filter((h) => h && typeof h.MatchID === 'string')
    .sort((a, b) => Number(b.GameStartTime ?? 0) - Number(a.GameStartTime ?? 0))
    .map((h) => h.MatchID as string)
    .filter((id) => (seen.has(id) ? false : (seen.add(id), true)))
    .slice(0, n);
}

// ---------------- Career paging (Android 2.3) ----------------

/** Matches `profile:get` asks Riot for (core/app.ts); Career's first `profile:more` page starts here. */
export const HISTORY_FIRST_PAGE = 15;
/** One `profile:more` page. Riot's match-history answers at most 20 entries per request. */
export const HISTORY_PAGE = 20;

/** One page of a player's match history, decided from Riot's answer alone. */
export interface HistoryPage {
  /** Unique match ids on this page, newest first. */
  ids: string[];
  /** Where the next page starts (Riot's index, counted over the raw list). */
  nextIndex: number;
  /** True when Riot has nothing older: a short or empty page, or the reported Total reached. */
  done: boolean;
}

/**
 * Decides the next page from a match-history answer. Riot only serves a player's history so far back; it says so
 * by answering a short page (or nothing), and usually also sends `Total`. Missing fields count as "nothing more".
 */
export function historyPage(history: any, startIndex: number, size = HISTORY_PAGE): HistoryPage {
  const list: any[] = Array.isArray(history?.History) ? history.History : [];
  const nextIndex = startIndex + list.length;
  const total = Number(history?.Total);
  const done = list.length < size || (Number.isFinite(total) && total >= 0 && nextIndex >= total);
  return { ids: pickHistoryIds(history, size), nextIndex, done };
}

/** `profile:more`'s answer: one page of rows, where the next one starts, and whether history ended. */
export interface ProfilePage {
  puuid: string;
  matches: CareerRow[];
  nextIndex: number;
  done: boolean;
}

/** True for Riot's competitive (ranked) queue. */
export const isCompetitive = (m: { queueId?: string | null }): boolean => String(m.queueId ?? '').toLowerCase() === 'competitive';

/** Only the competitive matches, order kept. */
export function competitiveOnly<T extends { queueId?: string | null }>(rows: readonly T[]): T[] {
  return rows.filter(isCompetitive);
}

/** A row with its match details (a PendingRow has none yet). */
export const isFull = (m: CareerRow): m is MatchRow => !m.pending;

/** Only rows whose details are in: win rate, K/D, ACS and charts count nothing else. */
export const fullRows = (rows: readonly CareerRow[]): MatchRow[] => rows.filter(isFull);

type AnyRow = { matchId: string; startTime: number; pending?: true };
const RANKED_FIELDS = ['rrChange', 'tierAfter', 'tierBefore', 'rrBefore', 'rrAfter', 'perfBonus', 'mapId', 'mapName'] as const;

/**
 * Two rows of the same match as one. A complete row always beats a pending one, whichever is newer; otherwise `a`
 * wins. What only the other one knows (RR, usually) is added. Returns the same object when there is nothing to add.
 */
export function betterRow<T extends AnyRow>(a: T, b: T): T {
  const [base, other] = (a.pending && !b.pending ? [b, a] : [a, b]) as [Record<string, unknown>, Record<string, unknown>];
  const add: Record<string, unknown> = {};
  for (const k of RANKED_FIELDS) if (base[k] == null && other[k] != null) add[k] = other[k];
  return (Object.keys(add).length ? { ...base, ...add } : base) as T;
}

/**
 * Appends a later page to what's already listed: a match already shown keeps its one row (a match played meanwhile
 * shifts Riot's indexes by one, so a page can repeat the last row), completed if the page knows more. Newest first.
 */
export function mergeMatchPages<T extends AnyRow>(shown: readonly T[], page: readonly T[]): T[] {
  const at = new Map(shown.map((m, i) => [m.matchId, i]));
  const out = [...shown];
  for (const m of page) {
    const i = at.get(m.matchId);
    if (i != null) {
      out[i] = betterRow(out[i], m);
      continue;
    }
    at.set(m.matchId, out.length);
    out.push(m);
  }
  return out.sort((a, b) => b.startTime - a.startTime);
}

/** The same list, each row completed with what `known` has about it. Nothing is added or dropped. */
export function completeRows<T extends AnyRow>(rows: readonly T[], known: readonly T[]): T[] {
  const by = new Map(known.map((m) => [m.matchId, m]));
  return rows.map((m) => {
    const k = by.get(m.matchId);
    return k ? betterRow(m, k) : m;
  });
}

/**
 * One list from Riot's two: match history decides the order and which matches belong to the page; a ranked match it
 * left out keeps its place by time. Ranked matches older than the page go to `ahead`: the paging cursor counts
 * history only, so their own page still brings them. When history has nothing older (`done`) no page will, so they
 * join the list. `page` null: history hasn't answered, the ranked matches are the list.
 */
export function mergeSources(page: readonly { id: string; t: number }[] | null, ranked: readonly { matchId: string; startTime: number }[], done = false): { ids: string[]; ahead: string[] } {
  const on = new Set(page?.map((p) => p.id));
  const extra = ranked.filter((r) => r.startTime > 0 && !on.has(r.matchId)).sort((a, b) => b.startTime - a.startTime);
  if (!page) return { ids: extra.map((r) => r.matchId), ahead: [] };
  const times = page.map((p) => p.t).filter((t) => t > 0);
  const end = done ? 0 : times.length ? Math.min(...times) : Infinity;
  const ids: string[] = [];
  let i = 0;
  for (const p of page) {
    while (i < extra.length && extra[i].startTime > end && extra[i].startTime > p.t) ids.push(extra[i++].matchId);
    ids.push(p.id);
  }
  while (i < extra.length && extra[i].startTime > end) ids.push(extra[i++].matchId);
  return { ids, ahead: extra.slice(i).map((r) => r.matchId) };
}

/** Whether Career should ask for the next page now: near the end of the list, nothing in flight, and more exists. */
export function shouldLoadMore(s: { nearEnd: boolean; inFlight: boolean; done: boolean; waitingForFirstPage: boolean; retryAt?: number | null }, now = Date.now()): boolean {
  return s.nearEnd && !s.inFlight && !s.done && !s.waitingForFirstPage && (s.retryAt == null || now >= s.retryAt);
}

/** Back-off before retrying a failed page (Riot's 429s): 4 s, 8 s, 16 s, then capped at 30 s. */
export function pageRetryDelay(failures: number): number {
  return Math.min(30_000, 4000 * 2 ** Math.max(0, failures - 1));
}
