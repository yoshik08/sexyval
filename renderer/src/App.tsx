import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from 'react';
import type { AppState, Connection, View } from '../../shared/types';
import type { UiResumeState } from '../../shared/update';
import { api } from './lib/api';
import { cx } from './lib/format';
import { MagnifyingGlass, Broadcast, Compass, Crosshair, FilmStrip, Gauge, GearSix, MapPin, Medal, SquaresFour, Storefront, Target, UserCircle, UsersThree, type IconProps } from './lib/icons';
import { openPlayer, playerNavStore, startStores, useLoadoutDirty, useSettings, useStore, useVideoPlaying } from './lib/store';
import { MmrScreen as MmrScreenRaw } from './screens/Mmr';
import { Toasts } from './components/ui';
import { closeSkin, SkinDetail } from './components/SkinDetail';
import { Btn, clearRpcCache } from './components/kit';
import { WarpRow } from './components/warp';
import { CommandPalette, type PaletteNav } from './components/CommandPalette';
import { WhatsNew } from './components/WhatsNew';
import { VaultTip } from './screens/DataRecovery';
import { HealthPanel, useHealth } from './components/HealthPanel';
import { dialogOpen, pageFocus } from './lib/dialog';
import { AccountSwitcher, useAccounts } from './components/AccountSwitcher';
import { LiveScreen } from './screens/Live';
import { ShopScreen as ShopScreenRaw } from './screens/Shop';
import { SettingsScreen } from './screens/Settings';
import { CollectionScreen as CollectionScreenRaw } from './screens/Collection';
import { ProgressScreen as ProgressScreenRaw } from './screens/Progress';
import { PartyScreen as PartyScreenRaw } from './screens/Party';
import { LoadoutScreen as LoadoutScreenRaw } from './screens/Loadout';
import { ProfilesScreen as ProfilesScreenRaw } from './screens/Profiles';
import { HubScreen as HubScreenRaw } from './screens/Hub';
import { LineupsScreen as LineupsScreenRaw } from './screens/Lineups';
import { ReplaysScreen as ReplaysScreenRaw } from './screens/Replays';
import { MasteryScreen as MasteryScreenRaw } from './screens/Mastery';
import { Wordmark } from './components/Wordmark';

// Game state arrives every few seconds. Only Live (and Settings' diagnostics) read it; every other
// screen takes a few primitives, so memo keeps a state push from re-rendering a whole grid.
const ShopScreen = memo(ShopScreenRaw);
const CollectionScreen = memo(CollectionScreenRaw);
const ProgressScreen = memo(ProgressScreenRaw);
const PartyScreen = memo(PartyScreenRaw);
const LoadoutScreen = memo(LoadoutScreenRaw);
const ProfilesScreen = memo(ProfilesScreenRaw);
const MmrScreen = memo(MmrScreenRaw);
const HubScreen = memo(HubScreenRaw);
const LineupsScreen = memo(LineupsScreenRaw);
const ReplaysScreen = memo(ReplaysScreenRaw);
const MasteryScreen = memo(MasteryScreenRaw);
const NO_PLAYERS: never[] = [];

