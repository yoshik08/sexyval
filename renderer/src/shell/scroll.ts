import { createContext, useContext, useEffect, useRef, useState, type RefObject } from 'react';

/** The mobile shell's scroll container: app bars, sticky rails and pull-to-refresh read its position. */
export const ScrollContext = createContext<RefObject<HTMLElement> | null>(null);

/**
 * A boolean derived from the scroll position (e.g. "the large title has scrolled under the bar"). Recomputed at
 * most once per frame while scrolling or resizing; React only re-renders when the answer flips.
 */
export function useScrollState(compute: (scroller: HTMLElement) => boolean): boolean {
  const scroller = useContext(ScrollContext);
  const [value, setValue] = useState(false);
  const fn = useRef(compute);
  fn.current = compute;
  useEffect(() => {
    const el = scroller?.current;
    if (!el) return;
    let raf = 0;
    const run = () => {
      raf = 0;
      setValue(fn.current(el));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(run);
    };
    run();
    el.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      el.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(raf);
    };
  }, [scroller]);
  return value;
}
