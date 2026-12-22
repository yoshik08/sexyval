import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const open: { id: symbol; opener: HTMLElement | null }[] = [];

/**
 * Keyboard behaviour of a modal: focus moves in when it opens, Tab stays inside, Escape closes only the topmost one,
 * and focus goes back to what opened it (the match row, the skin tile).
 */
export function useDialog(onClose: () => void, ref: RefObject<HTMLElement>, active = true): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!active) return;
    const id = Symbol('dialog');
    const before = document.activeElement as HTMLElement | null;
    open.push({ id, opener: before });
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (open[open.length - 1]?.id !== id || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
      } else if (e.key === 'Tab' && ref.current) {
        const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        if (!items.length) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey ? at <= 0 : at === items.length - 1 || at < 0) {
          e.preventDefault();
          items[e.shiftKey ? items.length - 1 : 0].focus();
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      open.splice(open.findIndex((o) => o.id === id), 1);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [active, ref]);
}

/** What had the focus on the page itself: under a dialog, the element that opened it. */
export const pageFocus = (): Element | null => open[0]?.opener ?? document.activeElement;

export const dialogOpen = (): boolean => open.length > 0;