type NavItem = { id: View; label: string; Icon: ComponentType<IconProps> };
// Groups are separated by space only: no section labels above anything.
const GROUPS: NavItem[][] = [
  [{ id: 'live', label: 'Live', Icon: Broadcast }],
  [
    { id: 'shop', label: 'Store', Icon: Storefront },
    { id: 'collection', label: 'Collection', Icon: SquaresFour },
    { id: 'loadout', label: 'Loadout', Icon: Crosshair },
  ],
  [
    { id: 'progress', label: 'Missions', Icon: Target },
    { id: 'mastery', label: 'Mastery', Icon: Medal },
    { id: 'profiles', label: 'Career', Icon: UserCircle },
    { id: 'mmr', label: 'MMR', Icon: Gauge },
    { id: 'party', label: 'Party', Icon: UsersThree },
    { id: 'hub', label: 'Hub', Icon: Compass },
    { id: 'lineups', label: 'Lineups', Icon: MapPin },
    { id: 'replays', label: 'Replays', Icon: FilmStrip },
  ],
];
const SETTINGS: NavItem = { id: 'settings', label: 'Settings', Icon: GearSix };
/** Sidebar order for Ctrl+1…0. */
const ORDER: View[] = GROUPS.flat().map((g) => g.id);
const PALETTE: PaletteNav[] = [
  ...GROUPS.flat().map((g) => ({ label: g.label, view: g.id })),
  { label: 'Settings', view: 'settings', sub: 'general' },
  { label: 'Profiles & match history', hint: 'Career', view: 'profiles' },
  { label: 'Night Market', hint: 'Store', view: 'shop', sub: 'night' },
  { label: 'Bundles', hint: 'Store', view: 'shop', sub: 'bundles' },
  { label: 'Past bundles', hint: 'Store', view: 'shop', sub: 'past' },
  { label: 'Store history', hint: 'Store', view: 'shop', sub: 'history' },
  { label: 'Spending & account value', hint: 'Store', view: 'shop', sub: 'spending' },
  { label: 'Friends', hint: 'Hub', view: 'hub', sub: 'friends' },
  { label: 'Leaderboard', hint: 'Hub', view: 'hub', sub: 'leaderboard' },
  { label: 'Agents', hint: 'Hub', view: 'hub', sub: 'agents' },
  { label: 'Maps', hint: 'Hub', view: 'hub', sub: 'maps' },
  { label: 'Weapons', hint: 'Hub', view: 'hub', sub: 'weapons' },
  { label: 'My lineups', hint: 'Lineups', view: 'lineups', sub: 'mine' },
  { label: 'Overlays (map, side, ranks)', hint: 'Settings', view: 'settings', sub: 'overlays' },
  { label: 'Offline cache', hint: 'Settings', view: 'settings', sub: 'general' },
  { label: 'Accounts', hint: 'Settings', view: 'settings', sub: 'accounts' },
  { label: 'Stretch', hint: 'Settings', view: 'settings', sub: 'stretch' },
  { label: 'Boost', hint: 'Settings', view: 'settings', sub: 'boost' },
  { label: 'Diagnostics', hint: 'Settings', view: 'settings', sub: 'debug' },
  { label: 'Data & Recovery (vault, backup)', hint: 'Settings', view: 'settings', sub: 'data' },
  { label: 'Network (store proxy)', hint: 'Settings', view: 'settings', sub: 'network' },
  { label: 'Performance (lightweight mode)', hint: 'Settings', view: 'settings', sub: 'performance' },
];

function ConnectionPill({ conn, onClick, onAccounts, accountName, accountsOpen, warn }: { conn?: Connection; onClick: () => void; onAccounts: () => void; accountName?: string; accountsOpen: boolean; warn?: string }) {
  const status = conn?.status ?? 'connecting';
  const dot = { waiting: 'bg-warn', connecting: 'bg-faint', connected: 'bg-win', error: 'bg-loss' }[status];
  const title = { waiting: 'Waiting for Riot', connecting: 'Connecting', connected: 'Connected', error: 'Connection problem' }[status];
  // Phase text ("In queue", "Agent select", …) comes from the main process (shared/phase.ts).
  const source = conn?.mock ? 'Mock' : conn?.tokenSource === 'signin' ? 'Saved sign-in' : 'Riot Client';
  const sub =
    status === 'connected'
      ? conn?.valorant
        ? `${conn.mock ? 'Mock' : 'Valorant'} · ${conn.message}`
        : conn?.tokenSource === 'signin' || conn?.mock
          ? `${source} · Valorant closed`
          : 'Valorant closed'
      : conn?.mock
        ? 'Mock data'
        : (conn?.message ?? 'Start the Riot Client');
  // Connected: the line names the account being shown (the switcher's job is to change it).
  const head = status === 'connected' ? (accountName ?? (conn?.tokenSource === 'signin' ? conn.account : undefined) ?? title) : title;
  return (
    <div className="flex items-stretch gap-1 rounded-2xl bg-white/[0.05]">
      <button type="button" data-health-pill onClick={onClick} className="press min-w-0 flex-1 rounded-2xl px-3.5 py-3 text-left hover:bg-white/[0.08]" title="Connection health">
        <div className="flex items-center gap-2 text-sm font-medium text-ink">
          <span className={cx('h-2 w-2 shrink-0 rounded-full', dot)} />
          <span className="truncate">{head}</span>
        </div>
        <div className="mt-0.5 truncate pl-4 text-xs text-muted">{sub}</div>
        {warn && <div className="mt-1 truncate pl-4 text-2xs text-warn">{warn}</div>}
      </button>
      <button
        type="button"
        data-account-pill
        onClick={onAccounts}
        aria-expanded={accountsOpen}
        className={cx('press my-1.5 mr-1.5 flex w-8 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-white/[0.1] hover:text-ink', accountsOpen && 'bg-white/[0.1] text-ink')}
        title="Switch Riot account or check for an account change"
        aria-label="Riot accounts"
      >
        <UsersThree size={18} />
      </button>
    </div>
  );
}

