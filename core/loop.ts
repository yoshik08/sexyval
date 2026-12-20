import { pregameOpponents } from '../shared/pregameRoster';
import type { AgentInfo, AppState, CoreGameView, Last5State, MmrState, Phase, PlayerRow, PregameView, QueueView } from '../shared/types';
import { modeName, queueName, queueTag } from '../shared/queues';
import { nextDelay, phaseFrom, phaseLabel, WAIT_MS } from '../shared/phase';
import { groupParties, parsePartyCore, partyOfPresence } from '../shared/party';
import { decodePresence, presenceFields } from './services/hub';
import { presenceLoading } from '../shared/rosterOverlay';
import { getStartSide, isStartSideVerified } from '../shared/side';
import { HttpError } from './io';
import { RiotSession, WaitingError } from './riot/session';
import type { RiotApi } from './riot/api';
import type { AssetService } from './services/assets';
import type { HistoryService, NameService } from './services/history';
import type { ShopService } from './services/shop';
import { log } from './io';

export interface LoopDeps {
  session: RiotSession;
  api: RiotApi;
  assets: AssetService;
  history: HistoryService;
  names: NameService;
  shop: ShopService;
  emit: (s: AppState) => void;
  toast: (level: 'info' | 'warn' | 'error', msg: string) => void;
  mock: boolean;
  pollMs: () => number;
  /** Current + peak rank per player, hidden-name players included (CLAUDE.md rule 1). */
  mmr: { ensure(puuid: string, force?: boolean): void; get(puuid: string): MmrState | undefined };
  /** Riot Client WebSocket state, shown in the connection info. */
  eventsState?: () => 'connected' | 'connecting' | 'off';
  /** Tokens available for a (new) account: owned items, etc. */
  onAccount?: (puuid: string) => void;
  onNoTokens?: () => void;
}

/** Coalesces bursts of WebSocket events into one tick. */
const NUDGE_MS = 120;
const PRESENCE_MS = 5000;

interface PlayerInput {
  puuid: string;
  teamId: string;
  characterId?: string;
  selectionState?: string;
  tier?: unknown;
  incognito: boolean;
  level?: number;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

const rosterId = (p: any) => ({ puuid: str(p?.Subject), incognito: p?.PlayerIdentity?.Incognito === true });

/** Your party's members while you queue (party JSON `Members[].Subject`). */
function partyMembers(party: any): { puuid: string; incognito: boolean }[] {
  const list: any[] = Array.isArray(party?.Members) ? party.Members : [];
  return list.map((m) => ({ puuid: str(m?.Subject), incognito: m?.PlayerIdentity?.Incognito === true })).filter((m) => m.puuid);
}

/** Most-played agents in the loaded matches, most games first (ties: most recent first). */
export function mainsOf(last5: Last5State): { agent: AgentInfo; games: number }[] | undefined {
  const by = new Map<string, { agent: AgentInfo; games: number }>();
  for (const m of last5.matches) {
    if (!m.agent?.id) continue;
    const e = by.get(m.agent.id);
    if (e) e.games++;
    else by.set(m.agent.id, { agent: m.agent, games: 1 });
  }
  return by.size ? [...by.values()].sort((a, b) => b.games - a.games).slice(0, 3) : undefined;
}

function finite(v: unknown): number | undefined {
  const n = Number(v);
  return v != null && Number.isFinite(n) ? n : undefined;
}

export class GameLoop {
  state: AppState;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private rawPregame: { json: any; at: number } | null = null;
  private rawCore: any = null;
  private rawParty: any = null;
  /** CurrentPartyID, re-fetched only when the party call answers 404. */
  private partyId: string | null = null;
  private lastMapId = '';
  /** puuid -> partyId from local chat presences, refreshed at most every PRESENCE_MS in a match. */
  private presenceParty = new Map<string, string>();
  private presenceAt = 0;
  /** Your own presence in the current match: loading screen (unverified field) and rounds played so far. */
  private mePresence: { loading?: boolean; rounds: number } = { rounds: 0 };
  private emitNow = false;
  private again = false;
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  private backoff = 0;
  private backoffUntil = 0;
  private lastPuuid: string | null = null;
  private running = false;
  private ticking = false;

