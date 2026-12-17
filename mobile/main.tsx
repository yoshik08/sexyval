// Android web entry (Capacitor, docs/android-port.md B7). Same renderer and design tokens as desktop, mobile shell.
import './install';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../renderer/src/styles.css';
import { MobileShell } from '../renderer/src/shell/MobileShell';
import { backProgress, handleBack, onBackChange } from '../renderer/src/shell/back';
import { SvSystem } from './plugins/svSystem';
import { isLowEndDevice } from '../shared/lowEnd';

declare global {
  interface Window {
    /** Called by the native shell on system Back; false means "nothing left to close: leave the app". */
    __svBack?: () => boolean;
    /** The predictive Back gesture's progress (0–1, or -1 when cancelled), from MainActivity. */
    __svBackProgress?: (p: number) => void;
  }
}
window.__svBack = handleBack;
window.__svBackProgress = backProgress;
// The native Back callback is on only while a web layer wants Back, so the root gets Android's back-to-home animation.
onBackChange((enabled) => void SvSystem.setBack({ enabled }).catch(() => undefined));

// Low-end phones get lightweight mode from the first frame (C7; renderer/src/lib/motion.ts reducedMotion reads it).
if (isLowEndDevice({ deviceMemory: (navigator as { deviceMemory?: number }).deviceMemory, cores: navigator.hardwareConcurrency })) {
  document.documentElement.classList.add('lite');
  document.documentElement.dataset.lowEnd = '1';
}

/** The first paint is never a fallback face (design spec C1): wait briefly for the bundled Geist and Archivo. */
async function fontsReady(): Promise<void> {
  try {
    await Promise.race([Promise.all([document.fonts.load('500 14px "Geist Variable"'), document.fonts.load('700 28px "Archivo Variable"')]), new Promise((r) => setTimeout(r, 600))]);
  } catch {
    /* render anyway */
  }
}

void fontsReady().then(() =>
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <MobileShell />
    </React.StrictMode>,
  ),
);