const Sidebar = memo(function Sidebar({ view, go, conn, onSearch }: { view: View; go: (v: View, tab?: string) => void; conn?: Connection; onSearch: () => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);
  // Mirrors `view` for the ResizeObserver/font callbacks below, so `measure` can stay referentially
  // stable instead of being torn down and recreated (with a spurious initial fire) on every tab switch.
  const viewRef = useRef(view);
  const [hl, setHl] = useState<{ y: number; h: number } | null>(null);
  const health = useHealth();
  const [healthOpen, setHealthOpen] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [accounts] = useAccounts(conn?.puuid);
  const shown = conn?.puuid ? [accounts?.client, ...(accounts?.saved ?? [])].find((a) => a?.puuid === conn.puuid && a?.name) : undefined;
  const accountName = shown?.name ? `${shown.name}${shown.tag ? `#${shown.tag}` : ''}` : undefined;
  const warn = health && health.overall !== 'healthy' && conn?.status === 'connected' ? health.summary : undefined;
  const measure = useCallback((skipSlide: boolean) => {
    const el = wrap.current?.querySelector<HTMLElement>(`[data-nav="${viewRef.current}"]`);
    const next = el ? { y: el.offsetTop, h: el.offsetHeight } : null;
    if (skipSlide && highlight.current) {
      // Layout-driven re-measure: snap instead of sliding, by killing the transition for one paint.
      const bar = highlight.current;
      bar.style.transition = 'none';
      setHl(next);
      requestAnimationFrame(() => requestAnimationFrame(() => (bar.style.transition = '')));
    } else {
      setHl(next);
    }
  }, []);
  useLayoutEffect(() => {
    viewRef.current = view;
    measure(false);
  }, [view, measure]);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    // The item itself has a fixed height (h-[38px]), so only the container's size can move it; one
    // long-lived observer on `wrap` catches resize, maximize, Windows snap and DPI changes.
    const ro = new ResizeObserver(() => measure(true));
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  useEffect(() => {
    document.fonts?.ready?.then(() => measure(true));
  }, [measure]);
  const item = ({ id, label, Icon }: NavItem) => {
    const on = view === id;
    return (
      <button
        key={id}
        data-nav={id}
        onClick={() => go(id)}
        aria-current={on ? 'page' : undefined}
        className={cx('press relative z-10 flex h-[clamp(26px,calc((100vh_-_var(--nav-rest))/14.8),38px)] w-full shrink-0 items-center gap-3 rounded-xl px-3 text-left text-[14px] font-medium', on ? 'text-ink' : 'text-muted hover:text-ink')}
      >
        <Icon size={20} weight={on ? 'fill' : 'regular'} />
        {label}
      </button>
    );
  };
  // --nav-rest: everything in the sidebar that isn't a nav item, so all of them fit from 680 px of height up.
  return (
    <nav style={{ '--nav-rest': `${warn ? 318 : 296}px` } as CSSProperties} className="no-drag relative flex w-[var(--sidebar-w)] shrink-0 flex-col bg-[#060607] px-3 pb-3 pt-[52px]" aria-label="Main">
      <div className="drag absolute inset-x-0 top-0 flex h-10 items-center px-5">
        <Wordmark />
      </div>
      <button type="button" onClick={onSearch} className="press mb-3 flex h-9 w-full items-center gap-2.5 rounded-xl bg-white/[0.05] px-3 text-left text-sm text-muted hover:bg-white/[0.09] hover:text-ink" title="Jump to anything (Ctrl+K)">
        <MagnifyingGlass size={15} weight="bold" />
        <span className="flex-1">Search</span>
        <kbd className="rounded-md bg-white/[0.08] px-1.5 py-px text-2xs text-faint">Ctrl K</kbd>
      </button>
      <div ref={wrap} className="relative flex flex-1 flex-col gap-2.5 overflow-y-auto">
        <span
          ref={highlight}
          aria-hidden
          className={cx('absolute left-0 right-0 top-0 rounded-xl bg-white/[0.1] transition-[transform,height] duration-[360ms] ease-out', !hl && 'opacity-0')}
          style={hl ? { transform: `translateY(${hl.y}px)`, height: hl.h } : undefined}
        />
        {GROUPS.map((g, i) => (
          <div key={i} className="flex flex-col gap-px">
            {g.map(item)}
          </div>
        ))}
        <div className="mt-auto flex flex-col gap-0.5">
          <WarpRow />
          {item(SETTINGS)}
        </div>
      </div>
      <div className="relative mt-3">
        {healthOpen && health && <HealthPanel h={health} onClose={() => setHealthOpen(false)} onSettings={(tab) => (setHealthOpen(false), go('settings', tab ?? 'accounts'))} />}
        {accountsOpen && <AccountSwitcher shownPuuid={conn?.puuid} onClose={() => setAccountsOpen(false)} onSettings={() => (setAccountsOpen(false), go('settings', 'accounts'))} />}
        <ConnectionPill
          conn={conn}
          accountName={accountName}
          accountsOpen={accountsOpen}
          onClick={() => (setAccountsOpen(false), setHealthOpen((o) => !o))}
          onAccounts={() => (setHealthOpen(false), setAccountsOpen((o) => !o))}
          warn={warn}
        />
      </div>
    </nav>
  );
});

