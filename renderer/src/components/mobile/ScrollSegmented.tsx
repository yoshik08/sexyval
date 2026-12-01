import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../../lib/format';
import { Segmented } from '../ui';

/**
 * The desktop Segmented, 40 px tall for touch (owner decision D4). When its options outgrow the width it scrolls
 * sideways with the rail fade, and the chosen option is kept in view (docs/android-design.md C3).
 */
export function ScrollSegmented<T extends string>({ value, options, onChange }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  const rail = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const el = rail.current;
    if (!el) return;
    const measure = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [options.length]);
  useLayoutEffect(() => {
    const el = rail.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !tab) return;
    const r = el.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    if (t.left < r.left + 16) el.scrollBy({ left: t.left - r.left - 16 });
    else if (t.right > r.right - 16) el.scrollBy({ left: t.right - r.right + 16 });
  }, [value]);
  return (
    <div ref={rail} className={cx('no-scrollbar -mx-[var(--gutter)] overflow-x-auto px-[var(--gutter)]', overflow && 'rail-fade')}>
      <Segmented value={value} options={options} onChange={onChange} className="h-10" />
    </div>
  );
}
