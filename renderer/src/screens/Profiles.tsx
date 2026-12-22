import { isCompetitive, mergeMatchPages, pageRetryDelay, type ProfilePage } from '../../../shared/last5';
import { onPhone } from '../lib/platform';
import { tierName } from '../../../shared/mmr';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Encounter, MatchDetailView, MatchRow, ProfileView } from '../../../shared/features';
import type { MmrState } from '../../../shared/types';
import { ArrowClockwise, ArrowRight, CaretLeft, MagnifyingGlass } from '../lib/icons';
import { api } from '../lib/api';
import { useDialog } from '../lib/dialog';
import { addLookup, recentLookups } from '../lib/recentLookups';
import { keep, recall } from '../lib/screenMemory';
import { onWake } from '../lib/wake';
import { pagesOf, rememberPages } from '../lib/careerPages';
import { isQuiet } from '../lib/store';
import { mergeFirstPage, mergeProfile, type SeenProfile } from '../../../shared/savedViews';
import { analyzeMatches, filterMatches, type HistoryFilter } from '../../../shared/stats';
import { queueName } from '../../../shared/queues';
import { cx } from '../lib/format';
import { Img, Panel, RankBadge, Skeleton } from '../components/ui';
import { act, Btn, ErrorNote, peek, SavedNote, TabBar } from '../components/kit';
import { TrackerButton } from '../components/players';
import { DeltaBars, HBars, LineChart } from '../components/charts';
import { LifetimeSection, MatchLine, MmrChip } from '../components/lifetime';
import { CopyLobby, PlayerName } from '../components/PlayerName';
import { EncounterChip } from '../components/Encounter';
import { FormPanel, RoundBreakdown } from '../components/RoundBreakdown';

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function Scoreboard({ matchId, myPuuid, onClose, onOpenProfile }: { matchId: string; myPuuid?: string; onClose: () => void; onOpenProfile: (puuid: string) => void }) {
  const [d, setD] = useState<MatchDetailView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<Record<string, MmrState | undefined> | null>(null);
  useEffect(() => {
    let live = true;
    void act<MatchDetailView>('profile:match', matchId).then((r) => {
      if (!live) return;
      if (!r.ok) return setErr(r.error);
      setD(r.data);
      // Peak ranks come from each player's own MMR record: fetched after the table is up.
      void act<Record<string, MmrState | undefined>>('profile:peaks', r.data.rows.map((x) => x.puuid)).then((p) => live && setPeaks(p.ok ? p.data : {}));
    });
    return () => {
      live = false;
    };
  }, [matchId]);
  const box = useRef<HTMLDivElement>(null);
  useDialog(onClose, box);
  const cols = ['Player', 'Rank', 'Peak', 'K', 'D', 'A', 'ACS', 'ADR', 'HS%', 'FB', 'Avg loadout'];
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-8 m:z-[60] m:items-stretch m:bg-black m:p-0" role="dialog" aria-modal="true" onClick={onClose}>
      <div ref={box} tabIndex={-1} aria-label="Match details" className="drawer-in max-h-full w-full max-w-[1160px] overflow-auto rounded-lg border border-line2 bg-surface outline-none m:rounded-none m:border-0 m:bg-black m:pb-[var(--sab)] m:pt-[var(--sat)]" onClick={(e) => e.stopPropagation()}>
        <div className={cx('sticky flex items-center justify-between gap-3 border-b border-line py-3', onPhone ? 'left-0 px-4' : 'top-0 z-10 bg-surface px-5')}>
          <div className="min-w-0">
            <div className="label">Match · {d?.queueTag}</div>
            <div className="whitespace-nowrap font-display text-lg font-semibold uppercase tracking-wide">
              {d?.mapName ?? '…'} {d && <span className="num ml-2 text-muted">{d.teams.map((t) => t.roundsWon).join(' – ')}</span>}
            </div>
          </div>
          <div className="flex gap-2">
            {d && !onPhone && <CopyLobby players={d.rows.map((r) => ({ name: r.name, tag: r.tag, team: r.teamId }))} />}
            <Btn onClick={onClose}>Close</Btn>
          </div>
        </div>
        {err && <div className="p-5"><ErrorNote>{err}</ErrorNote></div>}
        {!d && !err && <Skeleton className="m-5 h-64" />}
        {d && (
          <div className="m:overflow-x-auto">
          <table className="w-full text-sm m:min-w-[720px]">
            <thead>
              <tr className="border-b border-line text-left">
                {cols.map((h, i) => (
                  <th key={h} className={cx('label px-3 py-2 font-semibold', i > 2 && 'text-right')}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r, i) => {
                const teamStart = i === 0 || d.rows[i - 1].teamId !== r.teamId;
                const won = d.teams.find((t) => t.teamId === r.teamId)?.won;
                const pk = peaks?.[r.puuid];
                return (
                  <tr key={r.puuid} className={cx('border-b border-line', teamStart && i > 0 && 'border-t-2 border-t-line2')}>
                    <td className="px-3 py-1.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={cx('h-6 w-[3px] shrink-0 rounded-full', won ? 'bg-win' : 'bg-loss')} />
                        <button className="press shrink-0 rounded-sm" title="Open profile" onClick={() => onOpenProfile(r.puuid)}>
                          {r.agentIcon ? <Img src={r.agentIcon} alt={r.agentName ?? ''} className="h-7 w-7 rounded-sm" /> : <span className="block h-7 w-7 rounded-sm bg-white/5" />}
                        </button>
                        <PlayerName name={r.name} tag={r.tag} className="min-w-0 whitespace-normal [overflow-wrap:anywhere]" fallback={<span className="italic text-faint">{r.puuid === myPuuid ? 'You' : 'Name unavailable'}</span>} />
                        <EncounterChip puuid={r.puuid} skip={r.puuid === myPuuid} />
                        <button className="press ml-1 shrink-0 text-faint hover:text-ink" title="Open profile" aria-label={`Open ${r.name ?? r.agentName ?? 'player'}’s profile`} onClick={() => onOpenProfile(r.puuid)}>
                          <ArrowRight size={12} weight="bold" />
                        </button>
                      </div>
                    </td>
                    <td className="px-3"><RankBadge rank={r.rank} compact /></td>
                    <td className="px-3">
                      {!peaks ? (
                        <Skeleton className="h-6 w-6 rounded-full" />
                      ) : pk?.status === 'done' && pk.peak?.rank ? (
                        <span title={`Peak ${pk.peak.rank.name}${pk.peak.act ? ` · ${pk.peak.act}` : ''}`}>
                          <RankBadge rank={pk.peak.rank} compact />
                        </span>
                      ) : (
                        <span className="text-xs text-faint" title={pk?.status === 'error' ? 'Rank lookup failed' : 'No ranked games'}>–</span>
                      )}
                    </td>
                    <td className="num px-3 text-right">{r.kills}</td>
                    <td className="num px-3 text-right">{r.deaths}</td>
                    <td className="num px-3 text-right">{r.assists}</td>
                    <td className="num px-3 text-right">{r.acs || '–'}</td>
                    <td className="num px-3 text-right">{r.adr ?? '–'}</td>
                    <td className="num px-3 text-right">{r.hsPct != null ? `${r.hsPct}%` : '–'}</td>
                    <td className="num px-3 text-right">{r.firstBloods ?? '–'}</td>
                    <td className="num px-3 text-right text-muted">{r.avgLoadout ?? '–'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
        {d && <p className="px-5 py-3 text-xs text-faint">Click a name to copy it; the agent icon or arrow opens the profile. Peak is the player’s highest rank across acts. ADR, HS%, first bloods and economy come from per-round data; “–” means the match had none.</p>}
        {/* 2.5: every round replayed, who swung it and why (components/RoundBreakdown.tsx). */}
        {d && (
          <div className="border-t border-line p-5 m:p-3">
            <RoundBreakdown matchId={matchId} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Today's ranked session and the climb to the next rank, from Riot's competitive updates. */
function sessionFacts(profile: ProfileView) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const today = profile.rrHistory.filter((h) => h.t >= midnight.getTime());
  const net = today.reduce((a, h) => a + h.delta, 0);
  // RR sign as the result: competitive updates carry no W/L, and a draw is 0 RR.
  const w = today.filter((h) => h.delta > 0).length;
  const l = today.filter((h) => h.delta < 0).length;
  const gains = profile.rrHistory.filter((h) => h.delta > 0).map((h) => h.delta);
  const losses = profile.rrHistory.filter((h) => h.delta < 0).map((h) => -h.delta);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const avgWin = avg(gains);
  const avgLoss = avg(losses);
  const tier = profile.rank?.tier ?? 0;
  const toNext = tier >= 3 && tier < 24 ? Math.max(0, 100 - (profile.rr ?? 0)) : null;
  const winsNeeded = toNext != null && avgWin > 0 ? Math.ceil(toNext / avgWin) : null;
  // Net games needed at your recent win rate: each game is worth p·win − (1−p)·loss.
  const decided = profile.rrHistory.filter((h) => h.delta !== 0);
  const p = decided.length ? decided.filter((h) => h.delta > 0).length / decided.length : 0;
  const perGame = p * avgWin - (1 - p) * avgLoss;
  const gamesNeeded = toNext != null && perGame > 0.5 ? Math.ceil(toNext / perGame) : null;
  return { today: today.length, net, w, l, avgWin, avgLoss, tier, toNext, winsNeeded, gamesNeeded, climbing: perGame > 0.5, winShare: p, decided: decided.length };
}

function Fact({ k, v, sub, tone, title }: { k: string; v: ReactNode; sub?: string; tone?: string; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <div className="text-2xs text-muted">{k}</div>
      <div className={cx('t-num whitespace-nowrap text-md leading-tight', tone ?? 'text-ink')}>{v}</div>
      {sub && <div className="truncate text-2xs text-muted">{sub}</div>}
    </div>
  );
}

function RecentPlayers({ onOpen }: { onOpen: (puuid: string) => void }) {
  const [list, setList] = useState<Encounter[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    void act<Encounter[]>('encounters:recent').then((r) => setList(r.ok ? r.data : []));
  }, []);
  if (!list) return <Skeleton className="h-64" />;
  const shown = list.filter((e) => !q || `${e.name}#${e.tag}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Panel>
      <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
        <span className="label">Players you’ve met in 2+ matches · {list.length}</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" className="field h-8 w-44" />
      </div>
      {shown.map((e) => (
        <div key={e.puuid} className="flex items-center gap-3 border-b border-line px-5 py-2.5 last:border-b-0">
          <Img src={e.agentIcon} alt="" className="h-8 w-8 rounded-lg bg-white/5" />
          <div className="min-w-0 flex-1">
            <PlayerName name={e.name} tag={e.tag} className="min-w-0 whitespace-normal text-sm [overflow-wrap:anywhere]" fallback={<span className="text-faint">Unknown player</span>} />
            <div className="text-xs text-muted">
              {e.with ? `${e.with}× teammates (${e.winsWith}–${e.with - e.winsWith})` : ''}
              {e.with && e.against ? ' · ' : ''}
              {e.against ? `${e.against}× opponents (${e.winsAgainst}–${e.against - e.winsAgainst})` : ''}
            </div>
          </div>
          <span className="text-xs text-faint">{e.mapName ? `${e.mapName} · ` : ''}{when(e.lastAt)}</span>
          <button className="press rounded-full p-1.5 text-faint hover:bg-white/[0.08] hover:text-ink" title="Open profile" aria-label="Open profile" onClick={() => onOpen(e.puuid)}>
            <ArrowRight size={14} weight="bold" />
          </button>
        </div>
      ))}
      {!shown.length && <div className="px-5 py-6 text-sm text-muted">{list.length ? 'Nobody matches.' : 'No repeat players in your cached matches yet.'}</div>}
    </Panel>
  );
}

type Tab = 'history' | 'stats' | 'rounds' | 'lifetime' | 'people';
/** One player and queue as last seen this run: rows, how far back they go, and the filters set on them. */
type Seen = SeenProfile;
interface Look {
  queue: string;
  tab: Tab;
  filter: HistoryFilter;
}
/** "profile:get still loading" from the main process: rank, then rows as Riot answers. */
interface Part {
  query: string;
  queue: string;
  view: ProfileView;
}

/** Failed older pages in a row before Career waits for a click. */
const MAX_PAGE_FAILURES = 4;
/** Older pages read in a row without one row passing the filters: then it asks before reading on. */
const MAX_EMPTY_PAGES = 3;
/** Riot has said nothing for this long: Career says so and offers to ask again. */
const SLOW_MS = 6000;
/** Refreshes tried by itself when Riot left something out: 8, 16, 24 s apart (Home on Android does the same). */
const MAX_RETRIES = 3;
const QUEUES = ['competitive', 'unrated', 'swiftplay', 'spikerush', 'deathmatch', 'hurm', 'ggteam', 'premier'];

/** The same row as before when nothing about it changed, so the list doesn't draw it again. */
function sameRows(old: readonly MatchRow[], next: MatchRow[]): MatchRow[] {
  const by = new Map(old.map((m) => [m.matchId, m]));
  return next.map((m) => {
    const o = by.get(m.matchId);
    return o && o.rrChange === m.rrChange && o.tierAfter === m.tierAfter && o.trs === m.trs && o.agentIcon === m.agentIcon && o.mapName === m.mapName ? o : m;
  });
}

/** What Riot has sent so far, over what this screen already has for the same player and queue. */
function withPart(s: Seen | null, v: ProfileView): Seen | null {
  // A complete list (just now, or saved) stays as it is and is swapped in one go when the refresh is done.
  if (s && (!s.profile.matchesLoading || s.profile.savedAt)) return s;
  const old = s?.profile.matches ?? [];
  // Once Riot's list is known, rows shown from this PC that aren't on it go: there could be newer matches between.
  const paged = !!s?.cursor && s.cursor.nextIndex > 0;
  const keep = v.listed && !paged ? old.filter((m) => v.listed!.includes(m.matchId)) : old;
  const next = mergeProfile(s?.profile ?? null, v);
  return { profile: { ...next, listed: v.listed, matches: sameRows(old, mergeMatchPages(v.matches, keep)) }, cursor: s?.cursor };
}

/**
 * Loads one player and queue: what was on screen last time, then the saved copy, then Riot. Mounted per player
 * (key), so nothing of one player can show under another; a queue change keeps the header and swaps the rows.
 */
function usePlayer(owner: string | undefined, target: string, queue: string, connected: boolean) {
  const key = `${owner}|career|${target.toLowerCase()}|${queue}`;
  const [state, setState] = useState<{ key: string; seen: Seen | null }>(() => ({ key, seen: recall<Seen>(key) ?? null }));
  // The header (name, rank, card) is the player's, whatever the queue: it stays while the new queue's rows load.
  const header = useRef<ProfileView | null>(state.seen?.profile ?? null);
  if (state.seen && state.key === key) header.current = state.seen.profile;
  const seen = state.key === key ? state.seen : (recall<Seen>(key) ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const request = useRef(0);
  const retries = useRef(0);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const now = useRef(key);
  now.current = key;

  const update = useCallback(
    (fn: (s: Seen | null) => Seen | null) =>
      setState((s) => {
        const next = fn(s.key === key ? s.seen : (recall<Seen>(key) ?? null));
        if (next) keep(key, next);
        return { key, seen: next };
      }),
    [key],
  );

  /** After a restart: the older pages that were loaded, from this PC, once the first page is seen to join up with them. */
  const deeper = useCallback(
    async (first: ProfileView) => {
      const pages = pagesOf(`${owner}|${first.puuid}|${queue}`);
      const shown = recall<Seen>(key);
      if (!pages || !shown || shown.profile.puuid !== first.puuid || pages.ids.length <= shown.profile.matches.length) return;
      const have = new Set(shown.profile.matches.map((m) => m.matchId));
      if (!pages.ids.some((id) => have.has(id))) return;
      const r = await act<MatchRow[]>('profile:known', first.puuid, pages.ids.filter((id) => !have.has(id)));
      // One line short (the cache was cleared) and the list would have a hole: it loads page by page instead.
      if (now.current !== key || !r.ok || r.data.length !== pages.ids.filter((id) => !have.has(id)).length) return;
      update((s) => {
        if (!s || s.profile.puuid !== first.puuid || (s.cursor?.nextIndex ?? 0) >= pages.cursor.nextIndex) return s;
        return { profile: { ...s.profile, matches: mergeMatchPages(s.profile.matches, r.data) }, cursor: pages.cursor };
      });
    },
    [key, owner, queue, update],
  );

  const load = useCallback(
    async (force = false) => {
      const id = ++request.current;
      const current = () => request.current === id && now.current === key;
      setLoading(true);
      setErr(null);
      setRetryAt(null);
      // Says who is on screen, so matches the last player still waits for are dropped, and learns their id.
      let puuid: string | null = null;
      void act<string | null>('profile:viewing', target, queue).then((r) => (puuid = r.ok ? r.data : null));
      if (!recall<Seen>(key)?.profile.matches.length) {
        const hit = await peek<ProfileView>('profile:get', target, queue);
        if (!current()) return;
        if (hit) {
          update((s) => (s?.profile.matches.length ? s : { profile: hit, cursor: hit.historyCursor }));
          void deeper(hit);
        } else if (!header.current?.rank)
          void act<ProfileView>('profile:header', target).then((r) => {
            if (current() && r.ok) update((s) => (s ? { ...s, profile: mergeProfile(r.data, s.profile) } : { profile: r.data }));
          });
      }
      // Rows as they arrive, only for a list that has none yet: an update of what's on screen swaps in one go.
      const off = api.on<Part>('profile-part', (p) => {
        if (!current() || p.queue !== queue) return;
        if (p.query.toLowerCase() !== target.toLowerCase() && p.view.puuid !== (puuid ?? target.toLowerCase())) return;
        update((s) => (s && s.profile.puuid !== p.view.puuid ? s : withPart(s, p.view)));
      });
      const r = force ? await act<ProfileView>('cache:refresh', 'profile:get', target, queue) : await act<ProfileView>('profile:get', target, queue);
      off();
      if (!current()) return;
      setLoading(false);
      let missing: boolean;
      if (r.ok) {
        update((s) => {
          // Rows that came in just now are this very answer: nothing to line up with.
          const fresh = !!s && s.profile.matchesLoading && !s.profile.savedAt && !s.cursor?.nextIndex;
          const next = fresh && s!.profile.puuid === r.data.puuid ? { profile: mergeProfile(s!.profile, r.data), cursor: r.data.historyCursor } : mergeFirstPage(s, r.data);
          return { ...next, profile: { ...next.profile, listed: undefined, missing: r.data.missing, matches: sameRows(s?.profile.matches ?? [], next.profile.matches) } };
        });
        if (!r.data.matchesLoading) void deeper(r.data);
        missing = r.data.matchesLoading || !!r.data.missing || !!r.data.refreshFailed;
      } else {
        setErr(r.error);
        missing = true;
      }
      if (!missing) retries.current = 0;
      else if (retries.current < MAX_RETRIES) setRetryAt(Date.now() + 8000 * ++retries.current);
    },
    [key, target, queue, update, deeper],
  );

  useEffect(() => {
    retries.current = 0;
    void load();
    const again = () => void load();
    const offWake = onWake(again);
    const offExpired = api.on('cache:expired', again);
    const asked = request;
    return () => {
      asked.current++;
      offWake();
      offExpired();
    };
  }, [load]);
  // Riot came back (or the sign-in did): what couldn't be loaded before is asked for now.
  const was = useRef(connected);
  useEffect(() => {
    if (connected && !was.current) {
      retries.current = 0;
      void load();
    }
    was.current = connected;
  }, [connected, load]);
  useEffect(() => {
    if (retryAt == null || !connected) return;
    const t = setTimeout(() => document.visibilityState === 'visible' && void load(true), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(t);
  }, [retryAt, connected, load]);

  useEffect(() => {
    setSlow(false);
    if (!loading) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [loading, key]);
  // How far down the list goes, for the next start.
  const depth = seen && !seen.profile.matchesLoading && !seen.profile.missing && seen.cursor ? seen : null;
  useEffect(() => {
    if (depth && depth.profile.matches.length > 15) rememberPages(`${owner}|${depth.profile.puuid}|${queue}`, depth.profile.matches.map((m) => m.matchId), depth.cursor!);
  }, [depth, owner, queue]);

  return { seen, header: seen?.profile ?? header.current, err, loading, slow, load, update, willRetry: retryAt != null && connected };
}

const ROW = 'h-[57px] border-b border-line last:border-b-0';

function RowSkeleton() {
  return <RowSkeletons n={1} />;
}

function RowSkeletons({ n }: { n: number }) {
  return (
    <div aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={cx(ROW, 'flex items-center gap-3 px-5')}>
          <Skeleton className="h-8 w-1.5 rounded-[1px]" />
          <Skeleton className="h-9 w-9 rounded-sm" />
          <div className="flex-1">
            <Skeleton className="h-3.5 w-28 rounded-md" />
            <Skeleton className="mt-1.5 h-3 w-52 rounded-md" />
          </div>
          <Skeleton className="h-3.5 w-16 rounded-md" />
          <Skeleton className="h-3.5 w-12 rounded-md" />
        </div>
      ))}
    </div>
  );
}

/** Rank, today and the last ten results: what you open Career for, in one row above the matches. */
function PlayerCard({ p, rows, loading }: { p: ProfileView | null; rows: MatchRow[]; loading: boolean }) {
  const f = p ? sessionFacts(p) : null;
  const last = rows.slice(0, 10);
  const wins = last.filter((m) => m.result === 'W').length;
  const losses = last.filter((m) => m.result === 'L').length;
  const deaths = last.reduce((a, m) => a + m.deaths, 0);
  const kd = last.length ? last.reduce((a, m) => a + m.kills, 0) / Math.max(1, deaths) : null;
  const wait = <Skeleton className="mt-1 h-4 w-12 rounded-md" />;
  return (
    <Panel className="relative overflow-hidden">
      {p?.cardWide && <Img src={p.cardWide} alt="" className="absolute inset-y-0 right-0 h-full w-3/5 object-cover opacity-25 [mask-image:linear-gradient(to_right,transparent,#000)]" />}
      <div className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-8 gap-y-4 px-5 py-4 xl:px-6">
        <div className="min-w-0">
          <h2 className="t-head truncate text-lg text-ink">
            {p && (p.name || !loading) ? <PlayerName name={p.name} tag={p.tag} fallback={p.isMe ? 'You' : p.hidden ? 'Hidden' : 'Name unavailable'} /> : <Skeleton className="h-6 w-48 rounded-md" />}
          </h2>
          <div className="mt-0.5 truncate text-xs text-muted">
            {p ? [p.level ? `Level ${p.level}` : null, p.title, p.leaderboardRank ? `Leaderboard #${p.leaderboardRank}` : null].filter(Boolean).join(' · ') || ' ' : ' '}
          </div>
          <div className="mt-2.5 flex h-7 gap-2">
            {p && <TrackerButton p={{ name: p.name, tag: p.tag, incognito: !!p.hidden, isMe: p.isMe }} compact />}
            {/* The estimate reads twenty matches of its own: it waits until the ones on screen are in. */}
            {p && <MmrChip puuid={p.puuid} wait={loading && !rows.length} />}
          </div>
        </div>
        <div className="flex items-center gap-7">
          <div>
            <div className="text-2xs text-muted">Current</div>
            <div className="mt-1 flex h-7 items-center gap-2">
              {p?.rank ? (
                <>
                  <RankBadge rank={p.rank} />
                  <span className="num whitespace-nowrap text-sm text-muted">{p.rank.tier >= 3 ? `${p.rr ?? '–'} RR` : ''}</span>
                </>
              ) : loading ? (
                <Skeleton className="h-6 w-32 rounded-md" />
              ) : (
                <span className="text-sm text-faint">Rank unavailable</span>
              )}
            </div>
          </div>
          <div>
            <div className="text-2xs text-muted">Peak</div>
            <div className="mt-1 flex h-7 items-center">{p?.peak ? <RankBadge rank={p.peak} /> : loading ? <Skeleton className="h-6 w-28 rounded-md" /> : <span className="text-sm text-faint">–</span>}</div>
          </div>
        </div>
        <div className="col-span-2 grid grid-cols-[minmax(200px,1.5fr)_repeat(4,minmax(0,1fr))] items-start gap-5 border-t border-line pt-3">
          <div>
            <div className="text-2xs text-muted">Last {last.length || 10}</div>
            <div className="mt-1.5 flex h-4 items-center gap-1" aria-label={last.length ? `${wins} wins, ${losses} losses` : undefined}>
              {last.length
                ? last.map((m) => <span key={m.matchId} title={`${m.mapName ?? 'Match'} · ${m.score}`} className={cx('h-4 w-3.5 rounded-[4px]', m.result === 'W' ? 'bg-win' : m.result === 'L' ? 'bg-loss' : 'bg-faint')} />)
                : loading && <Skeleton className="h-4 w-40 rounded-md" />}
            </div>
          </div>
          <Fact k="Record" v={last.length ? `${wins}–${losses}` : loading ? wait : '–'} sub={last.length ? `${Math.round((wins / last.length) * 100)}% wins` : undefined} />
          <Fact k="K/D" v={kd != null ? kd.toFixed(2) : loading ? wait : '–'} sub={last.length ? `last ${last.length}` : undefined} />
          <Fact
            k="Ranked today"
            v={!f || (loading && !p?.rrHistory.length) ? wait : f.today ? `${f.net > 0 ? '+' : ''}${f.net} RR` : 'None'}
            tone={f && f.today && f.net > 0 ? 'text-win' : f && f.today && f.net < 0 ? 'text-loss' : undefined}
            sub={f?.today ? `${f.w}W ${f.l}L` : undefined}
          />
          <Fact
            k="To next rank"
            v={!f || (loading && !p?.rank) ? wait : f.toNext != null ? `${f.toNext} RR` : f.tier >= 24 ? 'Immortal+' : '–'}
            sub={f?.winsNeeded != null ? `≈ ${f.winsNeeded} win${f.winsNeeded === 1 ? '' : 's'}` : undefined}
            title={f?.toNext != null && f.decided ? `At your recent average of +${Math.round(f.avgWin)} per win and −${Math.round(f.avgLoss)} per loss${f.gamesNeeded != null ? `, about ${f.gamesNeeded} games at ${Math.round(f.winShare * 100)}% wins` : f.climbing ? '' : ', you’re not climbing right now'}.` : undefined}
          />
        </div>
      </div>
    </Panel>
  );
}

function Lookup({ owner, onOpen, busy }: { owner?: string; onOpen: (q: string) => void; busy: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const recent = open ? recentLookups(owner).filter((r) => r.toLowerCase().includes(q.trim().toLowerCase())) : [];
  const go = (v: string) => {
    if (!v.trim()) return;
    setOpen(false);
    setQ('');
    onOpen(v.trim());
  };
  return (
    <form
      className="relative"
      onSubmit={(e) => (e.preventDefault(), go(q))}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && open && (e.preventDefault(), setOpen(false))}
    >
      <MagnifyingGlass size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setOpen(true)} placeholder="Look up Name#TAG" aria-label="Look up a player by Riot ID" spellCheck={false} className="field w-60 pl-9 pr-16 xl:w-72" />
      <button type="submit" disabled={busy || !q.trim()} className="press absolute right-1 top-1 h-7 rounded-lg px-2.5 text-xs font-medium text-ink hover:bg-white/[0.1] disabled:text-faint">
        Look up
      </button>
      {recent.length > 0 && (
        <div className="absolute right-0 top-[calc(100%+6px)] z-30 w-full overflow-hidden rounded-xl bg-raised p-1 ring-1 ring-line2">
          <div className="px-3 pb-1 pt-1.5 text-2xs text-faint">Recent</div>
          {recent.map((r) => (
            <button key={r} type="button" onClick={() => go(r)} className="block w-full truncate rounded-lg px-3 py-1.5 text-left text-sm text-ink hover:bg-white/[0.08]">
              {r}
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

const FIELD = 'field h-8 min-w-0 py-0 text-sm';

function Career({ connected, myPuuid, target, historyQueue, onOpen, onMe }: { connected: boolean; myPuuid?: string; target: string; historyQueue: string; onOpen: (q: string) => void; onMe: () => void }) {
  const mine = target === myPuuid;
  const lookKey = `${myPuuid}|career-look|${target.toLowerCase()}`;
  // Your own Career opens on Competitive: that's what moves your rank. Others follow Settings › History queue.
  const [look, setLook] = useState<Look>(() => recall<Look>(lookKey) ?? { queue: mine ? 'competitive' : historyQueue, tab: 'history', filter: {} });
  useEffect(() => keep(lookKey, look), [lookKey, look]);
  const { queue, tab, filter } = look;
  const { seen, header, err, loading, slow, load, update, willRetry } = usePlayer(myPuuid, target, queue, connected);
  const [openMatch, setOpenMatch] = useState<string | null>(null);
  const [paging, setPaging] = useState(false);
  const [failures, setFailures] = useState(0);
  const [empties, setEmpties] = useState(0);
  const [nearEnd, setNearEnd] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const page = useRef(0);

  // Looked up under your own Riot ID: that's your Career.
  useEffect(() => {
    if (!mine && header?.isMe && header.puuid === myPuuid) onMe();
  }, [mine, header, myPuuid, onMe]);
  const label = header && !header.isMe && header.name ? `${header.name}#${header.tag ?? ''}` : undefined;
  useEffect(() => {
    if (label) addLookup(myPuuid, label);
  }, [label, myPuuid]);

  const all = useMemo(() => seen?.profile.matches ?? [], [seen]);
  const rows = useMemo(() => filterMatches(all, { ...filter, queue: queue || undefined }), [all, filter, queue]);
  const filtered = !!(filter.agentId || filter.mapId || filter.result || filter.from);
  const player = seen?.profile.puuid;
  const cursor = seen?.cursor;
  const more = tab === 'history' && !!player && !!cursor && !cursor.done;
  const canPage = more && connected && !loading && !(err && !all.length);

  useEffect(() => {
    const el = sentinel.current;
    if (!more || !el) return setNearEnd(false);
    const io = new IntersectionObserver(([e]) => setNearEnd(e.isIntersecting), { root: el.closest('[data-scroller]'), rootMargin: '0px 0px 900px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, player, queue]);
  useEffect(() => {
    const asked = page;
    asked.current++;
    setPaging(false);
    setFailures(0);
    setEmpties(0);
    return () => void asked.current++;
  }, [queue, target]);
  useEffect(() => setEmpties(0), [filter]);
  // Nothing to show for the last pages (a filter, or matches Riot no longer has): it asks before reading on.
  const asks = empties >= MAX_EMPTY_PAGES;
  useEffect(() => {
    if (!canPage || !cursor || !player || !nearEnd || paging || failures >= MAX_PAGE_FAILURES || asks) return;
    const start = cursor.nextIndex;
    const timer = window.setTimeout(() => {
      const id = ++page.current;
      setPaging(true);
      void act<ProfilePage>('profile:more', player, start, queue).then((r) => {
        if (id !== page.current) return;
        setPaging(false);
        if (!r.ok || r.data.puuid !== player) return setFailures((n) => n + 1);
        const next = r.data;
        const hits = filterMatches(next.matches, { ...filter, queue: queue || undefined }).length;
        setEmpties((n) => (hits ? 0 : n + 1));
        setFailures(0);
        // A cursor that didn't move would ask for the same page forever.
        update((s) => s && { profile: { ...s.profile, matches: mergeMatchPages(s.profile.matches, next.matches) }, cursor: { nextIndex: Math.max(start, next.nextIndex), done: next.done || next.nextIndex <= start } });
      });
    }, failures ? pageRetryDelay(failures) : 0);
    return () => window.clearTimeout(timer);
  }, [canPage, cursor, player, nearEnd, paging, failures, asks, queue, filter, update]);

  const stats = useMemo(() => (tab === 'stats' ? analyzeMatches(rows) : null), [tab, rows]);
  const agents = useMemo(() => [...new Map(all.filter((m) => m.agentId).map((m) => [m.agentId!, m.agentName ?? '?'])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all]);
  const maps = useMemo(() => [...new Map(all.filter((m) => m.mapId).map((m) => [m.mapId!, m.mapName ?? '?'])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all]);
  const queues = useMemo(() => [...new Set([...QUEUES, queue, ...all.map((m) => m.queueId)].filter(Boolean))], [all, queue]);
  const set = (patch: Partial<Look>) => setLook((l) => ({ ...l, ...patch }));
  const setFilter = (patch: HistoryFilter) => set({ filter: { ...filter, ...patch } });
  const missing = loading ? 0 : (seen?.profile.missing ?? 0);
  const incomplete = (!!seen?.profile.matchesLoading || missing > 0) && !loading;
  const nothing = !all.length;
  // The kept matches of this PC may go on where Riot has none to show: the list looks there before it says "none".
  const looking = nothing && more && !err && !incomplete && failures < MAX_PAGE_FAILURES && !asks;
  // Rows still on their way keep their place, so nothing moves when they land.
  const listed = loading && !filtered ? seen?.profile.listed : undefined;
  const lines = useMemo<(MatchRow | string)[]>(() => {
    if (!listed) return rows;
    const by = new Map(rows.map((m) => [m.matchId, m]));
    return [...listed.map((id) => by.get(id) ?? id), ...rows.filter((m) => !listed.includes(m.matchId))];
  }, [listed, rows]);
  const p = seen?.profile ?? header;
  const history = useMemo(() => [...(p?.rrHistory ?? [])].sort((a, b) => a.t - b.t), [p]);
  const recentRanked = useMemo(() => (queue ? all : all.some(isCompetitive) ? all.filter(isCompetitive) : all), [all, queue]);
  const openRow = useCallback((id: string) => setOpenMatch(id), []);

  return (
    <div className="flex flex-col gap-4">
      {err && !nothing && <ErrorNote>{err}</ErrorNote>}
      <PlayerCard p={header} rows={recentRanked} loading={loading} />
      <SavedNote data={seen?.profile} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <TabBar
          tabs={[['history', 'Matches'], ['stats', 'Analysis'], ['rounds', 'Rounds'], ['lifetime', 'Lifetime'], ...(header?.isMe ? [['people', 'Recent players'] as [Tab, string]] : [])]}
          value={tab}
          onChange={(t) => set({ tab: t })}
        />
        {(tab === 'history' || tab === 'stats') && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <select aria-label="Queue" value={queue} onChange={(e) => set({ queue: e.target.value })} className={cx(FIELD, 'w-[132px]')}>
              <option value="">All queues</option>
              {queues.map((v) => <option key={v} value={v}>{queueName(v)}</option>)}
            </select>
            <select aria-label="Agent" value={filter.agentId ?? ''} onChange={(e) => setFilter({ agentId: e.target.value || undefined })} className={cx(FIELD, 'w-[112px]')}>
              <option value="">Any agent</option>
              {agents.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select aria-label="Map" value={filter.mapId ?? ''} onChange={(e) => setFilter({ mapId: e.target.value || undefined })} className={cx(FIELD, 'w-[104px]')}>
              <option value="">Any map</option>
              {maps.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select aria-label="Result" value={filter.result ?? ''} onChange={(e) => setFilter({ result: (e.target.value || undefined) as HistoryFilter['result'] })} className={cx(FIELD, 'w-[118px]')}>
              <option value="">Any result</option>
              <option value="W">Wins</option>
              <option value="L">Losses</option>
              <option value="D">Draws</option>
            </select>
            <input
              type="date"
              aria-label="Played since"
              title="Played since"
              value={filter.from ? new Date(filter.from - new Date(filter.from).getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : ''}
              onChange={(e) => setFilter({ from: e.target.value ? new Date(`${e.target.value}T00:00`).getTime() : undefined })}
              className={cx(FIELD, 'w-[132px]')}
            />
            {filtered && <Btn size="sm" tone="ghost" onClick={() => set({ filter: {} })}>Clear</Btn>}
          </div>
        )}
      </div>

      {tab === 'history' && (
        <Panel>
          {slow && loading && (nothing || seen?.profile.matchesLoading) && (
            <div className="flex items-center justify-between gap-6 border-b border-line px-5 py-3 text-sm text-muted" role="status">
              Riot is slow to answer. Matches show as they arrive.
              <Btn size="sm" onClick={() => void load(true)}>Try again</Btn>
            </div>
          )}
          {lines.map((m) => (typeof m === 'string' ? <RowSkeleton key={m} /> : <MatchLine key={m.matchId} m={m} onOpen={openRow} />))}
          {nothing && !listed && loading && <RowSkeletons n={8} />}
          {!nothing && !listed && loading && seen?.profile.matchesLoading && all.length < 15 && <RowSkeletons n={Math.max(1, Math.min(8, 15 - all.length))} />}
          {nothing && !loading && !looking && (
            err || incomplete ? (
              <div className="flex items-center justify-between gap-6 px-5 py-6 text-sm">
                <div role="alert">
                  <div className="text-ink">Matches didn’t load</div>
                  <div className="mt-0.5 text-muted">{err ?? 'Riot answered only part of the request.'}{willRetry ? ' Trying again shortly.' : ''}</div>
                </div>
                <Btn onClick={() => void load(true)}><ArrowClockwise size={14} weight="bold" />Try again</Btn>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-6 px-5 py-6 text-sm">
                <div className="text-muted">{queue ? `No ${queueName(queue)} matches in ${header?.isMe ? 'your' : 'this player’s'} recent history.` : 'No recent matches.'}</div>
                {queue && <Btn onClick={() => set({ queue: '' })}>Show all queues</Btn>}
              </div>
            )
          )}
          {!nothing && !rows.length && !paging && (
            <div className="flex items-center justify-between gap-6 px-5 py-5 text-sm text-muted">
              None of the {all.length} matches loaded so far fits these filters.
              <Btn size="sm" onClick={() => set({ filter: {} })}>Clear filters</Btn>
            </div>
          )}
          {incomplete && !nothing && (
            <div className="flex items-center justify-between gap-6 border-t border-line px-5 py-3 text-sm text-muted">
              {missing ? `${missing} match${missing === 1 ? '' : 'es'} didn’t load.` : 'Riot left some matches out.'}{willRetry ? ' Trying again shortly.' : ''}
              <Btn size="sm" onClick={() => void load(true)}>Load the rest</Btn>
            </div>
          )}
          {more && (!nothing || looking || (!err && !incomplete && (asks || failures >= MAX_PAGE_FAILURES))) && (
            <div ref={sentinel} className="flex h-14 items-center justify-center px-5 text-sm text-muted" role="status">
              {!connected ? 'Older matches load once you’re connected again.'
                : failures >= MAX_PAGE_FAILURES ? <Btn size="sm" onClick={() => setFailures(0)}>Riot is busy. Retry older matches</Btn>
                : looking ? 'Looking for older matches on this PC…'
                : asks ? <Btn size="sm" onClick={() => setEmpties(0)}>Look further back</Btn>
                : failures ? 'Riot is busy. Retrying older matches…'
                : 'Loading older matches…'}
            </div>
          )}
          {cursor?.done && rows.length > 0 && !incomplete && <div className="py-4 text-center text-xs text-muted">That’s every match Riot and this PC have for {header?.isMe ? 'you' : 'this player'}{queue ? ` in ${queueName(queue)}` : ''}.</div>}
        </Panel>
      )}
      {tab === 'stats' && stats && (
        <div className="grid grid-cols-2 gap-4">
          <Panel className="p-5">
            <div className="label mb-2">Rank rating</div>
            <LineChart
              title="Rank rating"
              points={history.map((h) => ({ x: h.t, y: h.tier * 100 + h.rr, label: `${when(h.t)} · ${tierName(h.tier)} · ${h.rr} RR` }))}
              format={(v) => tierName(Math.floor(v / 100), true)}
            />
          </Panel>
          <Panel className="p-5">
            <div className="label mb-2">RR per match</div>
            <DeltaBars title="RR changes" values={history.map((h) => ({ v: h.delta, label: when(h.t) }))} />
          </Panel>
          <Panel className="p-5">
            <div className="label mb-3">Win rate by agent</div>
            <HBars rows={stats.byAgent.slice(0, 8).map((g) => ({ key: g.key, label: g.name, value: g.winRate, sub: `${g.games} game${g.games === 1 ? '' : 's'} · ${g.kd} K/D`, icon: g.icon ? <Img src={g.icon} alt="" className="h-5 w-5 rounded-sm" /> : undefined }))} />
          </Panel>
          <Panel className="p-5">
            <div className="label mb-3">Win rate by map</div>
            <HBars rows={stats.byMap.slice(0, 8).map((g) => ({ key: g.key, label: g.name, value: g.winRate, sub: `${g.games} game${g.games === 1 ? '' : 's'} · ${g.acs} ACS` }))} />
          </Panel>
          <Panel className="p-5">
            <div className="label mb-2">K/D trend</div>
            <LineChart title="K/D" baseline={1} points={stats.trend.map((t) => ({ x: t.t, y: t.kd, label: `${when(t.t)} · ${t.result}` }))} format={(v) => v.toFixed(2)} />
          </Panel>
          <Panel className="p-5">
            <div className="label mb-2">ACS trend</div>
            <LineChart title="ACS" points={stats.trend.filter((t) => t.acs > 0).map((t) => ({ x: t.t, y: t.acs, label: `${when(t.t)} · ${t.result}` }))} format={(v) => String(Math.round(v))} />
          </Panel>
        </div>
      )}
      {tab === 'rounds' && player && <FormPanel query={player} />}
      {tab === 'lifetime' && player && <LifetimeSection puuid={player} onOpenMatch={openRow} />}
      {tab === 'people' && <RecentPlayers onOpen={onOpen} />}
      {(tab === 'rounds' || tab === 'lifetime') && !player && (loading ? <Skeleton className="h-64" /> : <ErrorNote>{err ?? 'This player isn’t loaded yet.'}</ErrorNote>)}
      {openMatch && (
        <Scoreboard
          matchId={openMatch}
          myPuuid={myPuuid}
          onClose={() => setOpenMatch(null)}
          onOpenProfile={(q) => {
            setOpenMatch(null);
            onOpen(q);
          }}
        />
      )}
    </div>
  );
}

/** Career is idle: the players looked up last are made ready, a few seconds after the last one was opened. */
function useWarmRecent(owner: string | undefined, historyQueue: string, target: string | undefined): void {
  useEffect(() => {
    if (!owner) return;
    let idle = 0;
    const t = setTimeout(() => {
      idle = requestIdleCallback(() => {
        const names = recentLookups(owner);
        if (names.length && !isQuiet() && document.visibilityState === 'visible') void act('profile:warm', names, historyQueue);
      });
    }, 5000);
    return () => {
      clearTimeout(t);
      cancelIdleCallback(idle);
    };
  }, [owner, historyQueue, target]);
}

/** Career: you by default, or the player `query` names (their own page; Back returns to where you were). */
export function ProfilesScreen({ connected, myPuuid, query, historyQueue, onOpen, onMe, onBack }: { connected: boolean; myPuuid?: string; query?: string; historyQueue: string; onOpen: (q: string) => void; onMe: () => void; onBack?: () => void }) {
  const target = query || myPuuid;
  useWarmRecent(myPuuid, historyQueue, target);
  return (
    <div className="mx-auto max-w-[1180px] px-6 pb-7 pt-4 xl:px-8">
      <div className="mb-4 flex items-center justify-between gap-6">
        <div className="flex min-w-0 items-center gap-3">
          {onBack && (
            <button type="button" onClick={onBack} title="Back (Alt+Left)" aria-label="Back" className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-ink hover:bg-white/[0.14]">
              <CaretLeft size={16} weight="bold" />
            </button>
          )}
          <h1 className="t-title text-page text-ink">{!query || query === myPuuid ? 'Career' : 'Player'}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Lookup owner={myPuuid} onOpen={onOpen} busy={!myPuuid} />
          {query && query !== myPuuid && myPuuid && <Btn onClick={onMe}>My career</Btn>}
        </div>
      </div>
      {target ? (
        <Career key={`${myPuuid}|${target}`} connected={connected} myPuuid={myPuuid} target={target} historyQueue={historyQueue} onOpen={onOpen} onMe={onMe} />
      ) : (
        <Panel className="px-6 py-10 text-center">
          <div className="t-head text-md text-ink">Your matches show here</div>
          <p className="mx-auto mt-1 max-w-[52ch] text-sm text-muted">Start the Riot Client, or sign in under Settings › Accounts. After that, your last matches open even when you’re offline.</p>
        </Panel>
      )}
    </div>
  );
}
