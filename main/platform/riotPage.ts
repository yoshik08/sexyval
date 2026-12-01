// Riot's purchase-history page on desktop (core/services/spending.ts RiotPageHost): a visible window on its own
// persistent partition (a sign-in there is remembered), and never-shown windows on an account's saved sign-in.
import { BrowserWindow } from 'electron';
import type { PageResult, RiotPageHost } from '../../core/services/spending';

const SUPPORT = 'https://support.riotgames.com/';
/** The visible window's jar ('support'); an account's jar is its sign-in partition. */
const partition = (jar: string) => (jar === 'support' ? 'persist:riot-support' : jar);

export function desktopRiotPage(parent: () => BrowserWindow | null): RiotPageHost {
  let win: BrowserWindow | null = null;

  /** In the sign-in window, a page that isn't Riot support yet means the user is mid sign-in: leave it alone. */
  const run = async (w: BrowserWindow, script: string): Promise<PageResult> => {
    if (!w.webContents.getURL().startsWith(SUPPORT)) return { ok: false, code: 'signin' };
    return (await w.webContents.executeJavaScript(script, true)) as PageResult;
  };

  return {
    open(url, onSupportPage, onClosed) {
      if (win && !win.isDestroyed()) {
        win.focus();
        return;
      }
      win = new BrowserWindow({
        width: 1100,
        height: 820,
        parent: parent() ?? undefined,
        title: 'Riot purchase history',
        autoHideMenuBar: true,
        backgroundColor: '#000000',
        webPreferences: { partition: partition('support'), contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      const w = win;
      w.webContents.setWindowOpenHandler(({ url: next }) => {
        // Keep Riot's own pages (login, support) in this window; nothing else opens.
        if (/^https:\/\/([a-z0-9-]+\.)*riotgames\.com\//i.test(next)) void w.loadURL(next);
        return { action: 'deny' };
      });
      w.on('closed', () => {
        win = null;
        onClosed();
      });
      w.webContents.on('did-finish-load', () => {
        if (!w.isDestroyed() && w.webContents.getURL().startsWith(SUPPORT)) onSupportPage();
      });
      void w.loadURL(url).catch(() => undefined);
    },
    isOpen: () => !!win && !win.isDestroyed(),
    close: () => {
      if (win && !win.isDestroyed()) win.close();
    },
    runInOpen: (script) => (win && !win.isDestroyed() ? run(win, script) : Promise.resolve({ ok: false, code: 'signin' })),
    /** A never-shown window on the jar that loads the support page, runs the fetch and closes. */
    async runHidden(url, script, jar) {
      const w = new BrowserWindow({ show: false, width: 1000, height: 800, webPreferences: { partition: partition(jar), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.webContents.setAudioMuted(true);
      const kill = setTimeout(() => !w.isDestroyed() && w.destroy(), 120_000);
      try {
        await w.loadURL(url).catch(() => undefined); // a redirect can abort the first load; run() checks the URL
        return await Promise.race([run(w, script), new Promise<PageResult>((res) => setTimeout(() => res({ ok: false, code: 'timeout' }), 75_000))]);
      } finally {
        clearTimeout(kill);
        if (!w.isDestroyed()) w.destroy();
      }
    },
  };
}
