// Round-by-round performance: who actually won and lost each round, and why (desktop and Android).
//
// Every round is replayed in time order: kills, the plant, the defuse. Before and after each event the model
// asks "what are this team's chances to win the round now?" (alive players on each side, spike planted, the
// buy difference). The change is the event's swing, and it is shared out:
//   - a kill: to everyone who damaged the victim this round, in proportion to the damage (the killer at least half);
//   - a death: to the victim, halved when a teammate traded it within 5 s;
//   - a plant or defuse: to the player who did it;
//   - what is left when the round ends (time ran out, the spike went off, a retake failed): to the players still
//     alive on each side, so saving, lurking alive or a lost retake are counted too.
// A player's swing per round is the share of round wins they added or cost, in win-probability points: +0.10
// means a tenth of a round won, every round, more than an average teammate in their seat would.
//
// The model's starting values come from published round data (145 million rounds: first blood wins 68.6% of
// rounds, full buy vs eco 85.0%, eco vs full buy 15.9%, attackers after first blood + plant 73.9%), and it is then
// refitted on the matches being analysed (`fitWinModel`), so it learns this lobby's real conversion rates.
//
// The Tracker-style score is an estimate built from the four inputs tracker.gg says its Tracker Score uses
// (win, KAST, ACS, damage delta per round), each scored against typical ranked values. Tracker.gg's own formula
// and population are private: it is labelled "≈" everywhere.

// ---------- compact round records (kept in cached match details) ----------

export interface RoundKill {
  /** ms since the round started */
  t: number;
  killer: string;
  victim: string;
  assists: string[];
  /** 'Weapon' | 'Ability' | 'Bomb' | 'Melee' | 'Fall' (Riot's finishingDamage.damageType) */
  how?: string;
  weapon?: string;
}

export interface RoundPlayer {
  p: string;
  /** damage dealt, per receiver */
  to: Record<string, number>;
  head: number;
  body: number;
  legs: number;
  loadout: number;
  spent: number;
  remaining: number;
  score: number;
}

export interface RoundRecord {
  n: number;
  winner?: string;
  /** 'Elimination' | 'Detonate' | 'Defuse' | 'Surrendered' | … */
  code?: string;
  ceremony?: string;
  planter?: string;
  plantT?: number;
  site?: string;
  defuser?: string;
  defuseT?: number;
  kills: RoundKill[];
  players: RoundPlayer[];
}

