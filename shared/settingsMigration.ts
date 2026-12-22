/** Bump whenever a one-time migration is added below. */
export const CURRENT_SETTINGS_VERSION = 2;

export interface StartupMigrationResult {
  settingsVersion: number;
  launchAtStartup: boolean;
  /** True exactly once: the run that should push `launchAtStartup` to Windows' login items. */
  shouldRegister: boolean;
}

/**
 * Installs before 1.3 never wrote a `settingsVersion`, and that covers both a truly fresh install
 * (no settings file at all, so `raw` is `{}`) and an upgrade from a version that defaulted
 * `launchAtStartup` to false. Either way, force it on once and bump the version; from then on
 * (version already current) whatever the user has chosen sticks.
 */
export function migrateStartupDefault(raw: { settingsVersion?: number; launchAtStartup?: boolean }): StartupMigrationResult {
  if (typeof raw.settingsVersion === 'number' && raw.settingsVersion >= CURRENT_SETTINGS_VERSION) {
    return { settingsVersion: raw.settingsVersion, launchAtStartup: raw.launchAtStartup ?? true, shouldRegister: false };
  }
  return { settingsVersion: CURRENT_SETTINGS_VERSION, launchAtStartup: true, shouldRegister: true };
}

/** Windows disables a login item it can't find (moved install folder, changed update path) without telling the app; resync on every start. */
export function loginItemOutOfSync(gotOpenAtLogin: boolean, wantOpenAtLogin: boolean): boolean {
  return gotOpenAtLogin !== wantOpenAtLogin;
}

/** Video cache size before 3.0, when it was the only limit. */
const OLD_VIDEO_MB = 2048;

export interface CacheSettings {
  cacheVideos: boolean;
  /** One limit for everything cached: half videos, a quarter images, a quarter data (3.0). */
  cacheLimitMb: number;
  videoCacheMaxMb: number;
}

/**
 * Desktop 3.0: one cache limit instead of a video limit. A fresh install keeps watched videos, 512 MB in all. An
 * upgrade keeps its choice (off stays off) and its video allowance: the total becomes twice that, so the video half
 * is exactly what it was, custom sizes past the new range included.
 */
export function migrateCache(raw: Partial<CacheSettings>): CacheSettings {
  if (!Object.keys(raw).length) return { cacheVideos: true, cacheLimitMb: 512, videoCacheMaxMb: 256 };
  const size = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
  const cacheLimitMb = size(raw.cacheLimitMb) ? raw.cacheLimitMb : 2 * (size(raw.videoCacheMaxMb) ? raw.videoCacheMaxMb : OLD_VIDEO_MB);
  return { cacheVideos: raw.cacheVideos ?? false, cacheLimitMb, videoCacheMaxMb: cacheLimitMb / 2 };
}
