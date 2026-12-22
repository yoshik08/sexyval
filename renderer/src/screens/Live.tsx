import { liveName, selectRank } from '../../../shared/pregameRoster';
import { onPhone } from '../lib/platform';
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { AppState, CoreGameView, LiveDensity, MatchResult, PlayerRow, PlayerSummary, PregameView, QueueView } from '../../../shared/types';
import { fullRows, summarizePlayer, type ProfilePage } from '../../../shared/last5';
import { queueTag } from '../../../shared/queues';
import { clock, cx, kd, useNow } from '../lib/format';
import { ArrowRight, Lock } from '../lib/icons';
import { lockIn, staggerIn } from '../lib/motion';
import { openPlayer, saveSettings, useSettings } from '../lib/store';
import { Btn, useRpc } from '../components/kit';
import { Img, Last5Pips, Panel, SectionTitle, Segmented, SideBadge, Skeleton, tint } from '../components/ui';
import { ExpandPanel, missingLiveName, Mains, PartyBar, PartyChip, PlayerDetail, RankPair, rowHandlers, ScoreBadge, useDensity, useExpansion } from '../components/players';
import { CopyLobby, PlayerName } from '../components/PlayerName';
import { EncounterChip } from '../components/Encounter';

export function LiveScreen({ state, onLoadout }: { state: AppState | null; onLoadout: () => void }) {
  if (!state) return <Waiting message="Starting…" />;
  const { conn, phase } = state;
  if (conn.status === 'waiting' || conn.status === 'connecting') return <Waiting message={conn.message} />;
  // Only Live needs the game process; every other tab works from tokens alone.
  // Phone: the game runs on the PC, so Live keeps your recent form on screen until a match starts there.
  if (!conn.valorant) return onPhone ? <Idle state={state} closed /> : <Waiting message="Valorant is closed. Store, Collection, Loadout, Missions, Career and Hub still work." />;
  if (phase === 'pregame' && state.pregame) return <AgentSelect v={state.pregame} onLoadout={onLoadout} />;
  if (phase === 'ingame' && state.coregame) return <InGame v={state.coregame} />;
  return <Idle state={state} />;
}

/** Compact / Detailed (and Auto) for the player rows, remembered in settings. */
function DensityToggle() {
  const s = useSettings();
  return (
    <Segmented<LiveDensity>
      size="sm"
      value={s?.liveDensity ?? 'auto'}
      options={[
        ['auto', 'Auto'],
        ['compact', 'Compact'],
        ['detailed', 'Detailed'],
      ]}
      onChange={(v) => void saveSettings({ liveDensity: v })}
    />
  );
}

function QueueBanner({ q }: { q: QueueView }) {
  const now = useNow(1000);
  const secs = q.enteredAt ? Math.max(0, (now - q.enteredAt) / 1000) : null;
  return (
    <Panel className="mb-6 flex items-center justify-between gap-6 px-6 py-5 m:mb-4 m:gap-3 m:px-4 m:py-4">
      <div className="flex min-w-0 items-center gap-3.5">
        <span className="pulse-dot h-2.5 w-2.5 shrink-0 rounded-full bg-win" />
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="t-head text-lg text-ink m:text-md">In queue · {q.queueName}</span>
            {q.rrPenalty != null && q.rrPenalty > 0 && (
                  <span data-rr-penalty className="rounded-full bg-loss/[0.14] px-2.5 py-1 text-2xs font-semibold text-loss" title="Riot’s RR penalty for this party (SkillDisparityRRPenalty): every player earns and loses this much less RR">
                    RR −{Math.round(q.rrPenalty * 100)}%
                  </span>
                )}
          </div>
          <div className="text-pretty mt-0.5 text-sm text-muted m:text-xs">Agent select opens here the moment a match is found.</div>
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div data-queue-time className="t-num text-[40px] leading-none text-ink m:text-[30px]">{secs != null ? clock(secs) : '--'}</div>
        <div className="mt-1.5 text-xs text-muted">in queue</div>
      </div>
    </Panel>
  );
}

