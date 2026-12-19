import { memo, useMemo, useState } from 'react';
import type { ArchivedBundle, ShopDay, ShopDayItem } from '../../../shared/storeArchive';
import { dayTotal, historyStats, shopDateAt, sightings } from '../../../shared/storeArchive';
import { catalogSkinArt } from '../../../shared/skinArt';
import { previewVideo } from '../../../shared/collection';
import type { CatalogSkin } from '../../../shared/features';
import { cx, fmtNum } from '../lib/format';
import { img } from '../lib/media';
import { CalendarBlank, CaretLeft, CaretRight, MagnifyingGlass, X } from '../lib/icons';
import { useCatalog, useWishlist } from '../lib/store';
import { fmtDay, useArchivedBundles, useResolvedDays } from '../lib/shopHistory';
import { Img, tint } from '../components/ui';
import { openSkin } from '../components/SkinDetail';
import { Card, ChipRail, Empty, Vp } from './kit';
import { SkinCard, type SkinCardData } from './SkinCard';

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Skin lookups for archived items (they name a level id; the catalog knows the rest). */
function useSkinLookup() {
  const catalog = useCatalog();
  return useMemo(() => {
    const bySkin = new Map<string, CatalogSkin>();
    const byLevel = new Map<string, CatalogSkin>();
    for (const s of catalog.skins) {
      bySkin.set(s.id, s);
      for (const l of s.levels) byLevel.set(l.id, s);
    }
    const tiers = new Map(catalog.tiers.map((t) => [t.id, t]));
    const weapons = new Map(catalog.weapons.map((w) => [w.id, w.name]));
    const skin = (i: ShopDayItem) => (i.skinId ? bySkin.get(i.skinId) : undefined) ?? byLevel.get(i.levelId);
    return {
      skin,
      bySkin,
      tier: (s?: CatalogSkin) => (s?.tierId ? tiers.get(s.tierId) : undefined),
      weapon: (s?: CatalogSkin) => (s ? weapons.get(s.weaponId) : undefined),
    };
  }, [catalog.skins, catalog.tiers, catalog.weapons]);
}

/**
 * Store history on a phone: every daily store and Night Market SexyVal has seen, for every signed-in account,
 * including days fetched in the background while the app was closed (StoreWorker → captures). A month calendar
 * marks each captured day with its four tier colours; tapping a day shows that store as the same cards as today's.
 * Search finds a skin and lists every day it was offered. Past bundles sit under their own tab.
 */
export function StoreHistory({ active, label }: { active?: string | null; label?: string }) {
  const [mode, setMode] = useState<'days' | 'bundles'>('days');
  const all = useResolvedDays();
  const bundles = useArchivedBundles();
  const accounts = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of all) if (!m.has(d.account) || d.label) m.set(d.account, d.label ?? m.get(d.account) ?? 'Account');
    // Even before the first capture, keep this player's empty history selectable.
    if (active) m.set(active, label || m.get(active) || 'Current account');
    return [...m.entries()];
  }, [all, active, label]);
  const [acct, setAcct] = useState<string | null>(null);
  const account = acct && accounts.some(([a]) => a === acct) ? acct : (active ?? null);
  const days = useMemo(() => all.filter((d) => d.account === account).sort((a, b) => b.date.localeCompare(a.date)), [all, account]);

  return (
    <div className="mt-3">
      <div className="flex items-center gap-2">
        <ChipRail
          className="flex-1"
          value={mode}
          onChange={setMode}
          options={[
            ['days', `Days${days.length ? ` · ${days.length}` : ''}`],
            ['bundles', `Bundles${bundles.length ? ` · ${bundles.length}` : ''}`],
          ]}
        />
      </div>
      {mode === 'days' && accounts.length > 0 && (accounts.length > 1 || !active) && (
        <ChipRail className="mt-2" value={account ?? ''} onChange={setAcct} options={accounts} />
      )}
      {mode === 'bundles' ? (
        <PastBundles bundles={bundles} />
      ) : !days.length ? (
        <div className="mt-3">
          <Empty icon={<CalendarBlank size={32} weight="duotone" />} title="No stores saved yet">
            Every store SexyVal sees is kept here for good, for each signed-in account. With “Save stores in the background” on (Settings), it keeps each day even when you don’t open the app.
          </Empty>
        </div>
      ) : (
        <Days key={account} days={days} today={shopDateAt(Date.now())} />
      )}
    </div>
  );
}

