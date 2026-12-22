import { playerShop, subscribeShop } from '../../../shared/shopSubscription';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sinceLast, type Glance } from '../../../shared/sinceLast';
import type { FriendView, MmrChip, ProfileView, ProgressionView } from '../../../shared/features';
import type { AppState, ShopView, View } from '../../../shared/types';
import { applyLate } from '../../../shared/career';
import { knownResults, sessionSummary } from '../../../shared/session';
import { queueName } from '../../../shared/queues';
import { competitiveOnly, fullRows } from '../../../shared/last5';
import { catalogSkinArt } from '../../../shared/skinArt';
import { RESET_COPY, resetState, stillOn } from '../../../shared/storeClock';
import { api } from '../lib/api';
import { countdown, cx, fmtNum, useNow } from '../lib/format';
import { img } from '../lib/media';
import { ArrowClockwise, Broadcast, CaretRight, Fire, Storefront, UsersThree, X } from '../lib/icons';
import { useCatalog } from '../lib/store';
import { homeRetry } from '../../../shared/savedViews';
import { SavedNote, savedAt, useRpc } from '../components/kit';
import { Img, Skeleton, tint } from '../components/ui';
import { PullToRefresh } from '../components/mobile/PullToRefresh';
import { useMmrChip } from '../lib/mmrChip';
import { Card, CardHead, Header, IconBtn, Meter, rankName, shortDate } from './kit';