function Waiting({ message }: { message: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 pb-10 text-center">
      <svg viewBox="0 0 120 120" className="h-32 w-32" aria-hidden>
        <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,0.1)" />
        <circle cx="60" cy="60" r="34" fill="none" stroke="rgba(255,255,255,0.08)" />
        <circle cx="60" cy="60" r="16" fill="none" stroke="rgba(255,255,255,0.07)" />
        <circle className="radar-ping" cx="60" cy="60" r="40" fill="none" stroke="rgba(255,255,255,0.55)" />
        <g className="radar-sweep">
          <path d="M60 60 L60 8 A52 52 0 0 1 104 34 Z" fill="url(#sweep)" />
        </g>
        <circle cx="60" cy="60" r="3" fill="#fff" />
        <defs>
          <linearGradient id="sweep" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="rgba(255,255,255,0.28)" />
            <stop offset="1" stopColor="rgba(255,255,255,0)" />
          </linearGradient>
        </defs>
      </svg>
      <h1 className="t-title mt-8 text-[30px]">Waiting for Valorant</h1>
      <p className="text-pretty mt-2.5 max-w-sm text-md text-muted">{message}</p>
      <p className="mt-1.5 text-sm text-faint">Checking every few seconds. Start the game and this page fills in by itself.</p>
    </div>
  );
}

// ---------------- Idle ----------------

/** One row of the "Last five matches" panel, from the loop's last five (desktop) or a competitive page (phone). */
interface Last5Line {
  matchId: string;
  result: MatchResult;
  agentIcon?: string;
  agentName?: string;
  map?: string;
  queueTag: string;
  kills: number;
  deaths: number;
  assists: number;
  acs: number;
  score: string;
}

/**
 * Phone (2.3): your last five competitive matches, since that's what moves your rank. One history request for the
 * competitive queue plus five match details, which are usually on disk already; refreshed when a new match lands in
 * the loop's last five. Desktop is unchanged: the loop's last five of any queue.
 */
function usePhoneLast5(state: AppState): { lines: Last5Line[]; summary?: PlayerSummary; done: boolean } | null {
  const puuid = state.conn.puuid ?? '';
  const comp = useRpc<ProfilePage>('profile:more', [puuid, 0, 'competitive', 5], onPhone && !!puuid && state.conn.status === 'connected');
  const latest = state.me?.last5.matches[0]?.matchId;
  const seen = useRef(latest);
  const { reload } = comp;
  useEffect(() => {
    if (!onPhone || !latest || seen.current === latest) return;
    const had = seen.current;
    seen.current = latest;
    if (had) void reload();
  }, [latest, reload]);
  if (!onPhone) return null;
  const fromPage = comp.data && comp.data.puuid === puuid ? fullRows(comp.data.matches).slice(0, 5).map((m): Last5Line => ({ matchId: m.matchId, result: m.result, agentIcon: m.agentIcon, agentName: m.agentName, map: m.mapName, queueTag: m.queueTag, kills: m.kills, deaths: m.deaths, assists: m.assists, acs: m.acs, score: m.score })) : null;
  // Until the competitive page answers, paint the competitive ones already in the loop's last five.
  const lines = fromPage ?? (state.me?.last5.matches ?? []).filter((m) => m.queueTag === queueTag('competitive')).map(toLine);
  return { lines, summary: lines.length ? summarizePlayer(lines) : undefined, done: !!fromPage || !!comp.error };
}

const toLine = (m: PlayerRow['last5']['matches'][number]): Last5Line => ({ matchId: m.matchId, result: m.result, agentIcon: m.agent?.icon, agentName: m.agent?.name, map: m.map, queueTag: m.queueTag, kills: m.kills, deaths: m.deaths, assists: m.assists, acs: m.acs, score: m.score });

