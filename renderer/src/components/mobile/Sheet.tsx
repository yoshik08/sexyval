import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { X } from '../../lib/icons';
import { onBack } from '../../shell/back';

export type SheetClose = 'button' | 'back' | 'drag';

/**
 * Content sheet (docs/android-design.md C5): the desktop sheet fill, top radius 32, full height under the status
 * bar, grabber 36×4 at 8 dp, round close button. Opens with sheet-in (380 ms, drawer curve). Drag the grabber
 * strip down past 25% (or flick) to dismiss: it follows the finger and leaves in 240 ms. Back closes it too.
 * `onClose` says how, so a caller can skip its own exit animation after a drag.
 */
export function Sheet({ label, onClose, children }: { label: string; onClose: (how: SheetClose) => void; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y0: number; t0: number; dy: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(
    () =>
      onBack(() => {
        closeRef.current('back');
        return true;
      }),
    [],
  );
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);

  const down = useCallback((e: React.PointerEvent) => {
    if (!panel.current) return;
    drag.current = { id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
    panel.current.style.transition = 'none';
    if (scrim.current) scrim.current.style.transition = 'none';
  }, []);
  const move = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    const p = panel.current;
    if (!d || d.id !== e.pointerId || !p) return;
    d.dy = Math.max(0, e.clientY - d.y0);
    p.style.transform = `translateY(${d.dy}px)`;
    if (scrim.current) scrim.current.style.opacity = String(1 - Math.min(1, d.dy / p.offsetHeight));
  }, []);
  const up = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    const p = panel.current;
    if (!d || d.id !== e.pointerId || !p) return;
    drag.current = null;
    const speed = d.dy / Math.max(1, performance.now() - d.t0); // px per ms
    const ease = 'var(--dur-fast) var(--ease-out)';
    p.style.transition = `transform ${ease}`;
    if (scrim.current) scrim.current.style.transition = `opacity ${ease}`;
    if (d.dy > p.offsetHeight * 0.25 || (speed > 0.5 && d.dy > 24)) {
      p.style.transform = 'translateY(100%)';
      if (scrim.current) scrim.current.style.opacity = '0';
      setTimeout(() => closeRef.current('drag'), 240);
    } else {
      p.style.transform = '';
      if (scrim.current) scrim.current.style.opacity = '';
    }
  }, []);

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={label}>
      <div ref={scrim} className="scrim-in absolute inset-0 bg-black/75" onClick={() => closeRef.current('button')} aria-hidden />
      <section
        ref={panel}
        tabIndex={-1}
        className="sheet-in absolute inset-x-0 bottom-0 top-[calc(var(--sat)+8px)] flex flex-col overflow-hidden rounded-t-[32px] bg-[var(--sheet)] outline-none ring-1 ring-white/10"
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
