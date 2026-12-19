import { mergeMatchPages, pageRetryDelay, type ProfilePage } from '../../../shared/last5';
import { onPhone } from '../lib/platform';
import { tierName } from '../../../shared/mmr';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Encounter, MatchDetailView, ProfileView } from '../../../shared/features';
import type { MmrState } from '../../../shared/types';
import { ArrowRight } from '../lib/icons';
import { analyzeMatches, filterMatches, type HistoryFilter } from '../../../shared/stats';
import { queueName } from '../../../shared/queues';
import { cx } from '../lib/format';
import { Img, Panel, RankBadge, Skeleton } from '../components/ui';
import { act, Btn, ErrorNote, PageHeader, TabBar } from '../components/kit';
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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const cols = ['Player', 'Rank', 'Peak', 'K', 'D', 'A', 'ACS', 'ADR', 'HS%', 'FB', 'Avg loadout'];
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-8 m:z-[60] m:items-stretch m:bg-black m:p-0" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="drawer-in max-h-full w-full max-w-[1160px] overflow-auto rounded-sm border border-line2 bg-surface m:rounded-none m:border-0 m:bg-black m:pb-[var(--sab)] m:pt-[var(--sat)]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3 m:sticky m:left-0 m:px-4">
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
                        <button className="press ml-1 shrink-0 text-faint hover:text-ink" title="Open profile" aria-label="Open profile" onClick={() => onOpenProfile(r.puuid)}>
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
function SessionStrip({ profile }: { profile: ProfileView }) {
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
  if (!today.length && toNext == null) return null;
  const Item = ({ k, v, sub, tone }: { k: string; v: React.ReactNode; sub?: string; tone?: string }) => (
    <div className="min-w-0">
      <div className="text-2xs text-faint">{k}</div>
      <div className={cx('t-num text-lg leading-tight', tone ?? 'text-ink')}>{v}</div>
      {sub && <div className="truncate text-2xs text-muted">{sub}</div>}
    </div>
  );
  return (
    <Panel className="grid grid-cols-4 gap-6 px-6 py-4 m:grid-cols-2">
      <Item k="Today (ranked)" v={today.length ? `${net > 0 ? '+' : ''}${net} RR` : '—'} tone={net > 0 ? 'text-win' : net < 0 ? 'text-loss' : undefined} sub={today.length ? `${w}W ${l}L · ${today.length} game${today.length === 1 ? '' : 's'}` : 'No ranked games yet today'} />
      <Item k="To next rank" v={toNext != null ? `${toNext} RR` : tier >= 24 ? 'Immortal+' : '—'} sub={tier >= 24 ? 'Leaderboard RR has no next rank' : profile.rank?.name} />
      <Item k="Wins needed" v={winsNeeded != null ? `~${winsNeeded}` : '—'} sub={avgWin ? `at your +${Math.round(avgWin)} average win` : undefined} />
      <Item k="Games at your pace" v={gamesNeeded != null ? `~${gamesNeeded}` : perGame <= 0.5 && decided.length ? 'Not climbing' : '—'} sub={decided.length ? `${Math.round(p * 100)}% wins · −${Math.round(avgLoss)} per loss` : undefined} />
    </Panel>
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

export function ProfilesScreen({ connected, myPuuid, initialQuery, historyQueue, initialTab }: { connected: boolean; myPuuid?: string; initialQuery?: string; historyQueue: string; initialTab?: 'history' | 'stats' | 'lifetime' }) {
  const [query, setQuery] = useState(initialQuery && !/^[0-9a-f-]{36}$/i.test(initialQuery) ? initialQuery : '');
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'history' | 'stats' | 'rounds' | 'lifetime' | 'people'>(initialTab ?? 'history');
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab, initialQuery]);
  const [filter, setFilter] = useState<HistoryFilter>({});
  const [openMatch, setOpenMatch] = useState<string | null>(null);
  const request = useRef(0);
  useLayoutEffect(() => () => { request.current++; }, [myPuuid, initialQuery, connected]);

  const [cursor, setCursor] = useState<ProfileView['historyCursor']>();
  const [paging, setPaging] = useState(false);
  const [failures, setFailures] = useState(0);
  const [nearEnd, setNearEnd] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);

  const load = async (q: string, queue = q === myPuuid ? 'competitive' : historyQueue) => {
    if (!q) return;
    const id = ++request.current;
    setCursor(undefined);
    setFailures(0);
    setPaging(false);
    setNearEnd(false);
    setOpenMatch(null);
    setFilter({ queue: queue || undefined });
    setProfile(null);
    setLoading(true);
    setErr(null);
    void act<ProfileView>('profile:header', q).then((r) => {
      if (request.current === id && r.ok) setProfile(r.data);
    });
    const r = await act<ProfileView>('profile:get', q, queue);
    if (request.current !== id) return;
    request.current++;
    setLoading(false);
    if (r.ok) {
      setProfile(r.data);
      setCursor(r.data.historyCursor);
    } else setErr(r.error);
  };
  useEffect(() => {
    if (connected && (initialQuery || myPuuid)) void load(initialQuery || myPuuid!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, myPuuid, initialQuery]);

  const player = profile?.puuid;
  const canPage = connected && tab === 'history' && !loading && !!player && !!cursor && !cursor.done;
  useEffect(() => {
    const el = sentinel.current;
    if (!canPage || !el) return;
    const observer = new IntersectionObserver(([entry]) => setNearEnd(entry.isIntersecting), { rootMargin: '0px 0px 500px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [canPage, player]);

  useEffect(() => {
    if (!canPage || !cursor || !player || !nearEnd || paging || failures >= 4) return;
    const id = request.current;
    const start = cursor.nextIndex;
    const timer = window.setTimeout(() => {
      if (id !== request.current) return;
      setPaging(true);
      void act<ProfilePage>('profile:more', player, start, filter.queue ?? '').then((r) => {
        if (id !== request.current) return;
        setPaging(false);
        if (!r.ok || r.data.puuid !== player) {
          setFailures((n) => n + 1);
          return;
        }
        const page = r.data;
        setProfile((p) => p?.puuid === player ? { ...p, matches: mergeMatchPages(p.matches, page.matches) } : p);
        setCursor({ nextIndex: page.nextIndex, done: page.done || page.nextIndex <= start });
        setFailures(0);
      });
    }, failures ? pageRetryDelay(failures) : 0);
    return () => window.clearTimeout(timer);
  }, [canPage, cursor, player, nearEnd, paging, failures, filter.queue]);

  const rows = useMemo(() => filterMatches(profile?.matches ?? [], filter), [profile, filter]);
  const stats = useMemo(() => analyzeMatches(rows), [rows]);
  const agents = useMemo(() => [...new Map((profile?.matches ?? []).filter((m) => m.agentId).map((m) => [m.agentId!, m.agentName ?? '?'])).entries()], [profile]);
  const maps = useMemo(() => [...new Map((profile?.matches ?? []).filter((m) => m.mapId).map((m) => [m.mapId!, m.mapName ?? '?'])).entries()], [profile]);
  const queues = useMemo(() => [...new Set(['competitive', 'unrated', 'swiftplay', 'spikerush', 'deathmatch', 'hurm', 'ggteam', 'premier', filter.queue ?? '', ...(profile?.matches ?? []).map((m) => m.queueId)].filter(Boolean))], [profile, filter.queue]);

  if (!connected) return <div className="px-6 py-7 xl:px-8"><PageHeader label="Profiles" title="Profiles & history" /><ErrorNote>Needs tokens: start the Riot Client or sign in.</ErrorNote></div>;

  return (
    <div className="mx-auto max-w-[1180px] px-6 py-7 xl:px-8 m:px-4 m:pt-2">
      <PageHeader
        label="Profiles"
        title="Profiles & history"
        right={
          <form
            className="flex gap-2 m:w-full"
            onSubmit={(e) => {
              e.preventDefault();
              void load(query.trim());
            }}
          >
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name#TAG" className="field w-44 xl:w-56 m:w-0 m:min-w-0 m:flex-1" />
            <Btn type="submit" disabled={loading}>Look up</Btn>
            {myPuuid && <Btn type="button" onClick={() => { setQuery(''); setTab('history'); void load(myPuuid); }}>Me</Btn>}
          </form>
        }
      />
      {err && <div className="mb-4"><ErrorNote>{err}</ErrorNote></div>}
      {loading && !profile && <Skeleton className="h-64" />}
      {profile && (
        <div className={cx('flex flex-col gap-5 transition-opacity duration-180', loading && 'opacity-60')}>
          <Panel className="relative overflow-hidden">
            {profile.cardWide && <Img src={profile.cardWide} alt="" className="absolute inset-0 h-full w-full object-cover opacity-30" />}
            <div className="absolute inset-0 bg-gradient-to-r from-surface via-surface/80 to-transparent" />
            <div className="relative flex flex-wrap items-end justify-between gap-x-6 gap-y-4 p-6">
              <div>
                <div className="label">{profile.title ?? 'No title'}</div>
                <h2 className="mt-1 text-stat font-bold [overflow-wrap:anywhere]">
                  <PlayerName name={profile.name} tag={profile.tag} fallback={profile.isMe ? 'You' : 'Name unavailable'} />
                </h2>
                <div className="mt-1 text-sm text-muted">Level {profile.level ?? '–'}{profile.leaderboardRank ? ` · Leaderboard #${profile.leaderboardRank}` : ''}</div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <TrackerButton p={{ name: profile.name, tag: profile.tag, incognito: !!profile.hidden, isMe: profile.isMe }} compact />
                  <MmrChip puuid={profile.puuid} />
                </div>
              </div>
              <div className="flex gap-8 m:flex-wrap m:gap-x-8 m:gap-y-3">
                <div>
                  <div className="label">Current</div>
                  <div className="mt-1 flex items-center gap-2">
                    <RankBadge rank={profile.rank} />
                    <span className="num shrink-0 whitespace-nowrap text-sm text-muted">{profile.rr ?? 0} RR</span>
                  </div>
                </div>
                <div>
                  <div className="label">Peak</div>
                  <div className="mt-1"><RankBadge rank={profile.peak} /></div>
                </div>
              </div>
            </div>
          </Panel>

          <SessionStrip profile={profile} />

          <div className="grid grid-cols-2 gap-5 m:grid-cols-1">
            <Panel className="p-5">
              <div className="label mb-2">Rank rating over time</div>
              <LineChart
                title="Rank rating"
                points={profile.rrHistory.map((h) => ({ x: h.t, y: h.tier * 100 + h.rr, label: `${when(h.t)} · ${tierName(h.tier)} · ${h.rr} RR` }))}
                format={(v) => `${Math.floor(v / 100)}·${String(Math.round(v % 100)).padStart(2, '0')}`}
              />
              <p className="mt-1 text-2xs text-faint">Y axis: tier · RR (e.g. 15·40 = Platinum 1, 40 RR). Hover for the rank name.</p>
            </Panel>
            <Panel className="p-5">
              <div className="label mb-2">RR per match</div>
              <DeltaBars title="RR changes" values={profile.rrHistory.map((h) => ({ v: h.delta, label: when(h.t) }))} />
            </Panel>
          </div>

          <TabBar tabs={[['history', `${onPhone ? 'History' : 'Match history'} · ${profile.matches.length}`], ['stats', 'Analysis'], ['rounds', 'Rounds'], ['lifetime', 'Lifetime'], ...(profile.isMe ? [['people', 'Recent players'] as ['people', string]] : [])]} value={tab} onChange={setTab} />

          {tab === 'people' ? (
            <RecentPlayers onOpen={(p) => void load(p)} />
          ) : tab === 'rounds' ? (
            <FormPanel query={profile.puuid} />
          ) : tab === 'lifetime' ? (
            <LifetimeSection puuid={profile.puuid} onOpenMatch={setOpenMatch} />
          ) : (
          <>
          <div className="flex flex-wrap items-end gap-3">
            {[
              ['Queue', 'queue', queues.map((q) => [q, queueName(q)])],
              ['Agent', 'agentId', agents],
              ['Map', 'mapId', maps],
              ['Result', 'result', [['W', 'Win'], ['L', 'Loss'], ['D', 'Draw']]],
            ].map(([label, key, opts]) => (
              <label key={key as string} className="flex flex-col gap-1">
                <span className="label">{label as string}</span>
                <select
                  value={(filter as any)[key as string] ?? ''}
                  onChange={(e) => {
                    if (key === 'queue') void load(profile.puuid, e.target.value);
                    else setFilter({ ...filter, [key as string]: e.target.value || undefined });
                  }}
                  className="field min-w-[130px]"
                >
                  <option value="">All</option>
                  {(opts as [string, string][]).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              </label>
            ))}
            <label className="flex flex-col gap-1">
              <span className="label">From</span>
              <input type="date" onChange={(e) => setFilter({ ...filter, from: e.target.value ? Date.parse(e.target.value) : undefined })} className="field" />
            </label>
            <span className="ml-auto pb-1.5 text-xs text-muted">{rows.length} matches</span>
          </div>

          {tab === 'history' ? (
            <Panel>
              {rows.map((m) => (
                <MatchLine key={m.matchId} m={m} onOpen={setOpenMatch} />
              ))}
              {canPage && <div ref={sentinel} className="flex justify-center px-5 py-4 text-sm text-muted" role="status">
                {failures >= 4 ? <Btn onClick={() => { setFailures(0); setNearEnd(true); }}>Retry older matches</Btn>
                  : paging ? 'Loading older matches…' : failures ? 'Retrying older matches…' : 'Scroll for older matches'}
              </div>}
              {cursor?.done && rows.length > 0 && <div className="py-4 text-center text-xs text-muted">End of available history</div>}
              {!rows.length && !canPage && <div className="px-5 py-6 text-sm text-muted">{profile.matchesLoading && loading ? 'Loading matches…' : 'No matches for this filter.'}</div>}
            </Panel>
          ) : (
            <div className="grid grid-cols-2 gap-5 m:grid-cols-1">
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
          </>
          )}
        </div>
      )}
      {openMatch && (
        <Scoreboard
          matchId={openMatch}
          myPuuid={myPuuid}
          onClose={() => setOpenMatch(null)}
          onOpenProfile={(p) => {
            setOpenMatch(null);
            setQuery('');
            void load(p);
          }}
        />
      )}
    </div>
  );
}
