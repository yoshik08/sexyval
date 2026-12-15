// Today's ranked session and the climb to the next rank, from Riot's competitive updates (ProfileView.rrHistory).
// Pure: the phone's Home and Career screens and the desktop SessionStrip read the same numbers.

export interface RrPoint {
  t: number;
  tier: number;
  rr: number;
  delta: number;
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
 * RR sign stands in for the result: competitive updates carry no W/L, and a draw is 0 RR. `history` may be in any
 * order. `now` decides what "today" is (local midnight).
 */
export function sessionSummary(history: RrPoint[], tier: number, rr: number, now = Date.now()): SessionSummary {
  const list = [...history].sort((a, b) => b.t - a.t);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = list.filter((h) => h.t >= midnight.getTime() && h.t <= now);
  const gains = list.filter((h) => h.delta > 0).map((h) => h.delta);
  const losses = list.filter((h) => h.delta < 0).map((h) => -h.delta);
  const avgWin = avg(gains);
  const avgLoss = avg(losses);
  const toNext = tier >= 3 && tier < 24 ? Math.max(0, 100 - rr) : null;
  const decided = list.filter((h) => h.delta !== 0);
  const p = decided.length ? decided.filter((h) => h.delta > 0).length / decided.length : 0;
  const perGame = p * avgWin - (1 - p) * avgLoss;
  let streak = 0;
  for (const h of decided) {
    const s = h.delta > 0 ? 1 : -1;
    if (streak === 0 || Math.sign(streak) === s) streak += s;
    else break;
  }
  return {
    games: today.length,
    net: today.reduce((a, h) => a + h.delta, 0),
    wins: today.filter((h) => h.delta > 0).length,
    losses: today.filter((h) => h.delta < 0).length,
    toNext,
    winsNeeded: toNext != null && avgWin > 0 ? Math.max(toNext === 0 ? 0 : 1, Math.ceil(toNext / avgWin)) : null,
    gamesNeeded: toNext != null && perGame > 0.5 ? Math.ceil(toNext / perGame) : null,
    streak,
    avgWin,
    avgLoss,
    winRate: decided.length ? p : null,
  };
}
