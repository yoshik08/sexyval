import { useRef, type ButtonHTMLAttributes, type ReactNode, type RefObject } from 'react';
import { cx } from '../../lib/format';
import { useScrollState } from '../../shell/scroll';

/**
 * Large-title app bar (docs/android-design.md C3). The screen's own large title sits under it; once that title
 * has scrolled under the bar, the bar's material fades in with a compact copy of the title. Actions stay on the
 * right the whole time. Sits under the status bar (edge to edge), so it pads by the top inset.
 */
export function AppBar({ title, titleRef, actions, leading }: { title: string; titleRef: RefObject<HTMLElement | null>; actions?: ReactNode; leading?: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const collapsed = useScrollState(() => {
    const t = titleRef.current?.getBoundingClientRect();
    const b = bar.current?.getBoundingClientRect();
    return !!t && !!b && t.bottom <= b.bottom;
  });
  return (
    <div ref={bar} className="sticky top-0 z-30 -mx-[var(--gutter)] px-[var(--gutter)] pt-[var(--sat)]">
      <div aria-hidden className={cx('absolute inset-0 border-b border-white/[0.07] bg-black/80 backdrop-blur-xl transition-opacity duration-[240ms] ease-out', collapsed ? 'opacity-100' : 'opacity-0')} />
      <div className="relative flex h-[var(--appbar-h)] items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {leading}
          <span aria-hidden={!collapsed} className={cx('t-head min-w-0 truncate text-md text-ink transition-opacity duration-[240ms] ease-out', collapsed ? 'opacity-100' : 'opacity-0')}>
            {title}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </div>
    </div>
  );
}

/** Round icon button for app bars: desktop's h-9 circle, with a 48 dp hit area. */
export function BarButton({ label, className, children, ...rest }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} className={cx('press tap flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.08] text-ink disabled:opacity-40', className)} {...rest}>
      {children}
    </button>
  );
}

/** Sub-tab rail that sticks under the app bar; its material fades in once it is stuck. */
export function StickyRail({ children, className }: { children: ReactNode; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const stuck = useScrollState(() => {
    const r = el.current;
    if (!r) return false;
    return r.getBoundingClientRect().top <= parseFloat(getComputedStyle(r).top) + 0.5;
  });
  return (
    <div ref={el} className={cx('sticky top-[calc(var(--sat)+var(--appbar-h))] z-20 -mx-[var(--gutter)] px-[var(--gutter)] py-2', className)}>
      <div aria-hidden className={cx('absolute inset-0 bg-black/80 backdrop-blur-xl transition-opacity duration-[240ms] ease-out', stuck ? 'opacity-100' : 'opacity-0')} />
      <div className="relative">{children}</div>
    </div>
  );
}
