import { useState } from 'react';
import type { AccountInfo } from '../../../../shared/features';
import { api } from '../../lib/api';
import { ErrorNote, Note } from '../../components/kit';
import { showToast } from '../../components/ui';
import { Storefront } from '../../lib/icons';
import { Wordmark } from '../../components/Wordmark';

const STEPS: [string, string][] = [
  ['Sign in on Riot’s page', 'Your password goes to Riot, never to SexyVal.'],
  ['Tick “Stay signed in”', 'So SexyVal can keep you signed in.'],
  ['Your store loads', 'Daily offers, bundles, Night Market and wallet.'],
];

/**
 * The Android front door (docs/android-design.md C6 "First run and sign-in", after yoshik.xyz/val's
 * phone-sign-in.webp): Riot's own page does the sign-in, through the same `accounts:add` call as desktop Settings.
 */
export function SignInScreen({ mock }: { mock: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const acct = await api.rpc<AccountInfo | null>('accounts:add');
      // Closing Riot's page is not an error: the screen just stays.
      if (acct) showToast(acct.name ? `Signed in as ${acct.name}#${acct.tag ?? ''}` : 'Signed in', 'ok', 3000);
    } catch (e) {
      setError((e as Error).message || 'The sign-in did not finish. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-full px-[var(--gutter)] pb-[calc(var(--sab)+24px)] pt-[calc(var(--sat)+16px)]">
      <Wordmark />
      <h1 className="t-title text-page mt-10 text-balance">Sign in with Riot</h1>
      <p className="text-pretty mt-2 text-[15px] leading-relaxed text-muted">SexyVal opens Riot’s own sign-in page. It never sees your password.</p>

      <section className="mt-7 rounded-[28px] bg-surface p-5 ring-1 ring-inset ring-white/[0.07]">
        <Storefront size={30} weight="duotone" className="text-muted" />
        <ol className="mt-4 flex flex-col gap-2">
          {STEPS.map(([title, sub], i) => (
            <li key={title} className="flex items-center gap-4 rounded-[20px] bg-white/[0.04] px-4 py-3.5">
              <span className="w-3 shrink-0 text-center text-sm tabular-nums text-faint">{i + 1}</span>
              <div className="min-w-0">
                <div className="text-[15px] font-medium text-ink">{title}</div>
                <div className="text-pretty text-sm text-muted">{sub}</div>
              </div>
            </li>
          ))}
        </ol>
        <button
          type="button"
          onClick={() => void signIn()}
          disabled={busy}
          className="press mt-6 flex h-[52px] w-full items-center justify-center rounded-full bg-white text-[16px] font-medium text-black disabled:opacity-60"
        >
          {busy ? 'Waiting for Riot…' : 'Sign in with Riot'}
        </button>
        {error && (
          <div className="mt-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
      </section>

      {mock && (
        <div className="mt-4">
          <Note>Debug build: this signs in to the mock server on the PC, not to Riot.</Note>
        </div>
      )}
    </div>
  );
}
