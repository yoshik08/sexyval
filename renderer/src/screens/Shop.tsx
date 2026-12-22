import { cacheLabel } from '../../../shared/netRoute';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CatalogSkin } from '../../../shared/features';
import { previewVideos } from '../../../shared/collection';
import { catalogSkinArt } from '../../../shared/skinArt';
import type { ShopItem, ShopView } from '../../../shared/types';
import { api } from '../lib/api';
import { countdown, cx, fmtNum, useNow } from '../lib/format';
import { ArrowClockwise, Storefront } from '../lib/icons';
import { countTo, staggerIn } from '../lib/motion';
import { useCatalog, usePreviews } from '../lib/store';
import { ErrorNote } from '../components/kit';
import { Img, Segmented, Skeleton } from '../components/ui';
import { SkinTile, type TileData } from '../components/SkinTile';
import { openSkin } from '../components/SkinDetail';
import { PastBundles, ShopCalendar } from './StoreArchive';
import { SpendingPanel } from './Spending';
import { useWindowClass } from '../shell/useWindowClass';
import { AppBar, BarButton, StickyRail } from '../components/mobile/AppBar';
import { ScrollSegmented } from '../components/mobile/ScrollSegmented';
import { PullToRefresh } from '../components/mobile/PullToRefresh';

type Tab = 'daily' | 'bundles' | 'night' | 'past' | 'history' | 'spending';

/** A currency in the wallet: the number eases to its new value when a purchase or refresh changes it. */
function Balance({ value, label, dot }: { value: number; label: string; dot: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => countTo(ref.current, value), [value]);
  return (
    <div className="flex items-baseline gap-1.5">
      <span className={cx('mb-px h-1.5 w-1.5 self-center rounded-full', dot)} />
      <span ref={ref} className="t-num text-[20px] text-ink">
        {fmtNum(value)}
      </span>
      <span className="text-xs text-muted">{label}</span>
    </div>
  );
}

function ShopPrice({ item, sale }: { item: ShopItem; sale?: boolean }) {
  const free = !item.cost && !!item.baseCost && (item.discountPercent ?? 0) >= 100;
  const was = sale && item.baseCost && item.baseCost !== item.cost ? item.baseCost : undefined;
  return (
    <div>
      <div className="inline-flex items-baseline gap-1 whitespace-nowrap">
        {/* 0 with a base price is a real giveaway (an item included free with the bundle), not a missing price. */}
        {free ? (
          <span className="t-num text-md text-ink">Free</span>
        ) : (
          <>
            <span className="t-num text-md text-ink">{item.cost ? fmtNum(item.cost) : '—'}</span>
            <span className="text-2xs font-semibold text-faint">VP</span>
          </>
        )}
      </div>
      {was && <div className="num text-xs text-faint line-through">{fmtNum(was)}</div>}
    </div>
  );
}

/** Riot's store names only item ids; names and pictures come from valorant-api.com, which adds new bundles a little after release. */
function PendingNote() {
  return <p className="text-pretty mt-1.5 max-w-xl text-xs text-faint">Riot just released this bundle. Pictures fill in automatically once valorant-api.com adds them; SexyVal checks every 30 minutes. With a HenrikDev key (Settings) the names show right away.</p>;
}

