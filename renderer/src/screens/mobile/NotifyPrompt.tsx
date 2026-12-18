import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { onBack } from '../../shell/back';

const ASKED = 'sv:notifyAsked';

type NotifyPermission = 'granted' | 'prompt' | 'denied';

/**
 * After sign-in, once (docs/android-design.md C6): says what notifications are for before Android's own dialog asks.
 * Only on Android 13+ with the permission still undecided and SexyVal's own switch on; "Not now" never asks again
 * (Settings › General › Notifications still can).
 */
export function NotifyPrompt({ enabled }: { enabled: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!enabled || localStorage.getItem(ASKED) === '1') return;
    let alive = true;
    const check = () =>
      void api
        .rpc<NotifyPermission>('notify:permission')
        .then((p) => alive && setShow(p === 'prompt'))
        .catch(() => undefined);
    check();
    // Decided in Android's settings meanwhile (AND-016): back in the app, the card goes once nothing is left to ask.
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);
  const done = () => {
    localStorage.setItem(ASKED, '1');
    setShow(false);
  };
  useEffect(() => {
    if (!show) return;
    return onBack(() => {
      done();
      return true;
    });
  }, [show]);
  if (!show) return null;
  return (
    <div role="dialog" aria-label="Notifications" className="toast-in material-thick fixed inset-x-[var(--gutter)] bottom-[calc(var(--nav-h)+var(--sab)+12px)] z-40 rounded-2xl p-4 ring-1 ring-white/10">
      <p className="t-head text-md text-ink">Turn on notifications?</p>
      <p className="text-pretty mt-1 text-sm text-muted">Get told when a skin on your watchlist is in your store, when a new bundle is out, and when a SexyVal update is ready.</p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={done} className="press tap rounded-full px-3.5 py-1.5 text-sm font-medium text-ink/80">
          Not now
        </button>
        <button
          type="button"
          onClick={() => {
            done();
            void api.rpc('notify:request').catch(() => undefined);
          }}
          className="press tap rounded-full bg-white px-3.5 py-1.5 text-sm font-medium text-black"
        >
          Allow
        </button>
      </div>
    </div>
  );
}
