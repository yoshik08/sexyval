/**
 * Running in the Android shell (mobile/install.ts sets html.m-shell before any renderer module loads). Hides what a
 * phone can't do: the Windows tray and login item, the over-the-game overlay, the video cache, the desktop updater,
 * Stretch, Boost and the performance mode (docs/android-port.md B6).
 */
export const onPhone = typeof document !== 'undefined' && document.documentElement.classList.contains('m-shell');