export function ShopScreen({ initialTab, connected, myPuuid }: { initialTab: Tab; connected: boolean; myPuuid?: string }) {
  const [shop, setShop] = useState<ShopView | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);
  const now = useNow(1000);
  const grid = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const windowClass = useWindowClass();
  const catalog = useCatalog();
  const previews = usePreviews();
  const skinById = useMemo(() => new Map<string, CatalogSkin>(catalog.skins.map((s) => [s.id, s])), [catalog.skins]);
  const weaponName = useMemo(() => new Map(catalog.weapons.map((w) => [w.id, w.name])), [catalog.weapons]);

  useEffect(() => setTab(initialTab), [initialTab]);
  useEffect(() => {
    void api.getShop().then(setShop);
    return api.onShop(setShop);
  }, []);
  // Stagger the tiles in when a tab first shows items, not on every background refresh.
  const hasItems = !!shop?.daily.length;
  useLayoutEffect(() => staggerIn(grid.current), [tab, hasItems]);

  const night = shop?.night;
  const bundles = shop?.bundles?.filter((b) => b.items.length) ?? [];
  const active: Tab = tab === 'night' && !night ? 'daily' : tab === 'bundles' && !bundles.length ? 'daily' : tab;
  const endsAt = active === 'night' ? night?.endsAt : active === 'bundles' ? bundles[0]?.endsAt : shop?.dailyEndsAt;
  const loading = !shop || shop.status === 'loading' || (shop.status === 'idle' && connected);
  const options: [Tab, string][] = [['daily', 'Daily']];
  if (bundles.length) options.push(['bundles', bundles.length > 1 ? `Bundles · ${bundles.length}` : 'Bundle']);
  if (night) options.push(['night', 'Night Market']);
  options.push(['past', 'Past bundles'], ['history', 'History'], ['spending', 'Spending']);
  const archive = active === 'past' || active === 'history';
  // Daily: what the whole store costs and how much of it you own. Night Market: what the discounts save.
  const storeLine = (() => {
    if (active === 'daily' && shop?.daily.length) {
      const total = shop.daily.reduce((a, i) => a + (i.cost || 0), 0);
      const owned = shop.daily.filter((i) => i.owned).length;
      return `${fmtNum(total)} VP for all ${shop.daily.length}${owned ? ` · ${owned} owned` : ''}`;
    }
    if (active === 'night' && night?.items.length) {
      const saved = night.items.reduce((a, i) => a + Math.max(0, (i.baseCost || 0) - (i.cost || 0)), 0);
      const total = night.items.reduce((a, i) => a + (i.cost || 0), 0);
      return `${fmtNum(total)} VP for all · ${fmtNum(saved)} VP off`;
    }
    return null;
  })();

  const tile = (i: ShopItem, source: string, sale?: boolean): TileData => {
    const sk = i.skinId ? skinById.get(i.skinId) : undefined;
    const pv = sk ? previewVideos(sk) : undefined;
    return {
      id: i.skinId ?? i.offerId,
      name: i.name,
      art: i.icon,
      // A store cached before 2.4.2 has no iconAlts: the catalog's pictures of the same skin back it up.
      artAlts: [...(i.iconAlts ?? []), ...catalogSkinArt(sk)],
      sub: i.pending ? (i.name === 'New skin' ? 'Just released · details soon' : 'Just released · picture soon') : [sk ? weaponName.get(sk.weaponId) : undefined, i.tier?.name].filter(Boolean).join(' · '),
      tierColor: i.tier?.color,
      owned: i.owned,
      watched: i.watched,
      previewVideos: pv,
      hasVideo: !!pv?.length,
      price: <ShopPrice item={i} sale={sale} />,
      badge: sale && i.discountPercent ? <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-black">-{i.discountPercent}%</span> : undefined,
    };
  };
  const open = (i: ShopItem, source: string) => (art: HTMLElement | null) => i.skinId && openSkin(i.skinId, { price: i.cost || undefined, basePrice: i.baseCost, discountPercent: i.discountPercent, source }, art);
  // Two rows fill the window, so the whole offer is on screen at once and the art gets the room.
  const FIT = 'h-[clamp(196px,calc((100vh_-_252px)/2),400px)]';
  const cell = (i: ShopItem, source: string, sale?: boolean, h = 'h-[260px] 2xl:h-[318px]') => (
    <div key={i.offerId} data-row className={h}>
      <SkinTile t={tile(i, source, sale)} onOpen={open(i, source)} previews={previews} />
    </div>
  );

  // Phones and small tablets (docs/android-design.md C6, Store): large title, wallet row, a sub-tab rail that
  // sticks under the app bar, two columns of tiles (three on medium). Hover previews stay off on touch.
  // Past bundles, History and Spending get their own phone layouts later (P2); until then they are left out.
  if (windowClass !== 'expanded') {
    const phoneOptions = options.filter(([v]) => v === 'daily' || v === 'bundles' || v === 'night');
    const shown: Tab = phoneOptions.some(([v]) => v === active) ? active : 'daily';
    const title = shown === 'night' ? 'Night Market' : shown === 'bundles' ? 'Bundles' : 'Daily Store';
    const cols = windowClass === 'medium' ? 'grid-cols-3' : 'grid-cols-2';
    const busy = shop?.status === 'loading';
    const refresh = () => void api.refreshShop();
    const phoneCell = (i: ShopItem, source: string, sale?: boolean) => (
      <div key={i.offerId} data-row className="aspect-[7/10]">
        <SkinTile t={tile(i, source, sale)} onOpen={open(i, source)} previews={false} />
      </div>
    );
    const items = shown === 'night' ? (night?.items ?? []) : (shop?.daily ?? []);
    return (
      <div className="px-[var(--gutter)] pb-6">
        <AppBar
          title={title}
          titleRef={titleRef}
          actions={
            <BarButton label="Refresh store" onClick={refresh} disabled={!connected || busy}>
              <ArrowClockwise size={16} weight="bold" className={cx(busy && 'animate-[spin_0.8s_linear_infinite]')} />
            </BarButton>
          }
        />
        <PullToRefresh onRefresh={refresh} busy={busy} disabled={!connected} />
        <h1 ref={titleRef} className="t-title text-page">
          {title}
        </h1>
        <p className="num mt-1.5 text-pretty text-sm text-muted">
          {endsAt ? <>Resets in {countdown(endsAt - now)}</> : null}
          {storeLine && <span className="text-faint"> · {storeLine}</span>}
          {shop?.cached && <span className="text-warn"> · Saved store, {cacheLabel(shop.fetchedAt, now).toLowerCase()}</span>}
        </p>
        {shop?.wallet ? (
          <div className="mt-4 flex flex-wrap items-baseline gap-x-5 gap-y-2">
            <Balance value={shop.wallet.vp} label="VP" dot="bg-white" />
            <Balance value={shop.wallet.rad} label="Radianite" dot="bg-def" />
            <Balance value={shop.wallet.kc} label="Kingdom" dot="bg-warn" />
          </div>
        ) : loading ? (
          <Skeleton className="mt-4 h-6 w-56" />
        ) : null}

        {phoneOptions.length > 1 && (
          <StickyRail className="mt-4">
            <ScrollSegmented value={shown} options={phoneOptions} onChange={setTab} />
          </StickyRail>
        )}

        <div className="mt-4">
          {shop?.status === 'error' && !shop.daily.length && <ErrorNote>{shop.error}</ErrorNote>}
          {!connected && !shop?.daily.length ? (
            <div className="mt-2 flex flex-col items-center rounded-[28px] bg-surface px-6 py-16 text-center ring-1 ring-inset ring-white/[0.06]">
              <Storefront size={36} weight="duotone" className="text-faint" />
              <h2 className="t-head mt-4 text-lg">Sign in with Riot to see your store</h2>
              <p className="text-pretty mt-1.5 max-w-sm text-sm text-muted">SexyVal opens Riot’s own sign-in page. It never sees your password.</p>
            </div>
          ) : shown === 'bundles' ? (
            <div ref={grid} className="flex flex-col gap-10">
              {bundles.map((b) => (
                <section key={b.id}>
                  {b.icon && <Img src={b.icon} alt="" className="aspect-video w-full rounded-[22px] bg-white/[0.04] object-cover" />}
                  <div className="mt-3 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="t-head truncate text-lg">{b.name}</h2>
                      <p className="num mt-0.5 text-sm text-muted">
                        {b.items.length} skin{b.items.length === 1 ? '' : 's'}
                        {b.endsAt ? ` · ends in ${countdown(b.endsAt - now)}` : ''}
                      </p>
                      {b.items.some((i) => i.pending) && <PendingNote />}
                    </div>
                    {b.total ? (
                      <div className="shrink-0 text-right">
                        <div className="inline-flex items-baseline gap-1">
                          <span className="t-num text-[22px] text-ink">{fmtNum(b.total)}</span>
                          <span className="text-2xs font-semibold text-faint">VP</span>
                        </div>
                        {b.totalBase && b.totalBase !== b.total && <div className="num text-xs text-faint line-through">{fmtNum(b.totalBase)}</div>}
                      </div>
                    ) : null}
                  </div>
                  <div className={cx('mt-5 grid gap-x-3 gap-y-6', cols)}>{b.items.map((i) => phoneCell(i, `Bundle: ${b.name}`, true))}</div>
                </section>
              ))}
            </div>
          ) : (
            <div ref={grid} className={cx('grid gap-x-3 gap-y-6', cols)}>
              {items.map((i) => phoneCell(i, shown === 'night' ? 'Night Market' : 'Daily Store', shown === 'night'))}
              {loading && !shop?.daily.length && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="aspect-[7/10] rounded-[22px]" />)}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1240px] px-6 xl:px-10 pb-20 pt-6 m:px-4 m:pt-2">
      <div className="flex items-end justify-between gap-8">
        <div>
          <h1 className="t-title text-page">{active === 'night' ? 'Night Market' : active === 'bundles' ? 'Bundles' : active === 'past' ? 'Past bundles' : active === 'history' ? 'Store history' : active === 'spending' ? 'Spending' : 'Daily Store'}</h1>
          <p className="num mt-1.5 h-5 text-sm text-muted">
            {active === 'spending' ? 'VP purchases, money spent and what the account is worth.' : archive ? 'Every store SexyVal has seen, kept after it rotates.' : endsAt ? <>Resets in {countdown(endsAt - now)}</> : null}
            {storeLine && <span className="text-faint"> · {storeLine}</span>}
            {shop?.cached && !archive && active !== 'spending' && <span className="text-warn"> · Saved store, {cacheLabel(shop.fetchedAt, now).toLowerCase()}</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-5 xl:gap-7">
          {shop?.wallet ? (
            <>
              <Balance value={shop.wallet.vp} label="VP" dot="bg-white" />
              <Balance value={shop.wallet.rad} label="Radianite" dot="bg-def" />
              <Balance value={shop.wallet.kc} label="Kingdom" dot="bg-warn" />
            </>
          ) : loading ? (
            <Skeleton className="h-6 w-64" />
          ) : null}
          <button
            onClick={() => void api.refreshShop()}
            disabled={!connected || shop?.status === 'loading'}
            className="press flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.08] text-ink hover:bg-white/[0.14] disabled:opacity-40"
            aria-label="Refresh store"
            title="Refresh store"
          >
            <ArrowClockwise size={16} weight="bold" className={cx(shop?.status === 'loading' && 'animate-[spin_0.8s_linear_infinite]')} />
          </button>
        </div>
      </div>

      {options.length > 1 && <Segmented className="mt-6" value={active} options={options} onChange={setTab} />}

      <div className="mt-6">
        {/* Only when there is no store to show: a saved store already says "Saved store, fetched …" above and
            the next refresh retries by itself, so a red banner over it never went away. */}
        {shop?.status === 'error' && !shop.daily.length && !archive && active !== 'spending' && <ErrorNote>{shop.error}</ErrorNote>}

        {active === 'spending' ? (
          <SpendingPanel wallet={shop?.wallet?.vp} />
        ) : active === 'past' ? (
          <PastBundles />
        ) : active === 'history' ? (
          <ShopCalendar myPuuid={myPuuid} />
        ) : !connected && !shop?.daily.length ? (
          <div className="mt-6 flex flex-col items-center rounded-[28px] bg-surface px-8 py-20 text-center ring-1 ring-inset ring-white/[0.06]">
            <Storefront size={36} weight="duotone" className="text-faint" />
            <h2 className="t-head mt-4 text-lg">Your store needs the Riot Client</h2>
            <p className="text-pretty mt-1.5 max-w-sm text-sm text-muted">Start the Riot Client, or sign in from Settings. Valorant itself does not need to be open.</p>
          </div>
        ) : active === 'bundles' ? (
          <div ref={grid} className="flex flex-col gap-14">
            {bundles.map((b) => (
              <section key={b.id}>
                <div className="mb-5 flex items-end justify-between gap-6">
                  <div className="flex min-w-0 items-center gap-4">
                    {b.icon && <Img src={b.icon} alt="" className="h-16 w-16 shrink-0 rounded-2xl bg-white/[0.04] object-cover" />}
                    <div className="min-w-0">
                      <h2 className="t-title truncate text-[length:clamp(20px,1vw_+_10px,24px)]">{b.name}</h2>
                      <p className="num mt-1 text-sm text-muted">
                        {b.items.length} skin{b.items.length === 1 ? '' : 's'}
                        {b.endsAt ? ` · ends in ${countdown(b.endsAt - now)}` : ''}
                      </p>
                      {b.items.some((i) => i.pending) && <PendingNote />}
                    </div>
                  </div>
                  {b.total ? (
                    <div className="shrink-0 text-right">
                      <div className="inline-flex items-baseline gap-1.5">
                        <span className="t-num text-[26px] text-ink">{fmtNum(b.total)}</span>
                        <span className="text-xs font-semibold text-faint">VP</span>
                      </div>
                      {b.totalBase && b.totalBase !== b.total && <div className="num text-sm text-faint line-through">{fmtNum(b.totalBase)}</div>}
                    </div>
                  ) : null}
                </div>
                <div className="grid grid-cols-3 gap-x-4 gap-y-7 xl:gap-x-5 2xl:grid-cols-4">{b.items.map((i) => cell(i, `Bundle: ${b.name}`, true))}</div>
              </section>
            ))}
          </div>
        ) : (
          <div ref={grid} className={cx('grid gap-x-4 gap-y-6 xl:gap-x-5', active === 'night' ? 'grid-cols-3' : 'grid-cols-2')}>
            {(active === 'night' ? (night?.items ?? []) : (shop?.daily ?? [])).map((i) => cell(i, active === 'night' ? 'Night Market' : 'Daily Store', active === 'night', FIT))}
            {loading && !shop?.daily.length && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className={cx(FIT, 'rounded-[22px]')} />)}
          </div>
        )}
      </div>
    </div>
  );
}
