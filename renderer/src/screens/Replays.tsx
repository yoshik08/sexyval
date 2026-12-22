import { onPhone } from '../lib/platform';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReplayListItem, ReplayView } from '../../../shared/features';
import { frameAt, replayEvents, snapshots, utilityOf, utilSlot, type EventKind, type ReplayEvent, type ReplayKill } from '../../../shared/replay';
import { cx, fmtBytes } from '../lib/format';
import { img } from '../lib/media';
import { ArrowClockwise, CaretLeft, CaretRight, FilmStrip, FolderOpen, Info, Pause, Play, SkipBack, SkipForward, Skull, X } from '../lib/icons';
import { Img, Panel, Segmented, Select, Skeleton } from '../components/ui';
import { SavedNote, SignInNote, act, Btn, ErrorNote, Note, PageHeader, useRpc } from '../components/kit';
import { useBackWhile } from '../lib/popover';
import { PlayerName } from '../components/PlayerName';

const ALLY = '#3ddc97';
const ENEMY = '#ff5c5c';
const ULT = '#b48cff';
const SPIKE = '#ffb84d';
// Phone rows are narrow: the date alone (the time only for today's matches).
const when = (t: number) =>
  onPhone && new Date(t).toDateString() !== new Date().toDateString()
    ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    : new Date(t).toLocaleString(undefined, onPhone ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

type Filter = 'all' | 'kill' | 'util' | 'death' | 'assist' | 'trade' | 'multi' | 'clutch' | 'bomb' | 'ult';
const FILTERS: { value: Filter; label: string; kinds: EventKind[]; needsFocus?: boolean; needsFile?: boolean }[] = [
  { value: 'all', label: 'All events', kinds: ['kill', 'death', 'assist', 'trade', 'multikill', 'ace', 'clutch', 'plant', 'defuse', 'ult', 'explode'] },
  { value: 'kill', label: 'Kills', kinds: ['kill'] },
  { value: 'util', label: 'Utility kills', kinds: ['util'] },
  { value: 'death', label: 'Deaths', kinds: ['death'], needsFocus: true },
  { value: 'assist', label: 'Assists', kinds: ['assist'], needsFocus: true },
  { value: 'trade', label: 'Trades', kinds: ['trade'] },
  { value: 'multi', label: 'Multi-kills & aces', kinds: ['multikill', 'ace'] },
  { value: 'clutch', label: 'Clutches', kinds: ['clutch'] },
  { value: 'bomb', label: 'Plants & defuses', kinds: ['plant', 'defuse', 'explode'] },
  { value: 'ult', label: 'Ults', kinds: ['ult'], needsFile: true },
];

const RESULT_SHORT: Record<string, string> = { Eliminated: 'Elim', 'Bomb detonated': 'Spike', 'Bomb defused': 'Defuse', 'Round timer expired': 'Time', Surrendered: 'FF' };

// ---------------- list ----------------

function ReplayList({ connected, onOpen }: { connected: boolean; onOpen: (id: string) => void }) {
  const { data, error, loading, reload } = useRpc<{ items: ReplayListItem[]; folder: string; folderFound: boolean }>('replays:list', []);
  if (!connected && !data && !onPhone && error) return <SignInNote what="your matches" />;
  const files = data?.items.filter((i) => i.file) ?? [];
  const rest = data?.items.filter((i) => !i.file) ?? [];
  const Row = ({ m }: { m: ReplayListItem }) => (
    <button type="button" onClick={() => onOpen(m.matchId)} className="group flex w-full items-center gap-4 border-b border-line px-5 py-3 text-left last:border-b-0 hover:bg-white/[0.03] m:gap-3 m:px-4">
      <div className="relative h-12 w-24 shrink-0 overflow-hidden rounded-xl bg-white/[0.05] m:h-11 m:w-16">
        {m.mapImage && <Img src={m.mapImage} alt="" className="h-full w-full object-cover opacity-80" />}
        {m.agentIcon && <Img src={m.agentIcon} alt="" className="absolute bottom-1 right-1 h-7 w-7 rounded-lg ring-2 ring-black" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          {m.mapName ?? 'Match'}
          {m.file && <span className="rounded-full bg-white/[0.1] px-2 py-0.5 text-2xs font-semibold text-ink/80">Replay file · {fmtBytes(m.file.size)}</span>}
        </div>
        <div className="text-xs text-muted m:truncate">
          {[m.queueTag, m.startTime ? when(m.startTime) : undefined, m.kda].filter(Boolean).join(' · ') || m.matchId.slice(0, 8)}
        </div>
      </div>
      {m.score && <span className={cx('num text-md font-semibold', m.result === 'W' ? 'text-win' : m.result === 'L' ? 'text-loss' : 'text-muted')}>{m.score}</span>}
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.08] text-ink transition-colors group-hover:bg-white group-hover:text-black">
        <Play size={14} weight="fill" />
      </span>
    </button>
  );
  return (
    <div className="flex flex-col gap-5">
      <SavedNote data={data} />
      <div className="flex items-start gap-3 rounded-2xl bg-white/[0.05] px-4 py-3 text-sm text-muted">
        <Info size={18} className="mt-0.5 shrink-0" />
        <div className="flex-1">
          {onPhone
            ? 'Valorant’s own replay files live on your PC and only play inside the game. SexyVal redraws any recent match on the minimap instead, from Riot’s match data: where every player stood at each kill, plant and defuse.'
            : 'Valorant’s own replay files (.vrf) only play inside the game: Riot scrambles the player data in them. SexyVal redraws any match on the minimap from Riot’s match data (where every player stood at each kill, plant and defuse) and, when the file is on this PC, adds every ult and spike explosion from it to the millisecond.'}
        </div>
        <div className="flex shrink-0 gap-2">
          {!onPhone && (
            <Btn size="sm" tone="ghost" onClick={() => void act('replays:reveal')} title={data?.folder}>
              <FolderOpen size={14} /> Replays folder
            </Btn>
          )}
          <Btn size="sm" tone="ghost" onClick={() => void reload()} disabled={loading} title="Refresh">
            <ArrowClockwise size={14} weight="bold" />
          </Btn>
        </div>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Skeleton className="h-64" />}
      {data && (
        <>
          {/* Replay files are on the PC: a phone lists recent matches only (docs/android-port.md B6). */}
          {!onPhone && (
            <Panel>
              <div className="border-b border-line px-5 py-3 label">Saved on this PC · {files.length}</div>
              {files.map((m) => (
                <Row key={m.matchId} m={m} />
              ))}
              {!files.length && <div className="px-5 py-4 text-sm text-muted">{data.folderFound ? 'No replay files yet. Download one from a match in Valorant’s Career tab.' : 'Valorant hasn’t saved any replays on this PC.'}</div>}
            </Panel>
          )}
          {rest.length > 0 && (
            <Panel>
              <div className="border-b border-line px-5 py-3 label">Recent matches · {rest.length}</div>
              {rest.map((m) => (
                <Row key={m.matchId} m={m} />
              ))}
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

// ---------------- viewer ----------------

function useAbilityIcon(v: ReplayView) {
  return useMemo(() => {
    const lower = new Map(Object.entries(v.abilities).map(([k, a]) => [k.toLowerCase(), a]));
    return (k: ReplayKill) => {
      if (!k.weapon) return undefined;
      const w = v.weapons[k.weapon];
      if (w) return w;
      const agent = v.players.find((p) => p.puuid === k.killer)?.agentId;
      // Riot names the grenade slot "GrenadeAbility"; valorant-api calls it "Grenade".
      const slot = utilSlot(k) ?? k.weapon;
      return agent ? lower.get(`${agent}:${slot}`.toLowerCase()) : undefined;
    };
  }, [v]);
}

function nearestCallout(v: ReplayView, x?: number, y?: number) {
  if (x == null || y == null || !v.callouts.length) return undefined;
  let best = v.callouts[0];
  let d = Infinity;
  for (const c of v.callouts) {
    const dd = (c.x - x) ** 2 + (c.y - y) ** 2;
    if (dd < d) {
      d = dd;
      best = c;
    }
  }
  return best.name;
}

function Viewer({ id, onBack }: { id: string; onBack: () => void }) {
  const [v, setV] = useState<ReplayView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<'0.5' | '1' | '2' | '4'>('2');
  const [focus, setFocus] = useState<string | undefined>();
  const [filter, setFilter] = useState<Filter>('all');
  const [heat, setHeat] = useState(false);
  // Exact: players sit on the last spot Riot recorded instead of sliding along a guessed straight line.
  const [exact, setExact] = useState(true);
  const tRef = useRef(0);
  tRef.current = t;

  useEffect(() => {
    let live = true;
    void act<ReplayView>('replays:get', id).then((r) => {
      if (!live) return;
      if (r.ok) {
        setV(r.data);
        setFocus(r.data.players.some((p) => p.puuid === r.data.me) ? r.data.me : undefined);
      } else setErr(r.error);
    });
    return () => {
      live = false;
    };
  }, [id]);

  const r = v?.rounds[round];
  const snaps = useMemo(() => (r ? snapshots(r) : []), [r]);
  const puuids = useMemo(() => v?.players.map((p) => p.puuid) ?? [], [v]);
  const frame = useMemo(() => (r ? frameAt(r, snaps, puuids, t, exact) : {}), [r, snaps, puuids, t, exact]);
  const byId = useMemo(() => new Map((v?.players ?? []).map((p) => [p.puuid, p])), [v]);
  const myTeam = (v && byId.get(v.me ?? '')?.teamId) ?? v?.teams[0]?.teamId;
  const colorOf = useCallback((p?: string) => (p && byId.get(p)?.teamId === myTeam ? ALLY : ENEMY), [byId, myTeam]);
  const nameOf = useCallback((p?: string) => (p ? (byId.get(p)?.name ?? byId.get(p)?.agentName ?? 'Player') : 'the world'), [byId]);
  const iconFor = useAbilityIcon(v ?? ({ abilities: {}, weapons: {}, players: [] } as unknown as ReplayView));

  // Ults and spike explosions exist only in the local .vrf; they join the match-details events here.
  const fileEvents = useCallback(
    (who?: string): ReplayEvent[] =>
      v?.vrf
        ? [
            ...v.vrf.ults.filter((u) => !who || u.player === who).map((u): ReplayEvent => ({ round: u.round, t: u.t, kind: 'ult', player: u.player, label: `${nameOf(u.player)} used their ultimate${u.buy ? ' in the buy phase' : ''}` })),
            ...(who ? [] : v.vrf.explosions.map((x): ReplayEvent => ({ round: x.round, t: x.t, kind: 'explode', label: 'Spike exploded' }))),
          ]
        : [],
    [v, nameOf],
  );
  const allEvents = useMemo(() => (v ? [...replayEvents(v, focus, nameOf), ...fileEvents(focus)].sort((a, b) => a.round - b.round || a.t - b.t) : []), [v, focus, nameOf, fileEvents]);
  const fdef = FILTERS.find((f) => f.value === filter)!;
  const events = allEvents.filter((e) => fdef.kinds.includes(e.kind));
  // Built once per round, not on every animation frame (this used to walk the whole match 60 times a second).
  const roundEvents = useMemo(
    () => (v ? [...replayEvents(v, undefined, nameOf), ...fileEvents()] : []).filter((e) => e.round === r?.n && (e.kind === 'kill' || e.kind === 'plant' || e.kind === 'defuse' || e.kind === 'ult' || e.kind === 'explode')),
    [v, r, nameOf, fileEvents],
  );
  const util = useMemo(() => (v ? utilityOf(v) : []), [v]);
  const roundUlts = v?.vrf?.ults.filter((u) => u.round === r?.n) ?? [];
  const exploded = v?.vrf?.explosions.find((x) => x.round === r?.n);

  // Playback clock.
  useEffect(() => {
    if (!playing || !r || !v) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) * Number(speed);
      last = now;
      const next = tRef.current + dt;
      if (next >= r.length) {
        if (round < v.rounds.length - 1) {
          setRound(round + 1);
          setT(0);
        } else {
          setT(r.length);
          setPlaying(false);
        }
        return;
      }
      setT(next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, r, v, round, speed]);

  const jump = (e: ReplayEvent, lead = 1500) => {
    const ri = v!.rounds.findIndex((x) => x.n === e.round);
    if (ri >= 0) setRound(ri);
    setT(Math.max(0, e.t - lead));
    setPlaying(true);
  };
  const cur = { round: r?.n ?? 0, t };
  const nextEv = events.find((e) => e.round > cur.round || (e.round === cur.round && e.t > cur.t + 1600));
  const prevEv = [...events].reverse().find((e) => e.round < cur.round || (e.round === cur.round && e.t < cur.t - 200));

  // Keyboard: space play/pause, arrows step events, [ ] rounds.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowRight' && nextEv) jump(nextEv);
      else if (e.key === 'ArrowLeft' && prevEv) jump(prevEv);
      else if (e.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  if (err) return <div className="flex flex-col gap-4"><Btn tone="ghost" className="self-start" onClick={onBack}><CaretLeft size={14} weight="bold" /> Replays</Btn><ErrorNote>{err}</ErrorNote></div>;
  if (!v || !r) return <Skeleton className="h-[560px]" />;

  const teams = [myTeam, v.teams.find((x) => x.teamId !== myTeam)?.teamId].filter(Boolean) as string[];
  const recentKills = r.kills.filter((k) => k.t <= t && t - k.t < 7000).slice(-5);
  const flashes = r.kills.filter((k) => k.t <= t && t - k.t < 1400);
  const planted = r.plant && t >= r.plant.t ? r.plant : undefined;
  const defused = r.defuse && t >= r.defuse.t;
  const boom = !!exploded && t >= exploded.t;
  const ultNow = roundUlts.filter((u) => u.player && u.t <= t && t - u.t < 2000);
  const hidden = exact ? v.players.filter((p) => !frame[p.puuid] && !r.kills.some((k) => k.victim === p.puuid && k.t <= t)).length : 0;
  const alive = (team: string) => v.players.filter((p) => p.teamId === team && frame[p.puuid]?.alive !== false && !r.kills.some((k) => k.victim === p.puuid && k.t <= t)).length;
  const scoreAt = (team: string) => v.rounds.slice(0, round).filter((x) => x.winningTeam === team).length;

  // A plain function, not a component: a component defined here would remount every row on every frame.
  const roster = (team: string) => (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between px-1">
        <span className="text-xs font-semibold" style={{ color: colorOf(v.players.find((p) => p.teamId === team)?.puuid) }}>
          {team === myTeam ? (v.me && byId.has(v.me) ? 'Your team' : team) : 'Enemy team'}
        </span>
        <span className="num text-xs text-muted">{alive(team)} alive</span>
      </div>
      {v.players
        .filter((p) => p.teamId === team)
        .sort((a, b) => b.kills - a.kills)
        .map((p) => {
          const dead = r.kills.some((k) => k.victim === p.puuid && k.t <= t);
          const kr = r.kills.filter((k) => k.killer === p.puuid && k.t <= t).length;
          const on = focus === p.puuid;
          return (
            <div
              key={p.puuid}
              role="button"
              tabIndex={0}
              onClick={() => setFocus(on ? undefined : p.puuid)}
              onKeyDown={(e) => (e.key === 'Enter' ? setFocus(on ? undefined : p.puuid) : undefined)}
              title={on ? 'Stop highlighting' : 'Highlight this player'}
              className={cx('press flex items-center gap-2.5 rounded-2xl px-2 py-1.5 transition-colors', on ? 'bg-white/[0.12] ring-1 ring-white/25' : 'hover:bg-white/[0.06]', dead && 'opacity-45')}
            >
              <span className="relative shrink-0">
                <Img src={p.agentIcon} alt={p.agentName ?? ''} className="h-9 w-9 rounded-xl" style={{ boxShadow: `0 0 0 2px ${colorOf(p.puuid)}` }} />
                {dead && <Skull size={14} weight="fill" className="absolute -bottom-1 -right-1 rounded-full bg-black p-px text-ink" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-ink">
                  <PlayerName name={p.name} tag={p.tag} fallback={p.agentName ?? 'Player'} tagClassName="text-faint text-xs" />
                </div>
                <div className="num text-2xs text-muted">
                  {p.kills}/{p.deaths}/{p.assists}
                  {kr > 0 && <span className="ml-1.5 text-ink">· {kr}K this round</span>}
                </div>
              </div>
            </div>
          );
        })}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Top bar */}
      <div className="flex items-center gap-3 m:flex-wrap m:gap-2">
        <Btn tone="ghost" size="sm" onClick={onBack}>
          <CaretLeft size={14} weight="bold" /> Replays
        </Btn>
        <div className="min-w-0 flex-1">
          <div className="t-head truncate text-xl text-ink">{v.mapName ?? 'Match'}</div>
          <div className="text-xs text-muted">{[v.queueTag, v.startTime ? when(v.startTime) : undefined].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="num flex items-center gap-3 text-2xl font-semibold m:gap-2 m:text-xl">
          <span style={{ color: ALLY }}>{scoreAt(teams[0])}</span>
          <span className="text-faint">:</span>
          <span style={{ color: ENEMY }}>{scoreAt(teams[1] ?? '')}</span>
        </div>
        {v.hasFile && (
          <Btn size="sm" tone="ghost" onClick={() => void act('replays:reveal', v.matchId)} title="The .vrf file plays inside Valorant">
            <FolderOpen size={14} /> Show file
          </Btn>
        )}
      </div>

      {/* Round strip */}
      <div className="flex gap-1 overflow-x-auto pb-1">
        {v.rounds.map((x, i) => {
          const won = x.winningTeam === myTeam;
          return (
            <button
              key={x.n}
              type="button"
              onClick={() => {
                setRound(i);
                setT(0);
              }}
              title={`Round ${x.n + 1} · ${won ? 'won' : 'lost'}${x.result ? ` · ${x.result}` : ''}`}
              className={cx('press flex h-11 w-9 shrink-0 flex-col items-center justify-center rounded-xl text-2xs font-semibold', i === round ? 'bg-white text-black' : 'bg-white/[0.05] text-muted hover:bg-white/[0.1]')}
            >
              <span className="num">{x.n + 1}</span>
              <span className="h-1 w-4 rounded-full" style={{ background: x.winningTeam ? (won ? ALLY : ENEMY) : 'transparent' }} />
              {(x.n + 1 === 12 || x.n + 1 === 24) && <span className="sr-only">half</span>}
            </button>
          );
        })}
      </div>

      {v.hasFile && !v.vrf && <Note>Your replay file for this match couldn’t be read, so ults and spike explosions are missing. Everything else comes from Riot’s match data as usual.</Note>}
      {v.vrf && v.vrf.aligned.length < v.rounds.length && (
        <Note>
          Your replay file lined up with {v.vrf.aligned.length} of {v.rounds.length} rounds; ults and explosions show for those rounds only.
        </Note>
      )}
      {!v.hasPositions && <Note>Riot sent no positions for this match (deathmatch and some modes don’t record them), so the map stays empty. The killfeed and events still work.</Note>}

      <div className="grid grid-cols-[clamp(190px,18vw,240px)_minmax(0,1fr)_clamp(190px,18vw,240px)] items-start gap-4 m:grid-cols-2 m:gap-x-2 m:gap-y-3">
        {roster(teams[0])}
        {/* Minimap */}
        <div className="relative mx-auto aspect-square w-full max-w-[min(640px,calc(100vh-330px))] overflow-hidden rounded-[24px] bg-[#0a0a0b] ring-1 ring-white/[0.07] m:order-first m:col-span-2 m:max-w-none m:rounded-[18px]">
          {v.minimap && <Img src={v.minimap} alt="" className="absolute inset-0 h-full w-full object-contain opacity-90" />}
          <svg viewBox="0 0 1000 1000" className="absolute inset-0 h-full w-full">
            {heat &&
              v.rounds.flatMap((rr) =>
                rr.kills.flatMap((k, i) => {
                  const dots: JSX.Element[] = [];
                  // Following someone: their kills (where they stood) and deaths. Otherwise every death in the match.
                  if (focus) {
                    if (k.killer === focus && k.killerAt) dots.push(<circle key={`k${rr.n}-${i}`} cx={k.killerAt.x * 1000} cy={k.killerAt.y * 1000} r={14} fill={ALLY} opacity={0.35} />);
                    if (k.victim === focus && k.victimAt) dots.push(<circle key={`d${rr.n}-${i}`} cx={k.victimAt.x * 1000} cy={k.victimAt.y * 1000} r={14} fill={ENEMY} opacity={0.45} />);
                  } else if (k.victimAt) dots.push(<circle key={`a${rr.n}-${i}`} cx={k.victimAt.x * 1000} cy={k.victimAt.y * 1000} r={11} fill={colorOf(k.victim)} opacity={0.3} />);
                  return dots;
                }),
              )}
            {flashes.map((k, i) =>
              k.killerAt && k.victimAt ? (
                <line key={i} x1={k.killerAt.x * 1000} y1={k.killerAt.y * 1000} x2={k.victimAt.x * 1000} y2={k.victimAt.y * 1000} stroke={colorOf(k.killer)} strokeWidth={3} strokeDasharray="10 7" opacity={1 - (t - k.t) / 1400} />
              ) : null,
            )}
            {/* Utility kills: the ability's icon bursts where the victim fell. */}
            {flashes.map((k, i) => {
              const w = utilSlot(k) && k.victimAt ? iconFor(k) : undefined;
              if (!w?.icon || !k.victimAt) return null;
              const a = (t - k.t) / 1400;
              return (
                <g key={`u${i}`} transform={`translate(${k.victimAt.x * 1000} ${k.victimAt.y * 1000 - 52})`} opacity={1 - a}>
                  <circle r={24 + a * 10} fill="#000" stroke={colorOf(k.killer)} strokeWidth={3} />
                  <image href={img(w.icon)} x={-15} y={-15} width={30} height={30} />
                </g>
              );
            })}
            {planted?.at && (
              <g transform={`translate(${planted.at.x * 1000} ${planted.at.y * 1000})`}>
                {boom && <circle r={70} fill={SPIKE} opacity={0.18} />}
                <circle r={defused ? 10 : 16} fill={defused ? '#5ab0ff' : SPIKE} opacity={0.25} className={defused || boom ? undefined : 'animate-pulse'} />
                <rect x={-6} y={-6} width={12} height={12} rx={2} fill={defused ? '#5ab0ff' : SPIKE} transform="rotate(45)" />
              </g>
            )}
            {ultNow.map((u) => {
              const f = frame[u.player!];
              if (!f) return null;
              const k = (t - u.t) / 2000;
              return <circle key={`u-${u.player}-${u.t}`} cx={f.x * 1000} cy={f.y * 1000} r={34 + k * 50} fill="none" stroke={ULT} strokeWidth={5} opacity={1 - k} />;
            })}
            {v.players.map((p) => {
              const f = frame[p.puuid];
              if (!f) return null;
              const c = colorOf(p.puuid);
              const dim = focus && focus !== p.puuid;
              const x = f.x * 1000;
              const y = f.y * 1000;
              if (!f.alive)
                return (
                  <g key={p.puuid} transform={`translate(${x} ${y})`} opacity={dim ? 0.3 : 0.75}>
                    <path d="M-12 -12 L12 12 M12 -12 L-12 12" stroke={c} strokeWidth={5} strokeLinecap="round" />
                  </g>
                );
              // Exact mode: the older the recorded spot, the fainter the marker (full at the moment it was recorded).
              const stale = f.age != null && f.age > 400;
              const fade = f.age != null ? Math.max(0.45, 1 - f.age / 25000) : f.estimated ? 0.7 : 1;
              return (
                <g key={p.puuid} transform={`translate(${x} ${y})`} opacity={dim ? 0.35 : fade}>
                  {f.view != null && (
                    <path d="M0 0 L62 -24 A66 66 0 0 1 62 24 Z" fill={c} opacity={0.25} transform={`rotate(${(-f.view * 180) / Math.PI - 90})`} />
                  )}
                  {focus === p.puuid && <circle r={38} fill="none" stroke="#fff" strokeWidth={4} />}
                  <circle r={30} fill="#000" stroke={c} strokeWidth={5} strokeDasharray={stale ? '9 6' : undefined} />
                  {stale && <title>{`${p.name ?? p.agentName ?? 'Player'}: recorded here ${clock(f.age!)} ago`}</title>}
                  <clipPath id={`c-${p.puuid}`}>
                    <circle r={25} />
                  </clipPath>
                  {p.agentIcon && <image href={img(p.agentIcon)} x={-25} y={-25} width={50} height={50} clipPath={`url(#c-${p.puuid})`} />}
                </g>
              );
            })}
          </svg>
          {/* Killfeed */}
          <div className="pointer-events-none absolute right-3 top-3 flex w-[min(300px,52%)] flex-col items-end gap-1">
            {recentKills.map((k, i) => {
              const killer = byId.get(k.killer ?? '');
              const victim = byId.get(k.victim);
              const w = iconFor(k);
              return (
                <div key={`${k.t}-${i}`} className="toast-in flex items-center gap-1.5 rounded-lg bg-black/75 px-2 py-1 text-[11px] text-ink backdrop-blur-sm" style={{ boxShadow: `inset 3px 0 0 ${colorOf(k.killer)}` }}>
                  {killer?.agentIcon && <Img src={killer.agentIcon} alt="" className="h-5 w-5 rounded" />}
                  <span className="max-w-[70px] truncate font-medium" style={{ color: colorOf(k.killer) }}>{nameOf(k.killer)}</span>
                  {w?.icon ? <Img src={w.icon} alt={w.name} title={w.name} className="h-3.5 max-w-[46px] object-contain opacity-90" /> : <span className="text-faint">›</span>}
                  {k.trade && <span className="rounded bg-white/15 px-1 text-[9px] font-bold uppercase">trade</span>}
                  <span className="max-w-[70px] truncate font-medium" style={{ color: colorOf(k.victim) }}>{nameOf(k.victim)}</span>
                  {victim?.agentIcon && <Img src={victim.agentIcon} alt="" className="h-5 w-5 rounded opacity-70 grayscale" />}
                </div>
              );
            })}
          </div>
          <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-black/70 px-2.5 py-1 text-xs text-ink backdrop-blur-sm">
            Round {r.n + 1} · <span className="num">{clock(t)}</span>
            {planted && <span className="ml-1.5 text-[#ffb84d]">· {defused ? 'Defused' : boom ? 'Exploded' : `Planted${planted.site ? ` ${planted.site}` : ''}`}</span>}
            {hidden > 0 && <span className="ml-1.5 text-faint">· {hidden} not recorded yet</span>}
          </div>
        </div>
        {roster(teams[1] ?? '')}
      </div>

      {/* Transport */}
      <Panel className="flex flex-col gap-3 px-5 py-4 m:px-4">
        <div className="relative h-8">
          <input
            type="range"
            min={0}
            max={r.length}
            step={50}
            value={Math.min(t, r.length)}
            onChange={(e) => setT(Number(e.target.value))}
            aria-label="Round time"
            className="absolute inset-x-0 top-1/2 w-full -translate-y-1/2 accent-white"
          />
          {roundEvents.map((e, i) => (
            <button
              key={i}
              type="button"
              title={`${clock(e.t)} · ${e.label}`}
              onClick={() => jump(e, 800)}
              className="absolute top-0 h-2.5 w-[3px] -translate-x-1/2 rounded-full"
              style={{ left: `${(Math.min(e.t, r.length) / r.length) * 100}%`, background: e.kind === 'plant' || e.kind === 'explode' ? SPIKE : e.kind === 'defuse' ? '#5ab0ff' : e.kind === 'ult' ? ULT : colorOf(e.player), top: e.kind === 'ult' ? 22 : 0 }}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn size="sm" tone="ghost" title="Previous round" disabled={round === 0} onClick={() => (setRound(round - 1), setT(0))}>
            <SkipBack size={14} weight="fill" />
          </Btn>
          <button type="button" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} className="press flex h-10 w-10 items-center justify-center rounded-full bg-white text-black">
            {playing ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
          </button>
          <Btn size="sm" tone="ghost" title="Next round" disabled={round >= v.rounds.length - 1} onClick={() => (setRound(round + 1), setT(0))}>
            <SkipForward size={14} weight="fill" />
          </Btn>
          <span className="num ml-1 w-[88px] text-sm text-muted">
            {clock(t)} / {clock(r.length)}
          </span>
          <button
            type="button"
            aria-pressed={heat}
            onClick={() => setHeat((h) => !h)}
            title={focus ? 'Every spot where the player you follow got a kill (green) or died (red), all rounds' : 'Where everyone died this match, coloured by team'}
            className={cx('press h-8 rounded-full px-3 text-sm font-medium', heat ? 'bg-white text-black' : 'bg-white/[0.08] text-ink hover:bg-white/[0.14]')}
          >
            Heatmap
          </button>
          <button
            type="button"
            aria-pressed={exact}
            onClick={() => setExact((x) => !x)}
            title={exact ? 'Players stay where Riot last recorded them (dashed = recorded earlier). Click to slide them in straight lines instead.' : 'Players slide in straight lines between recorded spots (a guess). Click to show only recorded spots.'}
            className={cx('press h-8 rounded-full px-3 text-sm font-medium', exact ? 'bg-white text-black' : 'bg-white/[0.08] text-ink hover:bg-white/[0.14]')}
          >
            Exact positions
          </button>
          <Segmented<'0.5' | '1' | '2' | '4'> size="sm" value={speed} onChange={setSpeed} options={[['0.5', '0.5×'], ['1', '1×'], ['2', '2×'], ['4', '4×']]} />
          <div className="ml-auto flex items-center gap-2">
            <Select<Filter> value={filter} onChange={setFilter} align="right" options={FILTERS.filter((f) => !f.needsFile || v.vrf).map((f) => ({ value: f.value, label: f.label, hint: f.needsFocus && !focus ? 'pick a player' : String(allEvents.filter((e) => f.kinds.includes(e.kind)).length) }))} />
            <Btn size="sm" disabled={!prevEv} onClick={() => prevEv && jump(prevEv)} title={prevEv?.label}>
              <CaretLeft size={13} weight="bold" /> Prev
            </Btn>
            <Btn size="sm" disabled={!nextEv} onClick={() => nextEv && jump(nextEv)} title={nextEv?.label}>
              Next <CaretRight size={13} weight="bold" />
            </Btn>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          {focus ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 text-ink">
              Following {nameOf(focus)}
              <button type="button" aria-label="Stop following" onClick={() => setFocus(undefined)} className="text-faint hover:text-ink">
                <X size={11} weight="bold" />
              </button>
            </span>
          ) : (
            <span>{onPhone ? 'Tap' : 'Click'} a player to follow them: events then skip through their kills, deaths and assists.</span>
          )}
          {!onPhone && (
            <span className="ml-auto text-faint">
              Space play/pause · ← → events · positions are Riot’s own, recorded at every kill, plant and defuse{exact ? '; between them players stay on their last recorded spot' : '; straight lines in between are a guess'}
              {v.vrf ? ' · ult and spike times from your replay file' : ''}
            </span>
          )}
        </div>
      </Panel>

      {/* Utility */}
      {util.some((u) => u.casts || u.utilKills) && (
        <Panel>
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <span className="label">Utility</span>
            <span className="text-xs text-faint">Casts for the whole match (Riot doesn’t record where utility landed) · kills made with each ability</span>
          </div>
          <div className="grid grid-cols-2 gap-x-6 px-3 py-2 m:grid-cols-1">
            {teams.map((team) => (
              <div key={team} className="flex flex-col">
                {util
                  .filter((u) => byId.get(u.puuid)?.teamId === team)
                  .sort((a, b) => (b.perRound ?? 0) - (a.perRound ?? 0))
                  .map((u) => {
                    const p = byId.get(u.puuid)!;
                    const slots = [
                      ['Grenade', u.casts?.grenade],
                      ['Ability1', u.casts?.a1],
                      ['Ability2', u.casts?.a2],
                      ['Ultimate', u.casts?.ult],
                    ] as const;
                    const on = focus === u.puuid;
                    return (
                      <button
                        key={u.puuid}
                        type="button"
                        onClick={() => setFocus(on ? undefined : u.puuid)}
                        className={cx('press flex items-center gap-3 rounded-2xl px-2 py-1.5 text-left', on ? 'bg-white/[0.1]' : 'hover:bg-white/[0.04]')}
                      >
                        <Img src={p.agentIcon} alt={p.agentName ?? ''} className="h-8 w-8 shrink-0 rounded-xl" style={{ boxShadow: `0 0 0 2px ${colorOf(u.puuid)}` }} />
                        <span className="w-[92px] min-w-0 truncate text-sm text-ink m:w-[72px]">{p.name ?? p.agentName ?? 'Player'}</span>
                        <span className="flex flex-1 items-center gap-2.5">
                          {slots.map(([slot, n]) => {
                            const ab = p.agentId ? v.abilities[`${p.agentId}:${slot}`] ?? Object.entries(v.abilities).find(([k]) => k.toLowerCase() === `${p.agentId}:${slot}`.toLowerCase())?.[1] : undefined;
                            const kills = u.kills[slot];
                            return (
                              <span key={slot} className="flex items-center gap-1" title={`${ab?.name ?? slot}: ${n ?? '—'} cast${n === 1 ? '' : 's'}${kills ? `, ${kills} kill${kills === 1 ? '' : 's'}` : ''}`}>
                                {ab?.icon ? <Img src={ab.icon} alt="" className={cx('h-5 w-5 object-contain', !n && 'opacity-30')} style={slot === 'Ultimate' ? { filter: 'drop-shadow(0 0 4px #b48cff)' } : undefined} /> : <span className="h-5 w-5 rounded bg-white/5" />}
                                <span className={cx('num text-xs', n ? 'text-ink' : 'text-faint')}>{n ?? '—'}</span>
                                {kills > 0 && <span className="num rounded bg-white/[0.1] px-1 text-[10px] font-semibold text-ink">{kills}K</span>}
                              </span>
                            );
                          })}
                        </span>
                        <span className="num w-14 text-right text-xs text-muted" title="Ability casts per round">{u.perRound != null ? `${u.perRound}/rd` : '—'}</span>
                      </button>
                    );
                  })}
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* This round's events */}
      <Panel>
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <span className="label">Round {r.n + 1} · {r.result ? (RESULT_SHORT[r.result] ?? r.result) : '—'}</span>
          <span className="text-xs" style={{ color: r.winningTeam === myTeam ? ALLY : ENEMY }}>{r.winningTeam === myTeam ? 'Won' : 'Lost'}</span>
        </div>
        <div className="divide-y divide-white/[0.05]">
          {[
            ...r.kills.map((k) => ({ t: k.t, k })),
            ...(r.plant ? [{ t: r.plant.t, plant: true as const }] : []),
            ...(r.defuse ? [{ t: r.defuse.t, defuse: true as const }] : []),
            ...roundUlts.map((u) => ({ t: u.t, ult: u })),
            ...(exploded ? [{ t: exploded.t, explode: true as const }] : []),
          ]
            .sort((a, b) => a.t - b.t)
            .map((e, i) => {
              const past = e.t <= t;
              if ('ult' in e && e.ult) {
                const u = e.ult;
                return (
                  <button key={i} type="button" onClick={() => jump({ round: r.n, t: u.t, kind: 'ult', label: '' }, 1200)} className={cx('flex w-full items-center gap-3 px-5 py-2 text-left text-sm hover:bg-white/[0.03]', !past && 'opacity-50')}>
                    <span className="num w-10 text-xs text-faint">{clock(u.t)}</span>
                    <span className="font-medium" style={{ color: colorOf(u.player) }}>{nameOf(u.player)}</span>
                    <span style={{ color: ULT }}>used their ultimate{u.buy ? ' in the buy phase' : ''}</span>
                  </button>
                );
              }
              if ('explode' in e) {
                return (
                  <button key={i} type="button" onClick={() => jump({ round: r.n, t: e.t, kind: 'explode', label: '' }, 1200)} className={cx('flex w-full items-center gap-3 px-5 py-2 text-left text-sm hover:bg-white/[0.03]', !past && 'opacity-50')}>
                    <span className="num w-10 text-xs text-faint">{clock(e.t)}</span>
                    <span style={{ color: SPIKE }}>Spike exploded</span>
                  </button>
                );
              }
              if ('k' in e && e.k) {
                const k = e.k;
                const w = iconFor(k);
                const where = nearestCallout(v, k.victimAt?.x, k.victimAt?.y);
                return (
                  <button key={i} type="button" onClick={() => jump({ round: r.n, t: k.t, kind: 'kill', label: '' }, 1200)} className={cx('flex w-full items-center gap-3 px-5 py-2 text-left text-sm hover:bg-white/[0.03] m:flex-wrap m:gap-x-2 m:gap-y-0.5 m:px-4', !past && 'opacity-50')}>
                    <span className="num w-10 text-xs text-faint">{clock(k.t)}</span>
                    <span className="font-medium" style={{ color: colorOf(k.killer) }}>{nameOf(k.killer)}</span>
                    {w?.icon ? <Img src={w.icon} alt={w.name} className="h-4 max-w-[52px] object-contain opacity-80" /> : <span className="text-faint">killed</span>}
                    <span className="font-medium" style={{ color: colorOf(k.victim) }}>{nameOf(k.victim)}</span>
                    {k.trade && <span className="rounded-full bg-white/[0.1] px-1.5 text-2xs font-semibold text-ink">Trade</span>}
                    {k.streak >= 3 && <span className="rounded-full bg-warn/[0.16] px-1.5 text-2xs font-semibold text-warn">{k.streak >= 5 ? 'ACE' : `${k.streak}K`}</span>}
                    {k.assistants.length > 0 && <span className="text-xs text-faint">+ {k.assistants.map(nameOf).join(', ')}</span>}
                    {where && <span className="ml-auto text-xs text-faint">{where}</span>}
                  </button>
                );
              }
              const b = 'plant' in e ? r.plant! : r.defuse!;
              return (
                <button key={i} type="button" onClick={() => jump({ round: r.n, t: b.t, kind: 'plant', label: '' }, 1200)} className={cx('flex w-full items-center gap-3 px-5 py-2 text-left text-sm hover:bg-white/[0.03]', !past && 'opacity-50')}>
                  <span className="num w-10 text-xs text-faint">{clock(b.t)}</span>
                  <span className={'plant' in e ? 'text-[#ffb84d]' : 'text-[#5ab0ff]'}>{'plant' in e ? `Spike planted${r.plant?.site ? ` on ${r.plant.site}` : ''}` : 'Spike defused'}</span>
                  <span className="text-muted">by {nameOf(b.player)}</span>
                </button>
              );
            })}
          {!r.kills.length && !r.plant && <div className="px-5 py-3 text-sm text-muted">Nothing recorded this round.</div>}
        </div>
      </Panel>
    </div>
  );
}

export function ReplaysScreen({ connected }: { connected: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const closeViewer = useCallback(() => setOpen(null), []);
  useBackWhile(!!open, closeViewer);
  return (
    <div className="mx-auto max-w-[1400px] px-6 py-7 xl:px-8 m:px-4 m:pt-2">
      {!open && <PageHeader title="Replays" right={onPhone ? undefined : <FilmStrip size={22} className="text-faint" />} />}
      {open ? <Viewer key={open} id={open} onBack={() => setOpen(null)} /> : <ReplayList connected={connected} onOpen={setOpen} />}
    </div>
  );
}