function Idle({ state, closed }: { state: AppState; closed?: boolean }) {
  const me = state.me;
  const phone = usePhoneLast5(state);
  const lines = phone ? phone.lines : (me?.last5.matches ?? []).map(toLine);
  const summary = phone ? phone.summary : me?.last5.summary;
  const done = phone ? phone.done : me?.last5.status === 'done';
  return (
    <div className="mx-auto max-w-[1180px] px-6 xl:px-10 pb-16 pt-6 m:px-4 m:pt-2">
      <div className="mb-8 flex items-end justify-between gap-8 m:mb-5 m:flex-col m:items-start m:gap-1.5">
        <h1 className="t-title text-page m:text-[26px]">
          {onPhone ? 'Live' : me?.name ? <PlayerName name={me.name} tag={me.tag} tagClassName="ml-2 text-faint" /> : <Skeleton className="h-9 w-48" />}
        </h1>
        <p className="max-w-xs text-right text-sm text-muted m:max-w-none m:text-left">{closed ? 'Valorant isn’t open on your PC. Queue up and agent select and the live match show up here on their own.' : state.phase === 'queue' ? 'Searching for a match.' : 'You are in the menus. Agent select and live matches show up here on their own.'}</p>
      </div>
      {state.phase === 'queue' && state.queue && <QueueBanner q={state.queue} />}
      <div className="grid grid-cols-[minmax(0,1fr)_clamp(260px,26vw,340px)] items-start gap-5 xl:gap-6 m:grid-cols-1">
        <Panel>
          <div className="flex items-center justify-between px-6 pb-2 pt-5 m:flex-col m:items-start m:gap-1 m:px-4">
            <h2 className="t-head text-md">Last five matches</h2>
            {summary && (
              <span className="num text-sm text-muted">
                <span className="text-win">{summary.wins}W</span> <span className="text-loss">{summary.losses}L</span> · K/D <span className="text-ink">{kd(summary.kd)}</span> · ACS <span className="text-ink">{summary.acs}</span>
              </span>
            )}
          </div>
          <div className="px-3 pb-3">
            {lines.length
              ? lines.map((m) => (
                  <div key={m.matchId} className="grid grid-cols-[6px_40px_minmax(0,1fr)_76px_64px_52px] items-center gap-3 xl:gap-3.5 rounded-2xl px-3 py-2.5 hover:bg-white/[0.04] m:grid-cols-[6px_40px_minmax(0,1fr)_auto_auto] m:gap-2.5 m:px-2">
                    <span className={cx('h-8 w-1.5 rounded-full', m.result === 'W' ? 'bg-win' : m.result === 'L' ? 'bg-loss' : 'bg-faint')} />
                    <Img src={m.agentIcon} alt={m.agentName ?? ''} className="h-10 w-10 rounded-xl bg-white/5" />
                    <div className="min-w-0">
                      <div className="truncate text-md font-semibold">{m.map ?? 'Unknown'}</div>
                      <div className="truncate text-xs text-muted">
                        {m.agentName ?? '—'} · {m.queueTag}
                      </div>
                    </div>
                    <div className="num text-right text-sm">
                      {m.kills}/{m.deaths}/{m.assists}
                    </div>
                    <div className="num text-right text-sm text-muted m:hidden">{m.acs ? `${m.acs} ACS` : '–'}</div>
                    <div className={cx('t-num text-right text-md', m.result === 'W' ? 'text-win' : m.result === 'L' ? 'text-loss' : 'text-muted')}>{m.score}</div>
                  </div>
                ))
              : Array.from({ length: 5 }, (_, i) => (
                  <div key={i} className="flex items-center gap-3 px-3 py-3">
                    {done ? (
                      i === 0 ? <span className="text-sm text-muted">{phone ? 'No recent competitive matches.' : 'No recent matches.'}</span> : null
                    ) : (
                      <>
                        <Skeleton className="h-10 w-10 rounded-xl" />
                        <Skeleton className="h-4 w-40" />
                        <Skeleton className="ml-auto h-4 w-16" />
                      </>
                    )}
                  </div>
                ))}
          </div>
        </Panel>
        <Panel className="p-6">
          <h2 className="t-head text-md">Starting side</h2>
          <p className="text-pretty mt-2 text-sm text-muted">
            <span className="text-ink">Red attacks first, Blue defends first.</span> {onPhone ? 'Agent select shows your side here, with every visible player’s rank.' : 'Agent select shows your side, and the overlay can show it over the game.'}
          </p>
          <p className="mt-3 text-xs text-faint">Checked on competitive matches; other spike queues are assumed to match.</p>
        </Panel>
      </div>
    </div>
  );
}

// ---------------- Agent select ----------------

