import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CareerRow, Encounter, ProfileView } from '../../../shared/features';
import { analyzeMatches } from '../../../shared/stats';
import { queueName } from '../../../shared/queues';
import { CAREER_QUEUES, careerQueue, careerRows } from '../../../shared/career';
import { fullRows } from '../../../shared/last5';
import { tierName } from '../../../shared/mmr';
import { cx, useNow } from '../lib/format';
import { img } from '../lib/media';
import { ArrowClockwise, CaretLeft, MagnifyingGlass, ShareNetwork, UsersThree, X } from '../lib/icons';
import { useCareer, useOlderPages } from '../lib/useCareer';
import { act, ErrorNote, SavedNote } from '../components/kit';
import { Img, Skeleton } from '../components/ui';
import { DeltaBars, HBars, LineChart } from '../components/charts';
import { LifetimeSection, rrTitle } from '../components/lifetime';
import { FormPanel } from '../components/RoundBreakdown';
import { PullToRefresh } from '../components/mobile/PullToRefresh';
import { useSwipeTabs } from '../components/mobile/useSwipeTabs';
import { ScrollContext } from '../shell/scroll';
import { TrackerButton } from '../components/players';
import { Card, CardHead, ChipRail, Empty, Header, IconBtn, Tabs, matchWhen, rankName, shortDate } from './kit';
import { shareStatCard } from './share';
import { RankCard } from './HomeScreen';
import { useMmrChip } from '../lib/mmrChip';
import { addLookup, recentLookups } from '../lib/recentLookups';
import { MatchSheet } from './MatchSheet';

