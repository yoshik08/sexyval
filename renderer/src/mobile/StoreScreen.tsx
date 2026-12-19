import { playerShop, subscribeShop } from '../../../shared/shopSubscription';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CatalogSkin } from '../../../shared/features';
import { catalogSkinArt } from '../../../shared/skinArt';
import { previewVideo } from '../../../shared/collection';
import { cacheLabel } from '../../../shared/netRoute';
import type { ShopItem, ShopView } from '../../../shared/types';
import { api } from '../lib/api';
import { countdown, cx, fmtNum, useNow } from '../lib/format';
import { img } from '../lib/media';
import { ArrowClockwise, ShareNetwork, Storefront } from '../lib/icons';
import { staggerIn } from '../lib/motion';
import { useCatalog } from '../lib/store';
import { Img, Skeleton, showToast } from '../components/ui';
import { ErrorNote } from '../components/kit';
import { openSkin } from '../components/SkinDetail';
import { PullToRefresh } from '../components/mobile/PullToRefresh';
import { useSwipeTabs } from '../components/mobile/useSwipeTabs';
import { SpendingPanel } from '../screens/Spending';
import { Header, IconBtn, Empty, Tabs, Vp, shortDate } from './kit';
import { SkinCard, type SkinCardData } from './SkinCard';
import { StoreHistory } from './StoreHistory';
import { RESET_COPY, resetState, stillOn } from '../../../shared/storeClock';
import { shareStoreCard, type ShareSkin } from './share';

export type StoreTab = 'daily' | 'night' | 'bundles' | 'history' | 'spending';

/** The skin's price inside a card: VP, "Free" for a bundle giveaway, the old price struck through on a sale. */
function Price({ item, sale, small }: { item: ShopItem; sale?: boolean; small?: boolean }) {
  const free = !item.cost && !!item.baseCost && (item.discountPercent ?? 0) >= 100;
  const was = sale && item.baseCost && item.baseCost !== item.cost ? item.baseCost : undefined;
  if (free) return <span className="t-num text-[14px] text-ink">Free</span>;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      {item.cost ? <Vp n={item.cost} size={small ? 'sm' : 'md'} /> : <span className="text-faint">–</span>}
      {was && <span className="num text-[11px] text-faint line-through">{fmtNum(was)}</span>}
    </span>
  );
}

/** "New" until the player has seen this rotation once (per account), so a fresh store is obvious at a glance. */
function useFreshRotation(puuid: string | undefined, endsAt: number | undefined): boolean {
  const key = puuid ? `sv:seenStore:${puuid}` : '';
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!key || !endsAt) return;
    const seen = Number(localStorage.getItem(key) ?? 0);
    setFresh(seen > 0 && seen !== endsAt);
    // First visit ever only records it: nothing is "new" to someone who has never seen a store here.
    localStorage.setItem(key, String(endsAt));
  }, [key, endsAt]);
  return fresh;
}

/**
 * The Store on a phone (PRODUCT.md principle 2: screenshot-ready). The whole daily store — who, which day, wallet,
 * reset time and all four skins — fits one screen of a 360×800 phone, so a screenshot is the store. Night Market is
 * 3×2 for the same reason. Share draws the same thing as a picture for the share sheet.
 */
