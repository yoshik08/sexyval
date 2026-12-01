import { onPhone } from '../lib/platform';
import { useEffect, useRef, useState } from 'react';
import type { NetworkStatus, PerfStatus } from '../../../shared/features';
import type { Settings } from '../../../shared/types';
import type { ValWebStatus } from '../../../shared/valWeb';
import { parseProxy, cacheLabel } from '../../../shared/netRoute';
import { LITE_EFFECTS } from '../../../shared/perf';
import { ago, cx } from '../lib/format';
import { api } from '../lib/api';
import { saveSettings, useSettings } from '../lib/store';
import { Panel, Segmented, Skeleton, showToast, Toggle } from '../components/ui';
import { act, Btn, ErrorNote, Note } from '../components/kit';
import { CheckCircle, DeviceMobile } from '../lib/icons';

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0">
        <div className="text-sm text-ink">{label}</div>
        {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

// ---------------- Network (Smart Store Sync) ----------------
export function NetworkTab() {
  const s = useSettings();
  const [st, setSt] = useState<NetworkStatus | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => void act<NetworkStatus>('network:status').then((r) => r.ok && setSt(r.data));
  useEffect(load, []);
  useEffect(() => setUrl(s?.proxyUrl ?? ''), [s?.proxyUrl]);
  if (!s) return <Skeleton className="h-72" />;
  const parsed = url.trim() ? parseProxy(url) : null;
  const saveUrl = () => (parsed?.ok || !url.trim() ? saveSettings({ proxyUrl: url.trim() }) : showToast(parsed && !parsed.ok ? parsed.error : 'Invalid', 'error'));
  const warpProxy = st?.warp.mode?.toLowerCase() === 'proxy';
  // A phone has no WARP client and no local proxy route yet (docs/android-port.md B6, P5): only the web store.
  if (onPhone)
    return (
      <div className="flex flex-col gap-6">
        <ValWebPanel />
      </div>
    );
  return (
    <div className="flex flex-col gap-6">
      <Panel className="divide-y divide-white/[0.06] px-6">
        <Row label="Store connection" hint={s.netMode !== 'direct' && !s.proxyUrl.trim() ? 'No proxy entered below, so store requests go direct.' : 'Applies to store and wallet requests only. Sign-in and live game data always go direct.'}>
          <Segmented
            size="sm"
            value={s.netMode}
            options={[
              ['direct', 'Direct'],
              ['fallback', 'Direct, then proxy'],
              ['proxy', 'Proxy only'],
            ]}
            onChange={(v: Settings['netMode']) => void saveSettings({ netMode: v })}
          />
        </Row>
        <div className="py-4">
          <div className="text-sm text-ink">Proxy on this PC</div>
          <div className="mt-0.5 text-xs text-muted">socks5:// or http:// on 127.0.0.1 only. A proxy elsewhere would sit between you and Riot, so it is refused.</div>
          <div className="mt-3 flex gap-2">
            <input value={url} onChange={(e) => setUrl(e.target.value)} onBlur={saveUrl} placeholder="socks5://127.0.0.1:40000" className="field w-80 font-mono text-xs" spellCheck={false} />
            <Btn
              size="sm"
              disabled={busy || !parsed?.ok}
              onClick={async () => {
                setBusy(true);
                const r = await act<{ ok: boolean; ms?: number; error?: string }>('network:test', url.trim());
                setBusy(false);
                if (r.ok && r.data.ok) showToast(`Proxy works (${r.data.ms} ms)`);
                else showToast(r.ok ? (r.data.error ?? 'Proxy failed') : r.error, 'error');
                load();
              }}
            >
              Test
            </Btn>
            {st?.warp.installed && (
              <Btn size="sm" tone="ghost" onClick={() => setUrl(`socks5://127.0.0.1:${st.warp.proxyPort ?? 40000}`)}>
                Use WARP’s proxy
              </Btn>
            )}
          </div>
          {parsed && !parsed.ok && <p className="mt-2 text-xs text-warn">{parsed.error}</p>}
          {st?.warp.installed && (
            <p className="mt-3 text-xs text-muted">
              Cloudflare WARP is in <span className="text-ink">{st.warp.mode ?? 'unknown'}</span> mode.{' '}
              {warpProxy
                ? 'Its SOCKS5 proxy is available to SexyVal.'
                : 'WARP only offers a proxy in proxy mode (run “warp-cli mode proxy” yourself; that replaces the PC-wide tunnel until you switch back with “warp-cli mode warp”). SexyVal never changes WARP’s mode.'}
            </p>
          )}
        </div>
      </Panel>

      <section>
        <div className="mb-3 flex items-center justify-between px-1">
          <h2 className="t-head text-md text-ink">Sync status</h2>
          <Btn
            size="sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await act('network:syncNow');
              setBusy(false);
              load();
            }}
          >
            Sync now
          </Btn>
        </div>
        {!st ? (
          <Skeleton className="h-28" />
        ) : (
          <Panel className="divide-y divide-white/[0.06]">
            {st.active && (
              <div className="flex items-center gap-4 px-6 py-3">
                <span className={cx('h-2 w-2 rounded-full', st.active.status === 'error' ? 'bg-warn' : 'bg-win')} />
                <div className="min-w-0 flex-1 text-sm text-ink">{st.active.label} <span className="text-faint">· active</span></div>
                <div className="text-xs text-muted">{st.active.status === 'error' ? `Failed${st.active.cached ? `, showing the store ${cacheLabel(st.active.fetchedAt, Date.now()).toLowerCase()}` : ''}` : cacheLabel(st.active.fetchedAt, Date.now())}</div>
              </div>
            )}
            {st.others.map((o) => (
              <div key={o.puuid} className="flex items-center gap-4 px-6 py-3">
                <span className={cx('h-2 w-2 rounded-full', o.ok ? 'bg-win' : 'bg-warn')} />
                <div className="min-w-0 flex-1 truncate text-sm text-ink">{o.label}</div>
                <div className="truncate text-xs text-muted" title={o.error}>
                  {o.ok ? `Synced ${ago(o.lastOkAt!)}${o.route === 'proxy' ? ' via proxy' : ''}` : `${o.error ?? 'Failed'}${o.lastOkAt ? ` · last good ${ago(o.lastOkAt)}` : ''}`}
                </div>
              </div>
            ))}
            {!st.active && !st.others.length && <div className="px-6 py-4 text-sm text-muted">No account signed in yet.</div>}
            <div className="px-6 py-3 text-xs text-faint">
              {st.route.lastRoute ? `Last store request went ${st.route.lastRoute === 'proxy' ? 'through the proxy' : 'direct'}${st.route.lastOkAt ? ` ${ago(st.route.lastOkAt)}` : ''}.` : 'No store request yet this run.'}
              {st.route.lastError && ` Last error: ${st.route.lastError}`}
            </div>
          </Panel>
        )}
      </section>
      <Note>A failed sync never signs an account out or clears its store: the last good store stays on screen with the time it was fetched, and the next rotation tries again. Use a proxy only where your network’s rules allow it.</Note>

      <ValWebPanel />
    </div>
  );
}

