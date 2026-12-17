import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { sheetStop } from '../../../../shared/sheetDetents';
import { reducedMotion } from '../../lib/motion';
import { X } from '../../lib/icons';
import { cx } from '../../lib/format';
import { onBack } from '../../shell/back';

export type SheetClose = 'button' | 'back' | 'drag';

/**
 * Content sheet (docs/android-design.md C5): the desktop sheet fill, top radius 32, full height under the status
 * bar, grabber 36×4 at 8 dp, round close button. Opens with sheet-in (380 ms, drawer curve). Drag the grabber
 * strip, or the content once it's scrolled to the top, down past 25% (or flick) to dismiss: it follows the finger and leaves in 240 ms. Back closes it too.
 * `onClose` says how, so a caller can skip its own exit animation after a drag.
 */
export function Sheet({ label, onClose, children, half = false }: { label: string; onClose: (how: SheetClose) => void; children: ReactNode; half?: boolean }) {
  const panel = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y0: number; t0: number; dy: number; lastY: number; lastT: number; v: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Back closes it; the predictive Back gesture slides and scales it with the finger first (C7), and a cancelled
  // gesture springs back.
  useEffect(
    () =>
      onBack(
        () => {
          closeRef.current('back');
          return true;
        },
        {
          progress: (v) => {
            const p = panel.current;
            if (!p || drag.current) return;
            const base = at.current;
            if (v < 0) {
              p.style.transition = 'transform var(--dur-fast) var(--ease-out)';
              p.style.transform = base ? `translateY(${base}px)` : '';
              return;
            }
            p.style.transition = 'none';
            p.style.transform = `translateY(calc(${base}px + ${(v * 15).toFixed(2)}%)) scale(${(1 - 0.04 * v).toFixed(4)})`;
          },
        },
      ),
    [],
  );
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);

  // One drag, from the grabber (pointer) or from the content when it's scrolled to the top (touch). It follows the
  // finger from where the sheet rests (full, or half for a `half` sheet), rubber-bands past the top (C5), and settles
  // on the nearest stop the flick carries it to (shared/sheetDetents.ts).
  const at = useRef(0);
  const begin = useCallback((y: number, id = -1) => {
    if (!panel.current) return;
    drag.current = { id, y0: y, t0: performance.now(), dy: 0, lastY: y, lastT: performance.now(), v: 0 };
    panel.current.style.transition = 'none';
    if (scrim.current) scrim.current.style.transition = 'none';
  }, []);
  const follow = useCallback((y: number) => {
    const d = drag.current;
    const p = panel.current;
    if (!d || !p) return;
    const t = performance.now();
    if (t > d.lastT) d.v = (y - d.lastY) / (t - d.lastT);
    d.lastY = y;
    d.lastT = t;
    const pos = at.current + (y - d.y0);
    d.dy = Math.max(0, pos);
    const shown = pos >= 0 ? pos : -Math.min(24, Math.sqrt(-pos) * 2);
    p.style.transform = `translateY(${shown}px)`;
    if (scrim.current) scrim.current.style.opacity = String(1 - Math.min(1, d.dy / p.offsetHeight));
  }, []);
  const finish = useCallback(() => {
    const d = drag.current;
    const p = panel.current;
    if (!d || !p) return;
    drag.current = null;
    const h = p.offsetHeight;
    const v = half ? d.v : d.dy / Math.max(1, performance.now() - d.t0);
    const stop = sheetStop({ pos: d.dy, v, height: h, half });
    const ease = 'var(--dur-fast) var(--ease-out)';
    p.style.transition = `transform ${ease}`;
    if (scrim.current) scrim.current.style.transition = `opacity ${ease}`;
    if (stop === 'close') {
      p.style.transform = 'translateY(100%)';
      if (scrim.current) scrim.current.style.opacity = '0';
      setTimeout(() => closeRef.current('drag'), 240);
      return;
    }
    at.current = stop === 'half' ? h / 2 : 0;
    p.style.transform = at.current ? `translateY(${at.current}px)` : '';
    if (scrim.current) scrim.current.style.opacity = '';
  }, [half]);

  // A half sheet comes up to half-way (it can be dragged to full).
  useLayoutEffect(() => {
    const p = panel.current;
    if (!half || !p) return;
    p.style.transform = 'translateY(100%)';
    const raf = requestAnimationFrame(() => {
      at.current = p.offsetHeight / 2;
      p.style.transition = reducedMotion() ? 'none' : 'transform 380ms var(--ease-drawer, var(--ease-out))';
      p.style.transform = `translateY(${at.current}px)`;
    });
    return () => cancelAnimationFrame(raf);
  }, [half]);

  const down = useCallback(
    (e: React.PointerEvent) => {
      begin(e.clientY, e.pointerId);
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [begin],
  );
  const move = useCallback((e: React.PointerEvent) => drag.current?.id === e.pointerId && follow(e.clientY), [follow]);
  const up = useCallback((e: React.PointerEvent) => drag.current?.id === e.pointerId && finish(), [finish]);

  // Drag from anywhere on the sheet while what's under the finger is scrolled to its top. Native, non-passive touch
  // listeners: the browser would otherwise take the gesture as a scroll.
  useEffect(() => {
    const p = panel.current;
    if (!p) return;
    let y0 = 0;
    let x0 = 0;
    let atTop = false;
    const scrolledParent = (t: EventTarget | null): boolean => {
      for (let el = t as HTMLElement | null; el && el !== p; el = el.parentElement) if (el.scrollTop > 0) return true;
      return false;
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1 || drag.current) return;
      y0 = e.touches[0].clientY;
      x0 = e.touches[0].clientX;
      atTop = !scrolledParent(e.target) && !(e.target as HTMLElement).closest?.('input, textarea, [data-no-sheet-drag]');
    };
    const moveT = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? y0;
      if (!drag.current) {
        // Mostly downward only: a sideways swipe stays a carousel's.
        // At half, an upward drag pulls the sheet to full instead of scrolling the content.
        const up = half && at.current > 0 && y0 - y > 8;
        if (!atTop || (y - y0 < 8 && !up)) return;
        if (Math.abs((e.touches[0]?.clientX ?? x0) - x0) > Math.abs(y - y0)) {
          atTop = false;
          return;
        }
        begin(up ? y0 - 8 : y0 + 8);
      }
      e.preventDefault();
      follow(y);
    };
    const end = () => {
      atTop = false;
      if (drag.current?.id === -1) finish();
    };
    p.addEventListener('touchstart', start, { passive: true });
    p.addEventListener('touchmove', moveT, { passive: false });
    p.addEventListener('touchend', end);
    p.addEventListener('touchcancel', end);
    return () => {
      p.removeEventListener('touchstart', start);
      p.removeEventListener('touchmove', moveT);
      p.removeEventListener('touchend', end);
      p.removeEventListener('touchcancel', end);
    };
  }, [begin, follow, finish, half]);

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={label}>
      <div ref={scrim} className="scrim-in absolute inset-0 bg-black/75" onClick={() => closeRef.current('button')} aria-hidden />
      <section
        ref={panel}
        tabIndex={-1}
        className={cx(!half && 'sheet-in', 'absolute inset-x-0 bottom-0 top-[calc(var(--sat)+8px)] flex flex-col overflow-hidden rounded-t-[32px] bg-[var(--sheet)] outline-none ring-1 ring-white/10')}
      >
        {children}
        {/* Drag strip over the top of the sheet; the close button sits above it. */}
        <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} className="absolute inset-x-0 top-0 z-10 flex h-11 touch-none justify-center pt-2">
          <span aria-hidden className="h-1 w-9 rounded-full bg-white/20" />
        </div>
        <button type="button" onClick={() => closeRef.current('button')} className="press tap absolute right-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-ink" aria-label="Close">
          <X size={16} weight="bold" />
        </button>
      </section>
    </div>
  );
}
