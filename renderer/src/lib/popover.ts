// Popovers, dropdowns and in-screen detail views on the phone (AND-010, AND-011): popovers stop above the bottom
// navigation, and every such layer closes on system Back before the screen under it does. Desktop has no bottom navigation and never calls Back, so nothing changes there.
import { useEffect } from 'react';
import { placePopover, type Placement } from '../../../shared/popover';
import { onBack } from '../shell/back';

/** The lowest y a popover may reach: the top of the phone's bottom navigation, else the window's bottom. */
export function popoverFloor(): number {
  const nav = document.documentElement.classList.contains('m-shell') ? document.querySelector('nav[aria-label="Main"]') : null;
  const r = nav && !nav.hasAttribute('hidden') ? nav.getBoundingClientRect() : null;
  // The side rail (tablets) is full height: only a bar along the bottom limits the popover.
  return r && r.width > window.innerWidth / 2 ? r.top : window.innerHeight;
}

export function placeUnder(rect: DOMRect, want: number, min?: number): Placement {
  return placePopover(rect, window.innerHeight, popoverFloor(), want, min);
}

/**
 * While `open`, system Back closes this layer (a popover, a detail view inside a screen, a full-screen sheet) and
 * only it, before the screen under it (AND-010, AND-011). `close` should be stable (useCallback) or cheap to re-register.
 */
export function useBackWhile(open: boolean, close: () => void): void {
  useEffect(() => (open ? onBack(() => (close(), true)) : undefined), [open, close]);
}