const CONSENT = [
  'SexyVal sends your Riot sign-in cookies (the ones that keep you signed in, never your password) to a server I run on Cloudflare.',
  'The server keeps them encrypted and uses them only to fetch your own store at the daily reset, on days this app is closed.',
  'Your store (skins, prices, wallet) is kept for up to 48 hours so the page can show it. Nothing about other players, no matches, no purchases.',
  'It keeps working while you open SexyVal about once a month. Turning this off deletes the cookies and your store from the server right away.',
  'It uses Riot’s unofficial game-client store endpoint, not an official Riot API.',
];

// ---------------- yoshik.xyz/val (web store sync) ----------------
// One switch owns the feature: off = nothing is sent anywhere; on = consent, then Add device (a PIN you
// pick here, typed on the phone with your Riot ID).
function ValWebPanel() {
  const [st, setSt] = useState<ValWebStatus | null>(null);
  const [consenting, setConsenting] = useState(false);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    void act<ValWebStatus>('val:status').then((r) => {
      if (!r.ok) return;
      setSt(r.data);
      if (r.data?.device) setAdding(true); // a window was already open (e.g. Settings re-opened)
    });
    return api.on<ValWebStatus>('val', setSt);
  }, []);

  const run = async (method: string, ...args: unknown[]) => {
    setBusy(true);
    const r = await act<ValWebStatus>(method, ...args);
    setBusy(false);
    if (r.ok) setSt(r.data);
    else showToast(r.error, 'error');
    return r.ok;
  };
  const linked = !!st?.linked;
  const on = linked || consenting;
  const flip = async (v: boolean) => {
    if (v) return setConsenting(true);
    setConsenting(false);
    setAgree(false);
    if (linked && window.confirm('Turn off the web store? Your Riot cookies and saved store are deleted from the server right away.')) {
      setAdding(false);
      await run('val:disconnect');
    }
  };
  const connect = async () => {
    if (await run('val:connect', true)) {
      setConsenting(false);
      setAgree(false);
      setAdding(true); // straight to picking the phone's PIN
    }
  };
  const closeAdd = async () => {
    setAdding(false);
    if (st?.device) await run('val:cancelDevice');
  };

  const hint = !on
    ? 'Off. Nothing is sent anywhere.'
    : !linked
      ? 'Read this first, then add your phone.'
      : st?.lastError
        ? 'On, but not updating: see below.'
        : st?.lastKeyAt
          ? `On · updated ${ago(st.lastKeyAt)}${st.keyValidUntil ? ` · works until ${st.keyValidUntil}` : ''}`
          : 'On · sending your sign-in…';

  return (
    <section>
      <h2 className="t-head mb-3 px-1 text-md text-ink">Web store</h2>
      <Panel className="divide-y divide-white/[0.06] px-6">
        <Toggle checked={on} onChange={(v) => void flip(v)} label="Show my store at yoshik.xyz/val" hint={hint} />

        {consenting && !linked && (
          <div className="py-5">
            <ul className="flex flex-col gap-2.5">
              {CONSENT.map((line, i) => (
                <li key={i} className="flex gap-3 text-sm text-muted">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-faint" />
                  <span className="text-pretty">{line}</span>
                </li>
              ))}
            </ul>
            <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm text-ink">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-white" />
              <span className="text-pretty">I understand my Riot sign-in cookies are stored on the server, encrypted, for up to about 30 days.</span>
            </label>
            <div className="mt-5">
              <Btn tone="primary" disabled={!agree || busy} onClick={() => void connect()}>
                {busy ? 'Turning on…' : 'Turn on'}
              </Btn>
            </div>
          </div>
        )}

        {linked && adding && <AddDevice st={st!} busy={busy} onStart={(pin) => void run('val:addDevice', pin)} onClose={() => void closeAdd()} onRetry={() => void run('val:cancelDevice')} />}

        {linked && (
          <div className="flex items-center justify-between gap-6 py-3.5">
            <div className="min-w-0">
              <div className="truncate text-base text-ink">{st!.label ?? 'Linked account'}</div>
              <div className="mt-0.5 text-sm text-muted">{st!.lastSnapshotAt ? `Store sent ${ago(st!.lastSnapshotAt)}` : 'Store not sent yet'}</div>
              {st!.serverRefresh && <div className="mt-0.5 text-sm text-faint">{serverRefreshLine(st!.serverRefresh)}</div>}
            </div>
            <div className="flex shrink-0 gap-2">
              {!adding && (
                <Btn size="sm" tone="ghost" disabled={busy} onClick={() => setAdding(true)}>
                  Add device
                </Btn>
              )}
              <Btn size="sm" disabled={busy} onClick={() => void run('val:syncNow')}>
                Sync now
              </Btn>
            </div>
          </div>
        )}
        {linked && !adding && (
          <div className="flex items-center justify-between gap-6 py-3.5">
            <div className="min-w-0">
              <div className="text-base text-ink">Phones and widgets</div>
              <div className="mt-0.5 text-sm text-muted text-pretty">
                {st!.phonesClearedAt ? `All signed out ${ago(st!.phonesClearedAt)}. Add device signs one in again.` : 'Lost a phone, or lent one? Sign every phone, Android widget and iPhone widget out at once.'}
              </div>
            </div>
            <Btn
              size="sm"
              tone="danger"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm('Sign out all phones? Every phone signed in at yoshik.xyz/val, the Android widget and every iPhone widget key stop working right away. This PC stays linked; add phones again with Add device.')) return;
                if (await run('val:clearDevices')) showToast('All phones and widgets are signed out.');
              }}
            >
              Sign out all phones
            </Btn>
          </div>
        )}
        {linked && st!.lastError && (
          <div className="py-4">
            <ErrorNote>{st!.lastError}</ErrorNote>
          </div>
        )}
      </Panel>
    </section>
  );
}