// StoreScreen ticks every second. Only the shop date matters to this grid.
const Days = memo(function Days({ days, today }: { days: ShopDay[]; today: string }) {
  const look = useSkinLookup();
  const wish = useWishlist();
  const watch = useMemo(() => new Set(wish), [wish]);
  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);
  const [picked, setPicked] = useState<string>(days[0].date);
  const day = byDate.get(picked) ?? days[0];
  const [month, setMonth] = useState(day.date.slice(0, 7));
  const [q, setQ] = useState('');
  const stats = useMemo(() => historyStats(days, watch), [days, watch]);
  const seen = useMemo(() => sightings(days), [days]);

  const query = q.trim().toLowerCase();
  const matches = useMemo(() => {
    if (query.length < 2) return [];
    return [...seen.values()]
      .map((s) => ({ s, skin: look.bySkin.get(s.skinId) }))
      .filter((x) => x.skin?.name.toLowerCase().includes(query))
      .sort((a, b) => b.s.count - a.s.count || b.s.last.localeCompare(a.s.last))
      .slice(0, 30);
  }, [query, seen, look]);

  const pick = (date: string) => {
    setPicked(date);
    setMonth(date.slice(0, 7));
    setQ('');
  };

  // Month grid, Monday first, in shop dates (UTC rotation days).
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: len }, (_, i) => `${month}-${pad(i + 1)}`)];
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`);
  };
  const oldest = days[days.length - 1].date.slice(0, 7);
  const newest = days[0].date.slice(0, 7);

  const item = (i: ShopDayItem, night: boolean): SkinCardData => {
    const s = look.skin(i);
    const t = look.tier(s);
    return {
      id: s?.id ?? i.levelId,
      name: s?.name ?? 'Unknown skin',
      art: catalogSkinArt(s)[0],
      artAlts: catalogSkinArt(s).slice(1),
      sub: look.weapon(s),
      color: t?.color,
      tierIcon: t?.icon,
      watched: !!s && watch.has(s.id),
      price: (
        <span className="inline-flex items-baseline gap-1.5">
          {i.vp ? <Vp n={i.vp} size={night ? 'sm' : 'md'} /> : <span className="text-faint">–</span>}
          {night && i.baseVp && i.baseVp !== i.vp ? <span className="num text-[11px] text-faint line-through">{fmtNum(i.baseVp)}</span> : null}
        </span>
      ),
      badge: night && i.discountPercent ? <span className="rounded-full bg-white px-1.5 py-px text-[11px] font-bold text-black">-{i.discountPercent}%</span> : undefined,
      preview: s ? previewVideo(s) : undefined,
    };
  };
  const open = (i: ShopDayItem, source: string) => (art: HTMLElement | null) => {
    const s = look.skin(i);
    if (s) openSkin(s.id, { price: i.vp || undefined, basePrice: i.baseVp, discountPercent: i.discountPercent, source }, art);
  };

  return (
    <>
      <label className="mt-3 flex h-11 items-center gap-2.5 rounded-full bg-white/[0.08] px-4">
        <MagnifyingGlass size={17} className="shrink-0 text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a skin in your history" className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-faint" />
        {q && (
          <button type="button" aria-label="Clear" onClick={() => setQ('')} className="press tap text-muted">
            <X size={16} weight="bold" />
          </button>
        )}
      </label>

      {query.length >= 2 ? (
        <Card className="mt-3">
          {matches.length ? (
            matches.map(({ s, skin }, n) => {
              const t = look.tier(skin);
              return (
                <div key={s.skinId} className={cx('cv-row [contain-intrinsic-size:auto_104px] px-4 py-3', n > 0 && 'border-t border-white/[0.06]')}>
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-16 shrink-0 items-center justify-center rounded-xl" style={{ background: tint(t?.color, 0.16) }}>
                      <Img src={img(catalogSkinArt(skin)[0])} alts={catalogSkinArt(skin).slice(1).map((u) => img(u))} alt="" className="max-h-8 max-w-[56px] object-contain" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-medium text-ink">{skin?.name}</div>
                      <div className="text-[13px] text-muted">
                        {s.count} {s.count === 1 ? 'day' : 'days'} · last {fmtDay(s.last)}
                      </div>
                    </div>
                  </div>
                  <div className="no-scrollbar -mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4">
                    {[...s.dates].reverse().map((d) => (
                      <button key={d} type="button" onClick={() => pick(d)} className="press h-7 shrink-0 rounded-full bg-white/[0.08] px-3 text-[12px] font-medium text-ink/90">
                        {fmtDay(d)}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="px-4 py-5 text-[14px] text-muted">No saved store had a skin called “{q.trim()}”.</p>
          )}
        </Card>
      ) : (
        <>
          <div className="no-scrollbar -mx-[var(--gutter)] mt-3 flex gap-2 overflow-x-auto px-[var(--gutter)]">
            <Stat label="Days saved" value={String(stats.captured)} />
            {stats.mostRepeated && <Stat label={`Seen ${stats.mostRepeated.count}×`} value={look.bySkin.get(stats.mostRepeated.skinId)?.name ?? 'A skin'} wide />}
            {stats.bestDay && <Stat label={`Priciest · ${fmtDay(stats.bestDay.date)}`} value={`${fmtNum(dayTotal(stats.bestDay))} VP`} />}
            {watch.size > 0 && <Stat label="Watchlist days" value={String(stats.watchDays)} />}
          </div>

          <Card className="mt-3 p-3">
            <div className="flex items-center justify-between px-1">
              <button type="button" aria-label="Previous month" disabled={month <= oldest} onClick={() => shift(-1)} className="press tap flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.07] text-ink disabled:opacity-30">
                <CaretLeft size={14} weight="bold" />
              </button>
              <div className="t-head text-[15px] text-ink">{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</div>
              <button type="button" aria-label="Next month" disabled={month >= newest} onClick={() => shift(1)} className="press tap flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.07] text-ink disabled:opacity-30">
                <CaretRight size={14} weight="bold" />
              </button>
            </div>
            <div className="mt-2 grid grid-cols-7 text-center text-[11px] font-semibold text-faint">
              {WEEK.map((w, i) => (
                <div key={i} className="py-1">
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-y-1">
              {cells.map((date, i) => {
                if (!date) return <div key={i} />;
                const d = byDate.get(date);
                const on = date === day.date;
                const hasWatch = !!d && [...d.daily, ...(d.night ?? [])].some((x) => x.skinId && watch.has(x.skinId));
                return (
                  <button
                    key={date}
                    type="button"
                    disabled={!d}
                    onClick={() => d && pick(date)}
                    aria-pressed={on}
                    aria-label={fmtDay(date, { weekday: 'long', day: 'numeric', month: 'long' })}
                    className={cx('press relative flex h-12 flex-col items-center justify-center rounded-[14px] transition-colors duration-180', on ? 'bg-white text-black' : d ? 'text-ink' : 'text-white/25', date === today && !on && 'ring-1 ring-inset ring-white/40')}
                  >
                    <span className="num text-[14px] font-semibold leading-4">{Number(date.slice(8))}</span>
                    {d && (
                      <span className="mt-1 flex gap-[2px]">
                        {d.daily.slice(0, 4).map((x, k) => (
                          <span key={k} className="h-[5px] w-[5px] rounded-full" style={{ background: on ? '#000' : (look.tier(look.skin(x))?.color ?? '#76767b') }} />
                        ))}
                      </span>
                    )}
                    {hasWatch && <span className={cx('absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full', on ? 'bg-black' : 'bg-warn')} />}
                  </button>
                );
              })}
            </div>
          </Card>

          <div className="mt-5 flex items-baseline justify-between px-0.5">
            <h2 className="t-head text-[17px] text-ink">{fmtDay(day.date, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
            <span className="text-[13px] text-muted">{fmtNum(dayTotal(day))} VP</span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2.5">
            {day.daily.map((i) => (
              <SkinCard key={i.levelId} s={item(i, false)} onOpen={open(i, `Store on ${fmtDay(day.date)}`)} />
            ))}
          </div>
          {!!day.night?.length && (
            <>
              <h3 className="t-head mt-5 px-0.5 text-[15px] text-ink">Night Market that day</h3>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {day.night.map((i) => (
                  <SkinCard key={i.levelId} s={item(i, true)} size="sm" onOpen={open(i, `Night Market on ${fmtDay(day.date)}`)} />
                ))}
              </div>
            </>
          )}
          <p className="mt-4 px-0.5 text-[12px] leading-4 text-faint">Dates are Riot’s store days. A day is saved the first time SexyVal or its background refresh fetches that store.</p>
        </>
      )}
    </>
  );
});

function Stat({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={cx('shrink-0 rounded-[18px] bg-[#0c0c0e] px-3.5 py-2.5 ring-1 ring-inset ring-white/[0.07]', wide ? 'max-w-[200px]' : '')}>
      <div className="truncate text-[12px] text-muted">{label}</div>
      <div className="t-num mt-0.5 truncate text-[16px] text-ink">{value}</div>
    </div>
  );
}

function PastBundles({ bundles }: { bundles: ArchivedBundle[] }) {
  const look = useSkinLookup();
  const now = Date.now();
  if (!bundles.length)
    return (
      <div className="mt-3">
        <Empty title="No bundles saved yet">Every featured bundle SexyVal sees in any signed-in account is kept here, with its exact prices, after it leaves the store.</Empty>
      </div>
    );
  return (
    <div className="mt-3 flex flex-col gap-3">
      {bundles.map((b) => {
        const inStore = !!b.endsAt && b.endsAt > now;
        const skins = b.items.filter((i) => i.kind === 'skin');
        return (
          <Card key={b.id} className={skins.length ? 'cv-row [contain-intrinsic-size:auto_192px]' : 'cv-row [contain-intrinsic-size:auto_88px]'}>
            <div className="flex gap-3 p-3">
              <Img src={img(b.icon)} alt="" className="h-16 w-28 shrink-0 rounded-[14px] bg-white/[0.04] object-cover" />
              <div className="min-w-0 flex-1 py-0.5">
                <div className="truncate text-[15px] font-semibold text-ink">{b.name ?? 'Featured bundle'}</div>
                <div className="mt-0.5 truncate text-[12px] text-muted">
                  {inStore ? 'In the store now' : `Seen ${fmtDay(shopDateAt(b.firstSeen))}${shopDateAt(b.lastSeen) !== shopDateAt(b.firstSeen) ? ` – ${fmtDay(shopDateAt(b.lastSeen))}` : ''}`}
                </div>
                <div className="mt-1">{b.total ? <Vp n={b.total} /> : null}</div>
              </div>
            </div>
            {skins.length > 0 && (
              <div className="no-scrollbar flex gap-2 overflow-x-auto border-t border-white/[0.06] px-3 py-3">
                {skins.map((i) => {
                  const s = (i.skinId ? look.bySkin.get(i.skinId) : undefined) ?? look.skin({ levelId: i.itemId, vp: 0 });
                  const t = look.tier(s);
                  return (
                    <button
                      key={i.itemId}
                      type="button"
                      disabled={!s}
                      onClick={() => s && openSkin(s.id, { price: i.discountedPrice, basePrice: i.basePrice, source: `Bundle: ${b.name ?? 'Featured bundle'}` })}
                      className="press w-[104px] shrink-0 text-left"
                    >
                      <span className="flex h-14 items-center justify-center rounded-[12px]" style={{ background: tint(t?.color, 0.16) }}>
                        <Img src={img(catalogSkinArt(s)[0])} alts={catalogSkinArt(s).slice(1).map((u) => img(u))} alt="" className="max-h-10 max-w-[88px] object-contain" />
                      </span>
                      <span className="mt-1 block truncate text-[12px] text-ink/90">{s?.name ?? 'Skin'}</span>
                      <span className="num block text-[11px] text-muted">{i.discountedPrice ?? i.basePrice ? `${fmtNum((i.discountedPrice ?? i.basePrice)!)} VP` : ''}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
