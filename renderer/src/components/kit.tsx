import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { onPhone } from '../lib/platform';
import { ruleFor } from '../../../shared/savedViews';
import { api } from '../lib/api';
import { cx } from '../lib/format';
import { WarningCircle } from '../lib/icons';
import { haptic } from '../lib/haptics';
import { plainError } from '../../../shared/plainError';
import { Segmented } from './ui';

export function Btn({
  children,
  onClick,
  disabled,
  tone = 'default',
  title,
  className,
  type = 'button',
  size = 'md',
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'default' | 'primary' | 'danger' | 'ghost';
  title?: string;
  className?: string;
  type?: 'button' | 'submit';
  size?: 'sm' | 'md';
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cx(
        // tap: a 48 px hit area on the phone (styles.css), the 32–36 px pill stays as drawn.
        'press tap inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium disabled:cursor-not-allowed disabled:opacity-40',
        size === 'sm' ? 'h-8 px-3.5 text-sm' : 'h-9 px-4 text-sm',
        tone === 'primary' && 'bg-white text-black hover:bg-white/90',
        tone === 'danger' && 'bg-loss/[0.14] text-loss hover:bg-loss/[0.22]',
        tone === 'default' && 'bg-white/[0.1] text-ink hover:bg-white/[0.16]',
        tone === 'ghost' && 'text-muted hover:bg-white/[0.06] hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function TabBar<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (t: T) => void }) {
  return <Segmented value={value} options={tabs} onChange={onChange} />;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-loss/[0.1] px-4 py-3 text-sm text-ink/90">
      <WarningCircle size={18} weight="fill" className="mt-px shrink-0 text-loss" />
      {/* Screens pass the service's message straight through; Loadout and Explore showed "UnknownHostException" on the
          Nord 4 offline. A plain string goes through plainError like toasts do (plain copy passes unchanged). */}
      <div>{typeof children === 'string' ? plainError(children.replace(/^Error invoking remote method 'rpc': (Error: )?/, '')) : children}</div>
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl bg-white/[0.05] px-4 py-3 text-sm text-muted">{children}</div>;
}

/** Small amber "Beta" pill for features that don't work reliably yet. */
export function BetaTag({ className }: { className?: string }) {
  return <span className={cx('rounded-full bg-warn/[0.16] px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-warn', className)}>Beta</span>;
}

export function Untested({ what }: { what?: string }) {
  return (
    <span className="rounded-full bg-warn/[0.12] px-2.5 py-1 text-2xs font-semibold text-warn" title={what ?? 'Built from the unofficial docs; not verified against the live game'}>
      Unverified
    </span>
  );
}

/** Page title. `label` is accepted for older call sites but intentionally not rendered: the heading carries itself. */
export function PageHeader({ title, right }: { label?: string; title: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-6 flex items-end justify-between gap-6 m:mb-5 m:flex-col m:items-stretch m:gap-3">
      <h1 className="t-title text-page text-ink">{title}</h1>
      {/* Phone: the controls sit under the title at their natural width. */}
      {right != null && <div className="m:flex m:w-full m:flex-wrap m:items-center m:gap-2">{right}</div>}
    </div>
  );
}

export function Bar({ value, max, tone = 'bg-white' }: { value: number; max: number; tone?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.1]">
      <div className={cx('h-full rounded-full transition-[width] duration-[420ms] ease-out', tone)} style={{ width: `${pct}%` }} />
    </div>
  );
}

// Last answer per method + args, so a screen you come back to paints its data at once and refreshes
// behind it (stale-while-revalidate). One account at a time: App clears it on an account switch.
const rpcCache = new Map<string, unknown>();
let generation = 0;
export function clearRpcCache(): void {
  generation++;
  rpcCache.clear();
}

function remember(key: string, value: unknown) {
  rpcCache.delete(key);
  if (!key.startsWith('party:') && !key.startsWith('hub:friends')) rpcCache.set(key, value);
  if (rpcCache.size > 64) rpcCache.delete(rpcCache.keys().next().value!);
}

export function savedAt(data: unknown): number | undefined {
  return (data as { savedAt?: number } | null)?.savedAt;
}

export function SavedNote({ data }: { data: unknown }) {
  const at = savedAt(data);
  return at ? <p className="my-2 text-xs text-warn">Saved {new Date(at).toLocaleString()}</p> : null;
}

export function peek<T>(method: string, ...args: unknown[]): Promise<T | null> {
  if (!onPhone || !ruleFor(method)) return Promise.resolve(null);
  return api.rpc<T | null>('cache:peek', method, ...args).catch(() => null);
}

/** rpc call with loading/error state; `reload` re-runs it. Shows the cached answer while it loads. */
export function useRpc<T>(method: string, args: unknown[] = [], enabled = true) {
  const epoch = generation;
  const request = useRef(0);
  const key = JSON.stringify(args);
  const cacheKey = `${method}\u0000${key}`;
  const [data, setDataState] = useState<T | null>(() => (rpcCache.get(cacheKey) as T | undefined) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // New args (a leaderboard page, a season): show that answer's cache, or nothing, never the old one.
  const shownKey = useRef(cacheKey);
  if (shownKey.current !== cacheKey) {
    request.current++;
    shownKey.current = cacheKey;
    setLoading(false);
    setError(null);
    setDataState((rpcCache.get(cacheKey) as T | undefined) ?? null);
  }
  const setData = useCallback(
    (v: T | null | ((p: T | null) => T | null)) =>
      setDataState((prev) => {
        if (epoch !== generation || shownKey.current !== cacheKey) return prev;
        const next = typeof v === 'function' ? (v as (p: T | null) => T | null)(prev) : v;
        if (next != null) remember(cacheKey, next);
        return next;
      }),
    [cacheKey, epoch],
  );
  const read = useCallback(async (manual: boolean) => {
    const id = ++request.current;
    const current = () => epoch === generation && request.current === id && shownKey.current === cacheKey;
    if (!current()) return;
    const params = JSON.parse(key);
    const saved = onPhone && ruleFor(method);
    if (saved) {
      const hit = await peek<T>(method, ...params);
      if (!current()) return;
      if (hit && (!rpcCache.has(cacheKey) || !enabled)) {
        remember(cacheKey, hit);
        setDataState(hit);
      }
      if (!enabled && !manual) {
        setLoading(false);
        if (!hit && method === 'hub:friends') setDataState(null);
        return;
      }
    }
    setLoading(true);
    setError(null);
    try {
      const v = await (saved && manual ? api.rpc<T>('cache:refresh', method, ...params) : api.rpc<T>(method, ...params));
      if (!current()) return;
      if ((v as { refreshFailed?: boolean })?.refreshFailed) setError('Could not refresh. Showing saved data.');
      // Services that answer `{ status: 'error' }` instead of throwing (Loadout offline on the Nord 4) used to replace
      // the good answer on screen with an empty one. Keep the last good answer and show the error beside it.
      const failed = (x: unknown) => !!x && typeof x === 'object' && (x as { status?: unknown }).status === 'error';
      const prev = rpcCache.get(cacheKey);
      if (failed(v) && prev != null && !failed(prev)) {
        setError(plainError(String((v as { error?: unknown }).error ?? '')));
        return;
      }
      if (v != null) remember(cacheKey, v);
      setDataState(v);
    } catch (e) {
      if (current()) setError(plainError(String((e as Error).message ?? e).replace(/^Error invoking remote method 'rpc': (Error: )?/, '')));
    } finally {
      if (current()) setLoading(false);
    }
  }, [method, key, cacheKey, epoch, enabled]);
  const reload = useCallback(() => read(true), [read]);
  useEffect(() => {
    if (enabled || (onPhone && ruleFor(method))) void read(false);
    const resume = () => {
      if (enabled && navigator.onLine && document.visibilityState === 'visible') void read(false);
    };
    if (onPhone && ruleFor(method)) {
      window.addEventListener('online', resume);
      document.addEventListener('visibilitychange', resume);
    }
    const off = onPhone && enabled && ruleFor(method) ? api.on('cache:expired', resume) : undefined;
    const cancel = () => { request.current++; };
    return () => {
      cancel();
      off?.();
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [read, method, enabled]);
  return { data, setData, error, loading, reload };
}

/** Runs an rpc action, surfacing errors to the caller. */
const HAPTIC_WRITES = new Set(['loadout:apply', 'loadout:savePreset', 'loadout:deletePreset', 'party:action', 'progress:activate', 'hub:friendRequest', 'hub:cancelRequest']);

export async function act<T>(method: string, ...args: unknown[]): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  // Writes run only on a button press (rule 5); on the phone they confirm or reject by touch. Reads stay silent.
  const write = HAPTIC_WRITES.has(method);
  try {
    const data = await api.rpc<T>(method, ...args);
    if (write) haptic('confirm');
    return { ok: true, data };
  } catch (e) {
    if (write) haptic('reject');
    return { ok: false, error: plainError(String((e as Error).message ?? e).replace(/^Error invoking remote method 'rpc': (Error: )?/, '')) };
  }
}