/** The server's own daily refresh (05:30 IST), in words: is the web store updating while this PC is off? */
function serverRefreshLine(r: NonNullable<ValWebStatus['serverRefresh']>): string {
  const when = ago(r.at);
  if (r.outcome === 'ok' || r.outcome === 'not-rotated') return `Server refresh worked ${when}`;
  if (r.outcome === 'session') return `Server refresh ${when}: Riot didn’t take its copy of the sign-in. Opening SexyVal sends a fresh one.`;
  return `Server refresh ${when} couldn’t reach Riot’s store; it tries again at the next reset.`;
}

/**
 * Add device: pick any 4-digit PIN here, then type it on the phone at yoshik.xyz/val together with your
 * Riot ID. Works for 10 minutes, for one phone; 5 wrong PINs cancel it.
 */
function AddDevice({ st, busy, onStart, onClose, onRetry }: { st: ValWebStatus; busy: boolean; onStart: (pin: string) => void; onClose: () => void; onRetry: () => void }) {
  const [pin, setPin] = useState('');
  const [now, setNow] = useState(Date.now());
  const dev = st.device;
  const waiting = !!dev && !dev.claimedAt && !dev.ended && dev.expiresAt > now;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  const left = dev ? Math.max(0, Math.ceil((dev.expiresAt - now) / 1000)) : 0;
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const page = st.url.replace(/^https?:\/\//, '');

  if (dev?.claimedAt) {
    return (
      <div className="flex items-center gap-4 py-5">
        <CheckCircle size={28} weight="fill" className="shrink-0 text-win" />
        <div className="min-w-0 flex-1">
          <div className="text-base text-ink">Phone added</div>
          <div className="mt-0.5 text-sm text-muted">It shows your store at {page} from now on.</div>
        </div>
        <Btn size="sm" onClick={onClose}>
          Done
        </Btn>
      </div>
    );
  }

  if (waiting) {
    return (
      <div className="py-5">
        <div className="flex items-start gap-4">
          <DeviceMobile size={28} className="mt-0.5 shrink-0 text-muted" />
          <div className="min-w-0 flex-1">
            <div className="text-base text-ink">On your phone, open {page} and enter:</div>
            <div className="mt-4 grid grid-cols-[auto_1fr] items-baseline gap-x-6 gap-y-2.5">
              <span className="text-sm text-muted">Riot ID</span>
              <span className="truncate text-[17px] font-medium text-ink">{dev.riotId}</span>
              <span className="text-sm text-muted">PIN</span>
              <span className="t-num text-[26px] tracking-[0.18em] text-ink">{dev.pin}</span>
            </div>
            <div className="mt-4 flex items-center gap-2 text-sm text-muted">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/40" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-white/70" />
              </span>
              Waiting for your phone · <span className="num">{clock}</span> left
            </div>
          </div>
          <Btn size="sm" tone="ghost" onClick={onClose}>
            Cancel
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="py-5">
      <div className="text-base text-ink">Add a device</div>
      <p className="mt-1 text-sm text-muted text-pretty">
        Pick any 4-digit PIN. On your phone, open {page} and type it with your Riot ID{st.label ? ` (${st.label})` : ''}. It works for 10 minutes, once.
      </p>
      {dev?.ended && <p className="mt-2 text-sm text-warn">{dev.ended} Pick a PIN to try again.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <PinBoxes value={pin} onChange={setPin} onDone={(p) => !busy && onStart(p)} />
        <div className="flex gap-2">
          <Btn tone="primary" disabled={pin.length !== 4 || busy} onClick={() => onStart(pin)}>
            {busy ? 'Starting…' : 'Start'}
          </Btn>
          <Btn tone="ghost" onClick={dev?.ended ? onRetry : onClose}>
            {dev?.ended ? 'Clear' : 'Cancel'}
          </Btn>
        </div>
      </div>
    </div>
  );
}

/** Four digit boxes: type, paste or backspace across them; Enter or the 4th digit submits. */
function PinBoxes({ value, onChange, onDone }: { value: string; onChange: (v: string) => void; onDone: (v: string) => void }) {
  const refs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];
  useEffect(() => refs[0].current?.focus(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (v: string, focus: number) => {
    const next = v.replace(/\D/g, '').slice(0, 4);
    onChange(next);
    refs[Math.min(3, focus)].current?.focus();
    if (next.length === 4) onDone(next);
  };
  return (
    <div className="flex gap-2" role="group" aria-label="4-digit PIN">
      {refs.map((r, i) => (
        <input
          key={i}
          ref={r}
          value={value[i] ?? ''}
          inputMode="numeric"
          autoComplete="off"
          maxLength={1}
          aria-label={`PIN digit ${i + 1}`}
          onChange={(e) => {
            const d = e.target.value.replace(/\D/g, '');
            if (!d) return;
            set((value.slice(0, i) + d).slice(0, 4), i + d.length);
          }}
          onPaste={(e) => {
            e.preventDefault();
            set(e.clipboardData.getData('text'), 4);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace') {
              e.preventDefault();
              const cut = value[i] ? i : Math.max(0, i - 1);
              set(value.slice(0, cut), cut);
            } else if (e.key === 'ArrowLeft') refs[Math.max(0, i - 1)].current?.focus();
            else if (e.key === 'ArrowRight') refs[Math.min(3, i + 1)].current?.focus();
            else if (e.key === 'Enter' && value.length === 4) onDone(value);
          }}
          onFocus={(e) => e.target.select()}
          className="t-num h-14 w-12 rounded-2xl bg-white/[0.06] text-center text-[26px] text-ink caret-transparent outline-none transition-colors duration-150 hover:bg-white/[0.09] focus:bg-white/[0.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/80"
        />
      ))}
    </div>
  );
}

// ---------------- Performance (lightweight mode) ----------------
export function PerformanceTab() {
  const s = useSettings();
  const [st, setSt] = useState<PerfStatus | null>(null);
  const load = (sample = false) => void act<PerfStatus>('perf:status', sample).then((r) => r.ok && setSt(r.data));
  useEffect(() => {
    load(true);
    const h = setInterval(() => load(true), 5000);
    return () => clearInterval(h);
  }, []);
  if (!s) return <Skeleton className="h-72" />;
  return (
    <div className="flex flex-col gap-6">
      <Panel className="divide-y divide-white/[0.06] px-6">
        <Row label="Lightweight mode" hint="Keeps SexyVal out of the game’s way. Live, overlay, account switching and your store never wait.">
          <Segmented
            size="sm"
            value={s.perfMode}
            options={[
              ['auto', 'While Valorant runs'],
              ['always', 'Always'],
              ['normal', 'Off'],
            ]}
            onChange={(v: Settings['perfMode']) => void saveSettings({ perfMode: v })}
          />
        </Row>
        {st && (
          <div className="grid grid-cols-4 gap-6 py-4 text-sm m:grid-cols-2">
            {[
              ['Now', st.active ? 'Lightweight' : 'Normal'],
              ['Valorant', st.valorantRunning ? 'Running' : 'Not running'],
              ['SexyVal CPU', st.metrics ? `${st.metrics.cpuPercent}%` : '—'],
              ['SexyVal memory', st.metrics ? `${st.metrics.memoryMB} MB` : '—'],
            ].map(([k, v]) => (
              <div key={k}>
                <div className="text-2xs text-faint">{k}</div>
                <div className="t-num text-lg text-ink">{v}</div>
              </div>
            ))}
          </div>
        )}
        {st?.deferred.length ? <div className="py-3 text-xs text-muted">Waiting for Valorant to close: {st.deferred.join(', ')}</div> : null}
      </Panel>
      <section>
        <h2 className="t-head mb-3 px-1 text-md text-ink">What lightweight mode changes</h2>
        <Panel className="px-6 py-4">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            {LITE_EFFECTS.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Panel>
      </section>
      {st?.metrics && <p className="text-xs text-faint">CPU and memory cover all {st.metrics.processes} SexyVal processes (Electron’s own figures, refreshed every 5 s).</p>}
      {!st && <ErrorNote>Loading…</ErrorNote>}
    </div>
  );
}
