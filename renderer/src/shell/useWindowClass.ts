import { useSyncExternalStore } from 'react';

/**
 * Window size class from the viewport width, never the device model (docs/android-design.md C4):
 * compact < 600 (phones), medium 600–839 (foldables, phone landscape), expanded ≥ 840 (tablets, and every
 * desktop window, whose minimum width is 1100). Screens keep their desktop layout at expanded.
 */
export type WindowClass = 'compact' | 'medium' | 'expanded';

const MEDIUM = '(min-width: 600px)';
const EXPANDED = '(min-width: 840px)';

function read(): WindowClass {
  if (typeof window === 'undefined' || !window.matchMedia) return 'expanded';
  if (window.matchMedia(EXPANDED).matches) return 'expanded';
  return window.matchMedia(MEDIUM).matches ? 'medium' : 'compact';
}

function subscribe(fn: () => void): () => void {
  const queries = [MEDIUM, EXPANDED].map((q) => window.matchMedia(q));
  queries.forEach((q) => q.addEventListener('change', fn));
  return () => queries.forEach((q) => q.removeEventListener('change', fn));
}

export function useWindowClass(): WindowClass {
  return useSyncExternalStore(subscribe, read);
}
