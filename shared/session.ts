// Today's ranked session and the climb to the next rank, from Riot's competitive updates (ProfileView.rrHistory).
// Pure: the phone's Home and Career screens and the desktop SessionStrip read the same numbers.

export interface RrPoint {
  t: number;
  tier: number;
  rr: number;
  delta: number;
  matchId?: string;
}

/** Results Riot's match details gave, by match id. A match whose details aren't in is simply not there. */
export function knownResults(rows: readonly { matchId: string; result?: string }[]): Map<string, string> {
  return new Map(rows.flatMap((m) => (m.result === 'W' || m.result === 'L' || m.result === 'D' ? [[m.matchId, m.result] as [string, string]] : [])));
}

export interface SessionSummary {
  /** Ranked games since local midnight. */
  games: number;
  net: number;
  wins: number;
  losses: number;
  /** RR left to the next rank (Iron 1 … Ascendant 3 only; Immortal+ has no next division in RR). */
  toNext: number | null;
  /** Wins needed at the average recent RR gain. */
  winsNeeded: number | null;
  /** Games needed at the recent win rate and average gain/loss; null when the pace isn't climbing. */
  gamesNeeded: number | null;
  /** Current run of results, newest first: +3 = three wins in a row, −2 = two losses. 0 = no ranked games. */
  streak: number;
  avgWin: number;
  avgLoss: number;
  winRate: number | null;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * `results` (knownResults) says who won: competitive updates carry no W/L, so wins, losses, the streak and the win
 * rate count only matches whose details are in. Left out: the RR sign stands in for the result. `history` may be in
 * any order. `now` decides what "today" is (local midnight).
 */
export function sessionSummary(history: RrPoint[], tier: number, rr: number, now = Date.now(), results?: ReadonlyMap<string, string>): SessionSummary {
  const won = (h: RrPoint): number | null => {
    if (!results) return Math.sign(h.delta);
    const r = h.matchId ? results.get(h.matchId) : undefined;
    return r ? (r === 'W' ? 1 : r === 'L' ? -1 : 0) : null;
  };
  const list = [...history].sort((a, b) => b.t - a.t);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = list.filter((h) => h.t >= midnight.getTime() && h.t <= now);
  const gains = list.filter((h) => h.delta > 0).map((h) => h.delta);
  const losses = list.filter((h) => h.delta < 0).map((h) => -h.delta);
  const avgWin = avg(gains);
  const avgLoss = avg(losses);
  const toNext = tier >= 3 && tier < 24 ? Math.max(0, 100 - rr) : null;
  const decided = list.filter((h) => !!won(h));
  const p = decided.length ? decided.filter((h) => won(h)! > 0).length / decided.length : 0;
  const perGame = p * avgWin - (1 - p) * avgLoss;
  let streak = 0;
  for (const h of list) {
    const s = won(h);
    if (s === 0) continue;
    // Nobody knows yet how this one went: the run before it may or may not go on.
    if (s == null) break;
    if (streak === 0 || Math.sign(streak) === s) streak += s;
    else break;
  }
  return {
    games: today.length,
    net: today.reduce((a, h) => a + h.delta, 0),
    wins: today.filter((h) => won(h) === 1).length,
    losses: today.filter((h) => won(h) === -1).length,
    toNext,
    winsNeeded: toNext != null && avgWin > 0 ? Math.max(toNext === 0 ? 0 : 1, Math.ceil(toNext / avgWin)) : null,
    gamesNeeded: toNext != null && perGame > 0.5 ? Math.ceil(toNext / perGame) : null,
    streak,
    avgWin,
    avgLoss,
    winRate: decided.length ? p : null,
  };
}