function PhaseTimer({ endsAt }: { endsAt?: number }) {
  const now = useNow(250);
  if (!endsAt) return <span className="t-num text-[48px] leading-none text-faint">--</span>;
  const secs = Math.ceil(Math.max(0, endsAt - now) / 1000);
  return <span className={cx('t-num text-[56px] leading-none', secs <= 10 ? 'text-warn' : 'text-ink')}>{secs}</span>;
}

function LiveName({ p, card = false }: { p: PlayerRow; card?: boolean }) {
  if (p.name) return <PlayerName name={p.name} tag={p.tag} />;
  if (!missingLiveName(p)) return <Skeleton className={card ? 'mt-1 h-3.5 w-24' : 'h-3.5 w-28'} />;
  return <bdi title={p.recentName ? 'Name from a recent match' : 'Checking the Riot ID'}>{liveName(p, !card)}</bdi>;
}

function AllyCard({ p, open, x }: { p: PlayerRow; open: boolean; x: ReturnType<typeof useExpansion> }) {
  const ref = useRef<HTMLDivElement>(null);
  const prev = useRef(p.selectionState);
  useEffect(() => {
    if (p.selectionState === 'locked' && prev.current !== 'locked') lockIn(ref.current);
    prev.current = p.selectionState;
  }, [p.selectionState]);
  const locked = p.selectionState === 'locked';
  const picking = p.selectionState === 'selected';
  return (
    <div
      ref={ref}
      data-row
      {...rowHandlers(p.puuid, open, x, true)}
      className={cx(
        'relative flex flex-col overflow-hidden rounded-[26px] bg-surface ring-1 ring-inset transition-shadow duration-[420ms] ease-out',
        locked ? 'ring-def/45' : 'ring-white/[0.07]',
        p.isMe && 'shadow-[0_0_0_1px_rgba(255,255,255,0.28)]',
        'cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-white/60',
      )}
    >
      <div className="relative h-[208px] overflow-hidden" style={{ background: locked ? `radial-gradient(ellipse 80% 70% at 50% 85%, ${tint('#5ad8c6', 0.22)}, transparent 70%)` : 'linear-gradient(to bottom, rgba(255,255,255,0.04), transparent)' }}>
        {p.agent?.portrait ? (
          <Img src={p.agent.portrait} alt={p.agent.name} className={cx('absolute left-1/2 top-2 h-[310px] max-w-none -translate-x-1/2 object-cover object-top transition-[filter,opacity] duration-[420ms]', !locked && 'opacity-60 saturate-50')} />
        ) : (
          <div className="flex h-full items-center justify-center">
            <span className="text-sm text-faint">Choosing…</span>
          </div>
        )}
        <div data-portrait className="absolute inset-0" />
        <div data-flash className="pointer-events-none absolute inset-0 bg-def opacity-0 mix-blend-screen" />
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-surface to-transparent" />
        <span className={cx('absolute left-3.5 top-3.5 rounded-full px-2.5 py-1 text-xs font-semibold', locked ? 'bg-white text-black' : picking ? 'bg-white/15 text-ink' : 'bg-black/40 text-faint')}>{locked ? 'Locked' : picking ? 'Picking' : 'Waiting'}</span>
        {p.isMe && <span className="absolute right-3.5 top-3.5 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold text-ink">You</span>}
        <PartyBar p={p} />
      </div>
      <div className="flex flex-1 flex-col gap-2.5 px-4 pb-4">
        <div className="min-w-0">
          <div className="t-head truncate text-[19px]">{p.agent?.name ?? '—'}</div>
          <div className="whitespace-normal [overflow-wrap:anywhere] text-sm text-muted">
            <LiveName p={p} card />
          </div>
          {missingLiveName(p) && !!p.accountLevel && <div className="text-xs text-faint">Level {p.accountLevel}</div>}
          {!p.isMe && <div className="mt-1"><EncounterChip puuid={p.puuid} /></div>}
          {p.partyGroup && <div className="mt-1.5"><PartyChip p={p} /></div>}
        </div>
        <div className="mt-auto flex flex-col gap-2.5 border-t border-white/[0.07] pt-3">
          <div className="flex items-center justify-between gap-2">
            <RankPair p={p} open={open} />
            <ScoreBadge p={p} />
          </div>
          <div className="flex items-center justify-between gap-2">
            <Last5Pips last5={p.last5} size="sm" />
            <Mains p={p} compact />
          </div>
        </div>
        <ExpandPanel open={open}>
          <PlayerDetail p={p} narrow open={open} />
        </ExpandPanel>
      </div>
    </div>
  );
}

