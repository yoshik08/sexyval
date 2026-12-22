import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { keep, recall } from '../lib/screenMemory';
import { ScrollContext } from '../shell/scroll';

/**
 * Fixed-row-height virtualized grid. Only rows near the viewport mount, so images
 * load lazily and off-screen preview videos unmount.
 *
 * Desktop: the grid is its own scroller. Inside the Android shell (ScrollContext) it virtualizes against the page's
 * scroller instead, so the screen's header scrolls away with the content and the grid gets the whole phone.
 */
export function VirtualGrid<T>({
  items,
  minColWidth,
  rowHeight,
  gap = 12,
  render,
  className,
  keyOf,
  resetKey,
  memory,
}: {
  items: T[];
  minColWidth: number;
  rowHeight: number;
  gap?: number;
  render: (item: T, index: number) => ReactNode;
  className?: string;
  keyOf: (item: T) => string;
  /** Another list (a filter, a tab): starts at the top. The same list with newer prices keeps its place. */
  resetKey: string;
  /** Desktop: remembers the scroll position under this key (lib/screenMemory.ts). */
  memory?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shell = useContext(ScrollContext);
  const [box, setBox] = useState({ width: 900, height: 600, top: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const page = shell?.current ?? null;
    const measure = () => {
      const cs = getComputedStyle(el);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      if (page) {
        // How far the page has scrolled past the grid's top edge.
        const top = Math.max(0, page.getBoundingClientRect().top - el.getBoundingClientRect().top);
        setBox({ width: el.clientWidth - padX, height: page.clientHeight, top });
      } else setBox({ width: el.clientWidth - padX, height: el.clientHeight, top: el.scrollTop });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const target: HTMLElement = page ?? el;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        measure();
        if (memory && !page && shownKey.current !== undefined) keep(memory, { key: shownKey.current, top: el.scrollTop });
      });
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      target.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [shell, memory]);

  // Reset scroll when the list changes (new filter), but not when you come back to it. On a phone the page keeps its place.
  const shownKey = useRef<string>();
  const filled = items.length > 0;
  useLayoutEffect(() => {
    if (!ref.current || shell || !filled || shownKey.current === resetKey) return;
    const saved = shownKey.current === undefined && memory ? recall<{ key: string; top: number }>(memory) : undefined;
    shownKey.current = resetKey;
    ref.current.scrollTop = saved?.key === resetKey ? saved.top : 0;
  }, [resetKey, shell, filled, memory]);

  const cols = Math.max(1, Math.floor((box.width + gap) / (minColWidth + gap)));
  const colWidth = (box.width - gap * (cols - 1)) / cols;
  const rows = Math.ceil(items.length / cols);
  const stride = rowHeight + gap;
  const first = Math.max(0, Math.floor(box.top / stride) - 2);
  const last = Math.min(rows, Math.ceil((box.top + box.height) / stride) + 2);
  const visible: ReactNode[] = [];
  for (let r = first; r < last; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (i >= items.length) break;
      visible.push(
        <div key={keyOf(items[i])} className="absolute" style={{ top: r * stride, left: c * (colWidth + gap), width: colWidth, height: rowHeight }}>
          {render(items[i], i)}
        </div>,
      );
    }
  }
  return (
    <div ref={ref} className={className} style={shell ? { position: 'relative' } : { overflowY: 'auto', overflowX: 'hidden', position: 'relative' }}>
      <div style={{ height: Math.max(0, rows * stride - gap), position: 'relative' }}>{visible}</div>
    </div>
  );
}
