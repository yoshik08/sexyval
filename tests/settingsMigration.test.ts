import { describe, expect, it } from 'vitest';
import { CURRENT_SETTINGS_VERSION, loginItemOutOfSync, migrateCache, migrateStartupDefault } from '../shared/settingsMigration';

describe('startup default migration', () => {
  it('fresh install (no file, so raw is {}) gets launchAtStartup forced on and registered', () => {
    expect(migrateStartupDefault({})).toEqual({ settingsVersion: CURRENT_SETTINGS_VERSION, launchAtStartup: true, shouldRegister: true });
  });

  it('a pre-1.3 install with no settingsVersion gets forced on once, even if the user had it off', () => {
    expect(migrateStartupDefault({ launchAtStartup: false })).toEqual({ settingsVersion: CURRENT_SETTINGS_VERSION, launchAtStartup: true, shouldRegister: true });
  });

  it('an install already at the current version keeps the user choice and does not re-register', () => {
    expect(migrateStartupDefault({ settingsVersion: CURRENT_SETTINGS_VERSION, launchAtStartup: false })).toEqual({
      settingsVersion: CURRENT_SETTINGS_VERSION,
      launchAtStartup: false,
      shouldRegister: false,
    });
    expect(migrateStartupDefault({ settingsVersion: CURRENT_SETTINGS_VERSION, launchAtStartup: true })).toEqual({
      settingsVersion: CURRENT_SETTINGS_VERSION,
      launchAtStartup: true,
      shouldRegister: false,
    });
  });

  it('a future version (newer app ran once, then an older build runs) is left alone, not downgraded', () => {
    expect(migrateStartupDefault({ settingsVersion: CURRENT_SETTINGS_VERSION + 1, launchAtStartup: false })).toEqual({
      settingsVersion: CURRENT_SETTINGS_VERSION + 1,
      launchAtStartup: false,
      shouldRegister: false,
    });
  });
});

describe('login item resync', () => {
  it('flags a mismatch either direction', () => {
    expect(loginItemOutOfSync(false, true)).toBe(true);
    expect(loginItemOutOfSync(true, false)).toBe(true);
  });
  it('matching state needs no resync', () => {
    expect(loginItemOutOfSync(true, true)).toBe(false);
    expect(loginItemOutOfSync(false, false)).toBe(false);
  });
});

describe('offline cache settings (3.0.0)', () => {
  it('a fresh install saves clips, 512 MB in all, half of it for clips', () => {
    expect(migrateCache({})).toEqual({ cacheVideos: true, cacheLimitMb: 512, videoCacheMaxMb: 256 });
  });
  it('an upgrade keeps "off" and never shrinks the old 2 GB clip allowance or a larger custom one', () => {
    expect(migrateCache({ cacheVideos: false, videoCacheMaxMb: 2048 })).toEqual({ cacheVideos: false, cacheLimitMb: 4096, videoCacheMaxMb: 2048 });
    expect(migrateCache({ hoverPreviews: true } as never).videoCacheMaxMb).toBe(2048);
    expect(migrateCache({ cacheVideos: true, videoCacheMaxMb: 10_000 })).toEqual({ cacheVideos: true, cacheLimitMb: 20_000, videoCacheMaxMb: 10_000 });
  });
  it('a chosen limit survives the next start, damaged numbers fall back', () => {
    expect(migrateCache({ cacheVideos: true, cacheLimitMb: 64, videoCacheMaxMb: 32 }).cacheLimitMb).toBe(64);
    expect(migrateCache({ cacheVideos: true, cacheLimitMb: NaN, videoCacheMaxMb: -1 }).cacheLimitMb).toBe(4096);
  });
});
