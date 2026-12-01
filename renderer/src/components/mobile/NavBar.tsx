import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { cx } from '../../lib/format';
import type { IconProps } from '../../lib/icons';

export interface NavItem<T extends string> {
  id: T;
  label: string;
  Icon: ComponentType<IconProps>;
}

/**
 * True while the soft keyboard is up. The activity uses adjustResize, so the layout viewport shrinks and a fixed
 * bottom bar would ride on top of the keyboard. A focused text field plus a viewport well below its tallest
 * height means the keyboard is showing.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let tallest = window.innerHeight;
    const editable = () => {
      const a = document.activeElement as HTMLElement | null;
      return !!a && (a.tagName === 'TEXTAREA' || a.isContentEditable || (a.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit|file|color)$/.test((a as HTMLInputElement).type)));
    };
    const check = () => {
      const h = window.visualViewport?.height ?? window.innerHeight;
      tallest = Math.max(tallest, window.innerHeight, h);
      const next = editable() && h < tallest - 120;
      setOpen(next);
      document.documentElement.classList.toggle('kb-open', next);
    };
    const later = () => setTimeout(check, 250);
    window.addEventListener('resize', check);
    window.visualViewport?.addEventListener('resize', check);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    return () => {
      window.removeEventListener('resize', check);
      window.visualViewport?.removeEventListener('resize', check);
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
    };
  }, []);
  return open;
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
  const keyboard = useKeyboardOpen();
  const idx = items.findIndex((i) => i.id === value);
  const cell = width / items.length;
  return (
    <nav aria-label="Main" hidden={keyboard} className="material-thick fixed inset-x-0 bottom-0 z-40 pb-[var(--sab)] pl-[var(--sal)] pr-[var(--sar)]">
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
