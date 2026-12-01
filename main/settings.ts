// Settings live in core/settings.ts (shared with Android); desktop adds Windows' login item ("Launch at startup").
import { app } from 'electron';
import './platform/desktop';
import { loadSettings as loadCore, type LoginItem } from '../core/settings';

export { getSettings, onSettings, publicSettings, updateSettings, KEY_MASK } from '../core/settings';

/** Started by Windows with --hidden: the app begins in the tray. Only a packaged build registers itself. */
const windowsLoginItem: LoginItem = {
  get: () => app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin,
  set: (on) => app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] }),
};

export function loadSettings() {
  return loadCore(app.isPackaged ? windowsLoginItem : null);
}
