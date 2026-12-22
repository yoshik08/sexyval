import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialog } from '../lib/dialog';
import type { SpendingState } from '../../../shared/features';
import { isSkinOwned } from '../../../shared/collection';
import { accountValue, collectionVp, convert, fmtMoney, methodLabel, summarize, VP_PRICE, type Currency, type VpPurchase } from '../../../shared/spending';
import { api } from '../lib/api';
import { ago, cx, fmtNum, useNow } from '../lib/format';
import { ArrowSquareOut, ArrowsClockwise, CircleNotch, ClipboardText, Info, Plus, Receipt, Trash, X } from '../lib/icons';
import { ownedSets, useCatalog, useOwned, usePrices } from '../lib/store';
import { Panel, Segmented, Skeleton, showToast } from '../components/ui';
import { useBackWhile } from '../lib/popover';
import { act, Btn, ErrorNote, Note } from '../components/kit';

/** Everything is shown in rupees; dollar payments (Riot Access codes, US cards) are converted at today's rate. */
const CURRENCY: Currency = 'INR';
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
/** Riot's history is re-fetched on opening the tab when the last fetch is older than this. */
const STALE_MS = 6 * 60 * 60 * 1000;
const CURRENCIES = ['USD', 'INR', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD', 'PHP', 'IDR', 'MYR', 'THB', 'JPY', 'KRW', 'BRL', 'TRY', 'MXN'];

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: string }) {
  return (
    <Panel className="flex min-w-0 flex-col gap-1 p-5 m:p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      {/* Half a 360 dp phone is too narrow for "₹1,40,804" at 30 px (2.2 bug hunt). */}
      <div className={cx('t-num text-[30px] leading-tight m:text-[22px] m:[overflow-wrap:anywhere]', tone ?? 'text-ink')}>{value}</div>
      {sub && <div className="text-xs text-faint">{sub}</div>}
    </Panel>
  );
}

