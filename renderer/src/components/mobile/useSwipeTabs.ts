import { useEffect, useRef, type RefObject } from 'react';
import { swipeTo } from '../../../../shared/swipe';
import { reducedMotion } from '../../lib/motion';

/** Does the touch start inside something that scrolls sideways (a sub-tab rail, a carousel)? Those keep the swipe. */
function inSideScroller(t: EventTarget | null, root: HTMLElement): boolean {
  for (let el = t as HTMLElement | null; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 2) {
      const ox = getComputedStyle(el).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
    }
    if (el.dataset?.noSwipe != null || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return true;
  }
  return false;
}

/**
 * Swipe the screen sideways to change sub-tab (design spec C3) on the phone. `tabs` in order; the content follows the
 * finger a little (≤ 24 px) and a deliberate swipe (shared/swipe.ts) moves one tab. Hidden (kept-alive) screens ignore it.
 */
export function useSwipeTabs<T extends string>(root: RefObject<HTMLElement>, tabs: T[], value: T, onChange: (t: T) => void): void {
  const live = useRef({ tabs, value, onChange });
  live.current = { tabs, value, onChange };
  // The screen's root can appear later (a signed-out screen first): attach whenever it changes.
  const attached = useRef<{ el: HTMLElement; off: () => void } | null>(null);
  useEffect(() => {
    const el = root.current;
    if (attached.current?.el === el) return;
    attached.current?.off();
    attached.current = el ? { el, off: attach(el) } : null;
  });
  useEffect(() => () => attached.current?.off(), []);

  function attach(el: HTMLElement): () => void {
    let s: { x: number; y: number; t: number; locked: boolean | null } | null = null;
    const reset = () => {
      el.style.transition = 'transform var(--dur-fast) var(--ease-out)';
      el.style.transform = '';
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1 || el.offsetParent === null || inSideScroller(e.target, el)) return void (s = null);
      s = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), locked: null };
    };
    const move = (e: TouchEvent) => {
      if (!s) return;
      const dx = e.touches[0].clientX - s.x;
      const dy = e.touches[0].clientY - s.y;
      if (s.locked == null && Math.hypot(dx, dy) > 10) s.locked = Math.abs(dx) > Math.abs(dy) * 1.5;
      if (!s.locked || reducedMotion()) return;
      el.style.transition = 'none';
      el.style.transform = `translateX(${Math.max(-24, Math.min(24, dx * 0.25)).toFixed(1)}px)`;
    };
    const end = (e: TouchEvent) => {
      if (!s) return;
      const t = e.changedTouches[0];
      const { tabs: list, value: cur, onChange: go } = live.current;
      const next = s.locked ? swipeTo({ dx: t.clientX - s.x, dy: t.clientY - s.y, ms: performance.now() - s.t, index: list.indexOf(cur), count: list.length }) : null;
      s = null;
      reset();
      if (next != null) go(list[next]);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', reset);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', reset);
    };
  }
}
