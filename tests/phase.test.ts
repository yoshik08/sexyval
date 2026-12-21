import { selectRank } from '../shared/pregameRoster';
import { describe, expect, it, vi } from 'vitest';
import { FAST_MS, nextDelay, phaseEventUri, phaseFrom, phaseLabel, WAIT_MS } from '../shared/phase';
import { parsePartyCore, parseQueueEntryTime } from '../shared/party';
import { GameLoop } from '../main/loop';
import { mainsOf } from '../core/loop';
import { HttpError } from '../main/riot/http';

const party = (State: string, extra: Record<string, unknown> = {}) => ({ ID: 'P1', State, MatchmakingData: { QueueID: 'competitive' }, QueueEntryTime: '2026-11-05T10:00:00Z', ...extra });

describe('phase from responses', () => {
  it('walks idle -> queue -> pregame -> ingame -> idle', () => {
    const steps = [
      { pregameMatch: null, coreMatch: null, party: party('DEFAULT') },
      { pregameMatch: null, coreMatch: null, party: party('MATCHMAKING') },
      { pregameMatch: { ID: 'M1' }, coreMatch: null, party: null },
      { pregameMatch: null, coreMatch: { MatchID: 'M1' }, party: null },
      { pregameMatch: null, coreMatch: null, party: party('DEFAULT') },
    ];
    expect(steps.map(phaseFrom)).toEqual(['idle', 'queue', 'pregame', 'ingame', 'idle']);
  });
  it('match beats party state, and no party at all is idle', () => {
    expect(phaseFrom({ pregameMatch: { ID: 'x' }, coreMatch: null, party: party('MATCHMAKING') })).toBe('pregame');
    expect(phaseFrom({ pregameMatch: null, coreMatch: { MatchID: 'x' }, party: party('MATCHMAKING') })).toBe('ingame');
    expect(phaseFrom({ pregameMatch: null, coreMatch: null, party: null })).toBe('idle');
    expect(phaseFrom({ pregameMatch: null, coreMatch: null, party: { State: 'MATCHMADE_GAME_STARTING' } })).toBe('idle');
  });
  it('labels each phase for the header chip and tray', () => {
    expect(phaseLabel('queue', true)).toBe('In queue');
    expect(phaseLabel('pregame', true)).toBe('Agent select');
    expect(phaseLabel('ingame', false)).toBe('Valorant closed');
  });
});

describe('party parsing (shared by the Party screen and the loop)', () => {
  it('reads state, queue and entry time; treats 0001-01-01 as unset', () => {
    const p = parsePartyCore(party('MATCHMAKING', { EligibleQueues: ['competitive'], Accessibility: 'OPEN', InviteCode: '' }));
    expect(p).toMatchObject({ state: 'MATCHMAKING', matchmaking: true, queueId: 'competitive', accessibility: 'OPEN', inviteCode: undefined, queueEntryAt: Date.parse('2026-11-05T10:00:00Z') });
    expect(parseQueueEntryTime('0001-01-01T00:00:00Z')).toBeUndefined();
    expect(parseQueueEntryTime(undefined)).toBeUndefined();
    expect(parsePartyCore(null)).toMatchObject({ matchmaking: false, eligibleQueues: [], preferredPods: [] });
  });
});

describe('cadence', () => {
  it('queue and agent select tick every second regardless of the poll setting', () => {
    expect(nextDelay({ phase: 'queue', pollMs: 12_000, valorantRunning: true, backoffMs: 0 })).toBe(FAST_MS);
    expect(nextDelay({ phase: 'pregame', pollMs: 30_000, valorantRunning: true, backoffMs: 0 })).toBe(1000);
  });
  it('menus and matches use the poll setting; no Valorant waits at least WAIT_MS', () => {
    expect(nextDelay({ phase: 'ingame', pollMs: 5000, valorantRunning: true, backoffMs: 0 })).toBe(5000);
    expect(nextDelay({ phase: 'idle', pollMs: 8000, valorantRunning: true, backoffMs: 0 })).toBe(8000);
    expect(nextDelay({ phase: 'idle', pollMs: 2000, valorantRunning: false, backoffMs: 0 })).toBe(WAIT_MS);
  });
  it('429/5xx backoff wins over the fast cadence', () => {
    expect(nextDelay({ phase: 'queue', pollMs: 5000, valorantRunning: true, backoffMs: 20_000 })).toBe(20_000);
    expect(nextDelay({ phase: 'pregame', pollMs: 5000, valorantRunning: true, backoffMs: 10_000 })).toBe(10_000);
  });
});

