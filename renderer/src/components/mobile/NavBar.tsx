import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { cx } from '../../lib/format';
import type { IconProps } from '../../lib/icons';

export interface NavItem<T extends string> {
  id: T;
  label: string;
  Icon: ComponentType<IconProps>;
}

/**
 * Bottom navigation bar (docs/android-design.md C3): 64 dp plus the gesture inset, thick material, no top line.
 * The active pill (56×32, white/10) slides between items like the desktop sidebar highlight (360 ms ease-out).
 */
export function NavBar<T extends string>({ items, value, onChange }: { items: NavItem<T>[]; value: T; onChange: (id: T) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const idx = items.findIndex((i) => i.id === value);
  const cell = width / items.length;
  return (
    <nav aria-label="Main" className="material-thick fixed inset-x-0 bottom-0 z-40 pb-[var(--sab)] pl-[var(--sal)] pr-[var(--sar)]">
      <div ref={row} role="tablist" className="relative flex h-[var(--nav-h)]">
        {width > 0 && idx >= 0 && (
          <span aria-hidden className="absolute left-0 top-2 h-8 w-14 rounded-full bg-white/[0.1] transition-transform duration-[360ms] ease-out" style={{ transform: `translateX(${idx * cell + (cell - 56) / 2}px)` }} />
        )}
        {items.map(({ id, label, Icon }) => {
          const on = id === value;
          return (
            <button key={id} type="button" role="tab" aria-selected={on} onClick={() => onChange(id)} className={cx('press relative z-10 flex flex-1 flex-col items-center pt-2', on ? 'text-ink' : 'text-muted')}>
              <span className="flex h-8 w-14 items-center justify-center">
                <Icon size={24} weight={on ? 'fill' : 'regular'} />
              </span>
              <span className="mt-1 text-xs font-medium">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