  constructor(private readonly d: LoopDeps) {
    this.state = {
      conn: { status: 'connecting', message: 'Starting…', mock: d.mock },
      phase: 'idle',
      assetsReady: d.assets.ready,
      updatedAt: Date.now(),
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }

  /** Run one tick now and wait for it (after any tick already running), for buttons that report a result. */
  async tickNow(): Promise<void> {
    for (let i = 0; this.ticking && i < 200; i++) await new Promise((r) => setTimeout(r, 50));
    if (this.timer) clearTimeout(this.timer);
    await this.tick();
  }

  /** Force an immediate tick (mock controls, screenshots, account changes). */
  pollNow(): void {
    if (this.ticking) this.again = true;
    else this.schedule(0);
  }

  /**
   * Tick soon because the Riot Client reported a party/pregame/core-game event. Bursts collapse into
   * one tick, and an active 429/5xx backoff is respected (the event is dropped; polling resumes after it).
   */
  nudge(uri = ''): void {
    if (Date.now() < this.backoffUntil) return;
    const matchEvent = /ares-(pregame|core-game)/.exec(uri);
    if (matchEvent) this.phaseHint = matchEvent[1] === 'core-game' ? 'ingame' : 'pregame';
    if (this.nudgeTimer) {
      if (!matchEvent) return;
      clearTimeout(this.nudgeTimer);
    }
    this.nudgeTimer = setTimeout(() => {
      this.nudgeTimer = null;
      if (Date.now() < this.backoffUntil) return;
      this.pollNow();
    }, matchEvent ? 0 : NUDGE_MS);
  }

  private schedule(ms: number): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), ms);
  }

  /** Rebuild and push right away (phase changed, or the map just became known). */
  private flushEmit(): void {
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
    this.rebuild();
    this.d.emit(this.state);
  }

  /** Rebuild views from the last raw JSON and push to renderer (debounced). */
  requestEmit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.rebuild();
      this.d.emit(this.state);
    }, 80);
  }

  /** One poll. Public for tests; normally driven by schedule(). */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    let next = this.d.pollMs();
    try {
      await this.d.session.ensure();
      const me = this.d.session.puuid!;
      this.onConnected(me);
      // Only the Live view needs the game process; everything else works from tokens alone.
      let phase: Phase = 'idle';
      if (this.d.session.valorantRunning) {
        phase = await this.pollPhase(me);
      } else {
        this.rawPregame = null;
        this.rawCore = null;
        this.rawParty = null;
        this.partyId = null;
      }
      this.setPhase(phase);
      this.backoff = 0;
      this.backoffUntil = 0;
      next = nextDelay({ phase, pollMs: this.d.pollMs(), valorantRunning: this.d.session.valorantRunning, backoffMs: 0 });
      this.state.conn = {
        ...this.connBase(),
        status: 'connected',
        message: phaseLabel(phase, this.d.session.valorantRunning),
        lastPollAt: Date.now(),
      };
    } catch (e) {
      if (e instanceof WaitingError) {
        if (this.state.conn.status === 'connected') this.d.toast('warn', `Disconnected: ${e.message}`);
        this.onDisconnected();
        this.state.conn = { ...this.connBase(), status: 'waiting', message: e.message };
        this.d.onNoTokens?.();
        next = WAIT_MS;
      } else {
        const status = e instanceof HttpError ? e.status : 0;
        const transient = status === 429 || status >= 500 || status === 0;
        this.backoff = transient ? Math.min(60_000, Math.max(10_000, this.backoff * 2)) : 15_000;
        this.backoffUntil = Date.now() + this.backoff;
        const msg = e instanceof HttpError ? `Riot API ${e.status} on ${e.path}` : `Error: ${(e as Error).message}`;
        log.error('loop tick failed', msg);
        this.d.toast(status === 429 ? 'warn' : 'error', `${msg}, retrying in ${Math.round(this.backoff / 1000)}s`);
        this.state.conn = { ...this.connBase(), status: 'error', message: msg, backoffMs: this.backoff };
        // Backoff wins over every cadence, including the 1 s queue/agent-select one.
        next = nextDelay({ phase: this.state.phase, pollMs: this.d.pollMs(), valorantRunning: true, backoffMs: this.backoff });
      }
    } finally {
      this.ticking = false;
    }
    this.state.assetsReady = this.d.assets.ready;
    if (this.emitNow) {
      this.emitNow = false;
      this.flushEmit();
    } else this.requestEmit();
    // A forced poll arrived mid-tick: run again now, unless we are backing off.
    if (this.again && Date.now() >= this.backoffUntil) next = 0;
    this.again = false;
    this.schedule(next);
  }

  private connBase() {
    const s = this.d.session;
    return {
      mock: this.d.mock,
      riotClient: s.riotClient,
      valorant: s.valorantRunning,
      tokenSource: s.tokenSource,
      account: s.accountLabel ?? undefined,
      regionSource: s.regionSource ?? undefined,
      region: s.region ?? undefined,
      shard: s.shard ?? undefined,
      version: s.version ?? undefined,
      versionSource: s.versionSource ?? undefined,
      puuid: s.puuid ?? undefined,
      events: this.d.eventsState?.(),
    };
  }

  private onConnected(me: string): void {
    if (this.lastPuuid === me) return;
    const switched = !!this.lastPuuid;
    this.lastPuuid = me;
    log.info(`Connected (${this.d.session.tokenSource})${switched ? ', account switched' : ''}`);
    this.d.toast('info', this.d.session.tokenSource === 'signin' ? `Signed in as ${this.d.session.accountLabel ?? 'account'}` : switched ? 'Switched Riot account: reloading your store, collection and profile' : 'Connected to the Riot Client');
    this.d.onAccount?.(me);
    this.d.shop.start(me);
    this.d.names.request([me]);
    this.d.history.ensure(me);
  }

  private onDisconnected(): void {
    this.lastPuuid = null;
    this.rawPregame = null;
    this.rawCore = null;
    this.rawParty = null;
    this.partyId = null;
    this.state.phase = 'idle';
    this.d.shop.stop();
  }

  private phaseHint?: 'ingame' | 'pregame';

  private async pollPhase(me: string): Promise<Phase> {
    let pregameMatch: any = null;
    let coreMatch: any = null;
    let party: any = null;
    // A socket event only changes probe order. Always verify membership
    // and fall back when a delayed event points at an expired match.
    const coreFirst = (this.phaseHint ?? this.state.phase) === 'ingame';
    this.phaseHint = undefined;
    for (const core of [coreFirst, !coreFirst]) {
      const player = core ? await this.d.api.coreGamePlayer(me) : await this.d.api.pregamePlayer(me);
      const id = player.status === 200 ? str(player.json?.MatchID) : '';
      if (!id) continue;
      const match = core ? await this.d.api.coreGameMatch(id) : await this.d.api.pregameMatch(id);
      if (match.status !== 200 || !match.json) continue;
      if (core) coreMatch = match.json;
      else pregameMatch = match.json;
      break;
    }
    if (!pregameMatch && !coreMatch) party = await this.fetchParty();
    const phase = phaseFrom({ pregameMatch, coreMatch, party });
    // In queue the only roster known is your own party: warm their ranks and history so those rows are
    // ready the moment Match Found turns into agent select.
    if (phase === 'queue') {
      const members = partyMembers(party);
      // On immediate requeue setPhase invalidates our pre-match caches first.
      this.lookup(this.state.phase === 'ingame' ? members.filter(p => p.puuid !== me) : members);
    }

    this.rawPregame = pregameMatch ? { json: pregameMatch, at: Date.now() } : null;
    this.rawCore = coreMatch;
    this.rawParty = party;
    if (pregameMatch) {
      // The map is the first thing people look for: push it the moment it appears, no debounce.
      const mapId = str(pregameMatch.MapID);
      if (mapId && !this.lastMapId) this.emitNow = true;
      this.lastMapId = mapId;
      this.afterPregame(me, pregameMatch);
    } else {
      this.lastMapId = '';
    }
    if (coreMatch) this.afterCore(coreMatch);
    if (pregameMatch || coreMatch) await this.pollPresences();
    else {
      this.presenceParty.clear();
      this.mePresence = { rounds: 0 };
    }
    if ((phase === 'idle' || phase === 'queue') && this.state.phase !== 'ingame') this.d.history.ensure(me);
    return phase;
  }

  /** Party ids from the Riot Client chat presences (friends and you). Failures keep the last map. */
  private async pollPresences(): Promise<void> {
    if (Date.now() - this.presenceAt < PRESENCE_MS) return;
    this.presenceAt = Date.now();
    try {
      const r = await this.d.api.local('GET', '/chat/v4/presences', undefined, 'presences');
      const list: any[] = Array.isArray(r.json?.presences) ? r.json.presences : [];
      const next = new Map<string, string>();
      const me = this.d.session.puuid;
      for (const p of list) {
        if (p?.product !== 'valorant' || typeof p?.puuid !== 'string') continue;
        const dec = decodePresence(p.private);
        const id = partyOfPresence(dec);
        if (id) next.set(p.puuid, id);
        if (p.puuid === me && dec) {
          const f = presenceFields(dec);
          this.mePresence = { loading: presenceLoading(dec), rounds: (f.ally ?? 0) + (f.enemy ?? 0) };
        }
      }
      this.presenceParty = next;
    } catch (e) {
      log.debug('presences failed', (e as Error).message);
    }
  }

  /** Brackets only: hidden players get one too, but nothing is looked up for them. */
  private withParties(rows: PlayerRow[]): PlayerRow[] {
    const g = groupParties(rows, (p) => this.presenceParty.get(p));
    return rows.map((r) => (g.has(r.puuid) ? { ...r, partyGroup: g.get(r.puuid) } : r));
  }

  /** Party JSON, or null when there is none. CurrentPartyID is cached and re-fetched only after a 404. */
  private async fetchParty(): Promise<any | null> {
    const lookupId = async () => {
      const pp = await this.d.api.partyPlayer();
      this.partyId = pp.status === 200 ? str(pp.json?.CurrentPartyID) || null : null;
      return this.partyId;
    };
    let id = this.partyId ?? (await lookupId());
    if (!id) return null;
    let p = await this.d.api.party(id);
    if (p.status === 404) {
      // Party changed (joined someone, left, game restarted): ask once for the new id.
      id = await lookupId();
      if (!id) return null;
      p = await this.d.api.party(id);
    }
    return p.status === 200 && p.json ? p.json : null;
  }

  private setPhase(phase: Phase): void {
    const prev = this.state.phase;
    if (prev === phase) return;
    log.info(`phase ${prev} -> ${phase}`);
    this.state.phase = phase;
    this.emitNow = true;
    // The last match's score must not hide the next loading screen: read your presence again on the next tick.
    this.mePresence = { rounds: 0 };
    this.presenceAt = 0;
    if ((phase === 'idle' || phase === 'queue') && prev === 'ingame') {
      const me = this.d.session.puuid;
      if (me) {
        // Your match just ended: rank, RR and history changed, so shared reads for you start fresh.
        this.d.api.forget?.(me);
        this.d.mmr.ensure(me, true);
        this.d.history.invalidate(me);
        this.d.history.ensure(me);
      }
    }
  }

  // --- lookups ---

  private allyTeam(json: any, me: string): any {
    const direct = json?.AllyTeam;
    const teams: any[] = Array.isArray(json?.Teams) ? json.Teams : [];
    const mine = teams.find((t) => Array.isArray(t?.Players) && t.Players.some((p: any) => p?.Subject === me))
      ?? teams.find((t) => direct?.TeamID && t?.TeamID === direct.TeamID);
    if (!direct && !mine) return null;
    const sameSide = !mine?.TeamID || !direct?.TeamID || mine.TeamID === direct.TeamID;
    const players = new Map<string, any>();
    for (const team of [sameSide ? direct : null, mine]) {
      if (!Array.isArray(team?.Players)) continue;
      for (const p of team.Players) {
        if (typeof p?.Subject !== 'string' || !p.Subject.trim()) continue;
        const prev = players.get(p.Subject);
        players.set(p.Subject, prev ? {
          ...p, ...prev,
          CompetitiveTier: prev.CompetitiveTier > 2 ? prev.CompetitiveTier : p.CompetitiveTier,
          PlayerIdentity: { ...p.PlayerIdentity, ...prev.PlayerIdentity },
        } : p);
      }
    }
    return { ...mine, ...direct, TeamID: mine?.TeamID || direct?.TeamID, Players: [...players.values()] };
  }

  /**
   * Starts every lookup for a roster as soon as its player ids are known, and again each tick so players
   * whose ids arrive later are filled in (every service dedupes and caches). Ranks go first: the pd
   * limiter runs rank reads ahead of history lists and match details.
   */
  private lookup(players: { puuid: string; incognito: boolean }[]): void {
    const ids = players.filter((p) => p.puuid);
    for (const p of ids) this.d.mmr.ensure(p.puuid);
    this.d.names.request(ids.map((p) => p.puuid));
    for (const p of ids) this.d.history.ensure(p.puuid);
  }

  private afterPregame(me: string, json: any): void {
    const ally = this.allyTeam(json, me);
    const players: any[] = [...(Array.isArray(ally?.Players) ? ally.Players : []), ...pregameOpponents(json, ally, me).players];
    this.lookup(players.map(rosterId));
  }

  private afterCore(json: any): void {
    const players: any[] = Array.isArray(json?.Players) ? json.Players : [];
    this.lookup(players.map(rosterId));
  }

  // --- view building (pure-ish, from raw JSON; safe with nulls) ---

  private row(me: string, p: PlayerInput): PlayerRow {
    const isMe = p.puuid === me;
    const n = this.d.names.get(p.puuid);
    const last5 = this.d.history.get(p.puuid);
    return {
      puuid: p.puuid,
      name: n?.name,
      tag: n?.tag,
      nameUnavailable: !n && this.d.names.unavailable?.(p.puuid),
      incognito: p.incognito,
      isMe,
      teamId: p.teamId,
      agent: this.d.assets.agent(p.characterId),
      selectionState: p.selectionState,
      rank: this.d.assets.rank(p.tier),
      accountLevel: p.level,
      last5,
      svScore: this.d.history.score(p.puuid),
      mmr: this.d.mmr.get(p.puuid) ?? { status: 'loading' },
      mains: mainsOf(last5),
    };
  }

  private rebuild(): void {
    const me = this.d.session.puuid ?? '';
    this.state.updatedAt = Date.now();
    this.state.pregame = this.state.phase === 'pregame' && this.rawPregame ? this.buildPregame(me, this.rawPregame.json, this.rawPregame.at) : undefined;
    this.state.coregame = this.state.phase === 'ingame' && this.rawCore ? this.buildCore(me, this.rawCore) : undefined;
    this.state.queue = this.state.phase === 'queue' && this.rawParty ? this.buildQueue(this.rawParty) : undefined;
    this.state.me = me ? this.row(me, { puuid: me, teamId: '', incognito: false }) : undefined;
  }

  private buildQueue(json: any): QueueView {
    const core = parsePartyCore(json);
    return { queueId: core.queueId ?? '', queueTag: queueTag(core.queueId ?? ''), queueName: queueName(core.queueId) || 'Custom', enteredAt: core.queueEntryAt, rrPenalty: core.rrPenalty };
  }

  /** Only unresolved identities are unavailable for encounters and squad lookups. */
  isHidden(puuid: string): boolean {
    const me = this.d.session.puuid;
    if (!puuid || puuid === me || this.d.names.get(puuid)?.name) return false;
    const ally = this.allyTeam(this.rawPregame?.json, me ?? '');
    const pre = ally?.Players;
    const enemies = pregameOpponents(this.rawPregame?.json, ally, me ?? '').players;
    const lists: any[][] = [Array.isArray(pre) ? pre : [], enemies, Array.isArray(this.rawCore?.Players) ? this.rawCore.Players : []];
    return lists.some((l) => l.some((p) => p?.Subject === puuid && p?.PlayerIdentity?.Incognito === true));
  }

  /** Your current party's RR penalty (SkillDisparityRRPenalty, 0–1) while Valorant runs and you're not in a match. */
  partyPenalty(): number | undefined {
    return this.rawParty ? parsePartyCore(this.rawParty).rrPenalty : undefined;
  }

  /** Rebuilds and returns the current state (tests). */
  snapshot(): AppState {
    this.rebuild();
    return this.state;
  }

  private buildPregame(me: string, json: any, at: number): PregameView {
    const ally = this.allyTeam(json, me);
    const teamId = str(ally?.TeamID);
    const players: any[] = Array.isArray(ally?.Players) ? ally.Players : [];
    const ns = finite(json?.PhaseTimeRemainingNS);
    const { players: enemyList, teamId: enemyTeamId } = pregameOpponents(json, ally, me);
    const mode = str(json?.Mode);
    return {
      matchId: str(json?.ID),
      map: this.d.assets.map(str(json?.MapID)),
      mode,
      modeName: modeName(mode),
      queueId: str(json?.QueueID),
      queueTag: queueTag(json?.QueueID),
      phaseEndsAt: ns != null ? at + ns / 1e6 : undefined,
      allyTeamId: teamId,
      allies: this.withParties(players.map((p) =>
        this.row(me, {
          puuid: str(p?.Subject),
          teamId,
          characterId: p?.CharacterID || undefined,
          selectionState: str(p?.CharacterSelectionState),
          tier: p?.CompetitiveTier,
          incognito: p?.PlayerIdentity?.Incognito === true,
          level: finite(p?.PlayerIdentity?.AccountLevel),
        }),
      )),
      enemies: enemyList.length
        ? this.withParties(enemyList.map((p) =>
            this.row(me, {
              puuid: str(p?.Subject),
              teamId: enemyTeamId,
              characterId: p?.CharacterID || undefined,
              selectionState: str(p?.CharacterSelectionState),
              tier: p?.CompetitiveTier,
              incognito: p?.PlayerIdentity?.Incognito === true,
              level: finite(p?.PlayerIdentity?.AccountLevel),
            }),
          ))
        : undefined,
      enemySize: Math.max(enemyList.length, finite(json?.EnemyTeamSize) ?? (enemyList.length || 5)),
      enemyLocked: finite(json?.EnemyTeamLockCount) ?? 0,
      side: { side: getStartSide(teamId, str(json?.QueueID), mode), verified: isStartSideVerified(str(json?.QueueID)) },
    };
  }

  private buildCore(me: string, json: any): CoreGameView {
    const players: any[] = Array.isArray(json?.Players) ? json.Players : [];
    const myTeamId = str(players.find((p) => p?.Subject === me)?.TeamID);
    const rows = this.withParties(players.map((p) =>
      this.row(me, {
        puuid: str(p?.Subject),
        teamId: str(p?.TeamID),
        characterId: p?.CharacterID || undefined,
        tier: p?.SeasonalBadgeInfo?.Rank,
        incognito: p?.PlayerIdentity?.Incognito === true,
        level: finite(p?.PlayerIdentity?.AccountLevel),
      }),
    ));
    const mode = str(json?.ModeID);
    return {
      matchId: str(json?.MatchID),
      map: this.d.assets.map(str(json?.MapID)),
      mode,
      modeName: modeName(mode),
      queueId: str(json?.MatchmakingData?.QueueID ?? json?.QueueID),
      queueTag: queueTag(json?.MatchmakingData?.QueueID ?? json?.QueueID),
      myTeamId,
      // Deathmatch is free for all: everyone shares one team id, so there are no sides to split.
      ffa: /deathmatch/i.test(mode) || (rows.length > 10 && new Set(rows.map((r) => r.teamId)).size === 1),
      myTeam: rows.filter((r) => r.teamId === myTeamId),
      enemyTeam: rows.filter((r) => r.teamId !== myTeamId),
      loading: this.mePresence.loading,
      roundsPlayed: this.mePresence.rounds,
    };
  }
}