describe('Riot Client WebSocket events', () => {
  it('keeps party / pregame / core-game events and drops the rest', () => {
    const ev = (uri: string) => JSON.stringify([8, 'OnJsonApiEvent', { data: {}, eventType: 'Update', uri }]);
    expect(phaseEventUri(ev('/riot-messaging-service/v1/message/ares-parties/parties/v1/parties/P1'))).toContain('ares-parties');
    expect(phaseEventUri(ev('/riot-messaging-service/v1/message/ares-pregame/pregame/v1/matches/M1'))).toContain('ares-pregame');
    expect(phaseEventUri(ev('/riot-messaging-service/v1/message/ares-core-game/core-game/v1/matches/M1'))).toContain('ares-core-game');
    expect(phaseEventUri(ev('/chat/v4/presences'))).toBeNull();
    expect(phaseEventUri('')).toBeNull();
    expect(phaseEventUri('not json')).toBeNull();
    expect(phaseEventUri(JSON.stringify([5, 'OnJsonApiEvent']))).toBeNull();
  });
});

// ---------------- the loop itself, with fake Riot responses ----------------

const ME = 'me-0000';
const ALLY = 'ally-0001';
const HIDDEN = 'hidden-0002';
const ENEMY_HIDDEN = 'enemy-hidden-0003';
const ok = (json: unknown) => ({ status: 200, json, text: '', headers: { get: () => null }, url: '' });
const nf = () => ({ status: 404, json: null, text: '', headers: { get: () => null }, url: '' });
const ident = (incognito: boolean) => ({ Incognito: incognito, AccountLevel: 77 });

function harness() {
  const r = { pregame: null as any, core: null as any, party: party('DEFAULT') as any, partyStatus: 200, failWith: 0 };
  const api = {
    pregamePlayer: vi.fn(async () => {
      if (r.failWith) throw new HttpError(r.failWith, '/pregame', '');
      return r.pregame ? ok({ MatchID: 'M1' }) : nf();
    }),
    pregameMatch: vi.fn(async () => (r.pregame ? ok(r.pregame) : nf())),
    coreGamePlayer: vi.fn(async () => (r.core ? ok({ MatchID: 'M1' }) : nf())),
    coreGameMatch: vi.fn(async () => (r.core ? ok(r.core) : nf())),
    partyPlayer: vi.fn(async () => ok({ CurrentPartyID: 'P1' })),
    party: vi.fn(async () => (r.partyStatus === 200 ? ok(r.party) : nf())),
  };
  const names = { request: vi.fn(), mask: vi.fn(), get: vi.fn((p: string) => ({ name: `n-${p}`, tag: 't' })) };
  const history = { ensure: vi.fn(), get: vi.fn(() => ({ status: 'done', matches: [] })), score: vi.fn(() => null), invalidate: vi.fn() };
  const mmr = { ensure: vi.fn(), get: vi.fn(() => ({ status: 'done' as const })) };
  const session = { ensure: vi.fn(async () => undefined), puuid: ME, valorantRunning: true, tokenSource: 'riot-client', riotClient: 'up' };
  const loop = new GameLoop({
    session: session as any,
    api: api as any,
    assets: { ready: true, agent: () => undefined, rank: () => undefined, map: () => undefined } as any,
    history: history as any,
    names: names as any,
    shop: { start: vi.fn(), stop: vi.fn() } as any,
    mmr,
    emit: vi.fn(),
    toast: vi.fn(),
    mock: true,
    pollMs: () => 5000,
  });
  return { r, api, names, history, mmr, loop };
}

