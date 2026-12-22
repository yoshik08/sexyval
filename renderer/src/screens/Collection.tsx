import { onPhone } from '../lib/platform';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TIER_REWARD, TIER_STANDARD, type CatalogExtra, type CatalogSkin, type CatalogTier, type ExtraKind, type OwnedFilter, type PriceMap, type SkinFilter, type SkinSort } from '../../../shared/features';
import { countSkins, extraOwned, filterExtras, filterSkins, isSkinOwned, previewVideos } from '../../../shared/collection';
import { catalogSkinArt } from '../../../shared/skinArt';
import { api } from '../lib/api';
import { cx, fmtNum } from '../lib/format';
import { img } from '../lib/media';
import { ArrowClockwise, ArrowDown, ArrowUp, Check, Funnel, MagnifyingGlass, Sparkle, X } from '../lib/icons';
import { countTo } from '../lib/motion';
import { ownedSets, useCatalog, useOwned, usePreviews, usePrices } from '../lib/store';
import { Img, OwnedMark, PriceTag, Segmented, Select, Skeleton } from '../components/ui';
import { Btn, SavedNote } from '../components/kit';
import { keep, recall } from '../lib/screenMemory';
import { SkinTile, type TileData } from '../components/SkinTile';
import { VirtualGrid } from '../components/VirtualGrid';
import { openSkin } from '../components/SkinDetail';
import { placeUnder, useBackWhile } from '../lib/popover';
import { SkinCard } from '../mobile/SkinCard';

type Tab = 'skins' | 'buddy' | 'spray' | 'card' | 'title';
const TABS: [Tab, string][] = [
  ['skins', 'Skins'],
  ['buddy', 'Buddies'],
  ['spray', 'Sprays'],
  ['card', 'Cards'],
  ['title', 'Titles'],
];
const TITLES: Record<Tab, string> = { skins: 'Weapon skins', buddy: 'Buddies', spray: 'Sprays', card: 'Player cards', title: 'Titles' };

function ExtraTile({ item, owned }: { item: CatalogExtra; owned: boolean | null }) {
  const [hover, setHover] = useState(false);
  return (
    <div
      tabIndex={0}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      className="relative flex h-full flex-col overflow-hidden rounded-[22px] bg-surface ring-1 ring-inset ring-white/[0.06] transition-shadow duration-[320ms] ease-out hover:ring-white/[0.16]"
    >
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
        {item.kind === 'title' ? (
          <span className="t-head text-center text-lg text-ink">{item.text}</span>
        ) : (
          <Img src={img(hover && item.anim ? item.anim : item.kind === 'card' ? (item.large ?? item.icon) : item.icon)} alt={item.name} className="max-h-full max-w-full object-contain drop-shadow-[0_10px_18px_rgba(0,0,0,0.5)]" />
        )}
      </div>
      <div className="flex items-center gap-2 px-4 pb-3.5">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{item.name}</span>
        {item.anim && <Sparkle size={13} weight="fill" className="shrink-0 text-faint" aria-label="Animated" />}
        {owned && <OwnedMark />}
      </div>
    </div>
  );
}

const vpOf = (prices: PriceMap) => (id: string) => {
  const q = prices[id];
  return (q?.kind === 'exact' || q?.kind === 'approx') && q.vp ? q.vp : undefined;
};

/** "Exclude BP" pill: on by default, hides Battle Pass / Event Pass / agent-gear rewards. */
function BpChip({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      title={on ? 'Battle Pass, Event Pass and agent-gear rewards are hidden. Click to show them.' : 'Hide Battle Pass, Event Pass and agent-gear rewards'}
      className={cx('press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium', on ? 'bg-white text-black' : 'bg-white/[0.08] text-muted hover:text-ink')}
    >
      {on && <Check size={13} weight="bold" />}
      Exclude BP
    </button>
  );
}

function CheckRow({ on, label, hint, color, onClick }: { on: boolean; label: string; hint?: string; color?: string; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} onClick={onClick} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-white/[0.07]">
      <span className={cx('flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] ring-1 ring-inset', on ? 'bg-white text-black ring-white' : 'ring-white/25')}>{on && <Check size={11} weight="bold" />}</span>
      {color && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />}
      <span className="min-w-0 flex-1 truncate text-ink">{label}</span>
      {hint && <span className="num text-xs text-faint">{hint}</span>}
    </button>
  );
}