type Tab = 'matches' | 'analysis' | 'rounds' | 'lifetime' | 'people';
const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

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
  const target = selection ?? myPuuid ?? '';
  const [tab, setTab] = useState<Tab>('matches');
  // The queue picked with the chips; without one, Career opens where the desktop's does (shared/career.ts).
  const [picked, setPicked] = useState<string | null>(null);
  const queue = picked ?? careerQueue(historyQueue);
  const [openMatch, setOpenMatch] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(() => recentLookups(myPuuid));
  const now = useNow(30_000);
  // The tab stays open under a pushed player, so only a pushed screen says who is being looked at.
  const { seen, header: profile, err, loading, load, update, willRetry } = useCareer(myPuuid, target, queue, connected, !!onOpenPlayer);
  const list = seen?.profile;
  const chip = useMmrChip(profile?.puuid, true);
  // Once signed in, a brief "not connected" (Riot's 429 backoff, a token refresh) keeps the screen (2.2.1).
  const wasConnected = useRef(false);
  if (connected) wasConnected.current = true;
  const live = connected || wasConnected.current || !!myPuuid;
  useEffect(() => {
    if (initialQuery) setTarget(initialQuery);
  }, [initialQuery]);
  // Another player or account starts on the default queue, with no match open.
  useLayoutEffect(() => {
    setPicked(null);
    setOpenMatch(null);
  }, [myPuuid, target]);
  // Going back: matches this player still waits for are dropped; yours never were.
  useEffect(() => {
    if (onOpenPlayer || !myPuuid) return;
    return () => void act('profile:viewing', myPuuid, '');
  }, [onOpenPlayer, myPuuid]);
  const label = profile && !profile.isMe && profile.name ? `${profile.name}#${profile.tag ?? ''}` : undefined;
  useEffect(() => {
    if (label) setRecent(addLookup(myPuuid, label));
  }, [label, myPuuid]);

  const open = (q: string) => {
    const v = q.trim();
    const myLabel = profile?.isMe && profile.name ? `${profile.name}#${profile.tag ?? ''}` : undefined;
    const how = playerOpen(v, { inPlace: !onOpenPlayer, mine: [myPuuid, myLabel] });
    if (how === 'push') return onOpenPlayer?.(v);
    if (how === 'none') return;
    setTab('matches');
    setTarget(v);
    if (v === target) void load();
  };
  const lookup = (q: string) => {
    if (!q.trim()) return;
    setQuery(null);
    open(q);
  };

  // Endless list (2.3): near the bottom of Matches, the next older page is asked for (lib/useCareer.ts).
  const scroller = useContext(ScrollContext);
  const sentinel = useRef<HTMLDivElement>(null);
  const [nearEnd, setNearEnd] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === 'undefined') return setNearEnd(false);
    const io = new IntersectionObserver(([e]) => setNearEnd(!!e?.isIntersecting), { root: scroller?.current ?? null, rootMargin: '0px 0px 900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [scroller, tab, profile?.puuid]);
  const older = useOlderPages({ seen, queue, update, nearEnd, enabled: tab === 'matches' && connected && !(err && !list?.matches.length) });
  const rows = useMemo(() => careerRows(seen, older.rows), [seen, older.rows]);
  // Rows still on their way keep their place, so nothing moves when they land.
  const listed = loading ? list?.listed : undefined;
  const lines = useMemo<(CareerRow | string)[]>(() => {
    if (!listed) return rows;
    const by = new Map(rows.map((m) => [m.matchId, m]));
    return [...listed.map((id) => by.get(id) ?? id), ...rows.filter((m) => !listed.includes(m.matchId))];
  }, [listed, rows]);
  const waiting = loading && (!list || list.matchesLoading);
  const cursor = seen?.cursor;
  const incomplete = !!list && !loading && (list.matchesLoading || !!list.missing);
  const queues = useMemo(() => ['', ...new Set([...CAREER_QUEUES, queue].filter(Boolean))], [queue]);
  const openRow = useCallback((id: string) => setOpenMatch(id), []);
  const stats = useMemo(() => analyzeMatches(rows), [rows]);
  const isMe = profile?.isMe ?? true;
  const screen = useRef<HTMLDivElement>(null);
  // Your rank as a picture for the share sheet (your own card only).
  const shareRank = async (p: ProfileView) => {
    const ranked = (p.rank?.tier ?? 0) >= 3;
    const full = fullRows(rows);
    const wins = full.filter((m) => m.result === 'W').length;
    const deaths = full.reduce((a, m) => a + m.deaths, 0);
    const kd = full.length ? full.reduce((a, m) => a + m.kills, 0) / Math.max(1, deaths) : null;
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
            { k: 'Matches', v: String(full.length) },
            { k: 'Win rate', v: full.length ? `${Math.round((wins / full.length) * 100)}%` : '—' },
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
            <IconBtn label="Refresh" onClick={() => void load(true)} disabled={loading}>
              <ArrowClockwise size={16} weight="bold" className={cx(loading && 'animate-[spin_0.8s_linear_infinite]')} />
            </IconBtn>
          </>
        }
      />
      <PullToRefresh onRefresh={() => void load(true)} busy={loading} />

      <SavedNote data={list} />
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
        <div className={cx('transition-opacity duration-180', loading && !!list && !list.matchesLoading && 'opacity-60')}>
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
              ['matches', `Matches ${rows.length}`],
              ['analysis', 'Analysis'],
              ['rounds', 'Rounds'],
              ['lifetime', 'Lifetime'],
              ...(isMe ? [['people', 'People'] as [Tab, string]] : []),
            ]}
          />
          <div className="-mx-[var(--gutter)] h-px bg-white/[0.07]" />

          {tab === 'matches' && (
            <>
              <ChipRail className="mt-3" value={queue} onChange={setPicked} options={queues.map((q) => [q, q ? queueName(q) : 'All'] as [string, string])} />
              <div className="mt-3 overflow-hidden rounded-[22px] bg-[#0c0c0e] ring-1 ring-inset ring-white/[0.07]">
                {lines.map((m, i) => (typeof m === 'string' ? <ItemSkeleton key={m} first={i === 0} /> : <MatchItem key={m.matchId} m={m} first={i === 0} onOpen={openRow} />))}
                {waiting && !listed && Array.from({ length: rows.length ? Math.max(0, Math.min(3, 15 - rows.length)) : 6 }, (_, i) => <ItemSkeleton key={i} first={!rows.length && i === 0} />)}
                {!lines.length && !waiting && (cursor && !cursor.done && !err && !incomplete && !older.gaveUp && !older.asks ? <p className="px-4 py-6 text-[14px] text-muted">Looking for older matches…</p> : <p className="px-4 py-6 text-[14px] text-muted">{err || incomplete ? 'Riot is answering slowly.' : loading ? 'Loading matches…' : queue ? `No ${queueName(queue)} matches in ${isMe ? 'your' : 'this player’s'} recent history.` : 'No recent matches.'}</p>)}
                {!waiting && rows.length > 0 && cursor && !cursor.done && !older.gaveUp && !older.asks && <p className="border-t border-white/[0.05] px-4 py-3 text-[13px] text-muted">{connected ? 'Loading older matches…' : 'Older matches load once you’re connected again.'}</p>}
                {!waiting && cursor?.done && rows.length > 0 && !incomplete && (
                  <p className="border-t border-white/[0.05] px-4 py-3 text-[13px] text-muted">That’s every match Riot has. Riot only keeps a player’s recent history, so older matches can’t be shown.</p>
                )}
                {!waiting && (older.gaveUp || older.asks) && !older.paging && (
                  <div className="flex items-center justify-between gap-3 border-t border-white/[0.05] px-4 py-3 text-[13px] text-muted">
                    <span>{older.gaveUp ? 'Riot is busy, so older matches didn’t load.' : 'No matches in the last few pages.'}</span>
                    <button type="button" className="press tap shrink-0 rounded-full bg-white/[0.1] px-3 py-1.5 font-medium text-ink" onClick={older.gaveUp ? older.retry : older.lookFurther}>
                      {older.gaveUp ? 'Try again' : 'Look further back'}
                    </button>
                  </div>
                )}
                {(incomplete || (!!err && !loading)) && (
                  <div className="flex items-center justify-between gap-3 border-t border-white/[0.05] px-4 py-3 text-[13px] text-muted">
                    <span>{rows.length ? 'Some matches are still loading.' : 'Matches didn’t load.'}{willRetry ? ' Trying again shortly.' : ''}</span>
                    <button type="button" className="press tap shrink-0 rounded-full bg-white/[0.1] px-3 py-1.5 font-medium text-ink" onClick={() => void load(true)}>
                      {rows.length ? 'Load the rest' : 'Try again'}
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

/** A match Riot listed whose row is on its way: as high as the row. */
function ItemSkeleton({ first }: { first: boolean }) {
  return (
    <div aria-hidden className={cx('flex h-[68px] items-center gap-3 px-3.5', !first && 'border-t border-white/[0.05]')}>
      <Skeleton className="h-11 w-11 rounded-[14px]" />
      <div className="flex-1">
        <Skeleton className="h-4 w-28 rounded-md" />
        <Skeleton className="mt-1.5 h-3 w-40 rounded-md" />
      </div>
      <Skeleton className="h-4 w-14 rounded-md" />
    </div>
  );
}

/** Memo: rows land one by one, and only the one that changed is drawn again. */
const MatchItem = memo(function MatchItem({ m, first, onOpen }: { m: CareerRow; first: boolean; onOpen: (id: string) => void }) {
  const tone = m.result === 'W' ? 'text-win' : m.result === 'L' ? 'text-loss' : 'text-muted';
  const kd = m.pending ? null : m.deaths ? (m.kills / m.deaths).toFixed(2) : String(m.kills);
  return (
    <button type="button" onClick={() => onOpen(m.matchId)} className={cx('cv-row [contain-intrinsic-size:auto_68px] press flex h-[68px] w-full items-center gap-3 px-3.5 py-3 text-left', !first && 'border-t border-white/[0.05]')}>
      <span className={cx('relative h-11 w-11 shrink-0 overflow-hidden rounded-[14px] ring-2 ring-inset', m.result === 'W' ? 'ring-win/80' : m.result === 'L' ? 'ring-loss/80' : 'ring-white/20')}>
        {m.agentIcon ? <Img src={img(m.agentIcon)} alt={m.agentName ?? ''} className="h-full w-full object-cover" /> : <span className="block h-full w-full bg-white/[0.06]" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="truncate text-[15px] font-semibold text-ink">{m.mapName ?? 'Unknown map'}</span>
          <span className={cx('num shrink-0 text-[13px] font-semibold', tone)}>{m.score ?? '–'}</span>
        </span>
        <span className="num block truncate text-[12px] text-muted">
          {m.queueTag} · {matchWhen(m.startTime)}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className={cx('num block text-[14px] font-semibold', m.pending ? 'text-faint' : 'text-ink')}>
          {m.pending ? '–' : `${m.kills}/${m.deaths}/${m.assists}`}
        </span>
        <span className="num block text-[11px] text-muted" title={kd ? `${kd} K/D` : rrTitle(m)}>
          {m.pending ? ((m.tierAfter ?? 0) >= 3 ? `${tierName(m.tierAfter!)}${m.rrAfter != null ? ` · ${m.rrAfter} RR` : ''}` : '–') : `${m.acs || '–'} ACS`}
        </span>
      </span>
      <span className={cx('num w-9 shrink-0 text-right text-[13px] font-semibold', m.rrChange == null ? 'text-faint' : m.rrChange > 0 ? 'text-win' : m.rrChange < 0 ? 'text-loss' : 'text-muted')}>
        {m.rrChange == null ? (m.trs ? `≈${m.trs}` : '') : m.rrChange > 0 ? `+${m.rrChange}` : m.rrChange}
      </span>
    </button>
  );
});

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
