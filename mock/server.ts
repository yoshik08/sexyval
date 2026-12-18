import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { AGENTS, BOMB_MODE, DM_MODE, MAPS, ME, nameFor, pick, rng, uuid } from './data';
import { ALT, createExtra, mockFixtures, SIGNIN_ACCESS, signinAccountOf, type Stress } from './extra';
import { attachEvents, type MockEvents } from './ws';
import { career, PERSONA, SQUAD, squadMode, squadWorld, type CareerMatch, type Persona, type SquadMode } from './career';

/** offline = Riot Client closed; noval = Riot Client open, Valorant closed; queue = party matchmaking. */
export type MockPhase = 'idle' | 'queue' | 'pregame' | 'ingame' | 'offline' | 'noval';

export interface MockOptions {
  port?: number;
  lockDir?: string;
  durations?: Partial<{ idle: number; queue: number; pregame: number; ingame: number }>;
  quiet?: boolean;
  /**
   * HenrikDev store-offers. 'removed' (default) answers 404 RiotImplementationRemoved like production
   * does today; 'offers' serves a legacy offers payload so the parsing path can be exercised.
   */
  henrik?: 'removed' | 'offers';
  /** Worst-case data for UI checks (MOCK_STRESS): long-names, radiant, unrated, nommr, hidden. */
  stress?: Stress;
  /** Your own MMR persona (MOCK_MMR): above (default), at, below, excluded. */
  mmr?: Persona;
  /** The squad you queue with (MOCK_SQUAD): on (default), off, solo, penalty, many, five. */
  squad?: SquadMode;
  /** MOCK_ENEMY_ROSTER=1: agent select includes the enemy roster (some queues do; competitive sends EnemyTeam null). */
  enemyRoster?: boolean;
}

/** Valid key for the mock HenrikDev API; anything else is 401. */
export const MOCK_HENRIK_KEY = 'HDEV-mock-0000-key';

export interface MockHandle {
  port: number;
  base: string;
  lockfilePath: string;
  setPhase(p: MockPhase | 'auto', elapsedMs?: number): void;
  /** Riot Client account switch: the local entitlements endpoint answers for this PUUID from now on (same lockfile). */
  setSubject(puuid: string): void;
  phase(): MockPhase;
  events: MockEvents;
  /** Request paths served so far (tests: which endpoints were called, and that nothing else was). */
  requests: string[];
  /** Folder holding a fake VALORANT\Saved\Config (fullscreen-mode detection). */
  valorantConfigDir: string;
  close(): Promise<void>;
}

const PASSWORD = 'mock-local-password';
const ACCESS = 'mock-access-token';
const ENTITLEMENT = 'eyJhbGciOiJSUzI1NiJ9.eyJtb2NrIjp0cnVlfQ.bW9ja3NpZw';
const VERSION = 'release-13.09-shipping-11-5777412';
const VP = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741';
const RAD = 'e59aa87c-4cbf-517a-5983-6e81511be9b7';
const KC = '85ca954a-41f2-ce94-9b45-8ca3dd39a00d';

type Color = 'Blue' | 'Red';
const other = (c: Color): Color => (c === 'Blue' ? 'Red' : 'Blue');

interface Scenario {
  id: string;
  n: number;
  team1: Color;
  myTeam: Color;
  map: string;
  queue: string;
  allies: string[];
  enemies: string[];
  agents: Map<string, string>;
  tiers: Map<string, number>;
  incognito: Set<string>;
  startedAt: number;
}

/** Plausible worst-case Riot IDs (16-char names, 5-char tags, non-Latin, no spaces to break on). */
const LONG = [
  ['Wiśniewska-Kowal', 'PL420'],
  ['WWWWWWWWWWWWWWWW', 'WWWWW'],
  ['이시하라사토미이시하라사토미', '한국'],
  ['Bartholomew Fitz', '00000'],
  ['ｆｕｌｌｗｉｄｔｈｎａｍｅ', 'ＪＰ1'],
  ['x', '1'],
  ['ÆØÅ ÆØÅ ÆØÅ ÆØÅ', 'NORD'],
  ['sixteencharsname', 'EUW1'],
  ['O\'Connor-McAlli', 'IRL'],
  ['😀😀😀😀😀😀😀😀', 'EMOJI'],
];
function longNameFor(puuid: string): { GameName: string; TagLine: string } {
  const r = rng('long' + puuid);
  const [GameName, TagLine] = LONG[Math.floor(r() * LONG.length)];
  return { GameName, TagLine };
}

interface HistEntry {
  MatchID: string;
  GameStartTime: number;
  QueueID: string;
}

/** About one kill in nine is made with an ability, like real match details (damageType "Ability"). */
function utilKill(t: number, gun: string) {
  const slots = ['Ability1', 'GrenadeAbility', 'Ability2', 'Ultimate'];
  return Math.floor(t / 1000) % 9 === 4 ? { damageType: 'Ability', damageItem: slots[Math.floor(t / 9000) % 4], isSecondaryFireMode: false } : { damageType: 'Weapon', damageItem: gun, isSecondaryFireMode: false };
}

