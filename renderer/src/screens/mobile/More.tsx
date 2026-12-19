import { useEffect, useState } from 'react';
import { accountScreen } from '../../../../shared/accountScreen';
import { SignInScreen } from './SignIn';
import type { AccountInfo } from '../../../../shared/features';
import { api } from '../../lib/api';
import { Btn, ErrorNote } from '../../components/kit';
import { showToast } from '../../components/ui';

const TIP_KEY = 'sv:tip:switch';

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
export function AccountSection({ recovery = false, mock = false }: { recovery?: boolean; mock?: boolean }) {
  const [list, setList] = useState<AccountInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    const off = api.on<AccountInfo[]>('accounts', (accounts) => {
      current = false; // Never replace a newer event with the initial snapshot.
      setList(accounts);
      setError(null);
    });
    void api.rpc<AccountInfo[]>('accounts:list').then(
      (accounts) => { if (current) setList(accounts); },
      () => { if (current) setError('Could not load saved accounts'); },
    );
    return () => { current = false; off(); };
  }, [attempt]);

  if (!list) return (
    <div className="px-5 pt-[calc(var(--sat)+32px)] text-muted">
      {error ? <Btn onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Retry loading accounts</Btn> : 'Checking saved accounts…'}
    </div>
  );
  if (accountScreen(recovery, list) === 'welcome') return <SignInScreen mock={mock} />;

  // Another Riot account on this phone: Riot's own sign-in page, like the first one (2.2.1: the phone had no button).
  const add = async () => {
    setBusy('add');
    setError(null);
    try {
      const a = await api.rpc<AccountInfo | null>('accounts:add');
      if (a) {
        showToast(`Signed in as ${a.name ?? 'your Riot account'}${a.tag ? `#${a.tag}` : ''}`, 'ok');
        // The switch gesture, taught once, the first time there are two accounts to switch between.
        const n = (await api.rpc<AccountInfo[]>('accounts:list')).length;
        if (n > 1 && !localStorage.getItem(TIP_KEY)) {
          localStorage.setItem(TIP_KEY, '1');
          setTimeout(() => showToast('Tip: double-tap More to switch accounts', 'info', 6000), 1200);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const use = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await api.rpc('accounts:switch', id);
      showToast('Switched account', 'ok');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const run = async (id: string, what: 'again' | 'remove' | 'retry') => {
    setBusy(id);
    setError(null);
    try {
      if (what === 'retry') {
        if (!(await api.rpc<boolean>('accounts:retry', id))) setError('Could not reconnect. Try again or sign in again.');
      } else if (what === 'again') {
        if (await api.rpc<boolean>('accounts:signInAgain', id)) showToast('Signed in again', 'ok');
      } else {
        await api.rpc('accounts:remove', id);
        showToast('Removed from this phone', 'ok');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={recovery ? 'px-[var(--gutter)] pb-[calc(var(--sab)+48px)] pt-[calc(var(--sat)+16px)]' : undefined}>
      {recovery && <p className="text-sm text-muted">Your accounts are saved. Sign in again or choose another account.</p>}
      <h2 className="t-head mb-3 mt-7 text-lg">{list.length > 1 ? 'Accounts' : 'Account'}</h2>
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
            <div className={a.status === 'ok' ? 'mt-0.5 text-sm text-muted' : 'mt-0.5 text-sm text-warn'}>
              {a.active && list.length > 1 ? 'In use · ' : ''}
              {STATUS[a.status]}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {recovery && a.active && a.status !== 'expired' && (
                <Btn size="sm" className="tap" disabled={busy != null} onClick={() => void run(a.id, 'retry')}>Try again</Btn>
              )}
              {!a.active && (
                <Btn size="sm" tone="primary" className="tap" disabled={busy != null} onClick={() => void use(a.id)}>
                  Use this account
                </Btn>
              )}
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
      <Btn className="tap mt-3 w-full justify-center" disabled={busy != null} onClick={() => void add()}>
        {busy === 'add' ? 'Waiting for Riot’s sign-in…' : 'Add another Riot account'}
      </Btn>
      <p className="mt-2 text-xs text-faint">
        Each account signs in on Riot’s own page and keeps its own store history, matches and widget.
        {!recovery && list.length > 1 && ' Double-tap More at the bottom to switch between them.'}
      </p>
      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

    </div>
  );
}
