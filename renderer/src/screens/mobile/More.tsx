import { useEffect, useState } from 'react';
import type { AppState } from '../../../../shared/types';
import type { AccountInfo } from '../../../../shared/features';
import { api } from '../../lib/api';
import { Btn, ErrorNote } from '../../components/kit';
import { showToast } from '../../components/ui';

const STATUS: Record<AccountInfo['status'], string> = {
  ok: 'Signed in',
  pending: 'Not checked yet',
  recovering: 'Checking the sign-in…',
  offline: 'Riot could not be reached',
  error: 'Riot asked for a new sign-in',
  expired: 'Sign in again',
};

/**
 * The account at the top of More (docs/android-design.md C6 "More" and "Settings › Accounts"): each signed-in
 * account with Sign in again and Remove, the same `accounts:*` calls as desktop Settings.
 */
export function AccountSection({ state }: { state: AppState | null }) {
  const [list, setList] = useState<AccountInfo[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Account statuses change with every re-auth, which also publishes a new state.
  useEffect(() => {
    void api.rpc<AccountInfo[]>('accounts:list').then(setList);
  }, [state]);

  const run = async (id: string, what: 'again' | 'remove') => {
    setBusy(id);
    setError(null);
    try {
      if (what === 'again') {
        if (await api.rpc<boolean>('accounts:signInAgain', id)) showToast('Signed in again', 'ok');
      } else {
        await api.rpc('accounts:remove', id);
        showToast('Removed from this phone', 'ok');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      setList(await api.rpc<AccountInfo[]>('accounts:list'));
    }
  };

  return (
    <div>
      <h2 className="t-head mb-3 mt-7 text-lg">Account</h2>
      <div className="flex flex-col gap-2">
        {list.map((a) => (
          <section key={a.id} className="rounded-[20px] bg-surface p-4 ring-1 ring-inset ring-white/[0.07]">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0 truncate text-[15px] font-medium text-ink">
                {a.name ?? 'Riot account'}
                {a.tag && <span className="text-muted">#{a.tag}</span>}
              </div>
              <span className="shrink-0 text-xs uppercase tracking-wide text-faint">{a.region}</span>
            </div>
            <div className={a.status === 'ok' ? 'mt-0.5 text-sm text-muted' : 'mt-0.5 text-sm text-warn'}>{STATUS[a.status]}</div>
            <div className="mt-3 flex gap-2">
              <Btn size="sm" tone={a.status === 'error' || a.status === 'expired' ? 'primary' : 'default'} className="tap" disabled={busy != null} onClick={() => void run(a.id, 'again')}>
                Sign in again
              </Btn>
              <Btn
                size="sm"
                tone="danger"
                className="tap"
                disabled={busy != null}
                onClick={() => window.confirm(`Remove ${a.name ?? 'this account'} from this phone? Its saved sign-in is deleted; you can sign in again later.`) && void run(a.id, 'remove')}
              >
                Remove
              </Btn>
            </div>
          </section>
        ))}
      </div>
      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

    </div>
  );
}