function EnemyRanks({ v }: { v: PregameView }) {
  if (!v.enemies?.length) return null;
  return (
    <section aria-label="Enemy ranks" className="mb-5">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="t-head text-md">Enemy ranks</h2>
        <span className="text-xs text-muted">{v.enemies.length}/{v.enemySize} players visible</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {v.enemies.map((p) => {
          const rank = selectRank(p);
          const peak = p.mmr?.status === 'done' ? p.mmr.peak : undefined;
          const label = rank?.name ?? (p.mmr?.status === 'done' ? 'Unrated' : p.mmr?.status === 'error' ? 'Unavailable' : 'Loading…');
          return (
            <button key={p.puuid} type="button" title="Open full profile" onClick={() => openPlayer('profiles', p.puuid)}
              className="flex min-w-0 max-w-full flex-wrap items-center gap-2 rounded-2xl bg-white/[0.06] px-3 py-2 text-left hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/50">
              {rank?.icon && <Img src={rank.icon} alt="" className="h-7 w-7 shrink-0 object-contain" />}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink">{label}</div>
                <div className="max-w-[200px] whitespace-normal text-xs text-muted [overflow-wrap:anywhere]">
                  <bdi>{liveName(p)}{p.name && p.tag && `#${p.tag}`}</bdi>
                </div>
                {peak?.rank && <div className="mt-0.5 flex items-center gap-1 text-xs text-muted" title={peak.act}>
                  {peak.rank.icon && <Img src={peak.rank.icon} alt="" className="h-4 w-4" />}
                  Peak {peak.rank.name}
                </div>}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Below this the five portrait cards are too narrow to read and push the enemy team off the screen: rows instead. */
const CARDS_WIDE = '(min-width: 1500px) and (min-height: 860px)';
function useCards(): boolean {
  return useSyncExternalStore(
    (fn) => {
      const q = window.matchMedia(CARDS_WIDE);
      q.addEventListener('change', fn);
      return () => q.removeEventListener('change', fn);
    },
    () => !onPhone && window.matchMedia(CARDS_WIDE).matches,
  );
}

function EnemyLocks({ v, className }: { v: PregameView; className?: string }) {
  return (
    <div className={cx('flex flex-wrap items-center justify-between gap-4 rounded-[26px] bg-surface px-6 py-5 ring-1 ring-inset ring-white/[0.07] m:flex-col m:items-start m:gap-4 m:px-5', className)}>
      <div>
        <div className="t-head text-md">Enemy team</div>
        <div className="mt-1 text-sm text-muted">Riot hasn’t shared opponent IDs yet. Ranks will appear when the roster arrives.</div>
      </div>
      <div className="flex items-center gap-6 m:w-full m:justify-between m:gap-3">
        <div className="flex gap-2 m:gap-1.5">
          {Array.from({ length: Math.max(v.enemySize, 1) }, (_, i) => (
            <div key={i} className={cx('flex h-11 w-9 items-center justify-center rounded-xl transition-colors duration-[320ms] ease-out', i < v.enemyLocked ? 'bg-atk/20 text-atk' : 'bg-white/[0.05] text-transparent')}>
              <Lock size={15} weight="fill" />
            </div>
          ))}
        </div>
        <div className="t-num w-[96px] text-right text-[26px]">
          {v.enemyLocked}/{v.enemySize}
          <span className="ml-1.5 text-xs font-normal text-muted">locked</span>
        </div>
      </div>
    </div>
  );
}

function AgentSelect({ v, onLoadout }: { v: PregameView; onLoadout: () => void }) {
  const grid = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const s = useSettings();
  const density = useDensity(s?.liveDensity ?? 'auto', root, v.allies.length, false);
  const x = useExpansion(density);
  const cards = useCards();
  const locked = v.allies.filter((p) => p.selectionState === 'locked').length;
  useLayoutEffect(() => staggerIn(grid.current), [v.matchId]);
  return (
    <div ref={root} className="flex min-h-full flex-col">
      <div className="relative h-[clamp(150px,22vh,232px)] shrink-0 overflow-hidden m:h-auto">
        <Img src={v.map?.splash} alt={v.map?.name ?? ''} className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-r from-black via-black/80 to-black/20" />
        <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black to-transparent" />
        <div className="relative flex h-full items-end justify-between px-6 xl:px-10 pb-7 m:flex-col m:items-stretch m:gap-5 m:px-4 m:pb-5 m:pt-[calc(var(--sat)+20px)]">
          <div className="min-w-0">
            <h1 className="t-display text-hero m:text-[46px]">{v.map?.name ?? 'Unknown map'}</h1>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <Chip strong>Agent select</Chip>
              <Chip>{v.modeName}</Chip>
              <Chip>{v.queueTag}</Chip>
              <Chip>Team {v.allyTeamId || '?'}</Chip>
            </div>
          </div>
          <div className="flex shrink-0 items-end gap-6 xl:gap-8 m:items-center m:justify-between">
            <div className="text-right m:text-left">
              <PhaseTimer endsAt={v.phaseEndsAt} />
              <div className="mt-1.5 text-xs text-muted">seconds left</div>
            </div>
            <div className="flex flex-col items-end gap-2.5">
              <SideBadge side={v.side} large={onPhone || cards} />
              <Btn size="sm" tone="ghost" onClick={onLoadout}>
                Loadout and skins <ArrowRight size={13} weight="bold" />
              </Btn>
            </div>
          </div>
        </div>
      </div>

      <div className="px-6 xl:px-10 pb-10 pt-7 m:px-4 m:pt-5">
        {(onPhone || cards) && <EnemyRanks v={v} />}
        {!onPhone && !cards ? (
          <>
            <SectionTitle right={<DensityToggle />}>Agent select</SectionTitle>
            <div ref={grid} className="grid grid-cols-2 items-start gap-4">
              <TeamColumn title={`Your team · ${locked}/${v.allies.length} locked`} rows={v.allies} tone="ally" density={density} />
              {v.enemies?.length ? <TeamColumn title={`Enemy team · ${v.enemyLocked}/${v.enemySize} locked`} rows={v.enemies} tone="enemy" density={density} /> : <EnemyLocks v={v} />}
            </div>
          </>
        ) : onPhone ? (
          // Phone: the in-game rows (agent, name, ranks, SV Score, last five, tap for more), so the whole team fits
          // one screen with the side and the timer above it.
          <div ref={grid}>
            <TeamColumn title={`Your team · ${locked}/${v.allies.length} locked`} rows={v.allies} tone="ally" density="compact" />
          </div>
        ) : (
          <>
            <SectionTitle right={<DensityToggle />}>Your team</SectionTitle>
            <div ref={grid} className="grid grid-cols-5 items-start gap-3 xl:gap-4 m:grid-cols-2">
              {v.allies.map((p) => (
                <AllyCard key={p.puuid} p={p} open={x.isOpen(p.puuid)} x={x} />
              ))}
            </div>
          </>
        )}

        {!onPhone && !cards ? null : v.enemies?.length ? (
          <div className="mt-7">
            <TeamColumn title={`Enemy team · ${v.enemyLocked}/${v.enemySize} locked`} rows={v.enemies} tone="enemy" density={onPhone ? 'compact' : density} />
          </div>
        ) : (
          <EnemyLocks v={v} className="mt-7" />
        )}
      </div>
    </div>
  );
}

function Chip({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  return <span className={cx('rounded-full px-3 py-1 text-xs font-semibold', strong ? 'bg-white text-black' : 'bg-white/[0.12] text-ink')}>{children}</span>;
}

// ---------------- In game ----------------

const COLS = 'ig-cols';

/** Compact line: agent, name#tag, current + peak rank, SV Score, last-5 pips. Everything else is in tooltips or the expanded panel. */
function PlayerLine({ p, open, x, enemy }: { p: PlayerRow; open: boolean; x: ReturnType<typeof useExpansion>; enemy?: boolean }) {
  if (onPhone) return <PlayerLinePhone p={p} open={open} x={x} enemy={enemy} />;
  return (
    <div
      data-row
      {...rowHandlers(p.puuid, open, x, true)}
      className={cx('relative mx-2 rounded-2xl px-2.5 py-2 outline-none transition-colors duration-160', p.isMe && 'bg-white/[0.05]', 'cursor-pointer hover:bg-white/[0.03] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/50', open && !p.isMe && 'bg-white/[0.03]')}
    >
      <PartyBar p={p} />
      <div className={COLS}>
        <div className="flex min-w-0 items-center gap-3">
          <Img src={p.agent?.icon} alt={p.agent?.name ?? ''} className="h-9 w-9 shrink-0 rounded-xl bg-white/5" fallback={<div className="h-9 w-9 shrink-0 rounded-xl bg-white/5" />} />
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                <LiveName p={p} />
              </span>
              {p.isMe && <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-2xs font-semibold text-ink">You</span>}
              <PartyChip p={p} enemy={enemy} />
              <EncounterChip puuid={p.puuid} skip={p.isMe} />
            </div>
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
              <span className="truncate">
                {p.selectionState === 'locked' ? <span className="font-semibold text-def">Locked · </span> : p.selectionState ? <span className="text-faint">{p.selectionState === 'selected' ? 'Picking · ' : 'Choosing · '}</span> : null}
                {missingLiveName(p) && !p.recentName && p.agent?.name ? liveName(p, false) : p.agent?.name ?? '—'}
                {!!p.accountLevel && <span className="ig-lvl text-faint"> · Lv {p.accountLevel}</span>}
              </span>
              <Mains p={p} compact />
            </div>
          </div>
        </div>
        <RankPair p={p} open={open} />
        <ScoreBadge p={p} className="justify-self-end" />
        <Last5Pips last5={p.last5} />
      </div>
      <ExpandPanel open={open}>
        <PlayerDetail p={p} open={open} />
      </ExpandPanel>
    </div>
  );
}

/** Phone: two lines so names never truncate to three letters. Name and rank; agent, SV/≈TRS and the last five. */
function PlayerLinePhone({ p, open, x, enemy }: { p: PlayerRow; open: boolean; x: ReturnType<typeof useExpansion>; enemy?: boolean }) {
  return (
    <div data-row {...rowHandlers(p.puuid, open, x, true)} className={cx('relative mx-1.5 rounded-2xl px-2.5 py-2.5 outline-none', p.isMe && 'bg-white/[0.05]', open && !p.isMe && 'bg-white/[0.03]')}>
      <PartyBar p={p} />
      <div className="flex items-center gap-3">
        <Img src={p.agent?.icon} alt={p.agent?.name ?? ''} className={cx('h-11 w-11 shrink-0 rounded-xl bg-white/5 transition-opacity duration-320', p.selectionState && p.selectionState !== 'locked' && 'opacity-50')} fallback={<div className="h-11 w-11 shrink-0 rounded-xl bg-white/5" />} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[15px] font-medium">
              <span className="min-w-0 truncate">
                <LiveName p={p} />
              </span>
              {p.isMe && <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-2xs font-semibold text-ink">You</span>}
              <PartyChip p={p} enemy={enemy} />
            </div>
            <RankPair p={p} open={open} />
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs text-muted">
              {/* Agent select: whether they've locked in yet. */}
              {p.selectionState === 'locked' ? <span className="font-semibold text-def">Locked · </span> : p.selectionState ? <span className="text-faint">{p.selectionState === 'selected' ? 'Picking · ' : 'Choosing · '}</span> : null}
              {missingLiveName(p) && !p.recentName && p.agent?.name ? liveName(p, false) : p.agent?.name ?? '—'}
              {!!p.accountLevel && <span className="text-faint"> · Lv {p.accountLevel}</span>}
            </span>
            <div className="flex shrink-0 items-center gap-3">
              <Mains p={p} compact />
              <ScoreBadge p={p} className="text-right" />
              <Last5Pips last5={p.last5} size="sm" />
            </div>
          </div>
        </div>
      </div>
      <ExpandPanel open={open}>
        <PlayerDetail p={p} narrow open={open} />
      </ExpandPanel>
    </div>
  );
}

function TeamColumn({ title, rows, tone, density }: { title: string; rows: PlayerRow[]; tone: 'ally' | 'enemy'; density: 'compact' | 'detailed' }) {
  const x = useExpansion(density);
  return (
    <Panel className="ig-team overflow-visible">
      <div className="flex items-center gap-2.5 px-5 pb-2 pt-5 m:px-4 m:pt-4">
        <span className={cx('h-2.5 w-2.5 rounded-full', tone === 'ally' ? 'bg-def' : 'bg-atk')} />
        <h2 className="t-head text-md">{title}</h2>
      </div>
      <div className={cx(COLS, 'mx-2 px-2.5 py-1.5 text-xs text-faint m:hidden')}>
        <span>Player</span>
        <span title="Current rank · peak">Rank</span>
        <span className="text-right">SV</span>
        <span>Last 5</span>
      </div>
      <div className="pb-2">{rows.length ? rows.map((p) => <PlayerLine key={p.puuid} p={p} open={x.isOpen(p.puuid)} x={x} enemy={tone === 'enemy'} />) : <div className="px-5 py-6 text-sm text-muted">No players reported.</div>}</div>
    </Panel>
  );
}

function InGame({ v }: { v: CoreGameView }) {
  const wrap = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const s = useSettings();
  const density = useDensity(s?.liveDensity ?? 'auto', root, v.myTeam.length + v.enemyTeam.length, true);
  useLayoutEffect(() => staggerIn(wrap.current), [v.matchId]);
  return (
    <div ref={root} className="flex min-h-full flex-col">
      <div className="relative h-[120px] shrink-0 overflow-hidden m:h-auto">
        <Img src={v.map?.splash} alt="" className="absolute inset-0 h-full w-full object-cover opacity-60" />
        <div className="absolute inset-0 bg-gradient-to-r from-black via-black/85 to-black/30" />
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black to-transparent" />
        <div className="relative flex h-full items-end justify-between px-6 xl:px-10 pb-5 m:flex-col m:items-start m:gap-3 m:px-4 m:pb-4 m:pt-[calc(var(--sat)+20px)]">
          <h1 className="t-display text-hero-sm m:text-[40px]">{v.map?.name ?? 'Unknown map'}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Chip strong>In game</Chip>
            <Chip>{v.modeName}</Chip>
            <Chip>{v.queueTag}</Chip>
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-4 px-6 pt-5 xl:px-8 m:flex-col m:items-stretch m:gap-3 m:px-4">
        <p className="text-xs text-faint">{onPhone ? 'Tap' : 'Click'} a player for ranks, SV Score, their last five, lifetime stats and estimated MMR.</p>
        <div className="flex shrink-0 items-center gap-2">
          <CopyLobby players={[...v.myTeam.map((p) => ({ p, team: 'A' })), ...v.enemyTeam.map((p) => ({ p, team: 'B' }))].filter(({ p }) => !!p.name).map(({ p, team }) => ({ name: p.name, tag: p.tag, team }))} />
          {!onPhone && <DensityToggle />}
        </div>
      </div>
      <div ref={wrap} className={cx('grid items-start gap-4 px-6 py-5 xl:gap-5 xl:px-8 m:grid-cols-1 m:gap-3 m:px-3 m:py-4', v.ffa ? 'mx-auto w-full max-w-[860px] grid-cols-1' : 'grid-cols-2')}>
        {v.ffa ? (
          <TeamColumn title={`Players · ${v.myTeam.length + v.enemyTeam.length}`} rows={[...v.myTeam, ...v.enemyTeam]} tone="ally" density={density} />
        ) : (
          <>
            <TeamColumn title="Your team" rows={v.myTeam} tone="ally" density={density} />
            <TeamColumn title="Enemy team" rows={v.enemyTeam} tone="enemy" density={density} />
          </>
        )}
      </div>
      <p className="px-6 xl:px-10 pb-8 text-xs text-faint m:px-4">SV Score is SexyVal’s own 0–1000 rating from the last five matches (ACS, K/D, ADR, HS%, first bloods, wins). ≈ marks an estimated Tracker Score from recent scored matches. SV Score requires at least three matches with round data.</p>
    </div>
  );
}
