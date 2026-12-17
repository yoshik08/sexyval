import { useEffect, useState, type ComponentType } from 'react';
import { cx } from '../../lib/format';
import type { IconProps } from '../../lib/icons';
import { Wordmark } from '../Wordmark';

export interface RailItem {
  key: string;
  label: string;
  Icon: ComponentType<IconProps>;
  badge?: 'live' | 'warn';
  on: boolean;
  onClick: () => void;
}

/** Window size class from the viewport width (design spec C4): compact < 600, medium 600–839, expanded ≥ 840. */
export function useSizeClass(): 'compact' | 'medium' | 'expanded' {
  const read = (): 'compact' | 'medium' | 'expanded' => (window.innerWidth >= 840 ? 'expanded' : window.innerWidth >= 600 ? 'medium' : 'compact');
  const [c, setC] = useState(read);
  useEffect(() => {
    const on = () => setC(read());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return c;
}

/**
 * Navigation on wider windows (C3): medium gets an 80 dp rail with every destination (no More tab), expanded a
 * labelled sidebar like the desktop's. Same black ground, the active pill as on the bottom bar.
 */
export function NavRail({ items, expanded }: { items: RailItem[]; expanded: boolean }) {
  return (
    <nav
      aria-label="Main"
      className={cx(
        'no-scrollbar fixed bottom-0 left-0 top-0 z-40 flex flex-col overflow-y-auto border-r border-white/[0.07] bg-[#060607] pb-[calc(var(--sab)+12px)] pl-[var(--inset-l)] pt-[calc(var(--sat)+12px)]',
        expanded ? 'w-[calc(var(--rail-w)+140px+var(--inset-l))] px-3' : 'w-[calc(var(--rail-w)+var(--inset-l))] items-center',
      )}
    >
      {expanded && (
        <div className="mb-4 px-2">
          <Wordmark />
        </div>
      )}
      {items.map(({ key, label, Icon, badge, on, onClick }) => (
        <button
          key={key}
          type="button"
          aria-current={on ? 'page' : undefined}
          onClick={onClick}
          className={cx('press relative flex shrink-0', expanded ? 'h-11 w-full items-center gap-3 rounded-full px-3' : 'w-[72px] flex-col items-center py-1.5', on ? 'text-ink' : 'text-muted', expanded && on && 'bg-white/[0.13]')}
        >
          <span className={cx('relative flex items-center justify-center', !expanded && 'h-8 w-14 rounded-full', !expanded && on && 'bg-white/[0.13]')}>
            <Icon size={22} weight={on ? 'fill' : 'regular'} />
            {badge && <span aria-hidden className={cx('absolute right-2.5 top-0.5 h-2 w-2 rounded-full ring-2 ring-black', badge === 'live' ? 'animate-pulse bg-win' : 'bg-warn')} />}
          </span>
          <span className={cx(expanded ? 'truncate text-[14px]' : 'mt-0.5 max-w-[72px] truncate text-[11px]', on ? 'font-semibold' : 'font-medium')}>{label}</span>
        </button>
      ))}
    </nav>
  );
}