/** Where you are. Every move (sidebar, a player's name, a link) keeps the last place for Back. */
interface Place {
  view: View;
  sub?: string;
  profileQuery?: string;
  mmrQuery?: string;
}
interface Visited extends Place {
  scroll: number;
  /** `data-focus` of what had the keyboard focus, so Back puts it where it was. */
  focus?: string;
}
const samePlace = (a: Place, b: Place) => a.view === b.view && a.sub === b.sub && a.profileQuery === b.profileQuery && a.mmrQuery === b.mmrQuery;

interface Alert {
  kind: 'session-expired';
  label: string;
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [place, setPlace] = useState<Place>({ view: 'live' });
  const { view, sub, profileQuery, mmrQuery } = place;
  const trail = useRef<Visited[]>([]);
  const [alert, setAlert] = useState<Alert | null>(null);
  const [palette, setPalette] = useState(false);
  const playerNav = useStore(playerNavStore);
  const settings = useSettings();
  const videoPlaying = useVideoPlaying();
  const loadoutDirty = useLoadoutDirty();
  const scrollRef = useRef<HTMLDivElement>(null);
  const pending = useRef<{ scroll: number; focus?: string } | null>(null);
  const here = useRef(place);
  here.current = place;
  // The swap is instant: the new screen's own content eases in (.screen-in), nothing snapshots the window or blocks
  // input. Stable across renders, so memoized screens and the key handler never go stale.
  const visit = useCallback((next: Place) => {
    if (samePlace(here.current, next)) return;
    closeSkin();
    const focus = pageFocus()?.closest<HTMLElement>('[data-focus]')?.dataset.focus;
    trail.current.push({ ...here.current, scroll: scrollRef.current?.scrollTop ?? 0, focus });
    if (trail.current.length > 30) trail.current.shift();
    here.current = next;
    pending.current = { scroll: 0 };
    setPlace(next);
  }, []);
  const back = useCallback(() => {
    const last = trail.current.pop();
    if (!last) return;
    closeSkin();
    const { scroll, focus, ...to } = last;
    pending.current = { scroll, focus };
    here.current = to;
    setPlace(to);
  }, []);

  useEffect(() => {
    startStores();
    void api.getState().then((s) => s && setState(s));
    const offState = api.onState(setState);
    const offNav = api.onNav((v) => {
      const [main, tab] = v.split(':') as [View, string | undefined];
      // "mmr:<puuid>" / "profiles:<puuid>" open that player (tray, screenshots).
      const isId = !!tab && /^[0-9a-f-]{36}$/i.test(tab);
      visit({ view: main, sub: isId ? undefined : tab, profileQuery: main === 'profiles' && isId ? tab : undefined, mmrQuery: main === 'mmr' && isId ? tab : undefined });
    });
    const offAlert = api.on<Alert>('alert', setAlert);
    // After a silent update relaunch: the window and tab it last showed, restored once.
    const offResume = api.on<UiResumeState>('resume', (ui) => {
      pending.current = { scroll: ui.scrollTop };
      setPlace({ view: ui.view as View, sub: ui.sub, profileQuery: ui.profileQuery });
    });
    return () => {
      offState();
      offNav();
      offAlert();
      offResume();
    };
  }, [visit]);

