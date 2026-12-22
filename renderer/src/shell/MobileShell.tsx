import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppState, View } from '../../../shared/types';
import type { AccountInfo } from '../../../shared/features';
import { api } from '../lib/api';
import { playerNavStore, startStores, useSettings, useStore } from '../lib/store';
import { Broadcast, CaretLeft, ChartLine, DotsThree, House, Storefront } from '../lib/icons';
import { clearRpcCache, refreshScreens } from '../components/kit';
import { StoreScreen, type StoreTab } from '../mobile/StoreScreen';
import { HomeScreen } from '../mobile/HomeScreen';
import { canRestorePushed, CareerScreen } from '../mobile/CareerScreen';
import { DESTS, MoreScreen } from '../mobile/MoreScreen';
import { GearSix } from '../lib/icons';
import { LiveScreen } from '../screens/Live';
import { CollectionScreen } from '../screens/Collection';
import { LoadoutScreen } from '../screens/Loadout';
import { ProgressScreen } from '../screens/Progress';
import { PartyScreen } from '../screens/Party';
import { HubScreen, phoneHubTitle } from '../screens/Hub';
import { SettingsScreen } from '../screens/Settings';
import { closeSkin, openSkin, SkinDetail } from '../components/SkinDetail';
import { NavBar, type NavItem } from '../components/mobile/NavBar';
import { NavRail, useSizeClass, type RailItem } from '../components/mobile/NavRail';
import { AppBar, BarButton } from '../components/mobile/AppBar';
import { showToast, Toasts } from '../components/ui';
import { haptic } from '../lib/haptics';
import { nextAccount, tap, type TapState } from '../../../shared/doubleTap';
import { AccountSection } from '../screens/mobile/More';
import { NotifyPrompt } from '../screens/mobile/NotifyPrompt';
import { onBack } from './back';
import { PullToRefresh } from '../components/mobile/PullToRefresh';
import { reducedMotion } from '../lib/motion';
import { ScrollContext } from './scroll';

// The heaviest More screens load on first use (2.1: a smaller first bundle) and are fetched once the app is idle,
// so opening one is still instant.
const loadMastery = () => import('../screens/Mastery').then((m) => ({ default: m.MasteryScreen }));
const loadMmr = () => import('../screens/Mmr').then((m) => ({ default: m.MmrScreen }));
const loadLineups = () => import('../screens/Lineups').then((m) => ({ default: m.LineupsScreen }));
const loadReplays = () => import('../screens/Replays').then((m) => ({ default: m.ReplaysScreen }));
const MasteryScreen = lazy(loadMastery);
const MmrScreen = lazy(loadMmr);
const LineupsScreen = lazy(loadLineups);
const ReplaysScreen = lazy(loadReplays);
function preloadScreens(): void {
  const idle = (cb: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 2500));
  idle(() => [loadMastery, loadMmr, loadLineups, loadReplays].forEach((l) => void l().catch(() => undefined)));
}

type Tab = 'home' | 'store' | 'live' | 'career' | 'more';
type ShopTab = StoreTab;

const TABS: NavItem<Tab>[] = [
  { id: 'home', label: 'Home', Icon: House },
  { id: 'store', label: 'Store', Icon: Storefront },
  { id: 'live', label: 'Live', Icon: Broadcast },
  { id: 'career', label: 'Career', Icon: ChartLine },
  { id: 'more', label: 'More', Icon: DotsThree },
];
/** Home opens first: it has today's store on it, plus everything else worth a glance. */
const START: Tab = 'home';

/** Titles of the screens pushed above the tabs (from More, Home or a player row). */
const TITLE: Partial<Record<View, string>> = {
  collection: 'Collection',
  loadout: 'Loadout',
  progress: 'Missions',
  mastery: 'Mastery',
  profiles: 'Player',
  mmr: 'Estimated MMR',
  party: 'Party',
  hub: 'Hub',
  lineups: 'Lineups',
  replays: 'Replays',
  settings: 'Settings',
};
/** Desktop nav strings ("shop", "profiles") → the phone's tabs. */
const TAB_OF: Partial<Record<string, Tab>> = { home: 'home', shop: 'store', store: 'store', live: 'live', profiles: 'career', career: 'career', more: 'more' };

