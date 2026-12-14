import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import type { AppState, View } from '../../../shared/types';
import type { AccountInfo } from '../../../shared/features';
import { api } from '../lib/api';
import { playerNavStore, startStores, useSettings, useStore } from '../lib/store';
import { Broadcast, CaretLeft, CaretRight, Compass, Crosshair, DotsThree, FilmStrip, Gauge, GearSix, MapPin, Medal, SquaresFour, Storefront, Target, UserCircle, UsersThree, type IconProps } from '../lib/icons';
import { clearRpcCache } from '../components/kit';
import { ShopScreen } from '../screens/Shop';
import { LiveScreen } from '../screens/Live';
import { CollectionScreen } from '../screens/Collection';
import { LoadoutScreen } from '../screens/Loadout';
import { ProgressScreen } from '../screens/Progress';
import { MasteryScreen } from '../screens/Mastery';
import { ProfilesScreen } from '../screens/Profiles';
import { MmrScreen } from '../screens/Mmr';
import { PartyScreen } from '../screens/Party';
import { HubScreen } from '../screens/Hub';
import { LineupsScreen } from '../screens/Lineups';
import { ReplaysScreen } from '../screens/Replays';
import { SettingsScreen } from '../screens/Settings';
import { closeSkin, SkinDetail } from '../components/SkinDetail';
import { NavBar, type NavItem } from '../components/mobile/NavBar';
import { AppBar, BarButton } from '../components/mobile/AppBar';
import { Toasts } from '../components/ui';
import { SignInScreen } from '../screens/mobile/SignIn';
import { AccountSection } from '../screens/mobile/More';
import { NotifyPrompt } from '../screens/mobile/NotifyPrompt';
import { onBack } from './back';
import { ScrollContext } from './scroll';

type Tab = 'live' | 'shop' | 'collection' | 'loadout' | 'more';
type ShopTab = 'daily' | 'bundles' | 'night';

// Owner decision D1: the desktop sidebar's first two groups, in order, then More.
const TABS: NavItem<Tab>[] = [
  { id: 'live', label: 'Live', Icon: Broadcast },
  { id: 'shop', label: 'Store', Icon: Storefront },
  { id: 'collection', label: 'Collection', Icon: SquaresFour },
  { id: 'loadout', label: 'Loadout', Icon: Crosshair },
  { id: 'more', label: 'More', Icon: DotsThree },
];
/** D2: the Store opens first. */
const START: Tab = 'shop';

/** More's destinations: the desktop sidebar's third group, then Settings (docs/android-design.md C6 "More"). */
const MORE: { view: View; label: string; hint: string; Icon: ComponentType<IconProps> }[] = [
  { view: 'progress', label: 'Missions', hint: 'Dailies, weeklies, passes, contracts', Icon: Target },
  { view: 'mastery', label: 'Mastery', hint: 'Agent Mastery levels and rewards', Icon: Medal },
  { view: 'profiles', label: 'Profiles', hint: 'Match history, analysis, lifetime', Icon: UserCircle },
  { view: 'mmr', label: 'MMR', hint: 'Estimated MMR, team view, forecast', Icon: Gauge },
  { view: 'party', label: 'Party', hint: 'Queue, invites and codes', Icon: UsersThree },
  { view: 'hub', label: 'Hub', hint: 'Friends, leaderboard, agents, maps', Icon: Compass },
  { view: 'lineups', label: 'Lineups', hint: 'Blitz library and your own', Icon: MapPin },
  { view: 'replays', label: 'Replays', hint: '2D replays of recent matches', Icon: FilmStrip },
  { view: 'settings', label: 'Settings', hint: 'General, accounts, network, data', Icon: GearSix },
];
const TITLE = Object.fromEntries(MORE.map((m) => [m.view, m.label])) as Record<View, string>;

/** A screen opened from More (or from a player row): it sits above the tabs until Back. */
interface Pushed {
  view: View;
  sub?: string;
}

const NO_PLAYERS: never[] = [];