describe('GameLoop', () => {
  it('uses a core event as a hint, skips unrelated probes and falls back on stale hints', async () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      h.r.core = { MatchID: 'M1', Players: [] };
      h.loop.start();
      h.loop.nudge('/ares-core-game/core-game/v1/players/me');
      await vi.advanceTimersByTimeAsync(10);
      expect(h.loop.state.phase).toBe('ingame');
      expect(h.api.pregamePlayer).not.toHaveBeenCalled();
      h.r.core = null;
      h.r.pregame = { ID: 'M2', AllyTeam: { Players: [] } };
      await h.loop.tick();
      expect(h.loop.state.phase).toBe('pregame');
      expect(h.api.pregamePlayer).toHaveBeenCalledOnce();
    } finally {
      h.loop.stop();
      vi.useRealTimers();
    }
  });

  it('refreshes current rank and history after a direct requeue', async () => {
    const h = harness();
    h.r.core = { MatchID: 'M1', Players: [] };
    await h.loop.tick();
    h.r.core = null;
    h.r.party = party('MATCHMAKING');
    await h.loop.tick();
    expect(h.mmr.ensure).toHaveBeenCalledWith(ME, true);
    expect(h.history.invalidate).toHaveBeenCalledWith(ME);
  });

  it('goes idle -> queue -> pregame -> ingame -> idle and builds the queue view', async () => {
    const h = harness();
    const phases: string[] = [];
    const step = async () => {
      await h.loop.tick();
      phases.push(h.loop.snapshot().phase);
    };
    await step();
    h.r.party = party('MATCHMAKING');
    await step();
    expect(h.loop.snapshot().queue).toMatchObject({ queueId: 'competitive', queueName: 'Competitive', enteredAt: Date.parse('2026-11-05T10:00:00Z') });
    expect(h.loop.state.conn.message).toBe('In queue');
    h.r.pregame = { ID: 'M1', MapID: '/Game/Maps/Ascent/Ascent', AllyTeam: { TeamID: 'Red', Players: [{ Subject: ME, PlayerIdentity: ident(false) }] }, QueueID: 'competitive' };
    await step();
    h.r.pregame = null;
    h.r.core = { MatchID: 'M1', Players: [{ Subject: ME, TeamID: 'Red', PlayerIdentity: ident(false) }] };
    await step();
    h.r.core = null;
    h.r.party = party('DEFAULT');
    await step();
    expect(phases).toEqual(['idle', 'queue', 'pregame', 'ingame', 'idle']);
  });

  it('caches CurrentPartyID and asks again only after the party call 404s', async () => {
    const h = harness();
    await h.loop.tick();
    await h.loop.tick();
    await h.loop.tick();
    expect(h.api.partyPlayer).toHaveBeenCalledTimes(1);
    expect(h.api.party).toHaveBeenCalledTimes(3);
    h.r.partyStatus = 404;
    await h.loop.tick();
    expect(h.api.partyPlayer).toHaveBeenCalledTimes(2);
  });

  it('pushes the map the moment it appears in agent select (no debounce)', async () => {
    const h = harness();
    const emit = (h.loop as any).d.emit as ReturnType<typeof vi.fn>;
    h.r.pregame = { ID: 'M1', MapID: '', AllyTeam: { TeamID: 'Blue', Players: [] }, QueueID: 'competitive' };
    await h.loop.tick(); // phase change -> immediate emit
    const before = emit.mock.calls.length;
    await h.loop.tick(); // nothing new -> debounced only
    expect(emit.mock.calls.length).toBe(before);
    h.r.pregame = { ...h.r.pregame, MapID: '/Game/Maps/Ascent/Ascent' };
    await h.loop.tick();
    expect(emit.mock.calls.length).toBe(before + 1);
  });

  it('keeps the first score on match entry and resets it before polling a different match', async () => {
    const h = harness();
    const presence = (rounds: number, team: string) => ok({ presences: [{
      product: 'valorant', puuid: ME,
      private: Buffer.from(JSON.stringify({ partyOwnerMatchScoreAllyTeam: rounds, partyOwnerMatchCurrentTeam: team })).toString('base64'),
    }] });
    const local = vi.fn().mockResolvedValueOnce(presence(0, '')).mockResolvedValueOnce(presence(4, 'Blue')).mockResolvedValueOnce(ok({ presences: [] }));
    Object.assign(h.api, { local });
    h.r.pregame = { ID: 'M1', AllyTeam: { Players: [] } };
    await h.loop.tick();
    h.r.pregame = null;
    h.r.core = { MatchID: 'M1', Players: [] };
    await h.loop.tick();
    expect(h.loop.snapshot().coregame).toMatchObject({ roundsPlayed: 4, loading: false });
    h.r.core = { MatchID: 'M2', Players: [] };
    await h.loop.tick();
    expect(h.loop.snapshot().coregame).toMatchObject({ roundsPlayed: 0, loading: undefined });
    expect(local).toHaveBeenCalledTimes(3);
  });

  it('replaces a recent Deathmatch label as soon as the current ID arrives', async () => {
    const h = harness();
    let ready = false;
    Object.assign(h.names, {
      unavailable: (id: string) => id === HIDDEN && !ready,
      get: (id: string) => id === HIDDEN && !ready ? undefined : { name: 'Current', tag: '123' },
    });
    const recentName = vi.fn(() => 'Past');
    Object.assign(h.history, { recentName });
    h.r.core = { MatchID: 'M1', ModeID: 'Deathmatch', Players: [
      { Subject: ME, TeamID: 'Red' },
      { Subject: HIDDEN, TeamID: 'Red', PlayerIdentity: ident(true) },
    ] };
    await h.loop.tick();
    const player = () => h.loop.snapshot().coregame!.myTeam[1];
    expect(player()).toMatchObject({ name: undefined, tag: undefined, recentName: 'Past', rosterNumber: 2 });
    expect(recentName).toHaveBeenCalledWith(HIDDEN);
    ready = true;
    expect(player()).toMatchObject({ name: 'Current', tag: '123', recentName: undefined, nameUnavailable: false });
  });

  it('uses supplied Riot IDs for incognito players alongside rank, history and score', async () => {
    const h = harness();
    h.r.pregame = {
      ID: 'M1',
      MapID: '/Game/Maps/Ascent/Ascent',
      QueueID: 'competitive',
      AllyTeam: {
        TeamID: 'Red',
        Players: [
          { Subject: ME, PlayerIdentity: ident(false) },
          { Subject: ALLY, PlayerIdentity: ident(false) },
          { Subject: HIDDEN, CompetitiveTier: 20, PlayerIdentity: ident(true) },
        ],
      },
    };
    await h.loop.tick();
    const pre = structuredClone(h.loop.snapshot());
    h.r.pregame = null;
    h.r.core = {
      MatchID: 'M1',
      Players: [
        { Subject: ME, TeamID: 'Red', PlayerIdentity: ident(false) },
        { Subject: ALLY, TeamID: 'Red', PlayerIdentity: ident(false) },
        { Subject: HIDDEN, TeamID: 'Red', PlayerIdentity: ident(true) },
        { Subject: ENEMY_HIDDEN, TeamID: 'Blue', PlayerIdentity: ident(true) },
      ],
    };
    await h.loop.tick();
    const core = h.loop.snapshot();
    const named = new Set(h.names.request.mock.calls.flatMap((c) => c[0] as string[]));
    expect(named.has(ALLY)).toBe(true);
    expect(named.has(HIDDEN)).toBe(true);
    expect(named.has(ENEMY_HIDDEN)).toBe(true);
    expect(h.names.mask).not.toHaveBeenCalled();
    // Stats: rank, history and score like everyone else.
    const histories = new Set(h.history.ensure.mock.calls.map((c) => String(c[0])));
    const ranked = new Set(h.mmr.ensure.mock.calls.map((c) => String(c[0])));
    for (const p of [HIDDEN, ENEMY_HIDDEN]) {
      expect(histories.has(p)).toBe(true);
      expect(ranked.has(p)).toBe(true);
    }
    const hiddenRow = pre.pregame!.allies.find((p) => p.puuid === HIDDEN)!;
    expect(hiddenRow).toMatchObject({ name: `n-${HIDDEN}`, tag: 't', incognito: true, last5: { status: 'done' }, mmr: { status: 'done' }, accountLevel: 77 });
    expect(core.coregame!.enemyTeam[0]).toMatchObject({ puuid: ENEMY_HIDDEN, name: `n-${ENEMY_HIDDEN}`, tag: 't', mmr: { status: 'done' } });
    for (const player of [...core.coregame!.myTeam, ...core.coregame!.enemyTeam]) {
      expect(player.name).toBe(`n-${player.puuid}`);
      expect(player.nameUnavailable).toBeFalsy();
    }
  });

  it('looks up enemies in agent select when Riot sends their roster, and fills in late ids', async () => {
    const h = harness();
    const enemy = (id: string, incognito = false) => ({ Subject: id, CharacterID: '', PlayerIdentity: ident(incognito) });
    h.r.pregame = { ID: 'M1', MapID: 'x', QueueID: 'competitive', AllyTeam: { TeamID: 'Red', Players: [{ Subject: ME, PlayerIdentity: ident(false) }] }, EnemyTeam: { TeamID: 'Blue', Players: [enemy('enemy-1')] } };
    await h.loop.tick();
    expect(h.mmr.ensure.mock.calls.map((c) => c[0])).toContain('enemy-1');
    expect(h.loop.snapshot().pregame!.enemies!.map((p) => p.puuid)).toEqual(['enemy-1']);
    h.r.pregame = { ...h.r.pregame, EnemyTeam: { TeamID: 'Blue', Players: [enemy('enemy-1'), enemy('enemy-2', true), { Subject: '' }] } };
    await h.loop.tick();
    const v = h.loop.snapshot().pregame!;
    expect(v.enemies!.map((p) => p.puuid)).toEqual(['enemy-1', 'enemy-2']);
    expect(v.enemies![1]).toMatchObject({ teamId: 'Blue', incognito: true, name: 'n-enemy-2', tag: 't' });
    expect(h.history.ensure.mock.calls.map((c) => c[0])).toContain('enemy-2');
    expect(h.names.request).toHaveBeenCalledWith(expect.arrayContaining(['enemy-2']));
  });

  it('starts enemy ranks from Teams before lock-in and merges late direct rows with available names', async () => {
    const h = harness();
    const ally = { TeamID: 'Blue', Players: [{ Subject: ME }, { Subject: 'ally' }] };
    const enemy = { Subject: 'rival', CompetitiveTier: 14, PlayerIdentity: ident(true) };
    h.r.pregame = {
      ID: 'M1', AllyTeam: ally, EnemyTeam: null, EnemyTeamSize: 5, EnemyTeamLockCount: 0,
      Teams: [ally, { TeamID: 'Red', Players: [enemy, { Subject: ME }, { Subject: 'ally' }, { Subject: ' ' }] },
        { TeamID: 'Observer', Players: [{ Subject: 'observer' }] }],
    };
    await h.loop.tick();
    expect(h.loop.snapshot().pregame?.enemies?.map((p) => p.puuid)).toEqual(['rival']);
    expect(h.mmr.ensure.mock.calls.map((c) => c[0])).toEqual([ME, 'ally', 'rival']);
    expect(h.api.coreGamePlayer).not.toHaveBeenCalled();
    h.r.pregame.EnemyTeam = { TeamID: 'Red', Players: [{ Subject: 'rival' }, { Subject: 'late' }] };
    await h.loop.tick();
    const v = h.loop.snapshot().pregame!;
    expect(v.enemies?.map((p) => p.puuid)).toEqual(['rival', 'late']);
    expect(v.enemies?.[0]).toMatchObject({ incognito: true, name: 'n-rival', tag: 't', teamId: 'Red' });
    expect(h.names.request).toHaveBeenCalledWith(expect.arrayContaining(['rival']));
    expect(h.mmr.ensure).toHaveBeenCalledWith('late');
  });

  it('uses a visible lobby tier while loading and prefers the current rank over peak', () => {
    const rank = { tier: 14, name: 'Gold 3' };
    const current = { tier: 15, name: 'Platinum 1' };
    expect(selectRank({ rank, mmr: { status: 'loading' } })).toBe(rank);
    expect(selectRank({ rank, mmr: { status: 'error' } })).toBe(rank);
    expect(selectRank({ rank, mmr: { status: 'done', current: { rank: current, rr: 12 }, peak: { rank } } })).toBe(current);
    expect(selectRank({ rank, mmr: { status: 'done', current: { rr: 0 } } })).toBeUndefined();
    expect(selectRank({ mmr: { status: 'done', peak: { rank } } })).toBeUndefined();
  });

  it('fills partial ally rows before finding opponents and skips blank IDs', async () => {
    const h = harness();
    h.r.pregame = {
      ID: 'M1', AllyTeam: { Players: [{ Subject: ME }, { Subject: ' ' }] },
      Teams: [
        { TeamID: 'Blue', Players: [{ Subject: ME }, { Subject: ALLY }] },
        { TeamID: 'Red', Players: [{ Subject: ENEMY_HIDDEN, PlayerIdentity: ident(true) }] },
      ],
    };
    await h.loop.tick();
    const v = h.loop.snapshot().pregame!;
    expect(v.allies.map((p) => p.puuid)).toEqual([ME, ALLY]);
    expect(v.enemies?.[0]).toMatchObject({ puuid: ENEMY_HIDDEN, name: `n-${ENEMY_HIDDEN}`, teamId: 'Red' });
    expect(h.mmr.ensure.mock.calls.map((c) => c[0])).toEqual([ME, ALLY, ENEMY_HIDDEN]);
  });

  it('competitive agent select without an enemy roster shows none and looks up none', async () => {
    const h = harness();
    h.r.pregame = { ID: 'M1', MapID: 'x', QueueID: 'competitive', AllyTeam: { TeamID: 'Red', Players: [{ Subject: ME, PlayerIdentity: ident(false) }] }, EnemyTeam: null };
    await h.loop.tick();
    expect(h.loop.snapshot().pregame!.enemies).toBeUndefined();
    expect(h.mmr.ensure.mock.calls.map((c) => c[0])).toEqual([ME]);
  });

  it('warms your party members while you queue', async () => {
    const h = harness();
    h.r.party = { ...party('MATCHMAKING'), Members: [{ Subject: ME }, { Subject: 'friend-1' }] };
    await h.loop.tick();
    expect(h.loop.state.phase).toBe('queue');
    expect(h.mmr.ensure.mock.calls.map((c) => c[0])).toContain('friend-1');
    expect(h.history.ensure.mock.calls.map((c) => c[0])).toContain('friend-1');
  });

  it('builds recent mains from the loaded matches', () => {
    const a = (id: string) => ({ id, name: id });
    const m = (agent: string) => ({ agent: a(agent) }) as any;
    expect(mainsOf({ status: 'done', matches: [m('jett'), m('sova'), m('jett'), m('omen'), m('sova'), m('jett')] })).toEqual([
      { agent: a('jett'), games: 3 },
      { agent: a('sova'), games: 2 },
      { agent: a('omen'), games: 1 },
    ]);
    expect(mainsOf({ status: 'loading', matches: [] })).toBeUndefined();
  });

  it('a 429 backoff wins over the 1 s cadence and drops WebSocket nudges', async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      h.r.party = party('MATCHMAKING');
      await h.loop.tick();
      expect(h.loop.state.phase).toBe('queue');
      h.r.failWith = 429;
      await h.loop.tick();
      expect(h.loop.state.conn.backoffMs).toBeGreaterThanOrEqual(10_000);
      const calls = h.api.pregamePlayer.mock.calls.length;
      h.loop.start();
      h.loop.nudge();
      await vi.advanceTimersByTimeAsync(5000); // well past the fast cadence and the nudge delay
      expect(h.api.pregamePlayer.mock.calls.length).toBe(calls + 1); // only start()'s immediate tick
      h.loop.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
