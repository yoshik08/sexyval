import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { AppState } from '../../../shared/types';
import type { AccountInfo } from '../../../shared/features';
import { api } from '../lib/api';
import { startStores } from '../lib/store';
import { Broadcast, Crosshair, DotsThree, SquaresFour, Storefront, type IconProps } from '../lib/icons';
import { ShopScreen } from '../screens/Shop';
import { closeSkin, SkinDetail } from '../components/SkinDetail';
import { NavBar, type NavItem } from '../components/mobile/NavBar';
import { AppBar } from '../components/mobile/AppBar';
import { Toasts } from '../components/ui';
import { SignInScreen } from '../screens/mobile/SignIn';
import { MoreScreen } from '../screens/mobile/More';
import { onBack } from './back';
import { ScrollContext } from './scroll';

type Tab = 'live' | 'shop' | 'collection' | 'loadout' | 'more';

// Owner decision D1: the desktop sidebar's first two groups, in order, then More.
const TABS: NavItem<Tab>[] = [
  { id: 'live', label: 'Live', Icon: Broadcast },
  { id: 'shop', label: 'Store', Icon: Storefront },
  { id: 'collection', label: 'Collection', Icon: SquaresFour },
  { id: 'loadout', label: 'Loadout', Icon: Crosshair },
  { id: 'more', label: 'More', Icon: DotsThree },
];
/** D2: the Store opens first (Live once a match is in progress, when Live exists on Android). */
const START: Tab = 'shop';

/**
 * The Android shell (docs/android-design.md C3, C10): bottom navigation, one scroll position per tab, the skin
 * sheet and system Back. Signed out, the sign-in screen is the front door (C6). The Store and the account in More
 * are real; the other tabs say what they wait for. The navigation rail (medium) and the desktop sidebar
 * (expanded) come in P2.
 */
export function MobileShell() {
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<Tab>(START);
  const scroller = useRef<HTMLDivElement>(null);
  const positions = useRef<Partial<Record<Tab, number>>>({});

  useEffect(() => {
    startStores();
    void api.getState().then((s) => s && setState(s));
    return api.onState(setState);
  }, []);

  const go = useCallback(
    (next: Tab) => {
      const el = scroller.current;
      if (next === tab) {
        // Re-tapping the current tab goes back to its top (C3).
        el?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (el) positions.current[tab] = el.scrollTop;
      closeSkin();
      setTab(next);
    },
    [tab],
  );
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = positions.current[tab] ?? 0;
  }, [tab]);

  // Back order (C3): open layers (the sheet) first, then the start tab, then out of the app.
  useEffect(
    () =>
      onBack(() => {
        if (tab === START) return false;
        go(START);
        return true;
      }),
    [tab, go],
  );

  const connected = state?.conn.status === 'connected';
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
  return (
    <ScrollContext.Provider value={scroller}>
      <div ref={scroller} data-scroller className="h-full overflow-y-auto overscroll-y-contain pb-[calc(var(--nav-h)+var(--sab)+16px)] pl-[var(--sal)] pr-[var(--sar)]">
        <div key={tab} className="screen-in min-h-full">
          {tab === 'shop' ? (
            <ShopScreen initialTab="daily" connected={connected} myPuuid={state?.conn.puuid} />
          ) : tab === 'more' ? (
            <MoreScreen state={state} />
          ) : (
            <NotYet tab={tab} />
          )}
        </div>
      </div>
      {tab === 'shop' && state.conn.status === 'error' && <AccountBar state={state} />}
      <NavBar items={TABS} value={tab} onChange={go} />
      <SkinDetail />
      <Toasts className={TOASTS} />
    </ScrollContext.Provider>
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

const LATER: Record<Exclude<Tab, 'shop' | 'more'>, { title: string; body: string; Icon: ComponentType<IconProps> }> = {
  live: { title: 'Live', body: 'Live follows once Riot sign-in on the phone is confirmed.', Icon: Broadcast },
  collection: { title: 'Collection', body: 'Your collection comes next, after the Store.', Icon: SquaresFour },
  loadout: { title: 'Loadout', body: 'Loadout changes your real loadout, so it waits until Riot sign-in on the phone is confirmed.', Icon: Crosshair },
};

function NotYet({ tab }: { tab: Exclude<Tab, 'shop' | 'more'> }) {
  const title = useRef<HTMLHeadingElement>(null);
  const { title: name, body, Icon } = LATER[tab];
  return (
    <div className="px-[var(--gutter)]">
      <AppBar title={name} titleRef={title} />
      <h1 ref={title} className="t-title text-page">
        {name}
      </h1>
      <div className="mt-6 flex flex-col items-center rounded-[28px] bg-surface px-6 py-16 text-center ring-1 ring-inset ring-white/[0.06]">
        <Icon size={36} weight="duotone" className="text-faint" />
        <h2 className="t-head mt-4 text-lg">Not on Android yet</h2>
        <p className="text-pretty mt-1.5 max-w-sm text-sm text-muted">{body}</p>
      </div>
    </div>
  );
}