  // Reported to main on every change (plus a slow heartbeat for scroll drift) so a silent update
  // relaunch can restore roughly where the user left off, and so the safe-moment check knows
  // whether a video is playing or a loadout edit is unsaved.
  useEffect(() => {
    const report = () => {
      void api.rpc('ui:report', {
        nav: { view, sub, scrollTop: scrollRef.current?.scrollTop ?? 0, profileQuery },
        videoPlaying,
        unsavedLoadoutChanges: loadoutDirty,
      });
    };
    report();
    const t = setInterval(report, 2000);
    return () => clearInterval(t);
  }, [view, sub, profileQuery, videoPlaying, loadoutDirty]);

  // Back to where the last screen was scrolled. Its rows can take a moment (a saved view from disk), so this keeps
  // trying briefly, and stops the moment you scroll or type yourself.
  useLayoutEffect(() => {
    const want = pending.current;
    const el = scrollRef.current;
    pending.current = null;
    if (!want || !el) return;
    el.scrollTop = want.scroll;
    if (!want.scroll && !want.focus) return;
    let raf = 0;
    const until = performance.now() + 1500;
    const stop = () => cancelAnimationFrame(raf);
    const settle = () => {
      const target = want.focus ? el.querySelector<HTMLElement>(`[data-focus="${CSS.escape(want.focus)}"]`) : null;
      if (Math.abs(el.scrollTop - want.scroll) > 1) el.scrollTop = want.scroll;
      const there = Math.abs(el.scrollTop - want.scroll) <= 1;
      if (there && target) target.focus({ preventScroll: true });
      if ((!there || (want.focus && !target)) && performance.now() < until) raf = requestAnimationFrame(settle);
    };
    settle();
    const events = ['wheel', 'pointerdown', 'keydown'] as const;
    events.forEach((e) => window.addEventListener(e, stop, { once: true, passive: true }));
    return () => {
      stop();
      events.forEach((e) => window.removeEventListener(e, stop));
    };
  }, [place]);

  const navigate = useCallback((v: View, tab?: string) => visit({ view: v, sub: tab }), [visit]);
  const openCareer = useCallback((q: string) => visit({ view: 'profiles', profileQuery: q }), [visit]);
  const myCareer = useCallback(() => {
    // Your own Riot ID was looked up: this page is your Career, not a step to go back to.
    here.current = { view: 'profiles' };
    setPlace(here.current);
  }, []);
  const openSearch = useCallback(() => setPalette(true), []);
  const toLoadout = useCallback(() => navigate('loadout'), [navigate]);
  // Cached screen data belongs to one account: drop it when the signed-in account changes.
  const puuid = state?.conn.puuid;
  const lastPuuid = useRef(puuid);
  if (puuid && lastPuuid.current && puuid !== lastPuuid.current) {
    clearRpcCache();
    trail.current = [];
  }
  if (puuid) lastPuuid.current = puuid;

  // A Live row's "Full profile" / "Estimated MMR" opens that player by PUUID (no Name#Tag round-trip).
  useEffect(() => {
    if (!playerNav) return;
    visit(playerNav.view === 'mmr' ? { view: 'mmr', mmrQuery: playerNav.query } : { view: 'profiles', profileQuery: playerNav.query });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerNav?.n]);