export interface HomeNav {
  tab: (t: 'store' | 'live' | 'career', sub?: string) => void;
  push: (view: View, sub?: string) => void;
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/**
 * Today: the one-glance answer to "what's in my store, how am I doing, what's next" (PRODUCT.md principle 1). Each
 * card is a door to the screen it summarises. Everything here comes from data the other screens already load (the
 * same RPCs and their cache), so opening Home costs no extra Riot calls beyond what the app does anyway.
 */
export function HomeScreen({ state, nav }: { state: AppState; nav: HomeNav }) {
  const puuid = state.conn.puuid;
  const connected = state.conn.status === 'connected';
  // Competitive, whatever Career opens on: this card is about your rank, and the answer is shared with Career.
  const profile = useRpc<ProfileView>('profile:get', [puuid ?? '', 'competitive'], connected && !!puuid);
  const showPart = profile.setData;
  useEffect(() => {
    const fill = (p: { owner?: string; queue: string; view: ProfileView }) => {
      if (p.owner !== puuid || p.view.puuid !== puuid || p.queue !== 'competitive') return;
      // Fills in what isn't here yet; the finished answer replaces it.
      showPart((old) => (old ? (applyLate({ profile: old }, p.view, true)?.profile ?? old) : p.view));
    };
    const offs = [api.on('profile-part', fill), api.on('profile-late', fill)];
    return () => offs.forEach((off) => off());
  }, [puuid, showPart]);
  const header = useRpc<ProfileView>('profile:header', [puuid ?? ''], connected && !!puuid);
  // A profile that hit Android's deadline before Riot answered has no rank and no matches. Seen on the Nord 4 after
  // the activity restarted: Home showed "Unranked" next to a header that had the rank. Keep the header's rank then.
  const full = profile.data?.puuid === puuid ? profile.data : null;
  const quick = header.data?.puuid === puuid ? header.data : null;
  const rankProfile = full && !full.rank && quick?.rank ? { ...full, rank: quick.rank, rr: quick.rr, peak: quick.peak ?? full.peak } : (full ?? quick);
  // ...and ask again: nothing else re-runs profile:get while the screen stays connected. A few tries, spaced out.
  const retries = useRef(0);
  const retryProfile = profile.reload;
  useEffect(() => {
    retries.current = homeRetry(retries.current, profile.loading, !!profile.error, !!full && !full.matchesLoading);
    if (!connected || !(full?.matchesLoading || profile.error) || profile.loading || retries.current >= 3) return;
    const t = setTimeout(() => { retries.current++; void retryProfile(); }, 8000 * (retries.current + 1));
    return () => clearTimeout(t);
  }, [connected, full, profile.error, profile.loading, retryProfile]);
  const chip = useMmrChip(puuid, connected);
  const progress = useRpc<ProgressionView>('progress:get', [], connected);
  const friends = useRpc<{ friends: FriendView[] }>('hub:friends', [], connected);
  const [snapshot, setShop] = useState<ShopView | null>(null);
  const shop = playerShop(snapshot, puuid);
  const now = useNow(1000);
  useEffect(() => subscribeShop(api, setShop), []);
  const busy = profile.loading || progress.loading;

  // "Since you last looked": a glance is saved when the app goes to the background; Home compares the next time.
  const glance: Glance | null = puuid
    ? {
        at: now,
        puuid,
        storeEndsAt: shop?.puuid === puuid ? shop.dailyEndsAt : undefined,
        tier: rankProfile?.rank?.tier,
        rr: rankProfile?.rr,
        rankName: rankProfile?.rank?.name ? rankName(rankProfile.rank.name) : undefined,
        missionsDone: progress.data ? [...progress.data.dailies, ...progress.data.weeklies].filter((m) => m.complete).length : undefined,
      }
    : null;
  const latest = useRef(glance);
  latest.current = glance;
  const [prev] = useState<Glance | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(GLANCE_KEY) ?? 'null') as Glance | null;
    } catch {
      return null;
    }
  });
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const save = () => document.visibilityState === 'hidden' && latest.current && localStorage.setItem(GLANCE_KEY, JSON.stringify(latest.current));
    document.addEventListener('visibilitychange', save);
    return () => document.removeEventListener('visibilitychange', save);
  }, []);
  const changes = glance && !dismissed ? sinceLast(prev, glance) : [];
  const refresh = () => {
    void profile.reload();
    void header.reload();
    void chip.reload();
    void progress.reload();
    void friends.reload();
  };

  return (
    <div className="px-[var(--gutter)] pb-6">
      <Header
        title="Today"
        sub={`${state.conn.account ?? 'Riot account'} · ${shortDate(now)}`}
        actions={
          <IconBtn label="Refresh" onClick={refresh} disabled={!connected || busy}>
            <ArrowClockwise size={16} weight="bold" className={cx(busy && 'animate-[spin_0.8s_linear_infinite]')} />
          </IconBtn>
        }
      />
      <PullToRefresh onRefresh={refresh} busy={busy} disabled={!connected} />
      <div className="mt-1 flex flex-col gap-3">
        <LiveBanner state={state} now={now} onOpen={() => nav.tab('live')} />
        {changes.length > 0 && <SinceCard items={changes} onClose={() => setDismissed(true)} />}
        <SavedNote data={rankProfile} />
        <RankCard p={rankProfile} chip={chip.data} loading={!rankProfile && (header.loading || profile.loading)} now={now} onOpen={() => nav.tab('career')} onMmr={() => nav.push('mmr')} />
        <StoreCard shop={shop} now={now} onOpen={(sub) => nav.tab('store', sub)} />
        <RecentCard p={profile.data} onOpen={() => nav.tab('career')} />
        {friends.data && !savedAt(friends.data) && !friends.error && <FriendsCard list={friends.data.friends} onOpen={() => nav.push('hub', 'friends')} />}
      </div>
    </div>
  );
}

const GLANCE_KEY = 'sv:glance';

function SinceCard({ items, onClose }: { items: string[]; onClose: () => void }) {
  return (
    <Card className="flex items-start gap-3 p-4">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-muted">Since you last looked</div>
        <ul className="mt-1 flex flex-col gap-0.5">
          {items.map((t) => (
            <li key={t} className="text-[15px] text-ink">
              {t}
            </li>
          ))}
        </ul>
      </div>
      <button type="button" onClick={onClose} aria-label="Dismiss" className="press tap -mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-muted">
        <X size={13} weight="bold" />
      </button>
    </Card>
  );
}

