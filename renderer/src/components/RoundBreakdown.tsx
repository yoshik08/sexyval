import { useEffect, useRef, useState } from 'react';
import type { FormView, MatchAnalysisView, PlayerAnalysisView, ReasonView, RoundView } from '../../../shared/features';
import { cx } from '../lib/format';
import { peek, SavedNote, act, Btn, ErrorNote } from './kit';
import { Img, Panel, RankBadge, Skeleton } from './ui';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const swingText = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
const swingTone = (x: number) => (x >= 0.02 ? 'text-win' : x <= -0.02 ? 'text-loss' : 'text-muted');
/** ≈ Tracker Score bands: tracker.gg colours roughly the same way. */
export const trsTone = (t: number) => (t >= 750 ? 'text-win' : t >= 550 ? 'text-ink' : t >= 400 ? 'text-muted' : 'text-loss');
const ratingTone = (r: number) => (r >= 1.15 ? 'text-win' : r >= 0.95 ? 'text-ink' : 'text-loss');

const WHAT =
  'Round impact: every kill, death, plant and defuse is priced by how much it changed the round’s win chance (alive players, spike, buys), and shared among the players who caused it. +5% per round means a twentieth of a round won, every round. The round model starts from published data on 145 million rounds and is refitted on your recent matches. ≈ Tracker Score is an estimate from the four inputs tracker.gg says it uses (win, KAST, ACS, damage delta); its real formula is private.';