  // Ctrl+K palette, Ctrl+1…0 sidebar items, Alt+Left or the mouse's back button for Back.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'ArrowLeft' && !dialogOpen()) {
        e.preventDefault();
        return back();
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      } else if (/^[0-9]$/.test(e.key)) {
        const v = ORDER[e.key === '0' ? 9 : Number(e.key) - 1];
        if (v) {
          e.preventDefault();
          setPalette(false);
          navigate(v);
        }
      }
    };
    const mouse = (e: MouseEvent) => {
      if (e.button !== 3 || dialogOpen()) return;
      e.preventDefault();
      back();
    };
    window.addEventListener('keydown', k);
    window.addEventListener('mouseup', mouse);
    return () => {
      window.removeEventListener('keydown', k);
      window.removeEventListener('mouseup', mouse);
    };
  }, [navigate, back]);

  const connected = state?.conn.status === 'connected';
  const valorant = !!state?.conn.valorant;
  const pregameAllies = state?.pregame?.allies;
  const pregameEnemies = state?.pregame?.enemies;
  const coreMine = state?.coregame?.myTeam;
  const coreEnemy = state?.coregame?.enemyTeam;
  const matchPlayers = useMemo(() => {
    const all = [...(pregameAllies ?? []), ...(pregameEnemies ?? []), ...(coreMine ?? []), ...(coreEnemy ?? [])];
    return all.length ? all : NO_PLAYERS;
    // Content key: the loop hands over fresh arrays every tick even when nobody changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify([pregameAllies, pregameEnemies, coreMine, coreEnemy])]);

  return (
    <div className="flex h-full">
      <Sidebar view={view} go={navigate} conn={state?.conn} onSearch={openSearch} />
      <main className="relative min-w-0 flex-1 overflow-hidden">
        {/* window drag strip; stops short of the native window controls */}
        <div className="drag absolute inset-x-0 top-0 z-20 h-10 pr-[148px]" />
        <div ref={scrollRef} data-scroller className={cx('h-full pt-10 [scrollbar-gutter:stable]', view === 'collection' ? 'overflow-hidden' : 'overflow-y-auto')}>
          {/* Full height for screens that size themselves to the window (Collection's grid, Live's centred waiting
              state and full-bleed match views); content taller than that still scrolls the container. */}
          <div key={view} className={cx('screen-in', (view === 'collection' || view === 'live') && 'h-full')}>
          {view === 'live' && <LiveScreen state={state} onLoadout={toLoadout} />}
          {view === 'shop' && <ShopScreen initialTab={sub === 'night' || sub === 'bundles' || sub === 'past' || sub === 'history' || sub === 'spending' ? sub : 'daily'} connected={connected} myPuuid={state?.conn.puuid} />}
          {view === 'collection' && <CollectionScreen />}
          {view === 'loadout' && <LoadoutScreen connected={connected} />}
          {view === 'progress' && <ProgressScreen connected={connected} />}
          {view === 'party' && <PartyScreen connected={connected} valorant={valorant} />}
          {view === 'profiles' && <ProfilesScreen connected={connected} myPuuid={state?.conn.puuid} query={profileQuery} historyQueue={settings?.historyQueue ?? ''} onOpen={openCareer} onMe={myCareer} onBack={trail.current.length && profileQuery ? back : undefined} />}
          {view === 'mmr' && <MmrScreen connected={connected} myPuuid={state?.conn.puuid} initialQuery={mmrQuery} players={matchPlayers} />}
          {view === 'hub' && (
            <HubScreen
              connected={connected}
              riotClient={state?.conn.riotClient === 'up'}
              initialTab={sub as any}
              onProfile={openCareer}
            />
          )}
          {view === 'lineups' && <LineupsScreen initialTab={sub === 'mine' || sub === 'library' ? sub : undefined} />}
          {view === 'replays' && <ReplaysScreen connected={connected} />}
          {view === 'mastery' && <MasteryScreen myPuuid={state?.conn.puuid ?? undefined} />}
          {view === 'settings' && <SettingsScreen state={state} initialTab={(sub as any) ?? 'general'} />}
          </div>
        </div>
      </main>
      <SkinDetail />
      {alert && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70" role="alertdialog" aria-modal="true">
          <div className="sheet-in w-[440px] rounded-[28px] bg-[#101012] p-7 ring-1 ring-white/10">
            <h2 className="t-head text-lg text-ink">Sign-in needed</h2>
            <p className="text-pretty mt-2 text-sm text-muted">
              Riot asked <span className="text-ink">{alert.label}</span> to log in again. The account, its history and your settings are kept; only the login is needed.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <Btn tone="ghost" onClick={() => setAlert(null)}>
                Later
              </Btn>
              <Btn
                tone="primary"
                onClick={() => {
                  setAlert(null);
                  navigate('settings', 'accounts');
                }}
              >
                Sign in again
              </Btn>
            </div>
          </div>
        </div>
      )}
      <CommandPalette open={palette} onClose={() => setPalette(false)} navs={PALETTE} go={(v, t) => navigate(v as View, t)} openPlayer={openPlayer} />
      <WhatsNew />
      <VaultTip />
      <Toasts />
    </div>
  );
}