function PreviewSheet({ rows, onClose, onAdd }: { rows: VpPurchase[]; onClose: () => void; onAdd: (rows: VpPurchase[]) => void }) {
  useBackWhile(true, onClose);
  const box = useRef<HTMLDivElement>(null);
  useDialog(onClose, box);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-8" role="dialog" aria-modal="true" onClick={onClose}>
      <div ref={box} tabIndex={-1} className="sheet-in outline-none flex max-h-full w-full max-w-[640px] flex-col rounded-[24px] bg-[#101012] ring-1 ring-white/10" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="t-head text-lg text-ink">{rows.length ? `Found ${rows.length} purchase${rows.length === 1 ? '' : 's'}` : 'No purchases found'}</h2>
            <p className="text-xs text-muted">Check them before adding. Ones already in your list are skipped.</p>
          </div>
          <button className="press text-faint hover:text-ink" aria-label="Close" onClick={onClose}>
            <X size={16} weight="bold" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {rows.map((r) => (
            <div key={r.id} className={cx('grid grid-cols-[1fr_auto_auto] items-center gap-4 border-b border-line px-6 py-2.5 text-sm last:border-b-0', r.refunded && 'opacity-50')}>
              <span className="text-muted">{day(r.at)}{r.refunded ? ' · refunded' : ''}</span>
              <span className="num text-ink">{fmtNum(r.vp)} VP</span>
              <span className="num w-28 text-right text-muted">{r.amount != null && r.currency ? fmtMoney(r.amount, r.currency) : '—'}</span>
            </div>
          ))}
          {!rows.length && (
            <div className="px-6 py-6 text-sm text-muted">
              Nothing that looks like a VP purchase (a date and a VP amount). Try the other date order, or check that the text you pasted has the dates and VP in it.
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
          <Btn tone="ghost" onClick={onClose}>Cancel</Btn>
          <Btn tone="primary" disabled={!rows.length} onClick={() => onAdd(rows)}>Add {rows.length || ''}</Btn>
        </div>
      </div>
    </div>
  );
}

export function SpendingPanel({ wallet }: { wallet?: number }) {
  const [s, setS] = useState<SpendingState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dayFirst, setDayFirst] = useState(false);
  const [preview, setPreview] = useState<VpPurchase[] | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const pasteBox = useRef<HTMLDivElement>(null);
  useDialog(() => setPaste(null), pasteBox, paste != null);
  const [draft, setDraft] = useState<{ date: string; vp: string; amount: string; currency: string }>({ date: new Date().toISOString().slice(0, 10), vp: '', amount: '', currency: '' });
  const [bpEdit, setBpEdit] = useState<string | null>(null);
  const catalog = useCatalog();
  const owned = useOwned();
  const prices = usePrices();

  const now = useNow(30_000);
  const autoFetched = useRef(false);
  const load = () => void act<SpendingState>('spending:get').then((r) => (r.ok ? setS(r.data) : setErr(r.error)));
  useEffect(() => {
    load();
    return api.on('spending', load);
  }, []);
  const fetchRiot = async (quiet = false) => {
    const r = await act<SpendingState>('spending:fetchRiot');
    if (r.ok) {
      setS(r.data);
      if (!quiet) showToast('Purchase history updated from Riot', 'info');
    } else {
      load();
      if (!quiet) showToast(r.error, 'error');
    }
  };
  // Opening the tab refreshes Riot's history when it's old (once per visit; errors stay on the bar, no toast).
  useEffect(() => {
    if (!s || autoFetched.current || s.riotFetching || !s.region) return;
    autoFetched.current = true;
    if (!s.riotFetchedAt || Date.now() - s.riotFetchedAt > STALE_MS) void fetchRiot(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per visit, fetchRiot only uses setters
  }, [s]);
  const currency = CURRENCY;

  const sum = useMemo(() => (s ? summarize(s.purchases, currency, s.fx) : null), [s, currency]);
  const coll = useMemo(() => {
    if (owned.status !== 'ready') return null;
    const sets = ownedSets(owned);
    const list = catalog.skins
      .filter((k) => k.tierId && isSkinOwned(k, sets))
      .map((k) => {
        const q = prices[k.id];
        return { id: k.id, reward: !!k.source, vp: q?.kind === 'exact' || q?.kind === 'approx' ? q.vp : undefined };
      });
    return collectionVp(list);
  }, [owned, catalog.skins, prices]);
  const perVp = VP_PRICE[currency].perVp;
  const collMoney = coll ? coll.vp * perVp : 0;
  const bp = s?.battlePasses ?? 0;
  const fromPurchases = !!sum?.count;
  const av = fromPurchases ? accountValue(sum!.spent, bp, currency, 'purchases') : coll ? accountValue(collMoney + (wallet ?? 0) * perVp, 0, currency, 'collection') : null;

  const commit = async (rows: VpPurchase[]) => {
    const r = await act<{ state: SpendingState; added: number }>('spending:commit', rows);
    setPreview(null);
    setPaste(null);
    if (r.ok) {
      setS(r.data.state);
      showToast(r.data.added ? `Added ${r.data.added} purchase${r.data.added === 1 ? '' : 's'}` : 'All of them were already in your list', 'info');
    } else showToast(r.error, 'error');
  };
  const addManual = async () => {
    const r = await act<SpendingState>('spending:add', { at: new Date(draft.date + 'T12:00:00').getTime(), vp: Number(draft.vp), amount: draft.amount === '' ? undefined : Number(draft.amount), currency: draft.currency || currency });
    if (r.ok) {
      setS(r.data);
      setDraft((d) => ({ ...d, vp: '', amount: '' }));
    } else showToast(r.error, 'error');
  };

  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!s || !sum) return <Skeleton className="h-72" />;
  const maxYear = Math.max(1, ...sum.byYear.map((y) => y.spent));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[720px] text-sm text-muted">
          Your real VALORANT payments, from Riot’s own purchase history (the list behind “Get my purchase history” on Riot Support). SexyVal fetches it with your saved Riot sign-in and keeps it on this PC.
        </p>
      </div>

      <div className="grid grid-cols-3 gap-4 m:grid-cols-2">
        <Stat
          label="Spent on VP"
          value={fromPurchases ? fmtMoney(sum.spent, currency) : '—'}
          sub={fromPurchases ? <>{sum.count} payment{sum.count === 1 ? '' : 's'}{sum.converted ? ` · ${sum.converted} paid in another currency, counted in ₹ at today’s rate` : ''}{sum.pricedFromVp ? ` · ${sum.pricedFromVp} priced from VP` : ''}</> : s.riotFetching ? 'Fetching from Riot…' : 'No purchases yet'}
        />
        {fromPurchases ? (
          <Stat
            label="VP bought"
            value={fmtNum(sum.vp)}
            sub={<>{sum.vpUnknown ? `${sum.vpUnknown} older payment${sum.vpUnknown === 1 ? ' has' : 's have'} no VP on record` : 'Every payment matched to its VP'}{wallet != null ? ` · ${fmtNum(wallet)} VP unspent` : ''}</>}
          />
        ) : (
          <Stat
            label="Estimated spend from your collection"
            value={coll && coll.vp ? fmtMoney(collMoney + (wallet ?? 0) * perVp, currency) : '—'}
            sub={coll && coll.vp ? <>{fmtNum(coll.vp)} VP of skins{wallet ? ` + ${fmtNum(wallet)} VP unspent` : ''} · {VP_PRICE[currency].pack}{coll.unpriced ? ` · ${coll.unpriced} owned skins have no price` : ''}</> : owned.status === 'loading' ? 'Reading what you own…' : 'Needs the Riot Client to read what you own'}
          />
        )}
        <Stat
          label="Estimated account value"
          tone="text-win"
          value={av ? fmtMoney(av.value, currency) : '—'}
          sub={
            av ? (
              <>
                ({fmtMoney(av.base, currency)}
                {av.basis === 'purchases' && bp ? ` after ${bp} Battle Pass${bp === 1 ? '' : 'es'}` : ''}) ÷ 3 · from {av.basis === 'purchases' ? 'your purchases' : 'your collection'}
              </>
            ) : undefined
          }
        />
      </div>

      <Panel className="flex flex-wrap items-center gap-3 px-5 py-4">
        <Receipt size={18} className="text-muted" />
        <div className="flex min-w-0 flex-col">
          <span className="text-sm text-ink">Riot purchase history</span>
          <span className={cx('text-xs', s.riotError && !s.riotFetching ? 'text-loss' : 'text-faint')}>
            {s.riotFetching
              ? 'Fetching your payments from Riot…'
              : s.riotError
                ? s.riotError
                : s.riotFetchedAt
                  ? `Updated ${ago(s.riotFetchedAt, now)} · ${s.purchases.filter((p) => p.source === 'riot').length} payments`
                  : s.region
                    ? 'Not fetched yet'
                    : 'Needs the Riot Client or a sign-in'}
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {s.riotNeedsSignIn && !s.riotFetching && (
            <Btn size="sm" tone="primary" onClick={() => void act('spending:openRiot')} title="Sign in on Riot’s page; SexyVal fetches the list as soon as you’re in">
              Sign in on Riot’s page <ArrowSquareOut size={12} weight="bold" />
            </Btn>
          )}
          <Btn size="sm" tone={s.riotNeedsSignIn ? 'default' : 'primary'} disabled={s.riotFetching || !s.region} onClick={() => void fetchRiot()}>
            {s.riotFetching ? <CircleNotch size={13} className="animate-spin" /> : <ArrowsClockwise size={13} weight="bold" />} {s.riotFetchedAt ? 'Refresh' : 'Fetch from Riot'}
          </Btn>
          <Btn size="sm" tone="ghost" onClick={() => setPaste('')}>
            <ClipboardText size={14} /> Paste text
          </Btn>
        </div>
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)_clamp(280px,26vw,340px)] gap-5 m:grid-cols-1">
        <Panel>
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <span className="label">Purchases · {s.purchases.length}</span>
            {s.purchases.length > 0 && (
              <button
                className="ml-auto mr-4 text-xs text-muted hover:text-ink"
                onClick={async () => {
                  const esc = (v: unknown) => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));
                  const rows = [['Date', 'VP', 'Paid', 'Currency', `Paid (${currency})`, 'Source', 'Refunded'], ...s.purchases.map((p) => {
                    const conv = p.amount != null && p.currency ? (p.currency === currency ? p.amount : convert(p.amount, p.currency, currency, s.fx)) : p.vp * perVp;
                    return [new Date(p.at).toISOString().slice(0, 10), p.vp, p.amount ?? '', p.currency ?? '', conv != null ? conv.toFixed(2) : '', p.source, p.refunded ? 'yes' : ''];
                  })];
                  const r = await act<string | null>('spending:csv', rows.map((r) => r.map(esc).join(',')).join('\r\n'));
                  if (r.ok && r.data) showToast('Purchases exported');
                  else if (!r.ok) showToast(r.error, 'error');
                }}
              >
                Export CSV
              </button>
            )}
            {s.purchases.length > 0 && (
              <button
                className="text-xs text-faint hover:text-loss"
                onClick={async () => {
                  if (!window.confirm('Remove every purchase from this list?')) return;
                  const r = await act<SpendingState>('spending:clear');
                  if (r.ok) setS(r.data);
                }}
              >
                Clear all
              </button>
            )}
          </div>
          {s.purchases.map((p) => {
            const conv = p.amount != null && p.currency && p.currency !== currency ? convert(p.amount, p.currency, currency, s.fx) : undefined;
            return (
              <div key={p.id} className={cx('group grid grid-cols-[110px_1fr_auto_auto] items-center gap-4 border-b border-line px-5 py-2.5 text-sm last:border-b-0', p.refunded && 'opacity-45')}>
                <span className="text-muted">{day(p.at)}</span>
                <span className="num text-ink">
                  {p.vp ? (
                    <span title={p.vpFrom === 'price-list' ? 'VP from the price of this pack (Riot’s VP log doesn’t go back this far)' : p.vpFrom === 'wallet' ? 'VP from Riot’s wallet log' : undefined}>{fmtNum(p.vp)} VP</span>
                  ) : (
                    <span className="text-faint" title="Riot has the payment but no VP record this old, and the price isn’t a standard pack">VP not on record</span>
                  )}
                  {p.refunded && <span className="ml-2 text-2xs font-semibold uppercase text-loss">refunded</span>}
                  <span className="ml-2 text-2xs text-faint">{p.source === 'riot' ? methodLabel(p.method) ?? 'Riot' : p.source === 'paste' ? 'pasted' : 'manual'}</span>
                </span>
                <span className="num text-right">
                  {p.amount != null && p.currency ? (
                    conv != null ? (
                      <span title={`Paid ${fmtMoney(p.amount, p.currency)}, counted at today’s rate`}>
                        <span className="mr-1.5 text-xs text-faint">{fmtMoney(p.amount, p.currency)} =</span>
                        <span className="text-ink">{fmtMoney(conv, currency)}</span>
                      </span>
                    ) : (
                      <span className="text-ink">{fmtMoney(p.amount, p.currency)}</span>
                    )
                  ) : (
                    <span className="text-faint" title={`No price recorded: counted at ${VP_PRICE[currency].pack}`}>≈ {fmtMoney(p.vp * perVp, currency)}</span>
                  )}
                </span>
                <span className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                  <button className="rounded-full px-2 py-1 text-2xs text-muted hover:bg-white/[0.08] hover:text-ink" onClick={async () => { const r = await act<SpendingState>('spending:refunded', p.id, !p.refunded); if (r.ok) setS(r.data); }}>
                    {p.refunded ? 'Not refunded' : 'Refunded'}
                  </button>
                  <button className="rounded-full p-1.5 text-faint hover:bg-loss/[0.15] hover:text-loss" aria-label="Delete" onClick={async () => { const r = await act<SpendingState>('spending:remove', p.id); if (r.ok) setS(r.data); }}>
                    <Trash size={13} />
                  </button>
                </span>
              </div>
            );
          })}
          {!s.purchases.length && <div className="px-5 py-6 text-sm text-muted">{s.riotFetching ? 'Fetching your payments from Riot…' : s.riotFetchedAt ? 'Riot has no VALORANT payments on this account.' : 'No purchases yet. Fetch them from Riot, or add one on the right.'}</div>}
        </Panel>

        <div className="flex flex-col gap-5">
          <Panel className="flex flex-col gap-3 p-5">
            <div className="label">Add a purchase</div>
            <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} className="field" />
            <div className="flex gap-2">
              <input inputMode="numeric" value={draft.vp} onChange={(e) => setDraft({ ...draft, vp: e.target.value.replace(/[^\d]/g, '') })} placeholder="VP (e.g. 1000)" className="field min-w-0 flex-1" />
            </div>
            <div className="flex gap-2">
              <input inputMode="decimal" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value.replace(/[^\d.]/g, '') })} placeholder="Paid (optional)" className="field min-w-0 flex-1" />
              <select value={draft.currency || currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value })} className="field w-24">
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <p className="text-2xs text-faint">A US VP card on an Indian account? Pick USD: it’s converted at today’s rate.</p>
            <Btn tone="primary" disabled={!draft.vp || !draft.date} onClick={() => void addManual()}>
              <Plus size={14} weight="bold" /> Add
            </Btn>
          </Panel>

          <Panel className="flex flex-col gap-2 p-5">
            <div className="label">Battle Passes</div>
            <div className="flex items-center gap-2 text-sm text-muted">
              {bpEdit == null ? (
                <>
                  <span className="t-num text-xl text-ink">{s.battlePasses ?? '—'}</span>
                  <span>× 1,000 VP, left out of the account value</span>
                  <button className="ml-auto text-xs text-muted hover:text-ink" onClick={() => setBpEdit(String(s.battlePasses ?? 0))}>Edit</button>
                </>
              ) : (
                <form
                  className="flex w-full items-center gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const r = await act<SpendingState>('spending:battlePasses', bpEdit === '' ? null : Number(bpEdit));
                    if (r.ok) setS(r.data);
                    setBpEdit(null);
                  }}
                >
                  <input autoFocus inputMode="numeric" value={bpEdit} onChange={(e) => setBpEdit(e.target.value.replace(/[^\d]/g, ''))} className="field w-20" />
                  <Btn size="sm" type="submit">Save</Btn>
                  {s.battlePassOverride != null && (
                    <Btn size="sm" tone="ghost" onClick={async () => { const r = await act<SpendingState>('spending:battlePasses', null); if (r.ok) setS(r.data); setBpEdit(null); }}>
                      Use detected
                    </Btn>
                  )}
                </form>
              )}
            </div>
            <p className="text-2xs text-faint">
              {s.battlePassError ? `Couldn’t read them: ${s.battlePassError}.` : s.battlePassOverride != null ? `Set by you (detected: ${s.battlePassesDetected ?? '—'}).` : 'Detected from the premium passes on your account.'}
            </p>
          </Panel>

          {sum.byYear.length > 0 && (
            <Panel className="flex flex-col gap-2.5 p-5">
              <div className="label">By year</div>
              {sum.byYear.map((y) => (
                <div key={y.year} className="grid grid-cols-[44px_1fr_auto] items-center gap-3 text-sm">
                  <span className="num text-muted">{y.year}</span>
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                    <div className="h-full rounded-full bg-white" style={{ width: `${(y.spent / maxYear) * 100}%` }} />
                  </div>
                  <span className="num text-ink">{fmtMoney(y.spent, currency)}</span>
                </div>
              ))}
            </Panel>
          )}
        </div>
      </div>

      <Note>
        <span className="inline-flex items-start gap-2">
          <Info size={15} className="mt-0.5 shrink-0" />
          <span>
            Other currencies are converted with ECB reference rates{s.fx.fallback ? ' (built-in rates: live ones couldn’t load)' : ` from ${s.fx.date}`}. Amounts are exactly what Riot charged. VP comes from Riot’s wallet log; payments older than that log take the VP of the standard pack at that price. Account value is a rule of thumb: what went into the account, minus Battle Passes, divided by 3.
          </span>
        </span>
      </Note>

      {paste != null && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-8" role="dialog" aria-modal="true" onClick={() => setPaste(null)}>
          <div ref={pasteBox} tabIndex={-1} className="sheet-in outline-none flex w-full max-w-[640px] flex-col gap-3 rounded-[24px] bg-[#101012] p-6 ring-1 ring-white/10" onClick={(e) => e.stopPropagation()}>
            <h2 className="t-head text-lg text-ink">Paste your purchase history</h2>
            <p className="text-sm text-muted">For purchases Riot’s list doesn’t have (another account, a receipt email): copy them and paste here. Each purchase needs a date and a VP amount; the price and currency are read when they’re there.</p>
            <label className="flex items-center gap-2 text-xs text-muted" title="How dates like 03/04/2025 are read">
              Dates
              <Segmented<'md' | 'dm'> size="sm" value={dayFirst ? 'dm' : 'md'} onChange={(v) => setDayFirst(v === 'dm')} options={[['md', 'M/D/Y'], ['dm', 'D/M/Y']]} />
            </label>
            <textarea autoFocus rows={10} value={paste} onChange={(e) => setPaste(e.target.value)} className="field-area font-mono text-xs" placeholder={'Nov 14, 2026   1,000 VP   $9.99\n2026-10-02   5,350 VP   ₹3,999'} />
            <div className="flex justify-end gap-2">
              <Btn tone="ghost" onClick={() => setPaste(null)}>Cancel</Btn>
              <Btn
                tone="primary"
                disabled={!paste.trim()}
                onClick={async () => {
                  const r = await act<VpPurchase[]>('spending:preview', paste, dayFirst);
                  if (r.ok) {
                    setPaste(null);
                    setPreview(r.data);
                  }
                  else showToast(r.error, 'error');
                }}
              >
                Read purchases
              </Btn>
            </div>
          </div>
        </div>
      )}
      {preview && <PreviewSheet rows={preview} onClose={() => setPreview(null)} onAdd={(rows) => void commit(rows)} />}
    </div>
  );
}