export function StoreScreen({ initialTab, connected, account, myPuuid }: { myPuuid?: string | null; initialTab: StoreTab; connected: boolean; account?: string }) {
  const [snapshot, setShop] = useState<ShopView | null>(null);
  const shop = playerShop(snapshot, myPuuid);
  const [tab, setTab] = useState<StoreTab>(initialTab);
  const [sharing, setSharing] = useState(false);
  const now = useNow(1000);
  const grid = useRef<HTMLDivElement>(null);
  const catalog = useCatalog();
  const skinById = useMemo(() => new Map<string, CatalogSkin>(catalog.skins.map((s) => [s.id, s])), [catalog.skins]);
  const weaponName = useMemo(() => new Map(catalog.weapons.map((w) => [w.id, w.name])), [catalog.weapons]);

  useEffect(() => setTab(initialTab), [initialTab]);
  useEffect(() => subscribeShop(api, setShop), []);

  // An ended Night Market isn't offered until the refresh says what's on now (AND-005, as on Home).
  const night = shop?.night?.items.length && stillOn(shop.night.endsAt, now) ? shop.night : undefined;
  const bundles = shop?.bundles?.filter((b) => b.items.length) ?? [];
  const shown: StoreTab = tab === 'night' && !night ? 'daily' : tab;
  const hasItems = !!shop?.daily.length;
  useLayoutEffect(() => staggerIn(grid.current), [shown, hasItems]);
  const fresh = useFreshRotation(shop?.puuid, shop?.dailyEndsAt);

  const busy = shop?.status === 'loading';
  const loading = !shop || busy || (shop.status === 'idle' && connected);
  const refresh = () => void api.refreshShop();

  const card = (i: ShopItem, sale?: boolean): SkinCardData => {
    const sk = i.skinId ? skinById.get(i.skinId) : undefined;
    return {
      id: i.skinId ?? i.offerId,
      name: i.name,
      art: i.icon,
      artAlts: [...(i.iconAlts ?? []), ...catalogSkinArt(sk)],
      sub: i.pending ? 'Just released' : sk ? weaponName.get(sk.weaponId) : i.tier?.name,
      color: i.tier?.color,
      tierIcon: i.tier?.icon,
      owned: i.owned,
      watched: i.watched,
      price: <Price item={i} sale={sale} small={sale} />,
      badge: sale && i.discountPercent && i.discountPercent < 100 ? <span className="rounded-full bg-white px-1.5 py-px text-[11px] font-bold text-black">-{i.discountPercent}%</span> : undefined,
      preview: sk ? previewVideo(sk) : undefined,
    };
  };
  const open = (i: ShopItem, source: string) => (art: HTMLElement | null) =>
    i.skinId && openSkin(i.skinId, { price: i.cost || undefined, basePrice: i.baseCost, discountPercent: i.discountPercent, source }, art);

  const dailyTotal = shop?.daily.reduce((a, i) => a + (i.cost || 0), 0) ?? 0;
  const owned = shop?.daily.filter((i) => i.owned).length ?? 0;
  const nightTotal = night?.items.reduce((a, i) => a + (i.cost || 0), 0) ?? 0;
  const nightSaved = night?.items.reduce((a, i) => a + Math.max(0, (i.baseCost || 0) - (i.cost || 0)), 0) ?? 0;
  const bestDeal = night?.items.reduce((a, i) => Math.max(a, i.discountPercent ?? 0), 0) ?? 0;

  const share = async () => {
    if (!shop) return;
    const isNight = shown === 'night' && night;
    const list = isNight ? night.items : shop.daily;
    if (!list.length) return;
    setSharing(true);
    try {
      const items: ShareSkin[] = list.map((i) => {
        const c = card(i, !!isNight);
        return {
          name: i.name,
          sub: c.sub,
          price: i.cost,
          was: i.baseCost,
          discount: isNight ? i.discountPercent : undefined,
          color: i.tier?.color,
          art: [i.icon, ...(i.iconAlts ?? []), ...catalogSkinArt(i.skinId ? skinById.get(i.skinId) : undefined)].map((u) => img(u)).filter((u): u is string => !!u),
          owned: !!i.owned,
        };
      });
      const ends = isNight ? night.endsAt : shop.dailyEndsAt;
      const foot = isNight
        ? `${fmtNum(nightTotal)} VP for all ${list.length} · saves ${fmtNum(nightSaved)} VP${ends ? ` · ends in ${countdown(ends - Date.now())}` : ''}`
        : `${fmtNum(dailyTotal)} VP for all ${list.length}${ends ? ` · resets in ${countdown(ends - Date.now())}` : ''}`;
      await shareStoreCard({ title: isNight ? 'Night Market' : 'Daily Store', account: account ?? 'My store', date: shortDate(), items, cols: isNight ? 3 : 2, foot }, isNight ? 'night-market.png' : 'daily-store.png');
    } catch (e) {
      showToast((e as Error).message || 'Could not share the store', 'error');
    } finally {
      setSharing(false);
    }
  };

  const tabs: [StoreTab, string][] = [['daily', 'Daily']];
  if (night) tabs.push(['night', 'Night Market']);
  tabs.push(['bundles', bundles.length > 1 ? `Bundles ${bundles.length}` : 'Bundle'], ['history', 'History'], ['spending', 'Spending']);
  const canShare = (shown === 'daily' && hasItems) || (shown === 'night' && !!night);
  const screen = useRef<HTMLDivElement>(null);
  useSwipeTabs(screen, tabs.map(([t]) => t), shown, setTab);

  return (
    <div ref={screen} className="px-[var(--gutter)] pb-6">
      <Header
        title="Store"
        sub={
          <>
            {account ?? 'Riot account'} · {shortDate(now)}
            {fresh && shown === 'daily' && <span className="ml-1.5 rounded-full bg-white px-1.5 py-px align-[1px] text-[10px] font-bold text-black">NEW</span>}
          </>
        }
        actions={
          <>
            {canShare && (
              <IconBtn label="Share as picture" onClick={() => void share()} disabled={sharing}>
                <ShareNetwork size={17} weight="bold" className={cx(sharing && 'animate-pulse')} />
              </IconBtn>
            )}
            <IconBtn label="Refresh store" onClick={refresh} disabled={!connected || busy}>
              <ArrowClockwise size={16} weight="bold" className={cx(busy && 'animate-[spin_0.8s_linear_infinite]')} />
            </IconBtn>
          </>
        }
      />
      <PullToRefresh onRefresh={refresh} busy={!!busy} disabled={!connected} />

      {shop?.wallet ? (
        <div className="mt-1 flex items-center gap-4">
          <Wallet n={shop.wallet.vp} unit="VP" dot="bg-white" />
          <Wallet n={shop.wallet.rad} unit="RAD" dot="bg-def" />
          <Wallet n={shop.wallet.kc} unit="KC" dot="bg-warn" />
        </div>
      ) : loading ? (
        <Skeleton className="mt-1 h-6 w-56" />
      ) : null}

      <Tabs className="mt-2" value={shown} options={tabs} onChange={setTab} />
      <div className="-mx-[var(--gutter)] h-px bg-white/[0.07]" />

      {shown === 'history' ? (
        <StoreHistory key={myPuuid} active={myPuuid} label={account} />
      ) : shown === 'spending' ? (
        <div className="mt-4">
          <SpendingPanel wallet={shop?.wallet?.vp} />
        </div>
      ) : (
        <div className="mt-3">
          {shop?.status === 'error' && !shop.daily.length && <ErrorNote>{shop.error}</ErrorNote>}
          {shop?.cached && <p className="mb-2 text-[13px] text-warn">Saved store, {cacheLabel(shop.fetchedAt, now).toLowerCase()}</p>}
          {!connected && !shop?.daily.length ? (
            <Empty icon={<Storefront size={34} weight="duotone" />} title="Sign in with Riot to see your store">
              SexyVal opens Riot’s own sign-in page. It never sees your password.
            </Empty>
          ) : shown === 'bundles' ? (
            <Bundles bundles={bundles} now={now} card={card} open={open} grid={grid} />
          ) : shown === 'night' && night ? (
            <>
              <InfoLine left={resetLine(night.endsAt, now, shop?.status === 'loading', 'Ends in', RESET_COPY.ended) ?? 'Night Market'} right={`${fmtNum(nightTotal)} VP · saves ${fmtNum(nightSaved)}`} />
              <div ref={grid} className="grid grid-cols-3 gap-2 min-[600px]:grid-cols-6">
                {night.items.map((i) => (
                  <div key={i.offerId} data-row>
                    <SkinCard s={card(i, true)} size="sm" onOpen={open(i, 'Night Market')} />
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <InfoLine left={resetLine(shop?.dailyEndsAt, now, shop?.status === 'loading', 'Resets in', RESET_COPY.outdated) ?? 'Daily Store'} right={hasItems ? `${fmtNum(dailyTotal)} VP${owned ? ` · ${owned} owned` : ''}` : undefined} />
              <div ref={grid} className="grid grid-cols-2 gap-2.5 min-[600px]:grid-cols-4">
                {shop?.daily.map((i) => (
                  <div key={i.offerId} data-row>
                    <SkinCard s={card(i)} onOpen={open(i, 'Daily Store')} />
                  </div>
                ))}
                {loading && !hasItems && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="aspect-[1/1.12] rounded-[20px]" />)}
              </div>
              {shop?.daily.some((i) => i.pending) && <p className="text-pretty mt-3 text-[12px] leading-4 text-faint">Riot just released a skin here. Its name and picture fill in on their own once valorant-api.com adds them.</p>}
              {night && (
                <button type="button" onClick={() => setTab('night')} className="press mt-3 flex w-full items-center justify-between rounded-[18px] bg-[#0c0c0e] px-4 py-3 text-left ring-1 ring-inset ring-white/[0.07]">
                  <span>
                    <span className="block text-[14px] font-semibold text-ink">Night Market is open</span>
                    <span className="num block text-[12px] text-muted">
                      {night.items.length} skins · up to −{bestDeal}%{night.endsAt ? ` · ${countdown(night.endsAt - now)} left` : ''}
                    </span>
                  </span>
                  <span className="flex -space-x-3">
                    {night.items.slice(0, 3).map((i) => (
                      <span key={i.offerId} className="flex h-9 w-12 items-center justify-center rounded-xl bg-[#151517] ring-2 ring-black">
                        <Img src={img(i.icon)} alts={i.iconAlts?.map((u) => img(u))} alt="" className="max-h-6 max-w-[40px] object-contain" />
                      </span>
                    ))}
                  </span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Wallet({ n, unit, dot }: { n: number; unit: string; dot: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cx('h-1.5 w-1.5 rounded-full', dot)} />
      <span className="t-num text-[16px] text-ink">{fmtNum(n)}</span>
      <span className="text-[11px] font-semibold text-faint">{unit}</span>
    </span>
  );
}

function InfoLine({ left, right }: { left: string; right?: string }) {
  return (
    <div className="num mb-2 flex items-baseline justify-between gap-3 px-0.5 text-[13px]">
      <span className="font-medium text-ink/90">{left}</span>
      {right && <span className="truncate text-muted">{right}</span>}
    </div>
  );
}

function Bundles({
  bundles,
  now,
  card,
  open,
  grid,
}: {
  bundles: NonNullable<ShopView['bundles']>;
  now: number;
  card: (i: ShopItem, sale?: boolean) => SkinCardData;
  open: (i: ShopItem, source: string) => (art: HTMLElement | null) => void;
  grid: React.RefObject<HTMLDivElement>;
}) {
  if (!bundles.length) return <Empty title="No featured bundle right now">When Riot puts a bundle in the store it shows here, and History keeps it after it leaves.</Empty>;
  return (
    <div ref={grid} className="flex flex-col gap-6">
      {bundles.map((b) => (
        <section key={b.id} data-row>
          <div className="relative overflow-hidden rounded-[22px] ring-1 ring-inset ring-white/[0.08]">
            {b.icon ? <Img src={img(b.icon)} alt="" className="aspect-[16/8] w-full object-cover" /> : <div className="aspect-[16/8] bg-[#0c0c0e]" />}
            <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4">
              <div className="min-w-0">
                <h2 className="t-title truncate text-[22px] text-ink">{b.name}</h2>
                <p className="num mt-0.5 text-[13px] text-white/75">
                  {b.items.length} items{b.endsAt ? ` · ends in ${countdown(b.endsAt - now)}` : ''}
                </p>
              </div>
              {b.total ? (
                <div className="shrink-0 text-right">
                  <Vp n={b.total} size="lg" />
                  {b.totalBase && b.totalBase !== b.total && <div className="num text-[12px] text-white/55 line-through">{fmtNum(b.totalBase)}</div>}
                </div>
              ) : null}
            </div>
          </div>
          <div className="mt-2.5 grid grid-cols-3 gap-2">
            {b.items.map((i) => (
              <SkinCard key={i.offerId} s={card(i, true)} size="sm" onOpen={open(i, `Bundle: ${b.name}`)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** "Resets in 3h 12m" while current; after the reset, "Updating…" during a refresh, else `past` (AND-005). */
function resetLine(endsAt: number | undefined, now: number, refreshing: boolean, lead: string, past: string): string | undefined {
  const r = resetState(endsAt, now, refreshing);
  return r.kind === 'counting' ? `${lead} ${countdown(r.ms)}` : r.kind === 'updating' ? RESET_COPY.updating : r.kind === 'outdated' ? past : undefined;
}
