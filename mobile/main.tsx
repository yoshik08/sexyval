// Android web entry (Capacitor, docs/android-port.md B7). Same renderer and design tokens as desktop, mobile shell.
import './install';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../renderer/src/styles.css';
import { MobileShell } from '../renderer/src/shell/MobileShell';
import { handleBack } from '../renderer/src/shell/back';

declare global {
  interface Window {
    /** Called by the native shell on system Back; false means "nothing left to close: leave the app". */
    __svBack?: () => boolean;
  }
}
window.__svBack = handleBack;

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