/** Per-player match facts Riot keeps outside the rounds. */
export interface MatchExtras {
  casts?: Record<string, { grenade: number; a1: number; a2: number; ult: number }>;
  behavior?: Record<string, { afk: number; spawn: number; ffOut: number; ffIn: number }>;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Compact rounds from raw Riot match details (both kill layouts: per round and the newer top-level list). */
export function trimRounds(raw: any): { rounds: RoundRecord[]; extras: MatchExtras } | null {
  const rr: any[] = Array.isArray(raw?.roundResults) ? raw.roundResults : [];
  if (!rr.length) return null;
  const topKills: any[] = Array.isArray(raw?.kills) ? raw.kills : [];
  const rounds: RoundRecord[] = rr.map((r) => {
    const n = num(r?.roundNum);
    const players: RoundPlayer[] = [];
    const kills: RoundKill[] = [];
    const seen = new Set<string>();
    const addKill = (k: any) => {
      const killer = str(k?.killer);
      const victim = str(k?.victim);
      if (!killer || !victim) return;
      const t = num(k?.roundTime ?? k?.timeSinceRoundStartMillis);
      const key = `${killer}>${victim}@${Math.round(t / 100)}`;
      if (seen.has(key)) return;
      seen.add(key);
      kills.push({
        t,
        killer,
        victim,
        assists: (Array.isArray(k?.assistants) ? k.assistants : []).filter((a: unknown): a is string => typeof a === 'string'),
        how: str(k?.finishingDamage?.damageType),
        weapon: str(k?.finishingDamage?.damageItem),
      });
    };
    for (const ps of Array.isArray(r?.playerStats) ? r.playerStats : []) {
      const p = str(ps?.subject);
      if (!p) continue;
      const to: Record<string, number> = {};
      let head = 0;
      let body = 0;
      let legs = 0;
      for (const d of Array.isArray(ps.damage) ? ps.damage : []) {
        const rc = str(d?.receiver);
        if (rc) to[rc] = (to[rc] ?? 0) + num(d?.damage);
        head += num(d?.headshots);
        body += num(d?.bodyshots);
        legs += num(d?.legshots);
      }
      const e = ps.economy ?? {};
      players.push({ p, to, head, body, legs, loadout: num(e.loadoutValue), spent: num(e.spent), remaining: num(e.remaining), score: num(ps.score) });
      for (const k of Array.isArray(ps.kills) ? ps.kills : []) addKill(k);
    }
    for (const k of topKills) if (num(k?.round) === n) addKill(k);
    kills.sort((a, b) => a.t - b.t);
    return {
      n,
      winner: str(r?.winningTeam),
      code: str(r?.roundResultCode) ?? str(r?.roundResult),
      ceremony: str(r?.roundCeremony),
      planter: str(r?.bombPlanter),
      plantT: r?.bombPlanter ? num(r?.plantRoundTime) : undefined,
      site: str(r?.plantSite),
      defuser: str(r?.bombDefuser),
      defuseT: r?.bombDefuser ? num(r?.defuseRoundTime) : undefined,
      kills,
      players,
    };
  });
  const extras: MatchExtras = {};
  for (const p of Array.isArray(raw?.players) ? raw.players : []) {
    const id = str(p?.subject);
    if (!id) continue;
    const c = p?.stats?.abilityCasts;
    if (c && typeof c === 'object') (extras.casts ??= {})[id] = { grenade: num(c.grenadeCasts), a1: num(c.ability1Casts), a2: num(c.ability2Casts), ult: num(c.ultimateCasts) };
    const b = p?.behaviorFactors;
    if (b && typeof b === 'object') (extras.behavior ??= {})[id] = { afk: num(b.afkRounds), spawn: num(b.stayedInSpawnRounds), ffOut: num(b.friendlyFireOutgoing), ffIn: num(b.friendlyFireIncoming) };
  }
  return { rounds, extras };
}

// ---------- the round win model ----------

/** Round state from the attackers' side. */
export interface RoundState {
  att: number;
  def: number;
  planted: boolean;
  /** ln(attacker loadout / defender loadout), 0 when unknown */
  econ: number;
}

/** logit P(attackers win) = c0 + a·(A−D) + b·ln((A+.5)/(D+.5)) + c·planted + e·econ */
export interface WinModel {
  c0: number;
  a: number;
  b: number;
  c: number;
  e: number;
}

/** Anchored to the 145M-round study (see the header): 5v4 after first blood ≈ 68%, full vs eco ≈ 85%. */
export const PRIOR: WinModel = { c0: -0.12, a: 0.45, b: 1.9, c: 1.0, e: 1.3 };

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

function features(s: RoundState): number[] {
  return [1, s.att - s.def, Math.log((s.att + 0.5) / (s.def + 0.5)), s.planted ? 1 : 0, s.econ];
}

/** P(attackers win) in a state. Decided states are exact: nobody left on a side ends the round. */
export function winProb(s: RoundState, m: WinModel = PRIOR): number {
  if (s.def === 0) return 1;
  if (s.att === 0) return s.planted ? sigmoid(m.c0 + m.c - 1.6 + 0.35 * (1 - s.def)) : 0;
  const f = features(s);
  const w = [m.c0, m.a, m.b, m.c, m.e];
  return sigmoid(f.reduce((acc, x, i) => acc + x * w[i], 0));
}

/**
 * Refits the model on observed (state, attackers won?) pairs, pulled toward the prior (ridge/MAP, so a few
 * matches can't produce nonsense). Newton steps on the penalised log-likelihood.
 */
export function fitWinModel(rows: { s: RoundState; y: 0 | 1 }[], prior: WinModel = PRIOR, lambda = 25): WinModel {
  const live = rows.filter((r) => r.s.att > 0 && r.s.def > 0);
  if (live.length < 60) return prior;
  const p0 = [prior.c0, prior.a, prior.b, prior.c, prior.e];
  let w = [...p0];
  for (let it = 0; it < 12; it++) {
    const g = w.map((wi, i) => -lambda * (wi - p0[i]));
    const H = w.map((_, i) => w.map((__, j) => (i === j ? -lambda : 0)));
    for (const r of live) {
      const x = features(r.s);
      const p = sigmoid(x.reduce((a, xi, i) => a + xi * w[i], 0));
      for (let i = 0; i < 5; i++) {
        g[i] += (r.y - p) * x[i];
        for (let j = 0; j < 5; j++) H[i][j] -= p * (1 - p) * x[i] * x[j];
      }
    }
    const step = solve(H.map((row) => row.map((v) => -v)), g);
    if (!step) break;
    w = w.map((wi, i) => wi + step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-6) break;
  }
  if (w.some((x) => !Number.isFinite(x))) return prior;
  return { c0: w[0], a: w[1], b: w[2], c: w[3], e: w[4] };
}

function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// ---------- sides ----------

/**
 * Which team attacks each round. A plant proves the attacking side for its round; the half length (12 in
 * competitive and unrated, 4 in Swiftplay, 3 in Spike Rush) and the first attacker are the pair the plants agree
 * with best. Overtime swaps sides every round.
 */
export function attackersByRound(rounds: RoundRecord[], teamOf: (p: string) => string | undefined, teams: string[]): { sides: string[]; half: number } {
  const [t1, t2] = teams.length >= 2 ? teams : ['Red', 'Blue'];
  const evidence = rounds.map((r) => (r.planter ? teamOf(r.planter) : undefined));
  let best: { score: number; half: number; first: string } = { score: -1, half: 12, first: t1 };
  for (const half of [12, 4, 3]) {
    for (const first of [t1, t2]) {
      const sides = sideSeq(rounds.length, half, first, first === t1 ? t2 : t1);
      const score = evidence.reduce((s, e, i) => s + (e ? (e === sides[i] ? 1 : -1) : 0), 0) + (half === 12 ? 0.5 : 0);
      if (score > best.score) best = { score, half, first };
    }
  }
  return { sides: sideSeq(rounds.length, best.half, best.first, best.first === t1 ? t2 : t1), half: best.half };
}

function sideSeq(n: number, half: number, first: string, second: string): string[] {
  return Array.from({ length: n }, (_, i) => {
    if (i < half) return first;
    if (i < 2 * half) return second;
    return (i - 2 * half) % 2 === 0 ? first : second;
  });
}

// ---------- per-round credit ----------

export type RoundTag =
  | 'opening kill'
  | 'opening death'
  | 'traded'
  | 'trade kill'
  | 'untraded death'
  | 'clutch won'
  | 'clutch lost'
  | 'multi-kill'
  | 'ace'
  | 'exit frag'
  | 'util kill'
  | 'planted'
  | 'defused'
  | 'saved'
  | 'eco hero'
  | 'wasted buy'
  | 'no impact';

export interface PlayerRound {
  p: string;
  team: string;
  attacking: boolean;
  /** win-probability points added (+) or cost (−) this round */
  swing: number;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  taken: number;
  survived: boolean;
  /** Kill, Assist, Survived or Traded */
  kast: boolean;
  loadout: number;
  tags: RoundTag[];
}

export interface RoundEvent {
  t: number;
  kind: 'kill' | 'plant' | 'defuse' | 'end';
  /** attackers' win chance after the event */
  wp: number;
  actor?: string;
  victim?: string;
  delta: number;
}

export interface RoundAnalysis {
  n: number;
  winner?: string;
  attackers: string;
  wpStart: number;
  events: RoundEvent[];
  players: PlayerRound[];
  /** the round's biggest positive swing */
  mvp?: string;
  /** buy type per team: 'pistol' | 'eco' | 'force' | 'full' */
  buys: Record<string, 'pistol' | 'eco' | 'force' | 'full'>;
}

const TRADE_MS = 5000;

function buyType(avgLoadout: number, roundIdx: number, half: number): 'pistol' | 'eco' | 'force' | 'full' {
  if (roundIdx === 0 || roundIdx === half) return 'pistol';
  if (avgLoadout < 1800) return 'eco';
  if (avgLoadout < 3700) return 'force';
  return 'full';
}

/** Replays one round and shares out every swing. Also returns the (state, outcome) samples for refitting. */
export function analyzeRound(
  r: RoundRecord,
  idx: number,
  attackers: string,
  teamOf: (p: string) => string | undefined,
  roster: string[],
  model: WinModel,
  half = 12,
): { round: RoundAnalysis; samples: { s: RoundState; y: 0 | 1 }[] } {
  const alive = new Set(roster);
  const teamAlive = (t: string) => [...alive].filter((p) => teamOf(p) === t).length;
  const defenders = roster.map(teamOf).find((t) => t && t !== attackers) ?? '';
  const pr = new Map<string, PlayerRound>();
  for (const p of roster) {
    const rp = r.players.find((x) => x.p === p);
    pr.set(p, { p, team: teamOf(p) ?? '', attacking: teamOf(p) === attackers, swing: 0, kills: 0, deaths: 0, assists: 0, damage: rp ? Object.values(rp.to).reduce((a, b) => a + b, 0) : 0, taken: 0, survived: true, kast: false, loadout: rp?.loadout ?? 0, tags: [] });
  }
  for (const rp of r.players) for (const [victim, d] of Object.entries(rp.to)) { const v = pr.get(victim); if (v) v.taken += d; }
  const loadoutOf = (t: string) => {
    const xs = r.players.filter((x) => teamOf(x.p) === t).map((x) => x.loadout);
    return xs.length ? xs.reduce((a, b) => a + b, 0) : 0;
  };
  const la = loadoutOf(attackers);
  const ld = loadoutOf(defenders);
  const econ = la > 0 && ld > 0 ? Math.log(la / ld) : 0;
  let planted = false;
  const state = (): RoundState => ({ att: teamAlive(attackers), def: teamAlive(defenders), planted, econ });
  const y: 0 | 1 = r.winner === attackers ? 1 : 0;
  const samples: { s: RoundState; y: 0 | 1 }[] = [];
  const wpStart = winProb(state(), model);
  samples.push({ s: state(), y });
  let wp = wpStart;
  const events: RoundEvent[] = [];
  const credit = (p: string, delta: number) => {
    const x = pr.get(p);
    if (x) x.swing += delta;
  };
  // A team-relative delta for player p: positive is good for p's team.
  const forTeam = (p: string, attDelta: number) => (teamOf(p) === attackers ? attDelta : -attDelta);

  type Ev = { t: number; kind: 'kill'; k: RoundKill } | { t: number; kind: 'plant' } | { t: number; kind: 'defuse' };
  const evs: Ev[] = r.kills.map((k) => ({ t: k.t, kind: 'kill' as const, k }));
  if (r.planter && r.plantT != null) evs.push({ t: r.plantT, kind: 'plant' });
  if (r.defuser && r.defuseT != null) evs.push({ t: r.defuseT, kind: 'defuse' });
  evs.sort((a, b) => a.t - b.t || (a.kind === 'kill' ? -1 : 1));

  const deathAt = new Map<string, { t: number; killer: string }>();
  let firstKill = true;
  let decidedAt: number | null = null;
  for (const ev of evs) {
    if (ev.kind === 'kill') {
      const { k } = ev;
      if (!alive.has(k.victim)) continue;
      const before = wp;
      alive.delete(k.victim);
      const after = winProb(state(), model);
      const d = after - before; // attackers' view
      const killerGain = forTeam(k.killer, d);
      // Who hurt the victim this round: the kill is shared by damage, the finisher keeps at least half.
      const dmg = new Map<string, number>();
      for (const rp of r.players) {
        const v = rp.to[k.victim];
        if (v && teamOf(rp.p) !== teamOf(k.victim)) dmg.set(rp.p, v);
      }
      const total = [...dmg.values()].reduce((a, b) => a + b, 0);
      if (total > 0 && killerGain > 0) {
        const killerShare = Math.max(0.5, (dmg.get(k.killer) ?? 0) / total);
        credit(k.killer, killerGain * killerShare);
        const rest = total - (dmg.get(k.killer) ?? 0);
        for (const [p, v] of dmg) if (p !== k.killer && rest > 0) credit(p, killerGain * (1 - killerShare) * (v / rest));
      } else credit(k.killer, killerGain);
      // The victim pays for the swing, half if a teammate traded it.
      credit(k.victim, forTeam(k.victim, d));
      deathAt.set(k.victim, { t: k.t, killer: k.killer });
      const kp = pr.get(k.killer);
      const vp = pr.get(k.victim);
      if (kp) {
        kp.kills++;
        if (k.how === 'Ability') kp.tags.push('util kill');
        if (decidedAt != null) kp.tags.push('exit frag');
        // a trade: this victim had just killed a teammate of the killer
        const traded = [...deathAt.entries()].find(([dead, info]) => info.killer === k.victim && teamOf(dead) === teamOf(k.killer) && k.t - info.t <= TRADE_MS);
        if (traded) {
          kp.tags.push('trade kill');
          const tv = pr.get(traded[0]);
          if (tv && !tv.tags.includes('traded')) tv.tags.push('traded');
        }
      }
      if (vp) {
        vp.deaths++;
        vp.survived = false;
      }
      for (const a of k.assists) {
        const ap = pr.get(a);
        if (ap) ap.assists++;
      }
      if (firstKill) {
        kp?.tags.push('opening kill');
        vp?.tags.push('opening death');
        firstKill = false;
      }
      wp = after;
      events.push({ t: k.t, kind: 'kill', wp, actor: k.killer, victim: k.victim, delta: d });
      samples.push({ s: state(), y });
      if (decidedAt == null && (wp > 0.97 || wp < 0.03)) decidedAt = k.t;
    } else if (ev.kind === 'plant') {
      if (planted) continue;
      const before = wp;
      planted = true;
      wp = winProb(state(), model);
      if (r.planter) {
        credit(r.planter, wp - before);
        pr.get(r.planter)?.tags.push('planted');
      }
      events.push({ t: ev.t, kind: 'plant', wp, actor: r.planter, delta: wp - before });
      samples.push({ s: state(), y });
    } else {
      const before = wp;
      wp = 0;
      if (r.defuser) {
        credit(r.defuser, before);
        pr.get(r.defuser)?.tags.push('defused');
      }
      events.push({ t: ev.t, kind: 'defuse', wp, actor: r.defuser, delta: -before });
    }
  }
  // Whatever is left (time ran out, the spike went off, a failed retake) goes to the survivors.
  const residual = y - wp;
  if (Math.abs(residual) > 1e-6) {
    for (const t of [attackers, defenders]) {
      const alv = [...alive].filter((p) => teamOf(p) === t);
      if (!alv.length) continue;
      const share = (t === attackers ? residual : -residual) / alv.length;
      for (const p of alv) credit(p, share);
    }
    events.push({ t: Math.max(0, ...evs.map((e) => e.t)) + 1, kind: 'end', wp: y, delta: residual });
  }
  // Traded deaths cost half.
  for (const x of pr.values()) {
    if (!x.tags.includes('traded')) continue;
    const death = events.find((e) => e.kind === 'kill' && e.victim === x.p);
    if (death) x.swing += Math.abs(death.delta) / 2;
  }

  // Tags that need the whole round.
    // Clutch: the last player alive on a side, with at least one enemy left.
  for (const t of [attackers, defenders]) {
    const mates = roster.filter((p) => teamOf(p) === t);
    if (mates.length < 2) continue;
    const dead = new Set<string>();
    for (const k of r.kills) {
      dead.add(k.victim);
      const left = mates.filter((p) => !dead.has(p));
      const enemies = roster.filter((p) => teamOf(p) !== t && !dead.has(p));
      if (left.length === 1 && enemies.length >= 1 && teamOf(k.victim) === t) {
        pr.get(left[0])?.tags.push(r.winner === t ? 'clutch won' : 'clutch lost');
        break;
      }
    }
  }
  const avg = (t: string) => {
    const xs = r.players.filter((x) => teamOf(x.p) === t).map((x) => x.loadout);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
  };
  const buys = { [attackers]: buyType(avg(attackers), idx, half), [defenders]: buyType(avg(defenders), idx, half) };
  for (const x of pr.values()) {
    if (x.kills >= 5) x.tags.push('ace');
    else if (x.kills >= 3) x.tags.push('multi-kill');
    if (!x.survived && !x.tags.includes('traded') && !x.tags.includes('opening death')) x.tags.push('untraded death');
    if (x.survived && r.winner && r.winner !== x.team && x.loadout >= 2500) x.tags.push('saved');
    const enemyAvg = avg(x.team === attackers ? defenders : attackers);
    if (x.kills >= 2 && x.loadout > 0 && x.loadout <= 1500 && enemyAvg >= 3000) x.tags.push('eco hero');
    if (x.loadout >= 3900 && x.damage < 50 && !x.survived) x.tags.push('wasted buy');
    x.kast = x.kills > 0 || x.assists > 0 || x.survived || x.tags.includes('traded');
    if (!x.kast && x.damage < 50) x.tags.push('no impact');
  }
  const players = [...pr.values()];
  const mvp = players.reduce<PlayerRound | null>((b, x) => (!b || x.swing > b.swing ? x : b), null);
  return { round: { n: r.n, winner: r.winner, attackers, wpStart, events, players, mvp: mvp && mvp.swing > 0 ? mvp.p : undefined, buys }, samples };
}

// ---------- match analysis ----------

export interface Reason {
  /** positive = praise, negative = blame; the size orders them */
  weight: number;
  text: string;
}

export interface PlayerMatch {
  p: string;
  team: string;
  rounds: number;
  /** average win-probability points added per round (±) */
  swing: number;
  /** 1.00 = an even contribution; from the swing per round */
  rating: number;
  kast: number;
  kills: number;
  deaths: number;
  assists: number;
  adr: number;
  /** damage dealt − damage taken, per round */
  ddelta: number;
  acs: number;
  openingWins: number;
  openingLosses: number;
  trades: number;
  tradedDeaths: number;
  untradedDeaths: number;
  clutchesWon: number;
  clutchesLost: number;
  multiKills: number;
  exitFrags: number;
  utilKills: number;
  plants: number;
  defuses: number;
  /** ability casts per round (grenade + 2 abilities + ult), when Riot sent them */
  castsPerRound?: number;
  /** damage per 1,000 credits of loadout */
  dmgPerK: number;
  wastedBuys: number;
  ecoHero: number;
  /** ≈ Tracker Score, 0-1000 (estimate, see header) */
  trs: number;
  praise: Reason[];
  blame: Reason[];
}

export interface MatchAnalysis {
  rounds: RoundAnalysis[];
  players: PlayerMatch[];
  /** team-level reasons, per team id: why it won or lost */
  story: Record<string, Reason[]>;
  model: WinModel;
}

export interface AnalysisInput {
  rounds: RoundRecord[];
  extras?: MatchExtras;
  players: { subject: string; teamId: string; score: number; roundsPlayed: number; kills: number; deaths: number; assists: number }[];
  teams: { teamId: string; won: boolean; roundsWon: number }[];
}

/** Every (state, outcome) sample in a match: what fitWinModel learns from. */
export function matchSamples(d: AnalysisInput, model: WinModel = PRIOR): { s: RoundState; y: 0 | 1 }[] {
  const ctx = context(d);
  return d.rounds.flatMap((r, i) => analyzeRound(r, i, ctx.atk[i], ctx.teamOf, ctx.roster, model, ctx.half).samples);
}

function context(d: AnalysisInput) {
  const team = new Map(d.players.map((p) => [p.subject, p.teamId]));
  const teamOf = (p: string) => team.get(p);
  const teams = [...new Set(d.players.map((p) => p.teamId))].sort();
  const { sides: atk, half } = attackersByRound(d.rounds, teamOf, teams);
  return { teamOf, teams, atk, half, roster: d.players.map((p) => p.subject) };
}

/** ≈ Tracker Score from the four inputs tracker.gg names; each scored 0-250 against typical ranked values. */
export function trackerStyleScore(x: { won: boolean; roundShare: number; kast: number; acs: number; ddelta: number }): number {
  const phi = (z: number) => 1 / (1 + Math.exp(-1.702 * z));
  const win = 250 * (0.6 * (x.won ? 1 : 0) + 0.4 * x.roundShare);
  const kast = 250 * phi((x.kast - 0.7) / 0.09);
  const acs = 250 * phi((x.acs - 205) / 60);
  const dd = 250 * phi(x.ddelta / 32);
  return Math.round(Math.max(0, Math.min(1000, win + kast + acs + dd)));
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

export function analyzeMatch(d: AnalysisInput, model: WinModel = PRIOR): MatchAnalysis {
  const ctx = context(d);
  const rounds = d.rounds.map((r, i) => analyzeRound(r, i, ctx.atk[i], ctx.teamOf, ctx.roster, model, ctx.half).round);
  const n = Math.max(1, rounds.length);
  const won = new Map(d.teams.map((t) => [t.teamId, t]));
  const players: PlayerMatch[] = d.players.map((pl) => {
    const rs = rounds.map((r) => r.players.find((x) => x.p === pl.subject)!).filter(Boolean);
    const played = Math.max(1, pl.roundsPlayed || rs.length);
    const sum = (f: (x: PlayerRound) => number) => rs.reduce((a, x) => a + f(x), 0);
    const has = (t: RoundTag) => rs.filter((x) => x.tags.includes(t)).length;
    const swing = sum((x) => x.swing) / played;
    const damage = sum((x) => x.damage);
    const taken = sum((x) => x.taken);
    const loadout = sum((x) => x.loadout);
    const casts = d.extras?.casts?.[pl.subject];
    const kast = sum((x) => (x.kast ? 1 : 0)) / played;
    const acs = Math.round(pl.score / played);
    const tm = won.get(pl.teamId);
    const total = d.teams.reduce((a, t) => a + t.roundsWon, 0) || n;
    const pm: PlayerMatch = {
      p: pl.subject,
      team: pl.teamId,
      rounds: played,
      swing,
      rating: Math.max(0, Math.min(3, 1 + swing * 5)),
      kast,
      kills: pl.kills,
      deaths: pl.deaths,
      assists: pl.assists,
      adr: Math.round(damage / played),
      ddelta: Math.round((damage - taken) / played),
      acs,
      openingWins: has('opening kill'),
      openingLosses: has('opening death'),
      trades: has('trade kill'),
      tradedDeaths: has('traded'),
      untradedDeaths: has('untraded death') + rs.filter((x) => x.tags.includes('opening death') && !x.tags.includes('traded')).length,
      clutchesWon: has('clutch won'),
      clutchesLost: has('clutch lost'),
      multiKills: has('multi-kill') + has('ace'),
      exitFrags: rs.reduce((a, x) => a + x.tags.filter((t) => t === 'exit frag').length, 0),
      utilKills: rs.reduce((a, x) => a + x.tags.filter((t) => t === 'util kill').length, 0),
      plants: has('planted'),
      defuses: has('defused'),
      castsPerRound: casts ? (casts.grenade + casts.a1 + casts.a2 + casts.ult) / played : undefined,
      dmgPerK: loadout > 0 ? Math.round((damage / loadout) * 1000) : 0,
      wastedBuys: has('wasted buy'),
      ecoHero: has('eco hero'),
      trs: trackerStyleScore({ won: !!tm?.won, roundShare: (tm?.roundsWon ?? 0) / total, kast, acs, ddelta: (damage - taken) / played }),
      praise: [],
      blame: [],
    };
    return pm;
  });
  explain(players, rounds, d);
  return { rounds, players, story: story(rounds, d), model };
}

/** Plain reasons for each player, with the numbers, ranked by how much they swung rounds. */
function explain(players: PlayerMatch[], rounds: RoundAnalysis[], d: AnalysisInput): void {
  for (const x of players) {
    const mates = players.filter((m) => m.team === x.team);
    const rs = rounds.map((r) => r.players.find((y) => y.p === x.p)!).filter(Boolean);
    const roundsWonAfterOpeningDeath = rounds.filter((r) => r.players.find((y) => y.p === x.p)?.tags.includes('opening death') && r.winner === x.team).length;
    const P = x.praise;
    const B = x.blame;
    const best = mates.reduce((b, m) => (m.swing > b.swing ? m : b), x);
    const worst = mates.reduce((b, m) => (m.swing < b.swing ? m : b), x);
    if (best.p === x.p && x.swing > 0.02) P.push({ weight: x.swing * 40, text: `Most round impact on the team: ${fmtSwing(x.swing)} per round` });
    if (worst.p === x.p && x.swing < -0.02) B.push({ weight: x.swing * 40, text: `Least round impact on the team: ${fmtSwing(x.swing)} per round` });
    const duels = x.openingWins + x.openingLosses;
    if (duels >= 3 && x.openingWins >= x.openingLosses + 2) P.push({ weight: (x.openingWins - x.openingLosses) * 0.6, text: `Won ${x.openingWins} of ${duels} opening duels` });
    if (x.openingLosses >= 3 && x.openingLosses >= x.openingWins + 2)
      B.push({ weight: -(x.openingLosses - x.openingWins) * 0.6, text: `Died first in ${x.openingLosses} rounds (team won ${roundsWonAfterOpeningDeath} of them), won only ${x.openingWins} opening duels` });
    // Most deaths in ranked go untraded (about 3 in 4 in real lobbies): only dying alone more than your team does counts.
    const share = (m: PlayerMatch) => (m.deaths ? m.untradedDeaths / m.deaths : 0);
    const others = mates.filter((m) => m.p !== x.p && m.deaths >= 5);
    const teamShare = others.length ? others.reduce((a, m) => a + share(m), 0) / others.length : 0.75;
    if (x.deaths >= 8 && x.untradedDeaths >= 6 && share(x) >= teamShare + 0.12)
      B.push({ weight: -(share(x) - teamShare) * 8, text: `${x.untradedDeaths} of ${x.deaths} deaths untraded vs ${Math.round(teamShare * 100)}% for the team: dying away from teammates` });
    if (x.deaths >= 8 && share(x) <= teamShare - 0.15) P.push({ weight: (teamShare - share(x)) * 6, text: `${x.deaths - x.untradedDeaths} of ${x.deaths} deaths traded: plays close to the team` });
    if (x.kast < 0.62 && x.rounds >= 10) B.push({ weight: -(0.72 - x.kast) * 12, text: `KAST ${pct(x.kast, 1)}%: no kill, assist, survival or trade in ${Math.round((1 - x.kast) * x.rounds)} of ${x.rounds} rounds` });
    if (x.kast >= 0.8 && x.rounds >= 10) P.push({ weight: (x.kast - 0.72) * 12, text: `KAST ${pct(x.kast, 1)}%: involved in almost every round` });
    if (x.clutchesWon) P.push({ weight: x.clutchesWon * 1.4, text: `Won ${x.clutchesWon} clutch${x.clutchesWon > 1 ? 'es' : ''} as the last one alive` });
    if (x.clutchesLost >= 3 && !x.clutchesWon) B.push({ weight: -x.clutchesLost * 0.4, text: `Lost all ${x.clutchesLost} clutch chances` });
    if (x.multiKills >= 2) P.push({ weight: x.multiKills * 0.5, text: `${x.multiKills} rounds with 3+ kills` });
    if (x.trades >= 4) P.push({ weight: x.trades * 0.3, text: `Traded teammates ${x.trades} times` });
    if (x.exitFrags >= 3 && x.exitFrags >= x.kills * 0.25) B.push({ weight: -x.exitFrags * 0.3, text: `${x.exitFrags} of ${x.kills} kills came after the round was already decided (exit frags pad the scoreboard)` });
    if (x.utilKills >= 2) P.push({ weight: x.utilKills * 0.3, text: `${x.utilKills} kills with abilities` });
    if (x.ecoHero) P.push({ weight: x.ecoHero * 0.8, text: `Got 2+ kills on an eco against full buys ${x.ecoHero} time${x.ecoHero > 1 ? 's' : ''}` });
    if (x.wastedBuys >= 3) B.push({ weight: -x.wastedBuys * 0.5, text: `${x.wastedBuys} full-buy rounds dead with under 50 damage` });
    if (x.ddelta <= -30) B.push({ weight: Math.max(-2.5, x.ddelta / 25), text: `Took ${-x.ddelta} more damage than dealt per round` });
    if (x.ddelta >= 35) P.push({ weight: Math.min(2.5, x.ddelta / 25), text: `Dealt ${x.ddelta} more damage than taken per round` });
    if (x.plants >= 4) P.push({ weight: x.plants * 0.2, text: `Planted ${x.plants} times` });
    if (x.defuses >= 2) P.push({ weight: x.defuses * 0.5, text: `Defused ${x.defuses} times` });
    if (x.castsPerRound != null) {
      const avgCasts = mates.filter((m) => m.castsPerRound != null).reduce((a, m) => a + (m.castsPerRound ?? 0), 0) / Math.max(1, mates.filter((m) => m.castsPerRound != null).length);
      if (avgCasts > 0 && x.castsPerRound < avgCasts * 0.6) B.push({ weight: -1, text: `Used ${x.castsPerRound.toFixed(1)} abilities per round vs the team's ${avgCasts.toFixed(1)}: utility left unused` });
      if (avgCasts > 0 && x.castsPerRound > avgCasts * 1.3 && x.castsPerRound >= 3) P.push({ weight: 0.6, text: `Used ${x.castsPerRound.toFixed(1)} abilities per round, the most utility on the team` });
    }
    const b = d.extras?.behavior?.[x.p];
    if (b?.afk) B.push({ weight: -b.afk * 2, text: `AFK for ${b.afk} round${b.afk > 1 ? 's' : ''}` });
    if (b?.spawn && b.spawn >= 2) B.push({ weight: -b.spawn, text: `Stayed in spawn ${b.spawn} rounds` });
    if (b?.ffOut && b.ffOut >= 50) B.push({ weight: -b.ffOut / 60, text: `${Math.round(b.ffOut)} damage to teammates` });
    const saves = rs.filter((y) => y.tags.includes('saved')).length;
    if (saves >= 3) P.push({ weight: saves * 0.15, text: `Saved the gun in ${saves} lost rounds` });
    x.praise.sort((a, c) => c.weight - a.weight);
    x.blame.sort((a, c) => a.weight - c.weight);
  }
}

/** Why each team won or lost, from the rounds. */
function story(rounds: RoundAnalysis[], d: AnalysisInput): Record<string, Reason[]> {
  const out: Record<string, Reason[]> = {};
  for (const t of d.teams.map((x) => x.teamId)) {
    const R: Reason[] = [];
    const mine = (r: RoundAnalysis) => r.winner === t;
    const opening = rounds.filter((r) => r.events[0]?.kind === 'kill');
    const openWon = opening.filter((r) => r.players.find((p) => p.p === r.events[0].actor)?.team === t);
    const convert = openWon.filter(mine).length;
    const openLost = opening.length - openWon.length;
    const recover = opening.filter((r) => !openWon.includes(r) && mine(r)).length;
    if (opening.length >= 8) {
      R.push({ weight: (openWon.length - opening.length / 2) * 0.5, text: `Took the first kill in ${openWon.length} of ${opening.length} rounds and converted ${convert}` });
      if (openLost) R.push({ weight: (recover - openLost * 0.31) * 0.6, text: `Won ${recover} of ${openLost} rounds after losing the first duel` });
    }
    const pistols = rounds.filter((r) => r.buys[t] === 'pistol');
    if (pistols.length) R.push({ weight: (pistols.filter(mine).length - pistols.length / 2) * 1.2, text: `Pistol rounds: ${pistols.filter(mine).length}/${pistols.length}` });
    const ecos = rounds.filter((r) => r.buys[t] === 'eco' || r.buys[t] === 'force');
    if (ecos.length >= 2) R.push({ weight: ecos.filter(mine).length * 0.7 - ecos.length * 0.2, text: `Eco and force rounds won: ${ecos.filter(mine).length}/${ecos.length}` });
    const fullVsWeak = rounds.filter((r) => r.buys[t] === 'full' && Object.entries(r.buys).some(([k, v]) => k !== t && (v === 'eco' || v === 'force')));
    const lostFav = fullVsWeak.filter((r) => !mine(r)).length;
    if (lostFav >= 2) R.push({ weight: -lostFav * 0.8, text: `Lost ${lostFav} rounds on a full buy against an eco or force` });
    const atkPlants = rounds.filter((r) => r.attackers === t && r.events.some((e) => e.kind === 'plant'));
    if (atkPlants.length >= 3) R.push({ weight: (atkPlants.filter(mine).length - atkPlants.length * 0.65) * 0.6, text: `Post-plants won: ${atkPlants.filter(mine).length}/${atkPlants.length}` });
    const retakes = rounds.filter((r) => r.attackers !== t && r.events.some((e) => e.kind === 'plant'));
    if (retakes.length >= 3) R.push({ weight: (retakes.filter(mine).length - retakes.length * 0.35) * 0.6, text: `Retakes won: ${retakes.filter(mine).length}/${retakes.length}` });
    const thrown = rounds.filter((r) => !mine(r) && r.events.some((e) => (r.attackers === t ? e.wp : 1 - e.wp) >= 0.8));
    if (thrown.length >= 2) R.push({ weight: -thrown.length * 0.9, text: `Lost ${thrown.length} rounds after being 80%+ to win them` });
    const stolen = rounds.filter((r) => mine(r) && r.events.some((e) => (r.attackers === t ? e.wp : 1 - e.wp) <= 0.2));
    if (stolen.length >= 2) R.push({ weight: stolen.length * 0.9, text: `Won ${stolen.length} rounds from 20% or worse` });
    R.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
    out[t] = R;
  }
  return out;
}

export function fmtSwing(x: number): string {
  const v = Math.round(x * 1000) / 10;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
}

// ---------- many matches: one player's form ----------

export interface FormSummary {
  matches: number;
  rounds: number;
  swing: number;
  rating: number;
  kast: number;
  adr: number;
  ddelta: number;
  trs: number;
  openingRate: number;
  tradeRate: number;
  clutches: { won: number; lost: number };
  castsPerRound?: number;
  strengths: Reason[];
  weaknesses: Reason[];
}

/** One player's matches (their PlayerMatch lines) folded into strengths and weaknesses. */
export function summarizeForm(lines: PlayerMatch[]): FormSummary | null {
  if (!lines.length) return null;
  const R = lines.reduce((a, l) => a + l.rounds, 0);
  const w = (f: (l: PlayerMatch) => number) => lines.reduce((a, l) => a + f(l) * l.rounds, 0) / Math.max(1, R);
  const sum = (f: (l: PlayerMatch) => number) => lines.reduce((a, l) => a + f(l), 0);
  const casts = lines.filter((l) => l.castsPerRound != null);
  const duels = sum((l) => l.openingWins + l.openingLosses);
  const deaths = sum((l) => l.deaths);
  const s: FormSummary = {
    matches: lines.length,
    rounds: R,
    swing: w((l) => l.swing),
    rating: w((l) => l.rating),
    kast: w((l) => l.kast),
    adr: Math.round(w((l) => l.adr)),
    ddelta: Math.round(w((l) => l.ddelta)),
    trs: Math.round(sum((l) => l.trs) / lines.length),
    openingRate: duels ? sum((l) => l.openingWins) / duels : 0.5,
    tradeRate: deaths ? sum((l) => l.tradedDeaths) / deaths : 0,
    clutches: { won: sum((l) => l.clutchesWon), lost: sum((l) => l.clutchesLost) },
    castsPerRound: casts.length ? casts.reduce((a, l) => a + (l.castsPerRound ?? 0), 0) / casts.length : undefined,
    strengths: [],
    weaknesses: [],
  };
  // Recurring reasons across matches count more than a single game's.
  const tally = (pick: (l: PlayerMatch) => Reason[], into: Reason[]) => {
    const groups = new Map<string, { n: number; weight: number; text: string; nums: number[][] }>();
    for (const l of lines)
      for (const r of pick(l)) {
        const key = r.text.replace(/[\d.,+−-]+/g, '#').slice(0, 40);
        const g = groups.get(key) ?? { n: 0, weight: 0, text: r.text, nums: [] };
        g.n++;
        g.nums.push((r.text.split(':')[0].match(/\d[\d,.]*/g) ?? []).map((x) => Number(x.replace(/,/g, ''))));
        g.weight += r.weight;
        groups.set(key, g);
      }
    for (const g of groups.values()) {
      if (g.n < Math.max(2, Math.round(lines.length * 0.25))) continue;
      // Each number in the reason, averaged over the matches it came up in ("Won 3 of 6 opening duels on average").
      const head = g.text.split(':')[0];
      const slots = Math.min(...g.nums.map((x) => x.length));
      const avgs = Array.from({ length: slots }, (_, k) => Math.round(g.nums.reduce((a, x) => a + x[k], 0) / g.nums.length));
      let pos = 0;
      const text = slots > 0 ? head.replace(/\d[\d,.]*/g, (m) => (pos < slots ? String(avgs[pos++]) : m)) : head;
      into.push({ weight: g.weight, text: `${text}${slots > 0 ? ' on average' : ''} (in ${g.n} of ${lines.length} matches)` });
    }
    into.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  };
  tally((l) => l.praise, s.strengths);
  tally((l) => l.blame, s.weaknesses);
  if (s.openingRate < 0.42 && duels >= 15) s.weaknesses.unshift({ weight: -2, text: `Opening duels: wins ${Math.round(s.openingRate * 100)}% (${duels} taken)` });
  if (s.openingRate > 0.58 && duels >= 15) s.strengths.unshift({ weight: 2, text: `Opening duels: wins ${Math.round(s.openingRate * 100)}% (${duels} taken)` });
  if (s.tradeRate < 0.15 && deaths >= 40) s.weaknesses.push({ weight: -1, text: `Only ${Math.round(s.tradeRate * 100)}% of deaths traded: positioning away from teammates` });
  return s;
}