function Reasons({ items, tone }: { items: ReasonView[]; tone: 'good' | 'bad' }) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-col gap-1">
      {items.map((r) => (
        <li key={r.text} className="flex items-start gap-2 text-sm">
          <span className={cx('mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full', tone === 'good' ? 'bg-win' : 'bg-loss')} />
          <span className="text-pretty text-ink/90">{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

function Num({ k, v, tone }: { k: string; v: string | number; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-2xs text-faint">{k}</div>
      <div className={cx('t-num mt-0.5 text-md leading-none', tone ?? 'text-ink')}>{v}</div>
    </div>
  );
}

function PlayerCard({ p }: { p: PlayerAnalysisView }) {
  return (
    <div className={cx('rounded-2xl bg-white/[0.04] p-4', p.isMe && 'ring-1 ring-inset ring-white/20')}>
      <div className="flex items-center gap-3">
        <Img src={p.agentIcon} alt="" className="h-9 w-9 shrink-0 rounded-lg bg-white/5" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-ink">
            {p.name ?? 'Player'}
            {p.tag && <span className="text-muted">#{p.tag}</span>}
            {p.isMe && <span className="ml-1.5 text-2xs uppercase tracking-label text-accent">You</span>}
          </div>
          <div className="text-xs text-muted">
            {p.agentName} · {p.kills}/{p.deaths}/{p.assists} · {p.acs} ACS
          </div>
        </div>
        <RankBadge rank={p.rank} />
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        <Num k="Round impact" v={swingText(p.swing)} tone={swingTone(p.swing)} />
        <Num k="Rating" v={p.rating.toFixed(2)} tone={ratingTone(p.rating)} />
        <Num k="≈ Tracker" v={p.trs} tone={trsTone(p.trs)} />
        <Num k="KAST" v={pct(p.kast)} />
      </div>
      <div className="mt-2 grid grid-cols-4 gap-2">
        <Num k="Opening W–L" v={`${p.openingWins}–${p.openingLosses}`} />
        <Num k="Dmg Δ/round" v={`${p.ddelta >= 0 ? '+' : ''}${p.ddelta}`} tone={p.ddelta >= 0 ? 'text-ink' : 'text-loss'} />
        <Num k="Clutches" v={`${p.clutchesWon}/${p.clutchesWon + p.clutchesLost}`} />
        <Num k="Util / round" v={p.castsPerRound != null ? p.castsPerRound.toFixed(1) : '–'} />
      </div>
      {(p.praise.length > 0 || p.blame.length > 0) && (
        <div className="mt-3 flex flex-col gap-2">
          <Reasons items={p.praise.slice(0, 3)} tone="good" />
          <Reasons items={p.blame.slice(0, 3)} tone="bad" />
        </div>
      )}
    </div>
  );
}

/** One round: the win chance over time and who moved it. */
function RoundDetail({ r, players, myTeam }: { r: RoundView; players: PlayerAnalysisView[]; myTeam?: string }) {
  const name = (p?: string) => players.find((x) => x.puuid === p)?.name ?? 'Player';
  const mine = (wpAtt: number) => (myTeam === r.attackers ? wpAtt : 1 - wpAtt);
  const points = [r.wpStart, ...r.events.map((e) => e.wp)].map(mine);
  const W = 300;
  const H = 64;
  const path = points.map((v, i) => `${i ? 'L' : 'M'}${((i / Math.max(1, points.length - 1)) * W).toFixed(1)},${(H - v * H).toFixed(1)}`).join(' ');
  return (
    <div className="mt-3 rounded-2xl bg-white/[0.03] p-4">
      <div className="flex items-baseline justify-between gap-3">
        <div className="text-sm font-medium text-ink">
          Round {r.n + 1} · {r.won ? 'won' : r.won === false ? 'lost' : '–'} · {myTeam === r.attackers ? 'attack' : 'defense'}
        </div>
        <div className="text-xs text-faint">
          Buys: {Object.entries(r.buys).map(([t, b]) => `${t === myTeam ? 'you' : 'them'} ${b}`).join(' · ')}
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-16 w-full" preserveAspectRatio="none" aria-label="Your team’s win chance during the round">
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="currentColor" className="text-white/10" strokeDasharray="3 3" />
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2" className={r.won ? 'text-win' : 'text-loss'} vectorEffect="non-scaling-stroke" />
      </svg>
      <ol className="mt-2 flex flex-col gap-1 text-sm">
        <li className="text-xs text-faint">Start: your side {pct(points[0])} to win</li>
        {r.events.map((e, i) => {
          const good = (myTeam === r.attackers ? e.delta : -e.delta) >= 0;
          const text =
            e.kind === 'kill' ? `${name(e.actor)} killed ${name(e.victim)}` : e.kind === 'plant' ? `${name(e.actor)} planted` : e.kind === 'defuse' ? `${name(e.actor)} defused` : r.won ? 'Round won' : 'Round lost';
          return (
            <li key={i} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-ink/90">
                <span className="num mr-2 text-2xs text-faint">{e.kind === 'end' ? '' : `${Math.round(e.t / 1000)}s`}</span>
                {text}
              </span>
              <span className={cx('num shrink-0 text-xs', good ? 'text-win' : 'text-loss')}>
                {good ? '+' : '−'}
                {Math.abs(Math.round(e.delta * 100))}% → {pct(mine(e.wp))}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {[...r.players].sort((a, b) => b.swing - a.swing).map((p) => (
          <div key={p.puuid} className="flex items-center justify-between gap-2">
            <span className={cx('min-w-0 truncate', p.team === myTeam ? 'text-ink' : 'text-muted')}>
              {p.name ?? 'Player'}
              {p.tags.length > 0 && <span className="text-faint"> · {p.tags.slice(0, 2).join(', ')}</span>}
            </span>
            <span className={cx('num shrink-0', swingTone(p.swing))}>{swingText(p.swing)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A match, round by round (opened from the scoreboard). */
export function RoundBreakdown({ matchId }: { matchId: string }) {
  const [d, setD] = useState<MatchAnalysisView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void act<MatchAnalysisView>('perf:match', matchId).then((r) => live && (r.ok ? setD(r.data) : setErr(r.error)));
    return () => {
      live = false;
    };
  }, [matchId]);
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!d) return <Skeleton className="h-48" />;
  const myStory = d.myTeam ? d.story[d.myTeam] ?? [] : [];
  const won = d.teams.find((t) => t.teamId === d.myTeam)?.won;
  const round = open != null ? d.rounds.find((r) => r.n === open) : undefined;
  return (
    <div className="flex flex-col gap-4">
      {myStory.length > 0 && (
        <Panel className="p-5">
          <h3 className="t-head text-md text-ink">{won ? 'Why you won' : won === false ? 'Why you lost' : 'How it went'}</h3>
          <div className="mt-3 flex flex-col gap-1">
            <Reasons items={myStory.filter((r) => r.weight > 0).slice(0, 4)} tone="good" />
            <Reasons items={myStory.filter((r) => r.weight < 0).slice(0, 4)} tone="bad" />
          </div>
        </Panel>
      )}
      <Panel className="p-5">
        <div className="flex items-baseline justify-between">
          <h3 className="t-head text-md text-ink">Rounds</h3>
          <span className="text-xs text-faint">Tap a round · star = its biggest swing</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {d.rounds.map((r) => {
            const mvp = d.players.find((p) => p.puuid === r.mvp);
            return (
              <button
                key={r.n}
                type="button"
                onClick={() => setOpen(open === r.n ? null : r.n)}
                className={cx('press tap relative flex h-11 w-9 flex-col items-center justify-center rounded-lg text-2xs', r.won ? 'bg-win/15 text-win' : 'bg-loss/15 text-loss', open === r.n && 'ring-2 ring-white/40')}
                title={`Round ${r.n + 1}${mvp ? ` · biggest swing: ${mvp.name ?? 'player'}` : ''}`}
              >
                <span className="num">{r.n + 1}</span>
                {mvp?.isMe && <span className="text-[9px] leading-none">★</span>}
              </button>
            );
          })}
        </div>
        {round && <RoundDetail r={round} players={d.players} myTeam={d.myTeam} />}
      </Panel>
      <div className="grid grid-cols-2 gap-3 m:grid-cols-1">
        {d.players.map((p) => (
          <PlayerCard key={p.puuid} p={p} />
        ))}
      </div>
      <p className="text-pretty text-2xs text-faint">{WHAT}</p>
    </div>
  );
}

/** A player's last 25 matches, round by round (Profiles › Rounds). */
export function FormPanel({ query }: { query: string }) {
  const [f, setF] = useState<FormView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const load = async (force = false) => {
    const id = ++request.current;
    setBusy(true);
    setErr(null);
    const hit = await peek<FormView>('perf:form', query);
    if (id !== request.current) return;
    if (hit) setF(hit);
    void act<FormView>('perf:form', query, force).then((r) => {
      if (id !== request.current) return;
      setBusy(false);
      if (r.ok) setF(r.data);
      else setErr(r.error);
    });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setF(null); void load(); }, [query]);
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!f) return <Skeleton className="h-72" />;
  if (!f.matches) return <ErrorNote>No recent matches with round data yet.</ErrorNote>;
  return (
    <div className="flex flex-col gap-5">
      <SavedNote data={f} />
      <Panel className="p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="t-head text-md text-ink">Last {f.matches} matches, round by round</h3>
            <p className="mt-1 text-xs text-muted">{f.rounds} rounds replayed</p>
          </div>
          <Btn size="sm" onClick={() => load(true)} disabled={busy}>
            {busy ? 'Working…' : 'Refresh'}
          </Btn>
        </div>
        <div className="mt-4 grid grid-cols-4 gap-4 m:grid-cols-2">
          <Num k="Round impact" v={swingText(f.swing)} tone={swingTone(f.swing)} />
          <Num k="Rating" v={f.rating.toFixed(2)} tone={ratingTone(f.rating)} />
          <Num k="≈ Tracker Score" v={f.trs} tone={trsTone(f.trs)} />
          <Num k="KAST" v={pct(f.kast)} />
          <Num k="Opening duels won" v={pct(f.openingRate)} />
          <Num k="Deaths traded" v={pct(f.tradeRate)} />
          <Num k="Clutches" v={`${f.clutches.won}/${f.clutches.won + f.clutches.lost}`} />
          <Num k="Util / round" v={f.castsPerRound != null ? f.castsPerRound.toFixed(1) : '–'} />
        </div>
      </Panel>
      <div className="grid grid-cols-2 gap-4 m:grid-cols-1">
        <Panel className="p-5">
          <h3 className="t-head text-md text-ink">What wins you rounds</h3>
          <div className="mt-3">{f.strengths.length ? <Reasons items={f.strengths} tone="good" /> : <p className="text-sm text-muted">Nothing stands out yet.</p>}</div>
        </Panel>
        <Panel className="p-5">
          <h3 className="t-head text-md text-ink">What loses you rounds</h3>
          <div className="mt-3">{f.weaknesses.length ? <Reasons items={f.weaknesses} tone="bad" /> : <p className="text-sm text-muted">No recurring problem in these matches.</p>}</div>
        </Panel>
      </div>
      <Panel className="p-5">
        <h3 className="t-head text-md text-ink">Your lobbies, learned</h3>
        <p className="mt-1 text-xs text-muted">The round model refitted on these {f.rounds} rounds (published averages in brackets).</p>
        <div className="mt-3 grid grid-cols-3 gap-4">
          <Num k="First kill → round" v={pct(f.model.firstKill)} />
          <Num k="5v5 after a plant" v={pct(f.model.postPlant)} />
          <Num k="Full buy vs eco" v={pct(f.model.fullVsEco)} />
        </div>
        <p className="mt-2 text-2xs text-faint">Published: 68.6% · about 70% · 85.0%</p>
      </Panel>
      {f.mates.length > 0 && (
        <Panel className="p-5">
          <h3 className="t-head text-md text-ink">Teammates (2+ games with you)</h3>
          <div className="mt-3 flex flex-col divide-y divide-white/[0.06]">
            {f.mates.map((m) => (
              <div key={m.puuid} className="py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-sm font-medium text-ink">
                    {m.name ?? 'Teammate'}
                    {m.tag && <span className="text-muted">#{m.tag}</span>}
                  </span>
                  <span className={cx('shrink-0 text-xs font-medium', ratingTone(m.rating))}>{m.verdict}</span>
                </div>
                <div className="mt-0.5 text-xs text-muted">
                  {m.games} games · {m.wins} won · impact <span className={swingTone(m.swing)}>{swingText(m.swing)}</span> · rating {m.rating.toFixed(2)} · ≈ Tracker <span className={trsTone(m.trs)}>{m.trs}</span>
                </div>
                <div className="mt-2 flex flex-col gap-1">
                  <Reasons items={m.praise.slice(0, 2)} tone="good" />
                  <Reasons items={m.blame.slice(0, 2)} tone="bad" />
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}
      <Panel className="p-5">
        <h3 className="t-head text-md text-ink">Match by match</h3>
        <div className="mt-3 flex flex-col divide-y divide-white/[0.06]">
          {f.recent.map((m) => (
            <div key={m.matchId} className="flex items-center gap-3 py-2.5">
              <Img src={m.agentIcon} alt="" className="h-8 w-8 shrink-0 rounded-md bg-white/5" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2 text-sm">
                  <span className={cx('font-semibold', m.result === 'W' ? 'text-win' : m.result === 'L' ? 'text-loss' : 'text-muted')}>{m.score}</span>
                  <span className="truncate text-ink">{m.mapName}</span>
                </div>
                <div className="truncate text-xs text-muted">{m.worst && m.rating < 1 ? m.worst : (m.top ?? m.worst ?? '')}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className={cx('t-num text-sm', trsTone(m.trs))}>≈{m.trs}</div>
                <div className={cx('num text-2xs', swingTone(m.swing))}>{swingText(m.swing)}</div>
              </div>
            </div>
          ))}
        </div>
      </Panel>
      <p className="text-pretty text-2xs text-faint">{WHAT}</p>
    </div>
  );
}
