import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Encounter, MatchRow, ProfileView } from '../../../shared/features';
import { analyzeMatches } from '../../../shared/stats';
import { queueName } from '../../../shared/queues';
import { HISTORY_FIRST_PAGE, isCompetitive, mergeMatchPages, pageRetryDelay, shouldLoadMore, type ProfilePage } from '../../../shared/last5';
import { tierName } from '../../../shared/mmr';
import { cx, useNow } from '../lib/format';
import { api } from '../lib/api';
import { img } from '../lib/media';
import { ArrowClockwise, CaretLeft, MagnifyingGlass, ShareNetwork, UsersThree, X } from '../lib/icons';
import { mergeProfile } from '../../../shared/savedViews';
import { act, ErrorNote, peek, SavedNote } from '../components/kit';
import { Img, Skeleton } from '../components/ui';
import { DeltaBars, HBars, LineChart } from '../components/charts';
import { LifetimeSection } from '../components/lifetime';
import { FormPanel } from '../components/RoundBreakdown';
import { PullToRefresh } from '../components/mobile/PullToRefresh';
import { useSwipeTabs } from '../components/mobile/useSwipeTabs';
import { ScrollContext } from '../shell/scroll';
import { TrackerButton } from '../components/players';
import { Card, CardHead, ChipRail, Empty, Header, IconBtn, Tabs, matchWhen, rankName, shortDate } from './kit';
import { shareStatCard } from './share';
import { RankCard } from './HomeScreen';
import { useMmrChip } from '../lib/mmrChip';
import { MatchSheet } from './MatchSheet';

type Tab = 'matches' | 'analysis' | 'rounds' | 'lifetime' | 'people';
/** Older-page state for the endless Matches list. `next` is Riot's index after what profile:get already asked for. */
interface Paging {
  next: number;
  done: boolean;
  inFlight: boolean;
  failures: number;
  retryAt: number | null;
}
const FIRST_PAGING: Paging = { next: HISTORY_FIRST_PAGE, done: false, inFlight: false, failures: 0, retryAt: null };
/** Failed pages in a row before Career stops retrying by itself and offers a button. */
const MAX_PAGE_FAILURES = 4;
const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const recentKey = (owner?: string) => 'sv:recentLookups:' + owner;

function recentLookups(owner?: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(owner)) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

/**
 * Where a player opened from Career goes (2.3.1). The Career tab stays mounted, so it must always be you: from the
 * tab, anyone else is pushed as their own screen ('push') and Back returns to your Career as you left it. A pushed
 * player screen has no onOpenPlayer and swaps the player in place ('here'). Opening yourself from the tab is 'none'.
 */
export function playerOpen(query: string, at: { inPlace: boolean; mine: (string | undefined)[] }): 'none' | 'push' | 'here' {
  const q = query.trim();
  if (!q) return 'none';
  if (at.inPlace) return 'here';
  return at.mine.some((m) => m && m.toLowerCase() === q.toLowerCase()) ? 'none' : 'push';
}

/** A pushed player screen comes back after process death only with the player it showed (sv:nav saves it). */
export function canRestorePushed(p: { view?: string; query?: string } | null | undefined): boolean {
  if (!p?.view) return false;
  return p.view !== 'profiles' || !!p.query?.trim();
}

/**
 * Career (the phone's Profiles): your rank and session on top, then matches as rows built for 360 dp, with the
 * analysis, round-by-round form, lifetime and recent players one tab away. Look up anyone by Name#Tag; the last few
 * look-ups stay as chips. A match opens as a sheet (MatchSheet).
 */
