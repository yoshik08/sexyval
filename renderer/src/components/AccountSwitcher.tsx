import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccountInfo, AccountsOverview } from '../../../shared/features';
import { api } from '../lib/api';
import { cx } from '../lib/format';
import { ArrowsClockwise, Check, UserPlus } from '../lib/icons';
import { showToast } from './ui';

const riotId = (name?: string, tag?: string) => (name ? `${name}${tag ? `#${tag}` : ''}` : undefined);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method 'rpc': (Error: )?/, '');

/** Overview of the Riot Client account and saved sign-ins; refetched when accounts or the shown account change. */
export function useAccounts(shownPuuid?: string): [AccountsOverview | null, (o: AccountsOverview) => void] {
  const [o, setO] = useState<AccountsOverview | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void api.rpc<AccountsOverview>('accounts:overview').then((v) => alive && setO(v)).catch(() => undefined);
    load();
    // The Riot Client account's name resolves a moment after it's first seen; ask once more.
    const t = setTimeout(load, 2500);
    const off = api.on<AccountInfo[]>('accounts', load);
    return () => {
      alive = false;
      clearTimeout(t);
      off();
    };
  }, [shownPuuid]);
  return [o, setO];
}

/** Force refresh: re-reads who the Riot Client is signed in as and reloads the store and collection. */
export async function recheckAccount(): Promise<AccountsOverview | null> {
  try {
    const o = await api.rpc<AccountsOverview>('accounts:recheck');
    if (!o.shownPuuid) showToast('No Riot account found. Start the Riot Client or add an account.', 'warn');
    else if (o.changed) showToast('Account changed: reloading your store, collection and profile', 'info');
    else showToast('Same account. Store and collection reloaded.', 'ok');
    return o;
  } catch (e) {
    showToast(`Couldn't check: ${errText(e)}`, 'error');
    return null;
  }
}

/** Popover above the sidebar status pill: pick the Riot Client's account or a saved sign-in, add one, re-check. */
export function AccountSwitcher({ onClose, onSettings, shownPuuid }: { onClose: () => void; onSettings: () => void; shownPuuid?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [o, setO] = useAccounts(shownPuuid);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('[data-account-pill]') && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [onClose]);

  const run = useCallback(
    async (id: string, fn: () => Promise<AccountsOverview | null | void>) => {
      setBusy(id);
      try {
        const next = await fn();
        if (next) setO(next);
      } catch (e) {
        showToast(errText(e), 'error');
      } finally {
        setBusy(null);
      }
    },
    [setO],
  );

  const use = (target: string, label: string) =>
    run(target, async () => {
      const next = await api.rpc<AccountsOverview>('accounts:use', target);
      showToast(next.shownPuuid ? `Showing ${label}` : `${label} isn't available right now`, next.shownPuuid ? 'ok' : 'warn');
      return next;
    });

  const clientName = o?.client ? (riotId(o.client.name, o.client.tag) ?? 'Riot Client account') : null;
  const followOn = o?.mode === 'follow';
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Riot accounts"
      className="pop-in material-thick absolute bottom-[calc(100%+8px)] left-0 z-[70] w-[340px] rounded-2xl p-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9)] ring-1 ring-white/10"
      style={{ ['--origin' as string]: '20% 100%' }}
    >
      <div className="flex items-center gap-2 px-3 pb-2 pt-1.5">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-ink">Riot accounts</div>
          <div className="text-xs text-muted">Which account SexyVal shows</div>
        </div>
        <button
          type="button"
          data-account-recheck
          disabled={!!busy}
          onClick={() => void run('recheck', recheckAccount)}
          className="press flex h-8 items-center gap-1.5 rounded-full bg-white/[0.07] px-3 text-xs font-medium text-ink hover:bg-white/[0.12] disabled:opacity-60"
          title="Ask the Riot Client who is signed in now and reload the store and collection"
        >
          <ArrowsClockwise size={14} weight="bold" className={cx(busy === 'recheck' && 'animate-spin')} />
          {busy === 'recheck' ? 'Checking…' : 'Check now'}
        </button>
      </div>

      <Option
        selected={followOn}
        busy={busy === 'client'}
        disabled={!!busy}
        title={clientName ?? 'Riot Client'}
        detail={o?.client ? 'Follows whoever is signed in to the Riot Client' : 'Riot Client closed or signed out'}
        dot={o?.client ? 'bg-win' : 'bg-faint'}
        onClick={() => !followOn && void use('client', clientName ?? 'the Riot Client account')}
      />
      {o?.saved.map((a) => {
        const label = riotId(a.name, a.tag) ?? 'Saved account';
        const selected = o.mode === 'pinned' && a.active;
        const needsLogin = a.status === 'expired';
        const same = !!a.puuid && a.puuid === o.client?.puuid;
        return (
          <Option
            key={a.id}
            selected={selected}
            busy={busy === a.id}
            disabled={!!busy}
            title={label}
            detail={needsLogin ? 'Needs a new login · click to sign in' : `Saved sign-in${a.region ? ` · ${a.region.toUpperCase()}` : ''}${same ? ' · same as Riot Client' : ''}`}
            dot={a.status === 'ok' ? 'bg-win' : needsLogin ? 'bg-loss' : a.status === 'offline' || a.status === 'error' ? 'bg-warn' : 'bg-faint'}
            onClick={() => {
              if (needsLogin) return void run(a.id, async () => void (await api.rpc('accounts:signInAgain', a.id)));
              if (!selected) void use(a.id, label);
            }}
          />
        );
      })}

      <div className="mt-1 flex items-center gap-2 border-t border-white/[0.06] px-1 pt-2">
        <button
          type="button"
          disabled={!!busy}
          onClick={() =>
            void run('add', async () => {
              const added = await api.rpc<AccountInfo | null>('accounts:add');
              return added ? api.rpc<AccountsOverview>('accounts:overview') : null;
            })
          }
          className="press flex h-9 flex-1 items-center gap-2 rounded-xl px-2.5 text-left text-sm text-ink hover:bg-white/[0.07] disabled:opacity-60"
        >
          <UserPlus size={16} />
          {busy === 'add' ? 'Waiting for Riot login…' : 'Add a Riot account'}
        </button>
        <button type="button" onClick={onSettings} className="press h-9 rounded-xl px-2.5 text-xs text-muted hover:bg-white/[0.07] hover:text-ink">
          Manage…
        </button>
      </div>
    </div>
  );
}

function Option(p: { selected: boolean; busy: boolean; disabled: boolean; title: string; detail: string; dot: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={p.selected}
      disabled={p.disabled}
      onClick={p.onClick}
      className={cx('press flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-white/[0.07] disabled:cursor-default', p.selected && 'bg-white/[0.06]')}
    >
      <span className={cx('h-2 w-2 shrink-0 rounded-full', p.dot)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-ink">{p.title}</span>
        <span className="block truncate text-xs text-muted">{p.busy ? 'Switching…' : p.detail}</span>
      </span>
      {p.selected && <Check size={16} weight="bold" className="shrink-0 text-ink" />}
    </button>
  );
}
