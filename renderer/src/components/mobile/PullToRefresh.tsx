import { useContext, useEffect, useRef, useState } from 'react';
import { cx } from '../../lib/format';
import { ArrowClockwise } from '../../lib/icons';
import { ScrollContext } from '../../shell/scroll';

const TRIGGER = 64; // px of (damped) pull that starts a refresh
const MAX = 120;

/**
 * Pull-to-refresh (docs/android-design.md C5): pulling down at the top of the page brings in a 36 px material
 * circle whose arrow turns with the pull; past the trigger it refreshes and the arrow spins (0.8 s, like the
 * desktop refresh button) until `busy` clears. Refreshes started elsewhere (the app bar) don't show it.
 */
export function PullToRefresh({ onRefresh, busy, disabled }: { onRefresh: () => void; busy: boolean; disabled?: boolean }) {
  const scroller = useContext(ScrollContext);
  const [pull, setPull] = useState(0);
  const [mine, setMine] = useState(false);
  const live = useRef({ onRefresh, disabled });
  live.current = { onRefresh, disabled };

  useEffect(() => {
    if (!busy) setMine(false);
  }, [busy]);

  useEffect(() => {
    const el = scroller?.current;
    if (!el) return;
    let y0: number | null = null;
    let dist = 0;
    const start = (e: TouchEvent) => {
      y0 = !live.current.disabled && el.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
    };
    const move = (e: TouchEvent) => {
      if (y0 == null) return;
      const dy = e.touches[0].clientY - y0;
      if (dy <= 0 || el.scrollTop > 0) {
        dist = 0;
        setPull(0);
        return;
      }
      dist = Math.min(MAX, dy * 0.5);
      setPull(dist);
      if (e.cancelable) e.preventDefault(); // the page itself stays put while pulling
    };
    const end = () => {
      if (y0 == null) return;
      y0 = null;
      if (dist >= TRIGGER) {
        setMine(true);
        live.current.onRefresh();
      }
      dist = 0;
      setPull(0);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [scroller]);

  const spinning = busy && mine;
  const y = spinning ? 56 : pull;
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--sat)-36px)] z-40 flex justify-center"
      style={{ transform: `translateY(${y}px)`, opacity: spinning || pull > 0 ? Math.min(1, spinning ? 1 : pull / TRIGGER) : 0, transition: pull ? 'none' : 'transform var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out)' }}
    >
      <span className="material-thick flex h-9 w-9 items-center justify-center rounded-full text-ink shadow-[0_18px_50px_-10px_rgba(0,0,0,0.9)] ring-1 ring-white/10">
        <ArrowClockwise size={16} weight="bold" className={cx(spinning && 'animate-[spin_0.8s_linear_infinite]')} style={spinning ? undefined : { transform: `rotate(${pull * 3}deg)` }} />
      </span>
    </div>
  );
}