function LiveBanner({ state, now, onOpen }: { state: AppState; now: number; onOpen: () => void }) {
  const p = state.phase;
  if (p === 'idle') return null;
  const map = p === 'pregame' ? state.pregame?.map : p === 'ingame' ? state.coregame?.map : undefined;
  const left = p === 'pregame' && state.pregame?.phaseEndsAt ? Math.max(0, Math.ceil((state.pregame.phaseEndsAt - now) / 1000)) : null;
  const what = p === 'queue' ? `In queue · ${state.queue?.queueName ?? 'Matchmaking'}` : p === 'pregame' ? 'Agent select' : 'In game';
  const sub =
    p === 'queue'
      ? state.queue?.enteredAt
        ? `${countdown(now - state.queue.enteredAt)} searching`
        : 'Searching'
      : [map?.name, p === 'pregame' ? state.pregame?.modeName : state.coregame?.modeName, left != null ? `${left} s left` : null].filter(Boolean).join(' · ');
  return (
    <button type="button" onClick={onOpen} className="press relative flex h-[72px] w-full items-center gap-3 overflow-hidden rounded-[22px] bg-white px-4 text-left text-black">
      {map?.splash && <Img src={img(map.splash)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25 mix-blend-multiply" />}
      <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-black text-white">
        <Broadcast size={20} weight="fill" />
      </span>
      <span className="relative min-w-0 flex-1">
        <span className="t-head block truncate text-[17px]">{what}</span>
        <span className="num block truncate text-[13px] text-black/65">{sub}</span>
      </span>
      <CaretRight size={16} weight="bold" className="relative" />
    </button>
  );
}

export function RankCard({ p, chip, loading, now, onOpen, onMmr }: { p: ProfileView | null; chip: MmrChip | null; loading: boolean; now: number; onOpen: () => void; onMmr: () => void }) {
  const s = useMemo(() => (p ? sessionSummary(p.rrHistory, p.rank?.tier ?? 0, p.rr ?? 0, now, knownResults(p.matches)) : null), [p, Math.floor(now / 60_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return loading ? <Skeleton className="h-[196px] rounded-[22px]" /> : null;
  const color = p.rank?.color ?? '#a1a1a6';
  const ranked = (p.rank?.tier ?? 0) >= 3;
  return (
    <Card className="p-0">
      <button type="button" onClick={onOpen} className="press relative block w-full text-left">
        {p.cardWide && <Img src={img(p.cardWide)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-[0.22]" />}
        <div aria-hidden className="absolute inset-0" style={{ background: `radial-gradient(90% 120% at 0% 0%, ${tint(color, 0.28)}, transparent 60%), linear-gradient(to bottom, rgba(12,12,14,0.2), #0c0c0e)` }} />
        <div className="relative flex items-center gap-4 px-4 pb-3 pt-4">
          {p.rank?.icon ? <Img src={img(p.rank.icon)} alt="" className="h-16 w-16 shrink-0 drop-shadow-[0_6px_14px_rgba(0,0,0,0.5)]" /> : <span className="h-16 w-16 shrink-0 rounded-full bg-white/[0.06]" />}
          <div className="min-w-0 flex-1">
            <div className="t-title truncate text-[24px] leading-7 text-ink">{ranked ? rankName(p.rank?.name) : p.rank ? 'Unranked' : 'Rank unavailable'}</div>
            <div className="num mt-0.5 text-[14px] text-muted">
              {ranked ? `${p.rr ?? '–'} RR` : p.rank ? 'No ranked games this act' : 'Riot hasn’t answered yet'}
              {p.peak && p.peak.tier > (p.rank?.tier ?? 0) ? ` · peak ${rankName(p.peak.name)}` : ''}
            </div>
            {ranked && s?.toNext != null && <Meter className="mt-2" value={100 - s.toNext} max={100} />}
          </div>
        </div>
        <div className="relative grid grid-cols-3 gap-2 px-4 pb-4">
          <Fact k="Today" v={s?.games ? signed(s.net) : '—'} unit={s?.games ? 'RR' : undefined} tone={s && s.games ? (s.net > 0 ? 'text-win' : s.net < 0 ? 'text-loss' : undefined) : undefined} sub={s?.games ? (s.wins + s.losses ? `${s.wins}W ${s.losses}L` : `${s.games} game${s.games === 1 ? '' : 's'}`) : p.rrHistory.length || !p.matchesLoading ? 'No games' : ' '} />
          <Fact k="Streak" v={s?.streak ? `${Math.abs(s.streak)}${s.streak > 0 ? 'W' : 'L'}` : '—'} tone={s?.streak ? (s.streak > 0 ? 'text-win' : 'text-loss') : undefined} sub={s?.streak && Math.abs(s.streak) >= 3 ? (s.streak > 0 ? 'On fire' : 'Take a break?') : s?.winRate != null ? `${Math.round(s.winRate * 100)}% wins` : ' '} icon={s && s.streak >= 3 ? <Fire size={13} weight="fill" className="text-warn" /> : undefined} />
          <Fact k="Next rank" v={s?.winsNeeded != null ? `~${s.winsNeeded}` : (p.rank?.tier ?? 0) >= 24 ? 'Top' : '—'} unit={s?.winsNeeded != null ? (s.winsNeeded === 1 ? 'win' : 'wins') : undefined} sub={s?.toNext != null ? `${s.toNext} RR to go` : ' '} />
        </div>
      </button>
      {chip?.est && (
        <button type="button" onClick={onMmr} className="press flex w-full items-center gap-2.5 border-t border-white/[0.06] px-4 py-3 text-left">
          {chip.est.icon && <Img src={img(chip.est.icon)} alt="" className="h-8 w-8 shrink-0" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] text-ink">
              Estimated MMR ≈ <span className="font-semibold">{rankName(chip.est.name)}</span>
            </span>
            <span className="block truncate text-[12px] text-muted">{chip.label ? `${chip.label[0].toUpperCase()}${chip.label.slice(1)}` : ''}{chip.usable ? ` · from ${chip.usable} games` : ''}</span>
          </span>
          <CaretRight size={14} weight="bold" className="shrink-0 text-faint" />
        </button>
      )}
    </Card>
  );
}

function Fact({ k, v, unit, sub, tone, icon }: { k: string; v: ReactNode; unit?: string; sub?: string; tone?: string; icon?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[16px] bg-white/[0.05] px-3 py-2.5">
      <div className="text-[12px] text-muted">{k}</div>
      <div className={cx('t-num mt-0.5 flex items-baseline gap-1 truncate text-[18px] leading-6', tone ?? 'text-ink')}>
        {v}
        {unit && <span className="text-[11px] font-semibold opacity-70">{unit}</span>}
        {icon && <span className="self-center">{icon}</span>}
      </div>
      <div className="truncate text-[11px] text-faint">{sub}</div>
    </div>
  );
}

function StoreCard({ shop, now, onOpen }: { shop: ShopView | null; now: number; onOpen: (sub?: string) => void }) {
  const catalog = useCatalog();
  const byId = useMemo(() => new Map(catalog.skins.map((s) => [s.id, s])), [catalog.skins]);
  const daily = shop?.daily ?? [];
  // A Night Market that has ended isn't on sale: don't offer it until the refresh says what's on now.
  const night = shop?.night?.items.length && stillOn(shop.night.endsAt, now) ? shop.night : undefined;
  const total = daily.reduce((a, i) => a + (i.cost || 0), 0);
  const reset = resetState(shop?.dailyEndsAt, now, shop?.status === 'loading');
  return (
    <Card className="p-4">
      <button type="button" onClick={() => onOpen()} className="press block w-full text-left">
        {shop?.cached && <SavedNote data={{ savedAt: shop.fetchedAt }} />}
        <CardHead title="Your store" right={reset.kind === 'counting' ? <span className="num">Resets in {countdown(reset.ms)}</span> : reset.kind === 'none' ? undefined : <span className="text-warn">{RESET_COPY[reset.kind]}</span>} chevron />
        <div className="mt-3 grid grid-cols-4 gap-2">
          {daily.length
            ? daily.slice(0, 4).map((i) => (
                <div key={i.offerId} className="relative aspect-square overflow-hidden rounded-[14px] bg-[#141416]">
                  <div aria-hidden className="absolute inset-0" style={{ background: `radial-gradient(90% 90% at 50% 45%, ${tint(i.tier?.color, 0.45)}, transparent 75%)` }} />
                  <Img src={img(i.icon)} alts={[...(i.iconAlts ?? []), ...catalogSkinArt(i.skinId ? byId.get(i.skinId) : undefined)].map((u) => img(u))} alt={i.name} loading="eager" className="absolute inset-[12%] h-[76%] w-[76%] object-contain" />
                  {i.owned && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-white" />}
                </div>
              ))
            : Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-[14px]" />)}
        </div>
        {daily.length > 0 && (
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-[13px] text-muted">{daily.map((i) => i.name.split(' ')[0]).join(' · ')}</span>
            <span className="num shrink-0 text-[13px] font-semibold text-ink">{fmtNum(total)} VP</span>
          </div>
        )}
      </button>
      {night && (
        <button type="button" onClick={() => onOpen('night')} className="press mt-3 flex w-full items-center gap-3 rounded-[16px] bg-white/[0.05] px-3 py-2.5 text-left">
          <Storefront size={18} weight="fill" className="shrink-0 text-ink" />
          <span className="min-w-0 flex-1 truncate text-[14px] text-ink">Night Market</span>
          <span className="num shrink-0 text-[12px] text-muted">{night.endsAt ? countdown(night.endsAt - now) : ''}</span>
        </button>
      )}
    </Card>
  );
}

/** Competitive only (2.3): unrated, Swiftplay and Deathmatch don't move your rank, so they'd only blur this glance. */
function RecentCard({ p, onOpen }: { p: ProfileView | null; onOpen: () => void }) {
  const comp = useMemo(() => competitiveOnly(fullRows(p?.matches ?? [])), [p]);
  const list = comp.slice(0, 5);
  if (!list.length) return null;
  return (
    <Card onClick={onOpen} className="p-4">
      <CardHead title="Last matches" right={`${comp.filter((m) => m.result === 'W').length}–${comp.filter((m) => m.result === 'L').length} in ${comp.length}`} chevron />
      <div className="mt-3 flex justify-between gap-1.5">
        {list.map((m) => (
          <div key={m.matchId} className="flex min-w-0 flex-1 flex-col items-center">
            <span className={cx('relative h-12 w-12 overflow-hidden rounded-full ring-2', m.result === 'W' ? 'ring-win' : m.result === 'L' ? 'ring-loss' : 'ring-white/30')}>
              {m.agentIcon ? <Img src={img(m.agentIcon)} alt={m.agentName ?? ''} className="h-full w-full object-cover" /> : <span className="block h-full w-full bg-white/[0.06]" />}
            </span>
            <span className="num mt-1.5 text-[12px] font-semibold text-ink">{m.score}</span>
            <span className={cx('num max-w-full truncate text-[11px]', m.rrChange == null ? 'text-faint' : m.rrChange > 0 ? 'text-win' : m.rrChange < 0 ? 'text-loss' : 'text-muted')}>{m.rrChange != null ? signed(m.rrChange) : queueName(m.queueId).split(' ')[0]}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function FriendsCard({ list, onOpen }: { list: FriendView[]; onOpen: () => void }) {
  const online = list.filter((f) => f.online);
  const inGame = online.filter((f) => f.platform === 'valorant');
  return (
    <Card onClick={onOpen} className="p-4">
      <CardHead title="Friends" right={`${online.length} online`} chevron />
      {online.length ? (
        <div className="mt-2.5 flex flex-col gap-1.5">
          {[...inGame, ...online.filter((f) => f.platform !== 'valorant')].slice(0, 4).map((f) => (
            <div key={f.puuid} className="flex items-center gap-2.5">
              <span className={cx('h-2 w-2 shrink-0 rounded-full', f.platform === 'valorant' ? 'bg-win' : 'bg-def')} />
              <span className="min-w-0 truncate text-[14px] text-ink">{f.name}</span>
              <span className="ml-auto shrink-0 truncate text-[12px] text-muted">{f.status ?? (f.platform === 'mobile' ? 'Riot Mobile' : f.platform === 'client' ? 'Online' : '')}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-1.5 flex items-center gap-2 text-[14px] text-muted">
          <UsersThree size={16} /> Nobody online right now.
        </p>
      )}
    </Card>
  );
}