/** Filters popover: sort by VP, tiers (multi), Battle Pass include/exclude. Portalled like Select. */
function FiltersButton({ f, setF, tiers, tierCounts }: { f: SkinFilter; setF: (f: SkinFilter) => void; tiers: CatalogTier[]; tierCounts: Record<string, number> }) {
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!rect) return;
    const down = (e: PointerEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setRect(null);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setRect(null);
    const close = () => setRect(null);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', close);
    };
  }, [rect]);
  const picked = new Set(f.tierIds ?? []);
  const toggleTier = (id: string) => {
    const n = new Set(picked);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    // Picking the rewards tier only makes sense with Battle Pass items shown.
    setF({ ...f, tierIds: [...n], excludeBp: id === TIER_REWARD && n.has(id) ? false : f.excludeBp });
  };
  const active = (f.tierIds?.length ?? 0) + (f.sort === 'price-asc' || f.sort === 'price-desc' ? 1 : 0);
  const W = 300;
  const closePop = useCallback(() => setRect(null), []);
  useBackWhile(!!rect, closePop);
  const place = rect ? placeUnder(rect, Math.min(560, window.innerHeight * 0.8)) : null;
  const sorted = [...tiers].sort((a, b) => a.rank - b.rank);
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={!!rect}
        onClick={() => setRect(rect ? null : (btn.current?.getBoundingClientRect() ?? null))}
        className={cx('press inline-flex h-9 items-center gap-2 rounded-full pl-3 pr-3.5 text-sm font-medium', active ? 'bg-white text-black' : 'bg-white/[0.08] text-ink hover:bg-white/[0.12]', rect && !active && 'bg-white/[0.14]')}
      >
        <Funnel size={15} weight={active ? 'fill' : 'bold'} />
        Filters
        {active > 0 && <span className="num rounded-full bg-black/15 px-1.5 text-xs">{active}</span>}
      </button>
      {rect &&
        createPortal(
          <div
            ref={pop}
            role="dialog"
            aria-label="Filters"
            className="material-thick pop-in fixed z-[60] overflow-y-auto overscroll-contain rounded-2xl p-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9)] ring-1 ring-white/10"
            style={{ left: Math.max(8, Math.min(rect.left, window.innerWidth - W - 8)), width: Math.min(W, window.innerWidth - 16), top: place?.top, bottom: place?.bottom, maxHeight: place?.maxHeight, ['--origin' as string]: place?.up ? '50% 100%' : '50% 0' }}
          >
            <div className="px-2.5 pb-1.5 pt-1 text-xs font-medium text-faint">Price (VP)</div>
            <div className="grid grid-cols-2 gap-1.5 px-1">
              {(
                [
                  ['price-desc', 'High to low', ArrowDown],
                  ['price-asc', 'Low to high', ArrowUp],
                ] as const
              ).map(([v, label, Icon]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={f.sort === v}
                  onClick={() => setF({ ...f, sort: f.sort === v ? 'owned' : v })}
                  className={cx('press inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-sm font-medium', f.sort === v ? 'bg-white text-black' : 'bg-white/[0.07] text-ink hover:bg-white/[0.12]')}
                >
                  <Icon size={13} weight="bold" /> {label}
                </button>
              ))}
            </div>
            <div className="mx-2.5 my-2 h-px bg-white/[0.08]" />
            <div className="flex items-center justify-between px-2.5 pb-1 pt-0.5">
              <span className="text-xs font-medium text-faint">Tiers</span>
              {picked.size > 0 && (
                <button type="button" onClick={() => setF({ ...f, tierIds: [] })} className="text-xs text-muted hover:text-ink">
                  All tiers
                </button>
              )}
            </div>
            {sorted.map((t) => (
              <CheckRow key={t.id} on={picked.has(t.id)} label={t.name} color={t.color} hint={tierCounts[t.id] ? fmtNum(tierCounts[t.id]) : undefined} onClick={() => toggleTier(t.id)} />
            ))}
            <CheckRow on={picked.has(TIER_REWARD)} label="Battle Pass & rewards" hint={tierCounts[TIER_REWARD] ? fmtNum(tierCounts[TIER_REWARD]) : undefined} onClick={() => toggleTier(TIER_REWARD)} />
            {(tierCounts[TIER_STANDARD] ?? 0) > 0 && <CheckRow on={picked.has(TIER_STANDARD)} label="Standard (free)" hint={fmtNum(tierCounts[TIER_STANDARD])} onClick={() => toggleTier(TIER_STANDARD)} />}
            <div className="mx-2.5 my-2 h-px bg-white/[0.08]" />
            <div className="px-2.5 pb-1.5 text-xs font-medium text-faint">Battle Pass items</div>
            <div className="px-1 pb-1">
              <Segmented<'exclude' | 'include'> size="sm" className="w-full [&>button]:flex-1" value={f.excludeBp ? 'exclude' : 'include'} onChange={(v) => setF({ ...f, excludeBp: v === 'exclude' })} options={[['exclude', 'Exclude'], ['include', 'Include']]} />
            </div>
            {active > 0 && (
              <button type="button" onClick={() => setF({ ...f, tierIds: [], sort: 'owned' })} className="mt-1 w-full rounded-xl px-2.5 py-2 text-left text-sm text-muted hover:bg-white/[0.07] hover:text-ink">
                Reset filters
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

export function CollectionScreen() {
  const catalog = useCatalog();
  const owned = useOwned();
  const prices = usePrices();
  // As you left it: tab, filters and (in VirtualGrid) the scroll position.
  const [left] = useState(() => (onPhone ? undefined : recall<{ tab: Tab; f: SkinFilter }>('collection')));
  const [tab, setTab] = useState<Tab>(left?.tab ?? 'skins');
  const [f, setF] = useState<SkinFilter>(left?.f ?? { owned: 'all', sort: 'owned', excludeBp: true });
  useEffect(() => keep('collection', { tab, f }), [tab, f]);
  const listKey = `${tab}|${JSON.stringify(f)}`;
  const sets = owned.status === 'ready' ? ownedSets(owned) : null;
  const tierBy = useMemo(() => new Map(catalog.tiers.map((t) => [t.id, t])), [catalog.tiers]);
  const weaponBy = useMemo(() => new Map(catalog.weapons.map((w) => [w.id, w])), [catalog.weapons]);

  const counts = useMemo(() => countSkins(catalog.skins, sets), [catalog.skins, sets]);
  const skins = useMemo(() => filterSkins(catalog.skins, f, sets, catalog.tiers, vpOf(prices)), [catalog.skins, f, sets, catalog.tiers, prices]);
  const tierCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of catalog.skins) {
      const k = s.tierId ?? (s.source ? TIER_REWARD : TIER_STANDARD);
      c[k] = (c[k] ?? 0) + 1;
      if (s.source && s.tierId) c[TIER_REWARD] = (c[TIER_REWARD] ?? 0) + 1;
    }
    return c;
  }, [catalog.skins]);
  const extrasAll = useMemo(() => (tab === 'skins' ? [] : catalog[tab === 'buddy' ? 'buddies' : tab === 'spray' ? 'sprays' : tab === 'card' ? 'cards' : 'titles']), [tab, catalog]);
  const extraSet = sets && tab !== 'skins' ? sets.extras[tab as ExtraKind] : null;
  const extras = useMemo(() => filterExtras(extrasAll, f, extraSet), [extrasAll, f, extraSet]);
  const extraOwnedCount = useMemo(() => (extraSet ? extrasAll.filter((i) => extraOwned(i, extraSet)).length : 0), [extrasAll, extraSet]);

  const themes = useMemo(
    () =>
      Object.entries(catalog.themes)
        .filter(([id]) => counts.byTheme[id])
        .sort((a, b) => a[1].localeCompare(b[1])),
    [catalog.themes, counts.byTheme],
  );
  const signedOut = owned.status === 'signed-out' || owned.status === 'idle';
  const ownedNow = tab === 'skins' ? counts.all.owned : extraOwnedCount;
  const totalNow = tab === 'skins' ? counts.all.total : extrasAll.length;
  const shown = tab === 'skins' ? skins.length : extras.length;
  const filtered = !!(f.search || f.weaponId || f.tierId || f.tierIds?.length || f.themeId || f.owned !== 'all' || f.excludeBp);

  const ownedVp = useMemo(() => {
    if (!sets) return 0;
    const vpOfId = vpOf(prices);
    return catalog.skins.reduce((a, k) => (!k.source && isSkinOwned(k, sets) ? a + (vpOfId(k.id) ?? 0) : a), 0);
  }, [sets, catalog.skins, prices]);
  const num = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => countTo(num.current, ownedNow), [ownedNow, tab]);

  const hoverOn = usePreviews();
  const tileFor = (s: CatalogSkin): TileData => {
    const tier = tierBy.get(s.tierId ?? '');
    const pv = previewVideos(s);
    const [art, ...artAlts] = catalogSkinArt(s);
    return {
      id: s.id,
      name: s.name,
      art,
      artAlts,
      sub: [weaponBy.get(s.weaponId)?.name, tier?.name].filter(Boolean).join(' · '),
      tierColor: tier?.color,
      owned: sets ? isSkinOwned(s, sets) : null,
      previewVideos: pv,
      hasVideo: pv.length > 0,
      price: <PriceTag quote={prices[s.id]} size="sm" />,
    };
  };

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 px-6 xl:px-10 pt-6 m:px-4 m:pt-2">
        <div className="flex items-end justify-between gap-8 m:flex-col m:items-start m:gap-1">
          <div>
            <h1 className="t-title text-page">{TITLES[tab]}</h1>
            <SavedNote data={owned} />
            <p className="mt-1.5 h-5 text-sm text-muted m:h-auto m:empty:hidden">
              {signedOut ? 'The full catalog works without signing in. Start the Riot Client to see what you own.' : owned.status === 'loading' ? 'Checking what you own…' : owned.status === 'error' ? <span className="text-loss">{owned.error}</span> : null}
            </p>
          </div>
          {!signedOut && owned.status !== 'loading' && (
            <div className="text-right m:text-left">
              <div className="t-num leading-none">
                <span ref={num} className="text-stat text-ink m:text-[26px]">
                  {fmtNum(ownedNow)}
                </span>
                <span className="ml-1.5 text-md text-faint">of {fmtNum(totalNow)}</span>
              </div>
              <div className="mt-1.5 text-xs text-muted">
                owned{tab === 'skins' && ownedVp > 0 ? <span className="num" title="Store prices of the skins you own (Battle Pass and other rewards left out)"> · {fmtNum(ownedVp)} VP</span> : null}
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3 m:mt-4 m:flex-col m:items-stretch m:gap-2.5">
          <Segmented value={tab} options={TABS} onChange={(t) => setTab(t)} />
          <label className="relative m:block">
            <MagnifyingGlass size={15} weight="bold" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
            <input
              value={f.search ?? ''}
              onChange={(e) => setF({ ...f, search: e.target.value })}
              placeholder="Search"
              aria-label="Search"
              className="h-9 w-56 rounded-full bg-white/[0.08] pl-9 pr-8 text-sm m:h-11 m:w-full m:text-[15px] text-ink outline-none transition-colors duration-[200ms] focus:bg-white/[0.13]"
            />
            {f.search && (
              <button onClick={() => setF({ ...f, search: '' })} className="press absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-white/20 text-black" aria-label="Clear search">
                <X size={10} weight="bold" />
              </button>
            )}
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2.5 m:gap-2">
          <Segmented<OwnedFilter> size="sm" value={f.owned} onChange={(o) => setF({ ...f, owned: o })} options={[['all', 'All'], ['owned', 'Owned'], ['not-owned', 'Not owned']]} />
          {tab === 'skins' && (
            <>
              <BpChip on={!!f.excludeBp} onChange={(v) => setF({ ...f, excludeBp: v, tierIds: v ? (f.tierIds ?? []).filter((t) => t !== TIER_REWARD) : f.tierIds })} />
              <FiltersButton f={f} setF={setF} tiers={catalog.tiers} tierCounts={tierCounts} />
              <Select
                value={f.weaponId ?? ''}
                onChange={(v) => setF({ ...f, weaponId: v || undefined })}
                options={[{ value: '', label: 'All weapons' }, ...catalog.weapons.map((w) => ({ value: w.id, label: w.name, hint: sets && counts.byWeapon[w.id] ? `${counts.byWeapon[w.id].owned}/${counts.byWeapon[w.id].total}` : undefined }))]}
              />
              <Select
                value={f.themeId ?? ''}
                width={280}
                onChange={(v) => setF({ ...f, themeId: v || undefined })}
                options={[{ value: '', label: 'All collections' }, ...themes.map(([id, name]) => ({ value: id, label: name, hint: sets ? `${counts.byTheme[id].owned}/${counts.byTheme[id].total}` : undefined }))]}
              />
              <Select<SkinSort>
                value={f.sort}
                onChange={(v) => setF({ ...f, sort: v })}
                options={[
                  { value: 'owned', label: 'Owned first' },
                  { value: 'tier', label: 'Tier' },
                  { value: 'name', label: 'Name' },
                  { value: 'newest', label: 'Newest seen' },
                  { value: 'price-desc', label: 'Price: high to low' },
                  { value: 'price-asc', label: 'Price: low to high' },
                ]}
              />
            </>
          )}
          <div className="ml-auto flex items-center gap-3 text-sm text-muted m:ml-0 m:w-full m:justify-between">
            <span className="num">{fmtNum(shown)} shown</span>
            <Btn tone="ghost" size="sm" onClick={() => void api.rpc('owned:refresh')} title="Re-read what you own">
              <ArrowClockwise size={14} weight="bold" /> Refresh
            </Btn>
          </div>
        </div>
      </div>

      <div className="mt-4 min-h-0 flex-1">
        {catalog.status === 'error' && !catalog.skins.length ? (
          <div className="mx-6 xl:mx-10 rounded-2xl bg-loss/[0.1] px-4 py-3 text-sm">The catalog could not be loaded: {catalog.error}</div>
        ) : catalog.status === 'loading' && !catalog.skins.length ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(206px,1fr))] gap-6 px-6 xl:px-10">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-[290px] rounded-[22px]" />
            ))}
          </div>
        ) : shown === 0 ? (
          <div className="mx-auto mt-16 flex max-w-sm flex-col items-center text-center">
            <MagnifyingGlass size={30} className="text-faint" />
            <h2 className="t-head mt-3 text-lg">Nothing matches</h2>
            <p className="mt-1 text-sm text-muted">{filtered ? 'Try a different search or clear the filters.' : 'There is nothing in this list yet.'}</p>
            {filtered && (
              <Btn className="mt-4" onClick={() => setF({ owned: 'all', sort: f.sort, excludeBp: false })}>
                Clear filters
              </Btn>
            )}
          </div>
        ) : tab === 'skins' ? (
          <VirtualGrid
            resetKey={listKey}
            memory="collection:top"
            className="h-full px-6 xl:px-10 pb-10 m:px-4"
            items={skins}
            // Phone: three columns of the Store's small cards, so a screen shows a dozen skins instead of four.
            minColWidth={onPhone ? 100 : 236}
            rowHeight={onPhone ? 150 : 284}
            gap={onPhone ? 8 : 22}
            keyOf={(s) => s.id}
            render={(s) => {
              const t = tileFor(s);
              return onPhone ? (
                <SkinCard
                  size="sm"
                  className="!aspect-auto h-full"
                  s={{ id: t.id, name: t.name, art: t.art, artAlts: t.artAlts, color: t.tierColor, tierIcon: tierBy.get(s.tierId ?? '')?.icon, owned: t.owned, price: <PriceTag quote={prices[s.id]} size="sm" />, preview: t.previewVideos?.[0] }}
                  onOpen={(art) => openSkin(s.id, undefined, art)}
                />
              ) : (
                <SkinTile t={t} previews={hoverOn} onOpen={(art) => openSkin(s.id, undefined, art)} />
              );
            }}
          />
        ) : (
          <VirtualGrid
            resetKey={listKey}
            memory="collection:top"
            className="h-full px-6 xl:px-10 pb-10 m:px-4"
            items={extras}
            minColWidth={onPhone ? (tab === 'card' ? 100 : tab === 'title' ? 300 : 100) : tab === 'card' ? 170 : tab === 'title' ? 260 : 190}
            rowHeight={onPhone ? (tab === 'card' ? 230 : tab === 'title' ? 96 : 150) : tab === 'card' ? 340 : tab === 'title' ? 112 : 200}
            gap={onPhone ? 12 : 20}
            keyOf={(s) => s.id}
            render={(s) => <ExtraTile item={s} owned={extraSet ? extraOwned(s, extraSet) : null} />}
          />
        )}
      </div>
    </div>
  );
}