export function CareerScreen({
  connected,
  myPuuid,
  initialQuery,
  historyQueue,
  onMmr,
  onBack,
  onOpenPlayer,
}: {
  connected: boolean;
  myPuuid?: string;
  initialQuery?: string;
  historyQueue: string;
  onMmr: () => void;
  onBack?: () => void;
  /** The Career tab: other players open above it (playerOpen). Without it, they replace the one shown here. */
  onOpenPlayer?: (query: string) => void;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const [selection, setTarget] = useState(initialQuery);
  const target = selection ?? myPuuid;
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>('matches');
  const [queue, setQueue] = useState('all');
  const [openMatch, setOpenMatch] = useState<string | null>(null);
  const [older, setOlder] = useState<MatchRow[]>([]);
  const [paging, setPaging] = useState<Paging>(FIRST_PAGING);
  const pageGen = useRef(0);
  const [recent, setRecent] = useState<string[]>(() => recentLookups(myPuuid));
  const now = useNow(30_000);
  const chip = useMmrChip(profile?.puuid, true);
  const request = useRef(0);
  // Once signed in, a brief "not connected" (Riot's 429 backoff, a token refresh) must not restart the history load:
  // each restart threw the slow request away, so on a busy account Matches never finished loading (2.2.1).
  const wasConnected = useRef(false);
  if (connected) wasConnected.current = true;
  const live = connected || wasConnected.current || !!myPuuid;
  useLayoutEffect(() => {
    pageGen.current++;
    setOlder([]);
    setProfile(null);
    setPaging(FIRST_PAGING);
    setOpenMatch(null);
    const cancel = () => { pageGen.current++; };
    return cancel;
  }, [myPuuid, target, historyQueue]);
  useLayoutEffect(() => () => { request.current++; }, [myPuuid, target]);

  useEffect(() => {
    if (initialQuery) setTarget(initialQuery);
  }, [initialQuery]);

  const load = async (q: string, force = false) => {
    const id = ++request.current;
    setLoading(true);
    setErr(null);
    const hit = await peek<ProfileView>('profile:get', q, historyQueue);
    if (id !== request.current) return;
    if (hit) setProfile(prev => prev?.matches.length ? prev : hit);
    if (!hit) void act<ProfileView>('profile:header', q).then((r) => {
      if (request.current === id && r.ok) setProfile(prev => prev?.matches.length ? prev : r.data);
    });
    const r = force ? await act<ProfileView>('cache:refresh', 'profile:get', q, historyQueue) : await act<ProfileView>('profile:get', q, historyQueue);
    if (request.current !== id) return;
    request.current++;
    setLoading(false);
    if (r.ok) {
      // A late answer (Riot was slow, matchesLoading) may lack the rank the quick header already showed: keep it.
      setProfile(prev => mergeProfile(prev, r.data));
      // Competitive first (2.3): that's what moves your rank. All stays one chip away.
      setQueue(r.data.matches.some(isCompetitive) ? 'competitive' : 'all');
      if (!r.data.isMe && r.data.name) {
        const label = `${r.data.name}#${r.data.tag}`;
        const next = [label, ...recentLookups(myPuuid).filter((x) => x.toLowerCase() !== label.toLowerCase())].slice(0, 6);
        localStorage.setItem(recentKey(myPuuid), JSON.stringify(next));
        setRecent(next);
      }
    } else setErr(r.error);
  };
  useEffect(() => {
    if (live && target && (connected || !wasConnected.current)) void load(target);
    const online = () => { if (target && document.visibilityState === 'visible') void load(target); };
    window.addEventListener('online', online);
    const off = api.on('cache:expired', online);
    const cancel = () => { off(); window.removeEventListener('online', online); request.current++; };
    return cancel;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, target, myPuuid, historyQueue, connected]);

  const open = (q: string) => {
    const v = q.trim();
    const myLabel = profile?.isMe && profile.name ? `${profile.name}#${profile.tag ?? ''}` : undefined;
    const how = playerOpen(v, { inPlace: !onOpenPlayer, mine: [myPuuid, myLabel] });
    if (how === 'push') return onOpenPlayer?.(v);
    if (how === 'none') return;
    setTab('matches');
    setTarget(v);
    if (v === target) void load(v);
  };
  const lookup = (q: string) => {
    if (!q.trim()) return;
    setQuery(null);
    open(q);
  };

  const matches = useMemo(() => (older.length ? mergeMatchPages(profile?.matches ?? [], older) : (profile?.matches ?? [])), [profile, older]);

  // Endless list (2.3): near the bottom of Matches, ask for the next older page. One page in flight at a time; a
  // failed page (Riot's 429s) waits 4, 8, 16 s before asking again, then waits for a tap.
  const scroller = useContext(ScrollContext);
  const sentinel = useRef<HTMLDivElement>(null);
  const [nearEnd, setNearEnd] = useState(false);
  const [tick, setTick] = useState(0);
  const waitingForFirstPage = !profile || loading || profile.matchesLoading;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setNearEnd(!!e?.isIntersecting), { root: scroller?.current ?? null, rootMargin: '0px 0px 900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [scroller, tab, profile?.puuid]);
  const loadMore = useCallback(async () => {
    if (!profile) return;
    const gen = pageGen.current;
    const puuid = profile.puuid;
    const start = paging.next;
    setPaging((p) => ({ ...p, inFlight: true }));
    const r = await act<ProfilePage>('profile:more', puuid, start, historyQueue);
    if (pageGen.current !== gen) return;
    if (r.ok && r.data.puuid === puuid) {
      setOlder((o) => mergeMatchPages(o, r.data.matches));
      setPaging({ next: Math.max(start, r.data.nextIndex), done: r.data.done, inFlight: false, failures: 0, retryAt: null });
    } else {
      setPaging((p) => ({ ...p, inFlight: false, failures: p.failures + 1, retryAt: Date.now() + pageRetryDelay(p.failures + 1) }));
    }
  }, [profile, paging.next, historyQueue]);
  useEffect(() => {
    if (!paging.retryAt) return;
    const t = setTimeout(() => setTick((n) => n + 1), Math.max(0, paging.retryAt - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [paging.retryAt]);
  const gaveUp = paging.failures >= MAX_PAGE_FAILURES;
  useEffect(() => {
    if (tab === 'matches' && !gaveUp && shouldLoadMore({ nearEnd, inFlight: paging.inFlight, done: paging.done, waitingForFirstPage, retryAt: paging.retryAt })) void loadMore();
  }, [tab, nearEnd, paging, waitingForFirstPage, gaveUp, loadMore, tick]);
  const queues = useMemo(() => [...new Set(matches.map((m) => m.queueId).filter(Boolean))], [matches]);
  const rows = useMemo(() => (queue === 'all' ? matches : matches.filter((m) => m.queueId === queue)), [matches, queue]);
  const stats = useMemo(() => analyzeMatches(rows), [rows]);
  const isMe = profile?.isMe ?? true;
  const screen = useRef<HTMLDivElement>(null);
  // Your rank as a picture for the share sheet (your own card only).
  const shareRank = async (p: ProfileView) => {
    const ranked = (p.rank?.tier ?? 0) >= 3;
    const wins = rows.filter((m) => m.result === 'W').length;
    const deaths = rows.reduce((a, m) => a + m.deaths, 0);
    const kd = rows.length ? rows.reduce((a, m) => a + m.kills, 0) / Math.max(1, deaths) : null;
    try {
      await shareStatCard(
        {
          kind: 'Rank',
          account: `${p.name ?? 'Me'}${p.tag ? `#${p.tag}` : ''}`,
          date: shortDate(),
          title: ranked ? rankName(p.rank?.name) : 'Unranked',
          sub: [ranked ? `${p.rr ?? 0} RR` : null, p.peak && p.peak.tier > (p.rank?.tier ?? 0) ? `peak ${rankName(p.peak.name)}` : null].filter(Boolean).join(' · ') || 'This act',
          icon: p.rank?.icon ? img(p.rank.icon) : undefined,
          accent: p.rank?.color,
          facts: [
            { k: 'Matches', v: String(rows.length) },
            { k: 'Win rate', v: rows.length ? `${Math.round((wins / rows.length) * 100)}%` : '—' },
            { k: 'K/D', v: kd != null ? kd.toFixed(2) : '—' },
          ],
          foot: 'Recent matches on this account',
        },
        'rank.png',
      );
    } catch {
      /* the share sheet was closed or the picture failed: nothing to undo */
    }
  };
  useSwipeTabs(screen, (isMe ? ['matches', 'analysis', 'rounds', 'lifetime', 'people'] : ['matches', 'analysis', 'rounds', 'lifetime']) as Tab[], tab, setTab);

  if (!live)
    return (
      <div className="px-[var(--gutter)]">
        <Header title="Career" />
        <Empty title="Sign in to see your matches">Your rank, match history and round-by-round analysis load once you’re signed in.</Empty>
      </div>
    );

  return (
    <div ref={screen} className="px-[var(--gutter)] pb-6">
      <Header
        leading={
          onBack ? (
            <IconBtn label="Back" onClick={onBack}>
              <CaretLeft size={17} weight="bold" />
            </IconBtn>
          ) : undefined
        }
        title={isMe ? 'Career' : (profile?.name ?? 'Player')}
        sub={profile ? `${profile.name ?? (profile.hidden ? 'Hidden' : '')}${profile.tag ? `#${profile.tag}` : ''} · Level ${profile.level ?? '–'}${profile.title ? ` · ${profile.title}` : ''}` : undefined}
        actions={
          <>
            {isMe && profile?.rank && (
              <IconBtn label="Share your rank" onClick={() => void shareRank(profile)}>
                <ShareNetwork size={17} weight="bold" />
              </IconBtn>
            )}
            <IconBtn
              label="Look up a player"
              onClick={() => {
                // Look-ups made in a pushed player screen land in the chips too.
                if (query == null) setRecent(recentLookups(myPuuid));
                setQuery(query == null ? '' : null);
              }}
            >
              {query == null ? <MagnifyingGlass size={17} weight="bold" /> : <X size={16} weight="bold" />}
            </IconBtn>
            <IconBtn label="Refresh" onClick={() => target && void load(target, true)} disabled={loading}>
              <ArrowClockwise size={16} weight="bold" className={cx(loading && 'animate-[spin_0.8s_linear_infinite]')} />
            </IconBtn>
          </>
        }
      />
      <PullToRefresh onRefresh={() => target && void load(target, true)} busy={loading} />

      <SavedNote data={profile} />
      {query != null && (
        <div className="mb-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              lookup(query);
            }}
            className="flex h-11 items-center gap-2.5 rounded-full bg-white/[0.08] px-4"
          >
            <MagnifyingGlass size={17} className="shrink-0 text-muted" />
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name#TAG" enterKeyHint="search" autoCapitalize="off" autoCorrect="off" className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-faint" />
            <button type="submit" className="press shrink-0 rounded-full bg-white px-3 py-1 text-[13px] font-semibold text-black">
              Look up
            </button>
          </form>
          {recent.length > 0 && (
            <div className="no-scrollbar -mx-[var(--gutter)] mt-2 flex gap-2 overflow-x-auto px-[var(--gutter)]">
              {recent.map((r) => (
                <button key={r} type="button" onClick={() => lookup(r)} className="press h-8 shrink-0 rounded-full bg-white/[0.08] px-3 text-[13px] text-ink/90">
                  {r}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {err && (
        <div className="mb-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      {!profile && loading && <Skeleton className="h-[196px] rounded-[22px]" />}
      {profile && (
        <div className={cx('transition-opacity duration-180', loading && 'opacity-60')}>
          <RankCard p={profile} chip={chip.data} loading={false} now={now} onOpen={() => setTab('analysis')} onMmr={onMmr} />
          {!isMe && (
            <div className="mt-2 flex">
              <TrackerButton p={{ name: profile.name, tag: profile.tag, incognito: !!profile.hidden, isMe: false }} compact />
            </div>
          )}

          <Tabs
            className="mt-3"
            value={tab}
            onChange={setTab}
            options={[
              ['matches', `Matches ${matches.length}`],
              ['analysis', 'Analysis'],
              ['rounds', 'Rounds'],
              ['lifetime', 'Lifetime'],
              ...(isMe ? [['people', 'People'] as [Tab, string]] : []),
            ]}
          />
          <div className="-mx-[var(--gutter)] h-px bg-white/[0.07]" />

          {tab === 'matches' && (
            <>
              {queues.length > 1 && <ChipRail className="mt-3" value={queue} onChange={setQueue} options={[['all', 'All'], ...queues.map((q) => [q, queueName(q)] as [string, string])]} />}
              <div className="mt-3 overflow-hidden rounded-[22px] bg-[#0c0c0e] ring-1 ring-inset ring-white/[0.07]">
                {rows.map((m, i) => (
                  <MatchItem key={m.matchId} m={m} first={i === 0} onOpen={() => setOpenMatch(m.matchId)} />
                ))}
                {!rows.length && <p className="px-4 py-6 text-[14px] text-muted">{profile.matchesLoading && loading ? 'Loading matches…' : profile.matchesLoading ? 'Riot is answering slowly.' : 'No matches in this queue.'}</p>}
                {!waitingForFirstPage && rows.length > 0 && (paging.inFlight || (!paging.done && !gaveUp)) && <p className="border-t border-white/[0.05] px-4 py-3 text-[13px] text-muted">Loading older matches…</p>}
                {!waitingForFirstPage && paging.done && matches.length > 0 && (
                  <p className="border-t border-white/[0.05] px-4 py-3 text-[13px] text-muted">That’s every match Riot has. Riot only keeps a player’s recent history, so older matches can’t be shown.</p>
                )}
                {!waitingForFirstPage && gaveUp && !paging.inFlight && (
                  <div className="flex items-center justify-between gap-3 border-t border-white/[0.05] px-4 py-3 text-[13px] text-muted">
                    <span>Riot is busy, so older matches didn’t load.</span>
                    <button type="button" className="press tap shrink-0 rounded-full bg-white/[0.1] px-3 py-1.5 font-medium text-ink" onClick={() => setPaging((p) => ({ ...p, failures: 0, retryAt: null }))}>
                      Try again
                    </button>
                  </div>
                )}
                {profile.matchesLoading && !loading && (
                  <div className="flex items-center justify-between gap-3 border-t border-white/[0.05] px-4 py-3 text-[13px] text-muted">
                    <span>Some matches are still loading.</span>
                    <button type="button" className="press tap shrink-0 rounded-full bg-white/[0.1] px-3 py-1.5 font-medium text-ink" onClick={() => target && void load(target, true)}>
                      Load the rest
                    </button>
                  </div>
                )}
              </div>
              <div ref={sentinel} aria-hidden className="h-px" />
            </>
          )}
          {tab === 'analysis' && (
            <div className="mt-3 flex flex-col gap-3">
              {profile.rrHistory.length > 1 && (
                <Card className="p-4">
                  <CardHead title="Rank rating" right={`${profile.rrHistory.length} games`} />
                  <div className="mt-2">
                    <LineChart
                      title="Rank rating"
                      height={150}
                      points={[...profile.rrHistory].sort((a, b) => a.t - b.t).map((h) => ({ x: h.t, y: h.tier * 100 + h.rr, label: `${when(h.t)} · ${tierName(h.tier)} · ${h.rr} RR` }))}
                      format={(v) => tierName(Math.floor(v / 100))}
                    />
                  </div>
                  <div className="mt-3">
                    <DeltaBars title="RR per game" height={90} values={[...profile.rrHistory].sort((a, b) => a.t - b.t).map((h) => ({ v: h.delta, label: when(h.t) }))} />
                  </div>
                  <p className="mt-1 text-[12px] text-faint">Touch the chart to read a game.</p>
                </Card>
              )}
              <Card className="p-4">
                <CardHead title="Win rate by agent" />
                <div className="mt-3">
                  <HBars rows={stats.byAgent.slice(0, 6).map((g) => ({ key: g.key, label: g.name, value: g.winRate, sub: `${g.games} game${g.games === 1 ? '' : 's'} · ${g.kd} K/D`, icon: g.icon ? <Img src={img(g.icon)} alt="" className="h-5 w-5 rounded-sm" /> : undefined }))} />
                </div>
              </Card>
              <Card className="p-4">
                <CardHead title="Win rate by map" />
                <div className="mt-3">
                  <HBars rows={stats.byMap.slice(0, 6).map((g) => ({ key: g.key, label: g.name, value: g.winRate, sub: `${g.games} game${g.games === 1 ? '' : 's'} · ${g.acs} ACS` }))} />
                </div>
              </Card>
              {stats.trend.length > 1 && (
                <Card className="p-4">
                  <CardHead title="K/D trend" />
                  <div className="mt-2">
                    <LineChart title="K/D" height={130} baseline={1} points={stats.trend.map((t) => ({ x: t.t, y: t.kd, label: `${when(t.t)} · ${t.result}` }))} format={(v) => v.toFixed(2)} />
                  </div>
                </Card>
              )}
            </div>
          )}
          {tab === 'rounds' && (
            <div className="mt-3">
              <FormPanel query={profile.puuid} />
            </div>
          )}
          {tab === 'lifetime' && (
            <div className="mt-3">
              <LifetimeSection puuid={profile.puuid} onOpenMatch={setOpenMatch} />
            </div>
          )}
          {tab === 'people' && <People onOpen={open} />}
        </div>
      )}
      {openMatch && (
        <MatchSheet
          matchId={openMatch}
          myPuuid={profile?.puuid}
          onClose={() => setOpenMatch(null)}
          onOpenPlayer={(p) => {
            setOpenMatch(null);
            open(p);
          }}
        />
      )}
    </div>
  );
}

function MatchItem({ m, first, onOpen }: { m: MatchRow; first: boolean; onOpen: () => void }) {
  const tone = m.result === 'W' ? 'text-win' : m.result === 'L' ? 'text-loss' : 'text-muted';
  const kd = m.deaths ? (m.kills / m.deaths).toFixed(2) : String(m.kills);
  return (
    <button type="button" onClick={onOpen} className={cx('cv-row [contain-intrinsic-size:auto_68px] press flex w-full items-center gap-3 px-3.5 py-3 text-left', !first && 'border-t border-white/[0.05]')}>
      <span className={cx('relative h-11 w-11 shrink-0 overflow-hidden rounded-[14px] ring-2 ring-inset', m.result === 'W' ? 'ring-win/80' : m.result === 'L' ? 'ring-loss/80' : 'ring-white/20')}>
        {m.agentIcon ? <Img src={img(m.agentIcon)} alt={m.agentName ?? ''} className="h-full w-full object-cover" /> : <span className="block h-full w-full bg-white/[0.06]" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="truncate text-[15px] font-semibold text-ink">{m.mapName ?? 'Unknown map'}</span>
          <span className={cx('num shrink-0 text-[13px] font-semibold', tone)}>{m.score}</span>
        </span>
        <span className="num block truncate text-[12px] text-muted">
          {m.queueTag} · {matchWhen(m.startTime)}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="num block text-[14px] font-semibold text-ink">
          {m.kills}/{m.deaths}/{m.assists}
        </span>
        <span className="num block text-[11px] text-muted" title={`${kd} K/D`}>
          {m.acs} ACS
        </span>
      </span>
      <span className={cx('num w-9 shrink-0 text-right text-[13px] font-semibold', m.rrChange == null ? 'text-faint' : m.rrChange > 0 ? 'text-win' : m.rrChange < 0 ? 'text-loss' : 'text-muted')}>
        {m.rrChange == null ? (m.trs ? `≈${m.trs}` : '') : m.rrChange > 0 ? `+${m.rrChange}` : m.rrChange}
      </span>
    </button>
  );
}

function People({ onOpen }: { onOpen: (puuid: string) => void }) {
  const [list, setList] = useState<Encounter[] | null>(null);
  useEffect(() => {
    void act<Encounter[]>('encounters:recent').then((r) => setList(r.ok ? r.data : []));
  }, []);
  if (!list) return <Skeleton className="mt-3 h-64 rounded-[22px]" />;
  if (!list.length)
    return (
      <div className="mt-3">
        <Empty icon={<UsersThree size={30} weight="duotone" />} title="No repeat players yet">
          Players you meet in two or more matches show here, with your record with and against them.
        </Empty>
      </div>
    );
  return (
    <div className="mt-3 overflow-hidden rounded-[22px] bg-[#0c0c0e] ring-1 ring-inset ring-white/[0.07]">
      {list.map((e, i) => (
        <button key={e.puuid} type="button" onClick={() => onOpen(e.puuid)} className={cx('press flex w-full items-center gap-3 px-3.5 py-3 text-left', i > 0 && 'border-t border-white/[0.05]')}>
          {e.agentIcon ? <Img src={img(e.agentIcon)} alt="" className="h-10 w-10 shrink-0 rounded-[12px]" /> : <span className="h-10 w-10 shrink-0 rounded-[12px] bg-white/[0.06]" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-medium text-ink">
              {e.name ?? 'Unknown player'}
              {e.tag && <span className="text-faint">#{e.tag}</span>}
            </span>
            <span className="block truncate text-[12px] text-muted">
              {e.with ? `With you ${e.winsWith}–${e.with - e.winsWith}` : ''}
              {e.with && e.against ? ' · ' : ''}
              {e.against ? `Against ${e.winsAgainst}–${e.against - e.winsAgainst}` : ''}
            </span>
          </span>
          <span className="shrink-0 text-[12px] text-faint">{e.mapName ?? ''}</span>
        </button>
      ))}
    </div>
  );
}
