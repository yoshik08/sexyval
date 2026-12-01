import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { AppState } from '../../../shared/types';
import { api } from '../lib/api';
import { startStores } from '../lib/store';
import { Broadcast, Crosshair, DotsThree, SquaresFour, Storefront, type IconProps } from '../lib/icons';
import { ShopScreen } from '../screens/Shop';
import { closeSkin, SkinDetail } from '../components/SkinDetail';
import { NavBar, type NavItem } from '../components/mobile/NavBar';
import { AppBar } from '../components/mobile/AppBar';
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
 * sheet and system Back. Prototype stage: the Store is real (mock data); the other tabs say what they wait for.
 * The navigation rail (medium) and the desktop sidebar (expanded) come in P2.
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
  return (
    <ScrollContext.Provider value={scroller}>
      <div ref={scroller} data-scroller className="h-full overflow-y-auto overscroll-y-contain pb-[calc(var(--nav-h)+var(--sab)+16px)] pl-[var(--sal)] pr-[var(--sar)]">
        <div key={tab} className="screen-in min-h-full">
          {tab === 'shop' ? <ShopScreen initialTab="daily" connected={connected} myPuuid={state?.conn.puuid} /> : <NotYet tab={tab} />}
        </div>
      </div>
      <NavBar items={TABS} value={tab} onChange={go} />
      <SkinDetail />
    </ScrollContext.Provider>
  );
}

const LATER: Record<Exclude<Tab, 'shop'>, { title: string; body: string; Icon: ComponentType<IconProps> }> = {
  live: { title: 'Live', body: 'Live needs Riot sign-in on the phone first. It follows once sign-in works.', Icon: Broadcast },
  collection: { title: 'Collection', body: 'Your collection comes next, after the Store.', Icon: SquaresFour },
  loadout: { title: 'Loadout', body: 'Loadout changes your real loadout, so it waits for Riot sign-in on the phone.', Icon: Crosshair },
  more: { title: 'More', body: 'Missions, Mastery, Profiles, MMR, Party, Hub, Lineups, Replays and Settings will live here.', Icon: DotsThree },
};

function NotYet({ tab }: { tab: Exclude<Tab, 'shop'> }) {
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