export async function startMockServer(opts: MockOptions = {}): Promise<MockHandle> {
  const durations = { idle: 20_000, queue: 8_000, pregame: 45_000, ingame: 60_000, ...(opts.durations ?? {}) };
  const henrik = opts.henrik ?? (process.env.MOCK_HENRIK === 'offers' ? 'offers' : 'removed');
  const stress = (opts.stress ?? process.env.MOCK_STRESS ?? '') as Stress;
  const enemyRoster = opts.enemyRoster ?? process.env.MOCK_ENEMY_ROSTER === '1';
  let events: MockEvents | null = null;
  const PARTY_ID = uuid('party-me');
  const evt = (svc: string, rest: string) => events?.emit(`/riot-messaging-service/v1/message/${svc}/${rest}`);
  const lockDir = opts.lockDir ?? path.join(os.tmpdir(), 'sexyval-mock');
  const lockfilePath = path.join(lockDir, 'lockfile');
  const say = (...a: unknown[]) => !opts.quiet && console.log('[mock]', ...a);

  let phase: MockPhase = 'idle';
  let auto = true;
  let phaseStart = Date.now();
  let matchN = 0;
  let scenario: Scenario | null = null;
  let detailsHits = 0;
  const bootAt = Date.now();
  const histories = new Map<string, HistEntry[]>();
  const owners = new Map<string, string>();
  const finished = new Map<string, any>();
  const requests: string[] = [];
  let subject = ME;
  /** Android multi-account tests: who the next interactive sign-in is, and injected faults (`/__mock/fault`). */
  let nextSignin = 'me';
  let latencyMs = 0;
  /** Self-only requests refused with NONSELF_OPERATION (one account's puuid on another's token), for the audit. */
  const nonself: string[] = [];
  interface Fault { match: string; status: number; kind: 'json' | 'malformed' | 'empty' | 'reset' | 'hang'; times: number; delayMs: number; body?: unknown }
  let faults: Fault[] = [];
  const mePersona = (opts.mmr ?? process.env.MOCK_MMR ?? 'above') as Persona;
  const acts = mockFixtures.progression.acts as string[];
  const actPair: [string, string] = [acts[acts.length - 2] ?? acts[0], mockFixtures.progression.act];
  const careers = new Map<string, CareerMatch[]>();
  const careerById = new Map<string, CareerMatch>();
  /** Whose career a match came from first (details work before anyone paged that player's history). */
  const ownerOf = new Map<string, string>();
  const squad = opts.squad ?? squadMode();
  const world = squad === 'off' ? null : squadWorld(actPair, bootAt, mePersona, squad);
  /** Every player's matches (newest first); one source for history, competitive updates and details. */
  const careerOf = (puuid: string): CareerMatch[] => {
    let c = careers.get(puuid);
    if (!c) {
      // Shared squad matches are described from your side: your career registers them first.
      if (world && puuid !== ME && world.members.has(puuid)) careerOf(ME);
      c = career(puuid, actPair, bootAt, mePersona, squad);
      careers.set(puuid, c);
      for (const m of c) {
        if (!careerById.has(m.id)) careerById.set(m.id, m);
        if (!ownerOf.has(m.id)) ownerOf.set(m.id, puuid);
      }
    }
    return c;
  };
  let port = 0;

  const writeLock = () => {
    fs.mkdirSync(lockDir, { recursive: true });
    fs.writeFileSync(lockfilePath, `Riot Client:${process.pid}:${port}:${PASSWORD}:http`);
  };
  const removeLock = () => fs.rmSync(lockfilePath, { force: true });

  function newScenario(): Scenario {
    matchN++;
    const r = rng(`scenario${matchN}${bootAt}`);
    // Mock: you start on Red (attack first), so agent select and the overlay show ATK. The draw is kept so
    // every later roll in the scenario stays the same.
    r();
    const myTeam: Color = 'Red';
    // The MMR personas and the tracker-private player sit in every mock match, so Live can open each of them.
    // MOCK_STRESS=hidden with the squad on: your squad sits in the match, every one of them hidden.
    const allies = stress === 'hidden' && world ? [ME, SQUAD.drain, SQUAD.carry, SQUAD.neutral, SQUAD.five] : [ME, PERSONA.at, PERSONA.trackerPrivate, uuid(`ally${matchN}-3`), PERSONA.below];
    const enemies = [PERSONA.excluded, ...Array.from({ length: 4 }, (_, i) => uuid(`enemy${matchN}-${i + 1}`))];
    const pool = [...AGENTS].sort(() => r() - 0.5);
    const agents = new Map<string, string>();
    [...allies, ...enemies].forEach((p, i) => agents.set(p, pool[i % pool.length]));
    const tiers = new Map<string, number>();
    for (const p of [...allies, ...enemies]) tiers.set(p, stress === 'unrated' ? 0 : stress === 'radiant' ? 27 : (careerOf(p).find((m) => m.queue === 'competitive')?.tierAfter ?? 17 + Math.floor(r() * 5)));
    return {
      id: uuid(`match${matchN}${bootAt}`),
      n: matchN,
      team1: r() < 0.5 ? 'Blue' : 'Red',
      myTeam,
      map: pick(r, MAPS),
      queue: 'competitive',
      allies,
      enemies,
      agents,
      tiers,
      incognito: stress === 'hidden' ? new Set([...allies.slice(1), ...enemies]) : new Set([allies[3], enemies[2]]),
      startedAt: Date.now(),
    };
  }

  function enterPhase(p: MockPhase, elapsed = 0) {
    const prev = phase;
    if (prev === 'offline' && p !== 'offline') writeLock();
    if (p === 'offline') removeLock();
    if (p === 'pregame' && (prev !== 'pregame' || !scenario)) scenario = newScenario();
    if (p === 'ingame' && !scenario) scenario = newScenario();
    if (p === 'idle' && prev === 'ingame' && scenario) finishScenario(scenario);
    phase = p;
    phaseStart = Date.now() - elapsed;
    say(`phase -> ${p}`);
    // Same pushes the Riot Client sends: party state changes, pregame/core-game match updates.
    if (p !== prev) {
      if (p === 'queue' || prev === 'queue' || p === 'idle') evt('ares-parties', `parties/v1/parties/${PARTY_ID}`);
      if (p === 'pregame' && scenario) evt('ares-pregame', `pregame/v1/matches/${scenario.id}`);
      if ((p === 'ingame' || prev === 'ingame') && scenario) evt('ares-core-game', `core-game/v1/matches/${scenario.id}`);
      if (prev === 'ingame' && p === 'idle') evt('ares-core-game', `core-game/v1/players/${ME}`);
    }
  }

  function finishScenario(s: Scenario) {
    const r = rng('finish' + s.id);
    const players = [...s.allies.map((p) => ({ p, t: s.myTeam })), ...s.enemies.map((p) => ({ p, t: other(s.myTeam) }))];
    const details = buildBombDetails(s.id, r, players, s.map, s.queue, 'Red' /* Red attacks first, as in the real game */, Date.now() - durations.ingame, s.agents);
    // Details appear a few seconds after the match ends, like the real service.
    setTimeout(() => finished.set(s.id, details), 4000);
    for (const p of [...s.allies, ...s.enemies]) {
      const h = history(p);
      h.unshift({ MatchID: s.id, GameStartTime: s.startedAt, QueueID: s.queue });
    }
    scenario = null;
  }

  function tickAuto() {
    if (!auto || phase === 'offline') return;
    const t = Date.now() - phaseStart;
    if (phase === 'noval') return;
    if (phase === 'idle' && t > durations.idle) enterPhase('queue');
    else if (phase === 'queue' && t > durations.queue) enterPhase('pregame');
    else if (phase === 'pregame' && t > durations.pregame) enterPhase('ingame');
    else if (phase === 'ingame' && t > durations.ingame) enterPhase('idle');
  }

  function history(puuid: string): HistEntry[] {
    let h = histories.get(puuid);
    if (h) return h;
    h = careerOf(puuid).map((m) => ({ MatchID: m.id, GameStartTime: m.start, QueueID: m.queue }));
    for (const e of h) owners.set(e.MatchID, puuid);
    histories.set(puuid, h);
    return h;
  }

  /**
   * Per-round damage, economy and kills like the real match-details. Uses its own seeded generator so
   * the match outcomes (and calibration) stay exactly as before.
   */
  function roundStats(matchId: string, roundNum: number, subjects: string[]) {
    let s = 0;
    for (const ch of `${matchId}:${roundNum}`) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const killer = subjects[Math.floor(rnd() * subjects.length)];
    return subjects.map((subject) => {
      const head = Math.floor(rnd() * 3);
      const body = Math.floor(rnd() * 6);
      const leg = Math.floor(rnd() * 2);
      const loadout = [800, 2400, 3900, 4700][Math.floor(rnd() * 4)];
      return {
        subject,
        kills: subject === killer ? [{ killer: subject, victim: subjects[(subjects.indexOf(subject) + 5) % subjects.length], roundTime: 12000 + Math.floor(rnd() * 20000) }] : [],
        damage: [{ receiver: subjects[(subjects.indexOf(subject) + 5) % subjects.length], damage: head * 150 + body * 38 + leg * 30, headshots: head, bodyshots: body, legshots: leg }],
        score: 0,
        economy: { loadoutValue: loadout, weapon: '', armor: '', remaining: 200 + Math.floor(rnd() * 3000), spent: Math.floor(loadout * 0.8) },
        ability: {},
      };
    });
  }

  // Map transforms from valorant-api.com (game units <-> minimap 0..1), for replay positions.
  const MAP_TF: Record<string, [number, number, number, number]> = {
    '/Game/Maps/Ascent/Ascent': [0.00007, -0.00007, 0.813895, 0.573242],
    '/Game/Maps/Bonsai/Bonsai': [0.000078, -0.000078, 0.842188, 0.697578],
    '/Game/Maps/Duality/Duality': [0.000059, -0.000059, 0.576941, 0.967566],
    '/Game/Maps/Triad/Triad': [0.000075, -0.000075, 1.09345, 0.642728],
    '/Game/Maps/Port/Port': [0.000072, -0.000072, 0.460214, 0.304687],
    '/Game/Maps/Jam/Jam': [0.000072, -0.000072, 0.454789, 0.917752],
    '/Game/Maps/Juliett/Juliett': [0.000078, -0.000078, 0.5, 0.515625],
    '/Game/Maps/Pitt/Pitt': [0.000078, -0.000078, 0.480469, 0.916016],
  };

  /**
   * Replay data like the live top-level `kills` list: every kill with everyone's position, plus plant spots.
   * Own seeded generator, so nothing else in the mock moves. Players walk from their spawn side toward a site.
   */
  function replayKills(matchId: string, map: string, players: { p: string; t: Color }[], rounds: { roundNum: number; winningTeam: Color; bombPlanter?: string; plantRoundTime: number; plantSite: string }[], half: number, firstAtk: Color) {
    let s = 7;
    for (const ch of `${matchId}:replay`) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const tf = MAP_TF[map] ?? MAP_TF['/Game/Maps/Ascent/Ascent'];
    const toGame = (u: number, v: number) => ({ x: (v - tf[3]) / tf[1], y: (u - tf[2]) / tf[0] });
    const kills: any[] = [];
    const plants: Record<number, any> = {};
    for (const r of rounds) {
      const atk = r.roundNum < half ? firstAtk : other(firstAtk);
      const site = r.plantSite || (rnd() < 0.5 ? 'A' : 'B');
      const target = site === 'A' ? [0.3, 0.3] : [0.7, 0.3];
      const pos = new Map<string, [number, number]>();
      for (const { p, t } of players) pos.set(p, t === atk ? [0.35 + rnd() * 0.3, 0.82 + rnd() * 0.08] : [0.35 + rnd() * 0.3, 0.18 + rnd() * 0.08]);
      const alive = new Set(players.map((x) => x.p));
      const team = new Map(players.map((x) => [x.p, x.t]));
      const step = (k: number) => {
        for (const p of alive) {
          const [x, y] = pos.get(p)!;
          const [tx, ty] = team.get(p) === atk ? target : [target[0] + (rnd() - 0.5) * 0.2, target[1] + 0.05];
          pos.set(p, [Math.min(0.95, Math.max(0.05, x + (tx - x) * k + (rnd() - 0.5) * 0.05)), Math.min(0.95, Math.max(0.05, y + (ty - y) * k + (rnd() - 0.5) * 0.05))]);
        }
      };
      const loc = () => [...alive].map((p) => ({ subject: p, viewRadians: rnd() * Math.PI * 2, location: toGame(...pos.get(p)!) }));
      let t = 8000 + Math.floor(rnd() * 12000);
      const loser = other(r.winningTeam);
      const winnerDeaths = Math.floor(rnd() * 4);
      let wd = 0;
      while ([...alive].some((p) => team.get(p) === loser) && t < 95_000) {
        step(0.25);
        const victimTeam: Color = wd < winnerDeaths && rnd() < 0.4 ? r.winningTeam : loser;
        const vs = [...alive].filter((p) => team.get(p) === victimTeam);
        const ks = [...alive].filter((p) => team.get(p) !== victimTeam);
        if (!vs.length || !ks.length) break;
        const victim = vs[Math.floor(rnd() * vs.length)];
        const killer = ks[Math.floor(rnd() * ks.length)];
        if (victimTeam === r.winningTeam) wd++;
        const assist = ks.filter((x) => x !== killer && rnd() < 0.25);
        kills.push({ round: r.roundNum, roundTime: t, gameTime: t, killer, victim, assistants: assist, victimLocation: toGame(...pos.get(victim)!), playerLocations: loc(), finishingDamage: utilKill(t, rnd() < 0.7 ? '9C82E19D-4575-0200-1A81-3EACF00CF872' : 'EE8E8D15-496B-07AC-E5F6-8FAE5D4C7B1A') });
        alive.delete(victim);
        t += 1500 + Math.floor(rnd() * 9000);
        if (r.bombPlanter && !plants[r.roundNum] && t > r.plantRoundTime) {
          step(0.6);
          const pl = alive.has(r.bombPlanter) ? r.bombPlanter : [...alive].find((p) => team.get(p) === atk);
          if (pl) {
            pos.set(pl, [target[0], target[1]]);
            plants[r.roundNum] = { bombPlanter: pl, plantRoundTime: r.plantRoundTime, plantSite: site, plantLocation: toGame(target[0], target[1]), plantPlayerLocations: loc() };
          }
        }
      }
    }
    return { kills, plants };
  }

  function buildBombDetails(
    matchId: string,
    r: () => number,
    players: { p: string; t: Color }[],
    map: string,
    queue: string,
    firstAtk: Color,
    start: number,
    agents?: Map<string, string>,
    forced?: { winner: Color | null; rounds: Record<Color, number>; tiers: Map<string, number>; parties: Map<string, string>; acs: Map<string, number> },
  ) {
    const swift = queue === 'swiftplay';
    const winTarget = swift ? 5 : 13;
    const half = swift ? 4 : 12;
    let winner: Color | null = r() < 0.52 ? players[0].t : other(players[0].t);
    let seq: Color[];
    if (forced) {
      // Career match: the score and winner are fixed so RR, result and lobby agree.
      winner = forced.winner;
      const last: Color = winner ?? 'Blue';
      seq = [...Array(forced.rounds[last] - 1).fill(last), ...Array(forced.rounds[other(last)]).fill(other(last))].sort(() => r() - 0.5);
      seq.push(last);
    } else {
      const loserRounds = Math.floor(r() * (winTarget - 1));
      seq = [...Array(winTarget - 1).fill(winner), ...Array(loserRounds).fill(other(winner))].sort(() => r() - 0.5);
      seq.push(winner);
    }
    const total = seq.length;
    const byTeam = (c: Color) => players.filter((x) => x.t === c).map((x) => x.p);
    const roundResults = seq.map((w, roundNum) => {
      const atk = roundNum < half ? firstAtk : other(firstAtk);
      const planted = roundNum === 1 || r() < 0.5;
      return {
        roundNum,
        roundResult: planted ? 'Bomb detonated' : 'Eliminated',
        roundCeremony: 'CeremonyDefault',
        winningTeam: w,
        bombPlanter: planted ? pick(r, byTeam(atk)) : undefined,
        plantRoundTime: planted ? 40000 : 0,
        plantSite: planted ? pick(r, ['A', 'B']) : '',
        playerStats: roundStats(matchId, roundNum, players.map((x) => x.p)),
      };
    });
    const replay = replayKills(matchId, map, players, roundResults as any, half, firstAtk);
    for (const rr of roundResults as any[]) Object.assign(rr, replay.plants[rr.roundNum] ?? {});
    const wins = { Blue: seq.filter((c) => c === 'Blue').length, Red: seq.filter((c) => c === 'Red').length };
    return {
      matchInfo: {
        matchId,
        mapId: map,
        gamePodId: 'aresriot.mock',
        gameLoopZone: 'mock',
        gameServerAddress: 'mock',
        gameVersion: VERSION,
        gameLengthMillis: total * 100_000,
        gameStartMillis: start,
        provisioningFlowID: 'Matchmaking',
        isCompleted: true,
        customGameName: '',
        queueID: queue,
        gameMode: BOMB_MODE,
        isRanked: queue === 'competitive',
        seasonId: 'mock-season',
      },
      players: players.map(({ p, t }) => {
        const acs = forced?.acs.get(p) ?? 120 + Math.floor(r() * 210);
        const kills = Math.round((acs / 260) * total * 0.8 + r() * 4);
        return {
          subject: p,
          gameName: nameFor(p).GameName,
          tagLine: nameFor(p).TagLine,
          teamId: t,
          partyId: forced?.parties.get(p) ?? uuid('party' + p),
          characterId: agents?.get(p) ?? pick(r, AGENTS),
          stats: {
            score: acs * total,
            roundsPlayed: total,
            kills,
            deaths: Math.max(1, Math.round(total * 0.7 + (r() - 0.5) * 8)),
            assists: Math.floor(r() * 9),
            playtimeMillis: total * 100_000,
            // Derived from values already rolled, so the seeded sequence (and every other mock number) stays put.
            abilityCasts: { grenadeCasts: total + (kills % 7), ability1Casts: Math.round(total * 1.4) + (kills % 5), ability2Casts: Math.round(total * 0.9) + (kills % 3), ultimateCasts: 1 + (kills % 4) },
          },
          competitiveTier: forced?.tiers.get(p) ?? 12 + Math.floor(r() * 8),
          accountLevel: 40 + Math.floor(r() * 300),
        };
      }),
      bots: [],
      coaches: [],
      teams: (['Blue', 'Red'] as Color[]).map((c) => ({ teamId: c, won: c === winner, roundsPlayed: total, roundsWon: wins[c], numPoints: wins[c] })),
      roundResults,
      kills: replay.kills,
    };
  }

  function buildDmDetails(matchId: string, r: () => number, owner: string, map: string, start: number) {
    const subjects = [owner, ...Array.from({ length: 13 }, (_, i) => uuid(matchId + 'dm' + i))];
    const kills = subjects.map(() => 5 + Math.floor(r() * 36));
    const best = subjects[kills.indexOf(Math.max(...kills))];
    return {
      matchInfo: { matchId, mapId: map, gameStartMillis: start, queueID: 'deathmatch', gameMode: DM_MODE, isCompleted: true },
      players: subjects.map((s, i) => ({
        subject: s,
        teamId: s, // DM: teamId is the player's puuid
        characterId: pick(r, AGENTS),
        // Score over one "round" reads as ACS, so keep it in a believable 170-320 band.
        stats: { score: 150 + kills[i] * 4 + Math.floor(r() * 30), roundsPlayed: 1, kills: kills[i], deaths: 10 + Math.floor(r() * 25), assists: Math.floor(r() * 5) },
      })),
      teams: subjects.map((s, i) => ({ teamId: s, won: s === best, roundsPlayed: 0, roundsWon: 0, numPoints: kills[i] })),
      roundResults: [],
    };
  }

  function details(matchId: string): any | null {
    if (finished.has(matchId)) return finished.get(matchId);
    const shared = world?.info.get(matchId);
    if (shared) history(ME);
    const owner = shared ? ME : (owners.get(matchId) ?? ownerOf.get(matchId));
    if (!owner) return null;
    const entry = history(owner).find((h) => h.MatchID === matchId)!;
    const c = careerById.get(matchId);
    const r = rng('det' + matchId);
    const map = c?.map ?? pick(r, MAPS);
    if (entry.QueueID === 'deathmatch') return buildDmDetails(matchId, r, owner, map, entry.GameStartTime);
    const mine: Color = r() < 0.5 ? 'Blue' : 'Red';
    const players = [
      { p: owner, t: mine },
      ...Array.from({ length: 4 }, (_, i) => ({ p: uuid(matchId + 'a' + i), t: mine })),
      ...Array.from({ length: 5 }, (_, i) => ({ p: uuid(matchId + 'e' + i), t: other(mine) })),
    ];
    if (!c) return buildBombDetails(matchId, r, players, map, entry.QueueID, 'Red', entry.GameStartTime);
    if (shared && world) {
      // Your premades take the first teammate slots, at their own rank and ACS; the matchmaker fills the
      // rest of both teams around the party's MMR, so the lobby reflects the party, not you.
      shared.premades.forEach((p, i) => (players[1 + i] = { p, t: mine }));
      const tierOf = (p: string) => (p === ME ? c.tierBefore : (world.tierOf(p, matchId) ?? c.tierBefore));
      const party = [ME, ...shared.premades];
      const partyMmr = party.reduce((a, p) => a + world.mmrOf(p, tierOf(p)), 0) / party.length;
      const tiers = new Map<string, number>();
      const parties = new Map<string, string>();
      const acs = new Map<string, number>([[ME, c.acs], ...(world.acs.get(matchId) ?? new Map<string, number>())]);
      players.forEach(({ p }, i) => {
        const inParty = party.includes(p);
        tiers.set(p, stress === 'radiant' ? 27 : inParty ? tierOf(p) : Math.max(3, Math.min(27, Math.round(partyMmr + ((i * 7) % 3) - 1))));
        parties.set(p, inParty ? uuid(`party-${matchId}`) : uuid(`solo-${matchId}-${i}`));
      });
      const winner: Color | null = c.draw ? null : c.win ? mine : other(mine);
      const rounds = { [mine]: c.myRounds, [other(mine)]: c.theirRounds } as Record<Color, number>;
      return buildBombDetails(matchId, r, players, map, entry.QueueID, 'Red', entry.GameStartTime, undefined, { winner, rounds, tiers, parties, acs });
    }
    // Lobby ranks spread around the career's lobby tier; the owner's party fills its first teammates.
    const tiers = new Map<string, number>();
    const parties = new Map<string, string>();
    players.forEach(({ p }, i) => {
      tiers.set(p, stress === 'radiant' ? 27 : p === owner ? c.tierBefore : Math.max(3, Math.min(27, c.lobbyTier + ((i * 7) % 3) - 1)));
      parties.set(p, i < c.partySize ? uuid(`party-${matchId}`) : uuid(`solo-${matchId}-${i}`));
    });
    const winner: Color | null = c.draw ? null : c.win ? mine : other(mine);
    const rounds = { [mine]: c.myRounds, [other(mine)]: c.theirRounds } as Record<Color, number>;
    return buildBombDetails(matchId, r, players, map, entry.QueueID, 'Red', entry.GameStartTime, undefined, { winner, rounds, tiers, parties, acs: new Map([[owner, c.acs]]) });
  }

  function identity(p: string, s: Scenario) {
    return {
      Subject: p,
      PlayerCardID: '9fb348bc-41a0-91ad-8a3e-818035c4e561',
      PlayerTitleID: 'd13e579c-435e-44d4-cec2-6eae5a3c5ed4',
      AccountLevel: 20 + (rng('lvl' + p)() * 400) | 0,
      PreferredLevelBorderID: '',
      Incognito: s.incognito.has(p),
      HideAccountLevel: false,
    };
  }

  function pregameJson(s: Scenario) {
    const t = (Date.now() - phaseStart) / 1000;
    const players = s.allies.map((p, i) => {
      const lockAt = i === 0 ? 18 : 8 + i * 5;
      const selAt = 2 + i * 3;
      const state = t >= lockAt ? 'locked' : t >= selAt ? 'selected' : '';
      return {
        Subject: p,
        CharacterID: state ? s.agents.get(p) : '',
        CharacterSelectionState: state,
        PregamePlayerState: 'joined',
        CompetitiveTier: s.tiers.get(p),
        PlayerIdentity: identity(p, s),
        SeasonalBadgeInfo: { SeasonID: '', NumberOfWins: 0, WinsByTier: null, Rank: 0, LeaderboardRank: 0 },
        IsCaptain: i === 0,
      };
    });
    const team = { TeamID: s.myTeam, Players: players };
    // Opponents' ids arrive one by one (as their clients load in), so Live has to fill players in.
    const enemyTeam = enemyRoster
      ? {
          TeamID: s.myTeam === 'Red' ? 'Blue' : 'Red',
          Players: s.enemies.slice(0, Math.min(s.enemies.length, 2 + Math.floor(t / 2))).map((p, i) => {
            const state = t >= 10 + i * 4 ? 'locked' : t >= 3 + i * 2 ? 'selected' : '';
            return { Subject: p, CharacterID: state ? s.agents.get(p) : '', CharacterSelectionState: state, PregamePlayerState: 'joined', CompetitiveTier: s.tiers.get(p), PlayerIdentity: identity(p, s), SeasonalBadgeInfo: { SeasonID: '', NumberOfWins: 0, WinsByTier: null, Rank: 0, LeaderboardRank: 0 }, IsCaptain: false };
          }),
        }
      : null;
    return {
      ID: s.id,
      Version: Date.now(),
      Teams: enemyTeam ? [team, enemyTeam] : [team],
      AllyTeam: team,
      EnemyTeam: enemyTeam,
      ObserverSubjects: [],
      MatchCoaches: [],
      EnemyTeamSize: 5,
      EnemyTeamLockCount: Math.min(5, Math.floor(t / 7)),
      PregameState: 'character_select_active',
      LastUpdated: new Date().toISOString(),
      // The real pregame match can arrive before the map is filled in; the app must show it the moment it is.
      MapID: t < 1.5 ? '' : s.map,
      MapSelectPool: [],
      BannedMapIDs: [],
      CastedVotes: {},
      MapSelectSteps: [],
      MapSelectStep: 0,
      Team1: s.team1,
      GamePodID: 'aresriot.aws-rclusterprod-euc1-1.eu-gp-frankfurt-1',
      Mode: BOMB_MODE,
      VoiceSessionID: uuid('voice' + s.id),
      MUCName: `${s.id}@ares-pregame.eu1.pvp.net`,
      TeamMatchToken: ENTITLEMENT,
      QueueID: s.queue,
      ProvisioningFlowID: 'Matchmaking',
      IsRanked: true,
      PhaseTimeRemainingNS: Math.max(0, durations.pregame / 1000 - t) * 1e9,
      StepTimeRemainingNS: 0,
      altModesFlagADA: false,
      TournamentMetadata: null,
      RosterMetadata: null,
    };
  }

  function coreJson(s: Scenario) {
    const players = [...s.allies.map((p) => ({ p, t: s.myTeam })), ...s.enemies.map((p) => ({ p, t: other(s.myTeam) }))];
    return {
      MatchID: s.id,
      Version: Date.now(),
      State: 'IN_PROGRESS',
      MapID: s.map,
      ModeID: BOMB_MODE,
      ProvisioningFlow: 'Matchmaking',
      GamePodID: 'aresriot.aws-rclusterprod-euc1-1.eu-gp-frankfurt-1',
      AllMUCName: `${s.id}-all@ares-coregame.eu1.pvp.net`,
      TeamMUCName: `${s.id}-${s.myTeam}@ares-coregame.eu1.pvp.net`,
      TeamVoiceID: uuid('tv' + s.id),
      TeamMatchToken: ENTITLEMENT,
      IsReconnectable: true,
      ConnectionDetails: { GameServerHosts: ['127.0.0.1'], GameServerHost: '127.0.0.1', GameServerPort: 7000, GameServerObfuscatedIP: 0, GameClientHash: 0, PlayerKey: 'mock-player-key' },
      PostGameDetails: null,
      Players: players.map(({ p, t }) => ({
        Subject: p,
        TeamID: t,
        CharacterID: s.agents.get(p),
        PlayerIdentity: identity(p, s),
        SeasonalBadgeInfo: { SeasonID: 'mock-season', NumberOfWins: 12, WinsByTier: null, Rank: s.tiers.get(p), LeaderboardRank: 0 },
        IsCoach: false,
        IsAssociated: true,
      })),
      MatchmakingData: { QueueID: s.queue, IsRanked: true },
    };
  }

  function storefront(owner = ME) {
    // Fixture shop mixes skins with and without streamedVideo (see scripts/make-mock-fixtures.mjs).
    // MOCK_DAILY=<levelId,...> puts chosen skins in the daily store (e.g. the ones whose Riot icon is a placeholder).
    let daily: string[] = process.env.MOCK_DAILY ? process.env.MOCK_DAILY.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : mockFixtures.shop.daily;
    // The second sign-in account has its own daily offers, so a store shown under the wrong account is visible.
    if (owner === ALT) daily = mockFixtures.shop.night.slice(0, 4);
    const price = (id: string) => mockFixtures.prices[id] ?? 1775;
    // Riot's daily store resets at 00:00 UTC.
    const now = new Date();
    const remaining = Math.max(60, Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()) / 1000));
    const bundleIds: string[] = mockFixtures.shop.bundle;
    const bundle = {
      ID: uuid('bundle-offer'),
      DataAssetID: mockFixtures.shop.bundleAsset ?? uuid('bundle-asset'),
      CurrencyID: VP,
      Items: bundleIds.map((id) => ({
        Item: { ItemTypeID: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433', ItemID: id, Amount: 1 },
        BasePrice: price(id),
        CurrencyID: VP,
        DiscountPercent: 0.33,
        DiscountedPrice: Math.round(price(id) * 0.67),
        IsPromoItem: false,
      })),
      ItemOffers: null,
      TotalBaseCost: { [VP]: bundleIds.reduce((a, id) => a + price(id), 0) },
      TotalDiscountedCost: { [VP]: bundleIds.reduce((a, id) => a + Math.round(price(id) * 0.67), 0) },
      TotalDiscountPercent: 0.33,
      DurationRemainingInSeconds: 9 * 86400,
      WholesaleOnly: false,
    };
    // MOCK_NEWBUNDLE=1: the featured bundle is shaped like Prime 3.0 on release day (2026-12-01): skins and a
    // bundle id valorant-api.com doesn't know yet, and a melee given away with it (DiscountPercent 1, price 0).
    if (process.env.MOCK_NEWBUNDLE === '1') {
      const unknown = (n: number) => uuid(`unreleased-skin-${n}`);
      bundle.DataAssetID = uuid('unreleased-bundle');
      bundle.Items = [
        { Item: { ItemTypeID: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433', ItemID: unknown(0), Amount: 1 }, BasePrice: 4350, CurrencyID: VP, DiscountPercent: 1, DiscountedPrice: 0, IsPromoItem: false },
        ...[1, 2, 3, 4].map((n) => ({ Item: { ItemTypeID: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433', ItemID: unknown(n), Amount: 1 }, BasePrice: 1775, CurrencyID: VP, DiscountPercent: 0, DiscountedPrice: 1775, IsPromoItem: false })),
      ];
      bundle.TotalBaseCost = { [VP]: 12625 };
      bundle.TotalDiscountedCost = { [VP]: 7100 };
    }
    // A second featured bundle that rotates during the mock run (real valorant-api.com bundle ids so names
    // and art resolve), with a card and a buddy in it like real bundles.
    const period = process.env.MOCK_FAST === '1' ? 30_000 : 90_000;
    const slot = Math.floor((Date.now() - bootAt) / period);
    // Each rotating bundle carries its own collection's skins (fixture shop.rotating), so names match the bundle.
    const themed: Record<string, string[]> = mockFixtures.shop.rotating ?? {};
    const rotating = Object.keys(themed);
    const rotIds = themed[rotating[slot % rotating.length]];
    const rotItem = (type: string, id: string, base: number) => ({ Item: { ItemTypeID: type, ItemID: id, Amount: 1 }, BasePrice: base, CurrencyID: VP, DiscountPercent: 0.1, DiscountedPrice: Math.round(base * 0.9), IsPromoItem: false });
    const rotItems = [
      ...rotIds.map((id) => rotItem('e7c63390-eda7-46e0-bb7a-a6abdacd2433', id, price(id))),
      rotItem('3f296c07-64c3-494c-923b-fe692a4fa1bd', mockFixtures.owned.cards[slot % mockFixtures.owned.cards.length], 375),
      rotItem('dd3bf334-87f3-40bd-b043-682a57a8dc3a', mockFixtures.owned.buddies[slot % mockFixtures.owned.buddies.length].level, 475),
    ];
    const second = {
      ...bundle,
      ID: uuid(`bundle-rot-${slot}`),
      DataAssetID: rotating[slot % rotating.length],
      Items: rotItems,
      TotalBaseCost: { [VP]: rotItems.reduce((a, x) => a + x.BasePrice, 0) },
      TotalDiscountedCost: { [VP]: rotItems.reduce((a, x) => a + x.DiscountedPrice, 0) },
      TotalDiscountPercent: 0.1,
      DurationRemainingInSeconds: Math.max(1, Math.ceil((bootAt + (slot + 1) * period - Date.now()) / 1000)),
    };
    return {
      FeaturedBundle: { Bundle: bundle, Bundles: [bundle, second], BundleRemainingDurationInSeconds: 9 * 86400 },
      SkinsPanelLayout: {
        SingleItemOffers: daily,
        SingleItemStoreOffers: daily.map((id) => ({
          OfferID: id,
          IsDirectPurchase: true,
          StartDate: new Date(bootAt).toISOString(),
          Cost: { [VP]: price(id) },
          Rewards: [{ ItemTypeID: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433', ItemID: id, Quantity: 1 }],
        })),
        SingleItemOffersRemainingDurationInSeconds: remaining,
      },
      UpgradeCurrencyStore: { UpgradeCurrencyOffers: [] },
      AccessoryStore: { AccessoryStoreOffers: [], AccessoryStoreRemainingDurationInSeconds: 0 },
      BonusStore: {
        BonusStoreOffers: (mockFixtures.shop.night as string[]).map((id, i) => {
          const base = price(id);
          const pct = [32, 18, 41, 25, 12, 36][i];
          return {
            BonusOfferID: uuid('bonus' + id),
            Offer: {
              OfferID: id,
              IsDirectPurchase: true,
              StartDate: new Date(bootAt).toISOString(),
              Cost: { [VP]: base },
              Rewards: [{ ItemTypeID: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433', ItemID: id, Quantity: 1 }],
            },
            DiscountPercent: pct,
            DiscountCosts: { [VP]: Math.round((base * (100 - pct)) / 100) },
            IsSeen: true,
          };
        }),
        BonusStoreRemainingDurationInSeconds: 5 * 86400 + 4 * 3600,
      },
    };
  }

  /** Legacy store/v1/offers shape (v1) or HenrikDev's flattened array (v2), from the fixture price list. */
  function henrikOffers(v: 'v1' | 'v2') {
    // Leave a few skins out so the app's coverage report has something to list.
    const entries = Object.entries(mockFixtures.prices as Record<string, number>).filter((_, i) => i % 97 !== 5);
    if (v === 'v2') return { status: 200, data: entries.map(([level, cost]) => ({ offer_id: level, cost, name: '', icon: null, type: 'skin_level', skin_id: null, content_tier: null })) };
    return {
      status: 200,
      data: {
        Offers: entries.map(([level, cost]) => ({
          OfferID: level,
          IsDirectPurchase: true,
          StartDate: '2020-06-02T00:00:00Z',
          Cost: { [VP]: cost },
          Rewards: [{ ItemTypeID: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433', ItemID: level, Quantity: 1 }],
        })),
        UpgradeCurrencyOffers: [],
      },
    };
  }

  const json = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  const notFound = (res: http.ServerResponse, msg = 'resource not found') => json(res, 404, { httpStatus: 404, errorCode: 'RESOURCE_NOT_FOUND', message: msg });

  const readBody = (req: http.IncomingMessage) =>
    new Promise<any>((resolve) => {
      let d = '';
      req.on('data', (c) => (d += c));
      req.on('end', () => {
        try {
          resolve(d ? JSON.parse(d) : null);
        } catch {
          resolve(null);
        }
      });
    });

  const extra = createExtra({
    phase: () => phase,
    queueSince: () => (phase === 'queue' ? phaseStart : null),
    goto: (p) => enterPhase(p as MockPhase),
    emitParty: () => evt('ares-parties', `parties/v1/parties/${PARTY_ID}`),
    partyId: PARTY_ID,
    stress,
    json,
    notFound,
    readBody,
    ENTITLEMENT,
    nextSignin: () => nextSignin,
    career: careerOf,
    bootAt,
    squad,
  });

  const server = http.createServer(async (req, res) => {
    tickAuto();
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;
    const method = req.method ?? 'GET';
    if (requests.length < 20_000) requests.push(`${method} ${p}${url.search}`);

    if (p.startsWith('/__mock/')) {
      if (p === '/__mock/signin') {
        const as = url.searchParams.get('as');
        if (as === 'me' || as === 'alt') nextSignin = as;
        return json(res, 200, { next: nextSignin });
      }
      if (p === '/__mock/latency') {
        latencyMs = Math.max(0, Number(url.searchParams.get('ms') ?? 0) || 0);
        return json(res, 200, { latencyMs });
      }
      if (p === '/__mock/fault') {
        if (url.searchParams.get('clear')) faults = [];
        const match = url.searchParams.get('match');
        if (match) {
          let body: unknown;
          try {
            body = url.searchParams.has('body') ? JSON.parse(url.searchParams.get('body')!) : undefined;
          } catch {
            body = undefined;
          }
          faults.push({ match, status: Number(url.searchParams.get('status') ?? 500), kind: (url.searchParams.get('kind') as Fault['kind']) ?? 'json', times: Number(url.searchParams.get('times') ?? 1), delayMs: Number(url.searchParams.get('delayMs') ?? 0), body });
        }
        return json(res, 200, { faults });
      }
      if (p === '/__mock/requests') {
        const since = Number(url.searchParams.get('since') ?? 0);
        return json(res, 200, { count: requests.length, nonself, recent: requests.slice(Math.max(since, requests.length - 400)) });
      }
      if (p === '/__mock/phase') {
        const set = url.searchParams.get('set') as MockPhase | 'auto' | null;
        if (set === 'auto') auto = true;
        else if (set) {
          auto = false;
          enterPhase(set, Number(url.searchParams.get('elapsed') ?? 0) * 1000);
        }
      }
      return json(res, 200, { phase, auto, match: scenario?.id ?? null });
    }

    const riotPath = p.startsWith('/pd/') || p.startsWith('/glz/') || p.startsWith('/shared/') || p.startsWith('/__auth/');
    if (riotPath && latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
    const fault = riotPath ? faults.find((f) => f.times > 0 && `${method} ${p}`.includes(f.match)) : undefined;
    if (fault) {
      fault.times--;
      if (fault.delayMs) await new Promise((r) => setTimeout(r, fault.delayMs));
      if (fault.kind === 'reset') return void req.socket.destroy();
      if (fault.kind === 'hang') return; // never answers: the client's timeout has to end it
      if (fault.kind === 'empty') return void (res.writeHead(fault.status, { 'Content-Type': 'application/json' }), res.end());
      if (fault.kind === 'malformed') return void (res.writeHead(fault.status, { 'Content-Type': 'application/json' }), res.end('{"Balances": {'));
      return json(res, fault.status, fault.body ?? { httpStatus: fault.status, errorCode: fault.status === 429 ? 'RATE_LIMITED' : 'MOCK_FAULT', message: 'injected by /__mock/fault' }, fault.status === 429 ? { 'Retry-After': '2' } : {});
    }

    // Local Riot Client API (Basic riot:password)
    if (p === '/entitlements/v1/token' || p === '/product-session/v1/external-sessions') {
      const expected = 'Basic ' + Buffer.from(`riot:${PASSWORD}`).toString('base64');
      if (req.headers.authorization !== expected) return json(res, 401, { errorCode: 'UNAUTHORIZED' });
      if (phase === 'offline') return json(res, 503, {});
      if (p === '/entitlements/v1/token') {
        return json(res, 200, { accessToken: ACCESS, entitlements: [], issuer: 'https://entitlements.auth.riotgames.com', subject, token: ENTITLEMENT });
      }
      return json(res, 200, {
        host_app: { exitCode: 0, launchConfiguration: { arguments: [], executable: '' }, productId: 'riot_client', version: '111.0.0' },
        ...(phase === 'noval' ? {} : { '7c1a5f2e-mock': {
          exitCode: 0,
          exitReason: null,
          isInternal: false,
          launchConfiguration: {
            arguments: [
              '-ares-deployment=eu',
              '-config-endpoint=https://shared.eu.a.pvp.net',
              '-remoting-auth-token=mock-remoting-secret',
              `-remoting-app-port=${port}`,
              `-subject=${ME}`,
              '-locale=en_US',
            ],
            executable: 'C:/Riot Games/VALORANT/live/ShooterGame/Binaries/Win64/VALORANT-Win64-Shipping.exe',
            locale: 'en_US',
            voiceLocale: null,
            workingDirectory: 'C:/Riot Games/VALORANT/live',
          },
          patchlineFullName: 'VALORANT',
          patchlineId: 'live',
          phase: 'Gameplay',
          productId: 'valorant',
          version: VERSION,
        } }),
      });
    }

    // Remote glz/pd: require the full header set
    if (p.startsWith('/riotclient/') || p.startsWith('/chat/')) {
      const expected = 'Basic ' + Buffer.from(`riot:${PASSWORD}`).toString('base64');
      if (req.headers.authorization !== expected) return json(res, 401, { errorCode: 'UNAUTHORIZED' });
      if (phase === 'offline') return json(res, 503, {});
    }
    if (p.startsWith('/glz/') || p.startsWith('/pd/') || p.startsWith('/shared/')) {
      const h = req.headers;
      const bound = signinAccountOf(h.authorization);
      if (h.authorization !== `Bearer ${ACCESS}` && h.authorization !== `Bearer ${SIGNIN_ACCESS}` && !bound) return json(res, 401, { httpStatus: 401, errorCode: 'BAD_CLAIMS', message: 'bearer' });
      // Riot refuses another player's self-only data (store, wallet, entitlements, loadout, contracts, XP, mastery).
      const self = /^\/pd\/(?:store\/v[123]\/(?:storefront|wallet|entitlements)|personalization\/v[23]\/players|contracts\/v1\/contracts|daily-ticket\/v1|account-xp\/v1\/players)\/([0-9a-f-]{36})/.exec(p);
      if (bound && self && self[1] !== bound.puuid) return nonself.push(`${method} ${p}`), json(res, 403, { httpStatus: 403, errorCode: 'NONSELF_OPERATION', message: 'Attempted to perform an operation on behalf of another player' });
      if (h['x-riot-entitlements-jwt'] !== ENTITLEMENT || !h['x-riot-clientversion'] || !h['x-riot-clientplatform']) {
        return json(res, 400, { httpStatus: 400, errorCode: 'BAD_PARAMETER', message: 'missing riot headers' });
      }
    }

    // ---- HenrikDev (unofficial third-party API), mounted at /henrik ----
    if (/^\/henrik\/valorant\/v[12]\/store-offers$/.test(p)) {
      const auth = req.headers.authorization ?? url.searchParams.get('api_key');
      if (auth !== MOCK_HENRIK_KEY) return json(res, 401, { errors: [{ code: 0, message: 'Unauthorized', status: 401, details: null }] });
      if (henrik === 'removed') return json(res, 404, { errors: [{ code: 0, message: 'RiotImplementationRemoved', status: 404, details: 'Removed by Riot' }] });
      return json(res, 200, henrikOffers(p.includes('/v2/') ? 'v2' : 'v1'));
    }

    // HenrikDev content (Riot's content list): names only, including MOCK_NEWBUNDLE's unreleased skins, shaped like
    // the real response (skins + skinLevels linked by assetName, captured 2026-12-03).
    if (p === '/henrik/valorant/v1/content') {
      const auth = req.headers.authorization ?? url.searchParams.get('api_key');
      if (auth !== MOCK_HENRIK_KEY) return json(res, 401, { errors: [{ code: 0, message: 'Unauthorized', status: 401, details: null }] });
      const guns = [['Melee', 'Kunai'], ['BattleRifle', 'Warden'], ['Luger', 'Ghost'], ['Burst', 'Bulldog'], ['DS_Gun', 'Outlaw']];
      return json(res, 200, {
        status: 200,
        data: {
          skins: guns.map(([code, gun], n) => ({ id: uuid(`unreleased-parent-${n}`), name: `Prime ${gun}`, assetName: `Default__${code}_HypeBeast3_PrimaryAsset_C`, assetPath: null, localizedNames: null })),
          skinLevels: guns.flatMap(([code, gun], n) => [
            { id: uuid(`unreleased-skin-${n}`), name: `Prime ${gun}`, assetName: `Default__${code}_HypeBeast3_Lv1_PrimaryAsset_C`, assetPath: null, localizedNames: null },
            { id: uuid(`unreleased-skin-${n}-lv2`), name: `Prime ${gun} Level 2`, assetName: `Default__${code}_HypeBeast3_Lv2_PrimaryAsset_C`, assetPath: null, localizedNames: null },
          ]),
        },
      });
    }

    let m: RegExpExecArray | null;
    if ((m = /^\/glz\/pregame\/v1\/players\/([^/]+)$/.exec(p))) {
      if (phase !== 'pregame' || !scenario || m[1] !== ME) return notFound(res);
      return json(res, 200, { Subject: ME, MatchID: scenario.id, Version: Date.now() });
    }
    if ((m = /^\/glz\/pregame\/v1\/matches\/([^/]+)$/.exec(p))) {
      if (phase !== 'pregame' || !scenario || m[1] !== scenario.id) return notFound(res);
      return json(res, 200, pregameJson(scenario));
    }
    if ((m = /^\/glz\/core-game\/v1\/players\/([^/]+)$/.exec(p))) {
      if (phase !== 'ingame' || !scenario || m[1] !== ME) return notFound(res);
      return json(res, 200, { Subject: ME, MatchID: scenario.id, Version: Date.now() });
    }
    if ((m = /^\/glz\/core-game\/v1\/matches\/([^/]+)$/.exec(p))) {
      if (phase !== 'ingame' || !scenario || m[1] !== scenario.id) return notFound(res);
      return json(res, 200, coreJson(scenario));
    }
    if ((m = /^\/pd\/match-history\/v1\/history\/([^/]+)$/.exec(p))) {
      const start = Number(url.searchParams.get('startIndex') ?? 0);
      const end = Number(url.searchParams.get('endIndex') ?? 20);
      const queue = url.searchParams.get('queue');
      const h = history(m[1]).filter((x: any) => !queue || x.QueueID === queue);
      return json(res, 200, { Subject: m[1], BeginIndex: start, EndIndex: end, Total: h.length, History: h.slice(start, end) });
    }
    if ((m = /^\/pd\/match-details\/v1\/matches\/([^/]+)$/.exec(p))) {
      detailsHits++;
      if (detailsHits % 17 === 0) return json(res, 429, { httpStatus: 429, errorCode: 'RATE_LIMITED' }, { 'Retry-After': '1' });
      const d = details(m[1]);
      return d ? json(res, 200, d) : notFound(res, 'match not found');
    }
    if (p === '/pd/name-service/v2/players' && method === 'PUT') {
      const ids: unknown = await readBody(req);
      const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
      return json(
        res,
        200,
        list.map((s) => ({ DisplayName: '', Subject: s, ...(s === ME ? { GameName: 'Vibe', TagLine: '0001' } : stress === 'long-names' ? longNameFor(s) : nameFor(s)) })),
      );
    }
    if (/^\/pd\/store\/v2\/storefront\/[^/]+$/.test(p)) return notFound(res, 'v2 retired (mock)');
    if ((m = /^\/pd\/store\/v3\/storefront\/([^/]+)$/.exec(p)) && method === 'POST') return json(res, 200, storefront(m[1]));
    if ((m = /^\/pd\/store\/v1\/wallet\/([^/]+)$/.exec(p))) return json(res, 200, { Balances: m[1] === ALT ? { [VP]: 1111, [RAD]: 7, [KC]: 0 } : { [VP]: 4350, [RAD]: 120, [KC]: 2800 } });

    if (await extra(req, res, p, method, url)) return;
    return notFound(res, `mock: no route ${method} ${p}`);
  });

  events = attachEvents(server, PASSWORD);
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', () => resolve()));
  port = (server.address() as any).port;
  writeLock();
  // Fake Valorant settings: exclusive Fullscreen (0), so the overlay warning can be seen in mock mode.
  const valorantConfigDir = path.join(lockDir, 'VALORANT-Config');
  const acct = path.join(valorantConfigDir, `${ME}-eu`, 'WindowsClient');
  fs.mkdirSync(acct, { recursive: true });
  fs.writeFileSync(path.join(acct, 'GameUserSettings.ini'), '[/Script/ShooterGame.ShooterGameUserSettings]\r\nLastConfirmedFullscreenMode=0\r\nPreferredFullscreenMode=0\r\nFullscreenMode=0\r\n');
  say(`listening on 127.0.0.1:${port}, lockfile ${lockfilePath}`);

  return {
    port,
    base: `http://127.0.0.1:${port}`,
    lockfilePath,
    setSubject(p: string) {
      subject = p;
    },
    setPhase(p, elapsedMs = 0) {
      if (p === 'auto') {
        auto = true;
        return;
      }
      auto = false;
      enterPhase(p, elapsedMs);
    },
    phase: () => phase,
    events: events!,
    requests,
    valorantConfigDir,
    close: () =>
      new Promise<void>((resolve) => {
        removeLock();
        events?.close();
        server.close(() => resolve());
      }),
  };
}