/**
 * The Android shell (docs/android-design.md C3, C10): bottom navigation, one scroll position per tab, More's
 * screens pushed above the tabs, the skin sheet and system Back. Every screen is the desktop's own component;
 * phone layouts come from the `m:` variant (html.m-shell) so desktop never changes. Signed out, the sign-in screen
 * is the front door (C6). The navigation rail (medium) and the sidebar (expanded) come in P2.
 */
export function MobileShell() {
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<Tab>(START);
  const [pushed, setPushed] = useState<Pushed | null>(null);
  const [profileQuery, setProfileQuery] = useState<string | undefined>(undefined);
  const [profileTab, setProfileTab] = useState<'history' | 'lifetime' | undefined>(undefined);
  const [mmrQuery, setMmrQuery] = useState<string | undefined>(undefined);
  const [shopTab, setShopTab] = useState<ShopTab>('daily');
  const settings = useSettings();
  const playerNav = useStore(playerNavStore);
  const scroller = useRef<HTMLDivElement>(null);
  const positions = useRef<Partial<Record<string, number>>>({});
  const key = pushed ? `push:${pushed.view}` : tab;

  useEffect(() => {
    startStores();
    void api.getState().then((s) => s && setState(s));
    return api.onState(setState);
  }, []);

  const remember = () => {
    if (scroller.current) positions.current[key] = scroller.current.scrollTop;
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
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = positions.current[key] ?? 0;
  }, [key]);

  // A Live row's "Full profile" / "Estimated MMR" opens that player (desktop App.tsx does the same).
  useEffect(() => {
    if (!playerNav) return;
    if (playerNav.view === 'mmr') setMmrQuery(playerNav.query);
    else {
      setProfileQuery(playerNav.query);
      setProfileTab('lifetime');
    }
    push(playerNav.view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerNav?.n]);

  // A tapped notification opens the screen it is about (desktop nav strings, App.tsx onNav): a tab, or a More
  // screen pushed above the tabs. "shop:night" also picks the Store's sub-tab.
  const navTo = useRef<(v: string) => void>(() => undefined);
  navTo.current = (v: string) => {
    const [main, sub] = v.split(':') as [string, string | undefined];
    if (main === 'shop') setShopTab(sub === 'night' || sub === 'bundles' ? sub : 'daily');
    if ((TABS as { id: string }[]).some((t) => t.id === main)) go(main as Tab);
    else if (MORE.some((m) => m.view === main)) push(main as View, sub);
  };
  useEffect(() => api.onNav((v) => navTo.current(v)), []);

  // Back order (C3): open layers (the sheet) first, then a pushed screen, then the start tab, then out of the app.
  useEffect(
    () =>
      onBack(() => {
        if (pushed) {
          setPushed(null);
          return true;
        }
        if (tab === START) return false;
        go(START);
        return true;
      }),
    [tab, pushed, go],
  );

  // Cached screen data belongs to one account: drop it when the signed-in account changes.
  const puuid = state?.conn.puuid;
  const lastPuuid = useRef(puuid);
  if (puuid && lastPuuid.current && puuid !== lastPuuid.current) clearRpcCache();
  if (puuid) lastPuuid.current = puuid;

  const pregameAllies = state?.pregame?.allies;
  const coreMine = state?.coregame?.myTeam;
  const coreEnemy = state?.coregame?.enemyTeam;
  const matchPlayers = useMemo(() => {
    const all = [...(pregameAllies ?? []), ...(coreMine ?? []), ...(coreEnemy ?? [])];
    return all.length ? all : NO_PLAYERS;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify([pregameAllies, coreMine, coreEnemy])]);

  // Black until the first state arrives (the splash is black too), so the sign-in screen never flashes for a
  // signed-in account.
  if (!state) return null;
  if (state.conn.tokenSource === 'none') {
    return (
      <div className="screen-in h-full overflow-y-auto overscroll-y-contain">
        <SignInScreen mock={state.conn.mock} />
        <Toasts className={TOASTS} />
      </div>
    );
  }

  const connected = state.conn.status === 'connected';
  const valorant = !!state.conn.valorant;
  const toLoadout = () => go('loadout');
  const hubProfile = (q: string) => {
    setProfileQuery(q);
    setProfileTab('history');
    push('profiles');
  };

  const screen = (view: View, sub?: string): ReactNode => {
    switch (view) {
      case 'live':
        return <LiveScreen state={state} onLoadout={toLoadout} />;
      case 'shop':
        return <ShopScreen initialTab={shopTab} connected={connected} myPuuid={state.conn.puuid} />;
      case 'collection':
        return <CollectionScreen />;
      case 'loadout':
        return <LoadoutScreen connected={connected} />;
      case 'progress':
        return <ProgressScreen connected={connected} />;
      case 'party':
        return <PartyScreen connected={connected} valorant={valorant} />;
      case 'profiles':
        return <ProfilesScreen connected={connected} myPuuid={state.conn.puuid} initialQuery={profileQuery} initialTab={profileTab} historyQueue={settings?.historyQueue ?? ''} />;
      case 'mmr':
        return <MmrScreen connected={connected} myPuuid={state.conn.puuid} initialQuery={mmrQuery} players={matchPlayers} />;
      case 'hub':
        return <HubScreen connected={connected} riotClient={connected} initialTab={sub as any} onProfile={hubProfile} />;
      case 'lineups':
        return <LineupsScreen initialTab={sub === 'mine' || sub === 'library' ? sub : undefined} />;
      case 'replays':
        return <ReplaysScreen connected={connected} />;
      case 'mastery':
        return <MasteryScreen myPuuid={state.conn.puuid ?? undefined} />;
      case 'settings':
        return <SettingsScreen state={state} initialTab={(sub as any) ?? 'general'} />;
    }
  };

  return (
    <ScrollContext.Provider value={scroller}>
      <div ref={scroller} data-scroller className="h-full overflow-y-auto overscroll-y-contain pb-[calc(var(--nav-h)+var(--sab)+16px)] pl-[var(--sal)] pr-[var(--sar)]">
        <div key={key} className="screen-in min-h-full">
          {pushed ? (
            <PushedScreen title={TITLE[pushed.view] ?? ''} onBack={() => setPushed(null)}>
              {screen(pushed.view, pushed.sub)}
            </PushedScreen>
          ) : tab === 'more' ? (
            <MoreScreen state={state} onOpen={push} />
          ) : tab === 'shop' ? (
            screen('shop')

          ) : (
            <TabScreen>{screen(tab)}</TabScreen>
          )}
        </div>
      </div>
      {!pushed && tab === 'shop' && state.conn.status === 'error' && <AccountBar state={state} />}
      <NavBar items={TABS} value={tab} onChange={go} />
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

/** The More tab (C6): the account, then every other destination. */
function MoreScreen({ state, onOpen }: { state: AppState; onOpen: (v: View) => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  return (
    <div className="px-[var(--gutter)]">
      <AppBar title="More" titleRef={title} />
      <h1 ref={title} className="t-title text-page">
        More
      </h1>
      <AccountSection state={state} />
      <nav aria-label="More" className="mt-7 overflow-hidden rounded-[22px] bg-surface ring-1 ring-inset ring-white/[0.07]">
        {MORE.map(({ view, label, hint, Icon }, i) => (
          <button
            key={view}
            type="button"
            onClick={() => onOpen(view)}
            className={`press flex min-h-[64px] w-full items-center gap-4 px-4 text-left ${i ? 'border-t border-white/[0.06]' : ''}`}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.07]">
              <Icon size={19} weight="fill" className="text-ink" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium text-ink">{label}</span>
              <span className="block truncate text-sm text-muted">{hint}</span>
            </span>
            <CaretRight size={16} weight="bold" className="shrink-0 text-faint" />
          </button>
        ))}
      </nav>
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