/** A screen opened from More (or from a player row): it sits above the tabs until Back. */
interface Pushed {
  view: View;
  sub?: string;
  /** The player a pushed `profiles` screen shows; saved with it for process death (sv:nav). */
  query?: string;
}

const NO_PLAYERS: never[] = [];
const NAV_KEY = 'sv:nav';
/** More's screens with pull-to-refresh (design spec C5; Store, Career and Home have their own). */
const REFRESHABLE = new Set<View>(['collection', 'progress', 'mastery', 'mmr', 'party', 'hub']);

/**
 * The Android shell (docs/android-design.md C3, C10): bottom navigation, one scroll position per tab, More's
 * screens pushed above the tabs, the skin sheet and system Back. Every screen is the desktop's own component;
 * phone layouts come from the `m:` variant (html.m-shell) so desktop never changes. Signed out, the sign-in screen
 * is the front door (C6). The navigation rail (medium) and the sidebar (expanded) come in P2.
 */
export function MobileShell() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener('online', change);
    window.addEventListener('offline', change);
    return () => {
      window.removeEventListener('online', change);
      window.removeEventListener('offline', change);
    };
  }, []);
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<Tab>(START);
  const [pushed, setPushed] = useState<Pushed | null>(null);
  const [profileQuery, setProfileQuery] = useState<string | undefined>(undefined);
  // Each opened player gets a fresh screen, even the same player twice in a row (2.3.1).
  const [profileOpen, setProfileOpen] = useState(0);
  const [mmrQuery, setMmrQuery] = useState<string | undefined>(undefined);
  const [shopTab, setShopTabState] = useState<ShopTab>('daily');
  // Asking for a Store sub-tab (a notification, a Home card) starts the Store fresh on it, even if it's the same one.
  const [shopNav, setShopNav] = useState(0);
  const setShopTab = (t: ShopTab) => {
    setShopTabState(t);
    setShopNav((n) => n + 1);
  };
  // Tabs stay mounted once opened (2.1): switching back is instant and keeps each tab's state and data.
  const [visited, setVisited] = useState<Tab[]>([START]);
  const tabEls = useRef<Partial<Record<Tab, HTMLDivElement | null>>>({});
  const pushedEl = useRef<HTMLDivElement>(null);
  const wasPushed = useRef(false);
  // Pull-to-refresh on the screens opened from More (C5's list): drops their cached answers and loads them again.
  const [reloadKey, setReloadKey] = useState(0);
  const [reloading, setReloading] = useState(false);
  const settings = useSettings();
  const playerNav = useStore(playerNavStore);
  const scroller = useRef<HTMLDivElement>(null);
  const positions = useRef<Partial<Record<string, number>>>({});
  // Process death (2.2 bug hunt): where the user was is saved whenever the app goes to the background, and put back
  // only when Android re-created the app after killing it (launch:info), never on a launch from the icon.
  const place = useRef<{ tab: Tab; pushed: Pushed | null; key: string }>({ tab: START, pushed: null, key: START });
  const shownPlayer = useRef<string | undefined>(undefined);
  useEffect(() => {
    const save = () => {
      if (document.visibilityState !== 'hidden') return;
      const p = place.current;
      if (scroller.current) positions.current[p.key] = scroller.current.scrollTop;
      try {
        const pushedNow = p.pushed?.view === 'profiles' ? { ...p.pushed, query: shownPlayer.current } : p.pushed;
        localStorage.setItem(NAV_KEY, JSON.stringify({ at: Date.now(), tab: p.tab, pushed: pushedNow, positions: positions.current }));
      } catch {
        /* storage full: nothing to restore next time */
      }
    };
    document.addEventListener('visibilitychange', save);
    return () => document.removeEventListener('visibilitychange', save);
  }, []);
  useEffect(() => {
    void api
      .rpc<{ restored: boolean }>('launch:info')
      .then((r) => {
        if (!r?.restored) return;
        const saved = JSON.parse(localStorage.getItem(NAV_KEY) ?? 'null') as { at: number; tab: Tab; pushed: Pushed | null; positions: Record<string, number> } | null;
        if (!saved || Date.now() - saved.at > 6 * 3600_000) return;
        positions.current = saved.positions ?? {};
        if (TABS.some((t) => t.id === saved.tab)) {
          setVisited((v) => (v.includes(saved.tab) ? v : [...v, saved.tab]));
          setTab(saved.tab);
        }
        // A player screen saved without its player would reopen as you, so it isn't put back.
        if (canRestorePushed(saved.pushed) && saved.pushed!.view in TITLE) {
          if (saved.pushed!.view === 'profiles') setProfileQuery(saved.pushed!.query);
          setPushed(saved.pushed);
        }
        // The page may still be filling in: put the scroll back once more when it has.
        setTimeout(() => {
          const k = canRestorePushed(saved.pushed) ? `push:${saved.pushed!.view}` : saved.tab;
          if (scroller.current && saved.positions?.[k]) scroller.current.scrollTop = saved.positions[k];
        }, 900);
      })
      .catch(() => undefined);
  }, []);
  const key = pushed ? `push:${pushed.view}` : tab;
  place.current = { tab, pushed, key };
  shownPlayer.current = profileQuery;

  useEffect(() => {
    preloadScreens();
    startStores();
    let initial = true;
    const off = api.onState(s => { initial = false; setState(s); });
    void api.getState().then(s => { if (initial && s) setState(s); });
    return () => { initial = false; off(); };
  }, []);

  const remember = () => {
    if (scroller.current) positions.current[key] = scroller.current.scrollTop;
  };
  // Double-tap More: the next signed-in account (2.3). Taught when a second account is added (screens/mobile/More.tsx).
  const lastTap = useRef<TapState | null>(null);
  const switching = useRef(false);
  const onBarTap = (next: Tab) => {
    const t = tap(lastTap.current, next, Date.now());
    lastTap.current = t.next;
    if (t.double && next === 'more' && !switching.current) {
      switching.current = true;
      void api
        .rpc<AccountInfo[]>('accounts:list')
        .then(async (list) => {
          const to = nextAccount(list);
          if (!to) return;
          await api.rpc('accounts:switch', to.id);
          haptic('confirm');
          showToast(`Now on ${to.name ? `${to.name}#${to.tag ?? ''}` : 'your other account'}`, 'ok');
        })
        .catch(() => haptic('reject'))
        .finally(() => (switching.current = false));
    }
    go(next);
  };
  const go = useCallback(
    (next: Tab) => {
      if (next === tab && !pushed) {
        // Re-tapping the current tab goes back to its top (C3).
        scroller.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      remember();
      closeSkin();
      setPushed(null);
      setVisited((v) => (v.includes(next) ? v : [...v, next]));
      setTab(next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tab, pushed, key],
  );
  const push = useCallback(
    (view: View, sub?: string) => {
      remember();
      closeSkin();
      positions.current[`push:${view}`] = 0;
      setPushed({ view, sub });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  // Another player (from Career, Live, Hub): their own screen above the tabs, so the Career tab stays you.
  const openPlayer = (q: string | undefined) => {
    setProfileQuery(q);
    setProfileOpen((n) => n + 1);
    push('profiles');
  };
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = positions.current[key] ?? 0;
    // A kept tab coming back gets the same 170 ms screen-in a fresh one gets; back from a pushed screen it comes
    // forward out of a dim instead (C7 pop). Pushed screens mount with push-in.
    const el = !pushed ? tabEls.current[tab] : null;
    const popped = wasPushed.current && !pushed;
    wasPushed.current = !!pushed;
    if (el && !reducedMotion()) {
      el.animate(
        popped ? [{ opacity: 0.55, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }] : [{ opacity: 0.001, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        { duration: popped ? 240 : 170, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // A Live row's "Full profile" / "Estimated MMR" opens that player (desktop App.tsx does the same): a profile is
  // pushed as its own Career screen, so Back returns to the match.
  useEffect(() => {
    if (!playerNav) return;
    if (playerNav.view === 'mmr') {
      setMmrQuery(playerNav.query);
      push('mmr');
    } else openPlayer(playerNav.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerNav?.n]);

  // A tapped notification opens the screen it is about (desktop nav strings, App.tsx onNav): a tab, or a More
  // screen pushed above the tabs. "shop:night" also picks the Store's sub-tab.
  const navTo = useRef<(v: string) => void>(() => undefined);
  navTo.current = (v: string) => {
    const [main, sub] = v.split(':') as [string, string | undefined];
    // A watchlist notification or a widget skin: that skin's sheet, over the Store.
    if (main === 'skin' && sub) {
      setShopTab('daily');
      go('store');
      setTimeout(() => openSkin(sub), 60);
      return;
    }
    if (main === 'shop' || main === 'store') setShopTab(sub === 'night' || sub === 'bundles' || sub === 'history' || sub === 'spending' ? sub : 'daily');
    const t = TAB_OF[main];
    if (t) go(t);
    else if (main in TITLE) push(main as View, sub);
  };
  useEffect(() => api.onNav((v) => navTo.current(v)), []);

  // Back order (C3): open layers (the sheet) first, then a pushed screen, then the start tab, then out of the app.
  // At the start tab with nothing pushed it doesn't want Back, so Android's own back-to-home animation plays. A
  // pushed screen follows the predictive Back gesture (C7: up to 15 % across, scale .96) and springs back if cancelled.
  useEffect(
    () =>
      onBack(
        () => {
          if (pushed) {
            const el = pushedEl.current;
            if (el) el.style.transform = '';
            setPushed(null);
            return true;
          }
          if (tab === START) return false;
          go(START);
          return true;
        },
        {
          wants: () => !!pushed || tab !== START,
          progress: (p) => {
            const el = pushedEl.current;
            if (!el || reducedMotion()) return;
            if (p < 0) {
              el.style.transition = 'transform var(--dur-fast) var(--ease-out)';
              el.style.transform = '';
              return;
            }
            el.style.transition = 'none';
            el.style.transform = `translateX(${(p * 15).toFixed(2)}%) scale(${(1 - 0.04 * p).toFixed(4)})`;
          },
        },
      ),
    [tab, pushed, go],
  );

  // Foldables and tablets (C3, C4): a rail with every destination instead of the bottom bar.
  const size = useSizeClass();
  const wide = size !== 'compact';
  useEffect(() => {
    document.documentElement.classList.toggle('m-wide', wide);
    document.documentElement.classList.toggle('m-expanded', size === 'expanded');
  }, [wide, size]);

  // Data saver keeps lightweight mode on (a low-end phone has it on regardless; mobile/main.tsx).
  const saver = settings?.dataSaver ?? false;
  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle('lite', saver || html.dataset.lowEnd === '1');
  }, [saver]);

  // Cached screen data belongs to one account: drop it when the signed-in account changes.
  const puuid = state?.conn.puuid;
  const lastPuuid = useRef(puuid);
  if (puuid !== lastPuuid.current) clearRpcCache();
  lastPuuid.current = puuid;

  const pregameAllies = state?.pregame?.allies;
  const pregameEnemies = state?.pregame?.enemies;
  const coreMine = state?.coregame?.myTeam;
  const coreEnemy = state?.coregame?.enemyTeam;
  const matchPlayers = useMemo(() => {
    const all = [...(pregameAllies ?? []), ...(pregameEnemies ?? []), ...(coreMine ?? []), ...(coreEnemy ?? [])];
    return all.length ? all : NO_PLAYERS;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify([pregameAllies, pregameEnemies, coreMine, coreEnemy])]);

  // Black until the first state arrives (the splash is black too), so the sign-in screen never flashes for a
  // signed-in account.
  if (!state) return null;
  if (state.conn.tokenSource === 'none') {
    return (
      <div className="screen-in h-full overflow-y-auto overscroll-y-contain">
        <AccountSection recovery mock={state.conn.mock} />
        <Toasts className={TOASTS} />
      </div>
    );
  }

  const connected = state.conn.status === 'connected' && online;
  const valorant = connected && !!state.conn.valorant;
  const visibleState: AppState = connected ? state : { ...state, phase: 'idle', queue: undefined, pregame: undefined, coregame: undefined, conn: { ...state.conn, status: online ? state.conn.status : 'waiting', valorant: false } };
  const toLoadout = () => push('loadout');

  const tabTo = (t: 'store' | 'live' | 'career', sub?: string) => {
    if (t === 'store') setShopTab(sub === 'night' || sub === 'history' ? sub : 'daily');
    go(t);
  };

  const screen = (view: View, sub?: string): ReactNode => {
    switch (view) {
      case 'live':
        return <LiveScreen state={visibleState} onLoadout={toLoadout} />;
      case 'collection':
        return <CollectionScreen />;
      case 'loadout':
        return <LoadoutScreen connected={connected} />;
      case 'progress':
        return <ProgressScreen connected={connected} />;
      case 'party':
        return <PartyScreen connected={connected} valorant={valorant} />;
      case 'mmr':
        return <MmrScreen connected={connected} myPuuid={state.conn.puuid} initialQuery={mmrQuery} players={connected ? matchPlayers : NO_PLAYERS} />;
      case 'hub':
        return <HubScreen connected={connected} riotClient={connected} initialTab={sub as any} onTabChange={(next) => setPushed((p) => p?.view === 'hub' ? { ...p, sub: next } : p)} onProfile={openPlayer} />;
      case 'lineups':
        return <LineupsScreen initialTab={sub === 'mine' || sub === 'library' ? sub : undefined} />;
      case 'replays':
        return <ReplaysScreen connected={connected} />;
      case 'mastery':
        return <MasteryScreen myPuuid={state.conn.puuid ?? undefined} />;
      case 'settings':
        return <SettingsScreen state={state} initialTab={(sub as any) ?? 'general'} />;
      default:
        return null;
    }
  };
  // Screens built for the phone (renderer/src/mobile) draw their own header under the status bar.
  const tabScreen = (t: Tab): ReactNode => {
    switch (t) {
      case 'home':
        return <HomeScreen state={visibleState} nav={{ tab: tabTo, push }} />;
      case 'store':
        return <StoreScreen myPuuid={state.conn.puuid} key={shopNav} initialTab={shopTab} connected={connected} account={state.conn.account} />;
      case 'career':
        return <CareerScreen connected={connected} myPuuid={state.conn.puuid} historyQueue={settings?.historyQueue ?? ''} onMmr={() => push('mmr')} onOpenPlayer={openPlayer} />;
      case 'more':
        return <MoreScreen state={visibleState} onOpen={push} />;
      case 'live':
        return <TabScreen>{screen('live')}</TabScreen>;
    }
  };

  return (
    <ScrollContext.Provider key={puuid} value={scroller}>
      <div ref={scroller} data-scroller className="h-full overflow-y-auto overscroll-y-contain pb-[calc(var(--nav-h)+var(--sab))] pl-[var(--sal)] pr-[var(--sar)]">
        {!connected && puuid && <div role="status" className="px-5 pt-[var(--sat)] text-xs text-warn">{online ? 'Reconnecting' : 'Offline'} · Showing saved data</div>}
        {pushed && (
          <div key={key} ref={pushedEl} className="push-in min-h-full origin-left">
            {pushed.view === 'profiles' ? (
              <CareerScreen key={profileOpen} connected={connected} myPuuid={state.conn.puuid} initialQuery={profileQuery} historyQueue={settings?.historyQueue ?? ''} onMmr={() => push('mmr')} onBack={() => setPushed(null)} />
            ) : (
              <PushedScreen title={pushed.view === 'hub' ? phoneHubTitle(pushed.sub) : TITLE[pushed.view] ?? ''} onBack={() => setPushed(null)}>
                {REFRESHABLE.has(pushed.view) && (
                  <PullToRefresh
                    busy={reloading}
                    disabled={!connected}
                    onRefresh={() => {
                      refreshScreens();
                      setReloading(true);
                      setReloadKey((k) => k + 1);
                      setTimeout(() => setReloading(false), 900);
                    }}
                  />
                )}
                <Suspense fallback={null}>
                  <div key={reloadKey}>{screen(pushed.view, pushed.sub)}</div>
                </Suspense>
              </PushedScreen>
            )}
          </div>
        )}
        {visited.map((t) => (
          <div key={t} ref={(el) => void (tabEls.current[t] = el)} hidden={!!pushed || t !== tab} className="min-h-full">
            {tabScreen(t)}
          </div>
        ))}
      </div>
      {!pushed && (tab === 'store' || tab === 'home') && state.conn.status === 'error' && <AccountBar state={state} />}
      {wide ? (
        <NavRail
          expanded={size === 'expanded'}
          items={[
            ...TABS.filter((t) => t.id !== 'more').map(
              (t): RailItem => ({ key: t.id, label: t.label, Icon: t.Icon, badge: t.id === 'live' && state.phase !== 'idle' ? 'live' : undefined, on: !pushed && tab === t.id, onClick: () => go(t.id) }),
            ),
            ...DESTS.map((d): RailItem => ({ key: `${d.view}:${d.sub ?? ''}`, label: d.label, Icon: d.Icon, on: pushed?.view === d.view && (d.view === 'hub' ? d.label === phoneHubTitle(pushed.sub) : (pushed.sub ?? '') === (d.sub ?? '')), onClick: () => push(d.view, d.sub) })),
            { key: 'settings', label: 'Settings', Icon: GearSix, badge: state.conn.status === 'error' ? 'warn' : undefined, on: pushed?.view === 'settings', onClick: () => push('settings') },
          ]}
        />
      ) : (
        <NavBar items={TABS.map((t) => (t.id === 'live' && state.phase !== 'idle' ? { ...t, badge: 'live' as const } : t.id === 'more' && state.conn.status === 'error' ? { ...t, badge: 'warn' as const } : t))} value={tab} onChange={onBarTap} />
      )}
      <NotifyPrompt enabled={settings?.notifications ?? false} />
      <SkinDetail />
      <Toasts className={TOASTS} />
    </ScrollContext.Provider>
  );
}

/** A tab's desktop screen: its own header and padding, under the status bar. */
function TabScreen({ children }: { children: ReactNode }) {
  return <div className="pt-[var(--sat)]">{children}</div>;
}

/** A screen opened from More: a back bar whose title fades in once the screen's own large title scrolls under. */
function PushedScreen({ title, onBack: back, children }: { title: string; onBack: () => void; children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    titleRef.current = wrap.current?.querySelector('h1') ?? null;
  });
  return (
    <div className="px-[var(--gutter)]">
      <AppBar
        title={title}
        titleRef={titleRef}
        leading={
          <BarButton label="Back" onClick={back}>
            <CaretLeft size={18} weight="bold" />
          </BarButton>
        }
      />
      <div ref={wrap} className="-mx-[var(--gutter)]">
        {children}
      </div>
    </div>
  );
}

/** Toasts sit above the bottom navigation, full width (C3: toasts; desktop keeps bottom-right). */
const TOASTS = 'pointer-events-none fixed inset-x-[var(--gutter)] bottom-[calc(var(--nav-h)+var(--sab)+12px)] z-[70] flex flex-col gap-2';

/**
 * When the active account has no tokens (Riot asked for a new login, or could not be reached), the Store keeps its
 * saved copy and this bar says why, with the way out (rule 6: the account is never signed out on its own).
 */
function AccountBar({ state }: { state: AppState }) {
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    void api.rpc<AccountInfo[]>('accounts:list').then((l) => setOffline(l.find((a) => a.active)?.status === 'offline'));
  }, [state]);
  const act = async () => {
    setBusy(true);
    try {
      if (offline) await api.refreshShop();
      else {
        const active = (await api.rpc<AccountInfo[]>('accounts:list')).find((a) => a.active);
        if (active) await api.rpc('accounts:signInAgain', active.id);
      }
    } catch {
      /* the bar stays and says why */
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="toast-in material-thick fixed inset-x-[var(--gutter)] bottom-[calc(var(--nav-h)+var(--sab)+12px)] z-30 flex items-center gap-3 rounded-2xl px-4 py-3 ring-1 ring-white/10">
      <p className="text-pretty min-w-0 flex-1 text-sm text-ink/90">{state.conn.message}</p>
      <button type="button" disabled={busy} onClick={() => void act()} className="press tap shrink-0 rounded-full bg-white px-3.5 py-1.5 text-sm font-medium text-black disabled:opacity-60">
        {offline ? 'Try again' : 'Sign in again'}
      </button>
    </div>
  );
}

