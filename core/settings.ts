// App settings, shared by desktop and Android: defaults, validation (the renderer is not trusted to send sane
// values) and the debounced save. Desktop-only fields (stretch, boost, overlay, tray) are kept and ignored on a phone.
import type { Settings } from '../shared/types';
import { dataDir, platform, readJson, writeJson } from './io';
import { CURRENT_SETTINGS_VERSION, loginItemOutOfSync, migrateCache, migrateStartupDefault } from '../shared/settingsMigration';
import { TWEAKS } from '../shared/boost';
import { CACHE_LIMITS } from '../shared/cacheStorage';

const DEFAULTS: Settings = {
  settingsVersion: CURRENT_SETTINGS_VERSION,
  launchAtStartup: true,
  closeToTray: true,
  pollMs: 5000,
  historyQueue: '',
  notifications: true,
  backgroundStore: true,
  liveWatch: false,
  dataSaver: false,
  cacheVideos: false,
  videoCacheMaxMb: 2048,
  cacheLimitMb: 4096,
  hoverPreviews: true,
  soundOn: true,
  appIcon: 'mono',
  platformType: 'PC',
  window: { width: 1280, height: 800 },
  overlayEnabled: true,
  overlayPosition: 'top-center',
  overlayScale: 'medium',
  overlayDisplay: null,
  overlayMatchFound: true,
  overlayRanks: true,
  overlayTab: true,
  henrikKey: '',
  liveDensity: 'auto',
  mmrView: 'auto',
  autoUpdate: true,
  stretchEnabled: false,
  stretchRes: { w: 1440, h: 1080 },
  accountMode: 'follow',
  stretchDevice: null,
  stretchNativeOnAltTab: false,
  boostEnabled: false,
  boostTweaks: {},
  netMode: 'direct',
  proxyUrl: '',
  perfMode: 'auto',
  valWebSync: false,
};

/** Shown instead of the key: the renderer only learns that one is set (and its last 4 characters). */
export const KEY_MASK = '••••';

const ICONS = ['red', 'teal', 'gold', 'mono'] as const;
const PLATFORMS = ['PC', 'xbox', 'playstation'] as const;
const OVERLAY_POSITIONS = ['top-center', 'top-left', 'top-right'] as const;
const OVERLAY_SCALES = ['small', 'medium'] as const;
const DENSITIES = ['auto', 'compact', 'detailed'] as const;
const MMR_VIEWS = ['auto', 'solo', 'team'] as const;
const BOOST_IDS: string[] = TWEAKS.map((t) => t.id);

let current: Settings = DEFAULTS;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners: ((s: Settings, prev: Settings) => void)[] = [];

const file = () => dataDir('settings.json');

/**
 * "Launch at startup" as the OS sees it (desktop: Windows' login item, main/settings.ts). A phone has none: its
 * background work survives a reboot on its own.
 */
export interface LoginItem {
  get(): boolean;
  set(on: boolean): void;
}
let loginItem: LoginItem | null = null;

export async function loadSettings(item: LoginItem | null = null): Promise<Settings> {
  loginItem = item;
  const s = await readJson<Partial<Settings>>(file(), {});
  const migration = migrateStartupDefault(s);
  // Discord Rich Presence was removed in 1.9: drop its old keys so they are never written back.
  for (const k of ['discordEnabled', 'discordClientId', 'discordPrivacy']) delete (s as Record<string, unknown>)[k];
  const defaults = platform().kind === 'android' ? { ...DEFAULTS, cacheVideos: true, videoCacheMaxMb: 1024 } : DEFAULTS;
  const cache = platform().kind === 'android' ? {} : migrateCache(s);
  current = { ...defaults, ...s, ...cache, settingsVersion: migration.settingsVersion, launchAtStartup: migration.launchAtStartup, window: { ...DEFAULTS.window, ...(s.window ?? {}) } };
  // The phone has no "Keep watched videos" switch (Data saver is its off switch), so a cacheVideos: false saved by
  // an older build is the old default, not a choice: watched clips are kept from 2.3 on.
  if (platform().kind === 'android') {
    current.cacheVideos = true;
    if (!s.videoCacheMaxMb || s.videoCacheMaxMb === DEFAULTS.videoCacheMaxMb) current.videoCacheMaxMb = 1024;
  }
  if (loginItem) {
    if (migration.shouldRegister) loginItem.set(current.launchAtStartup);
    // A moved install folder or an auto-update path change can leave the login item disabled without telling us; resync it every start.
    else if (loginItemOutOfSync(loginItem.get(), current.launchAtStartup)) loginItem.set(current.launchAtStartup);
  }
  if (migration.shouldRegister) void writeJson(file(), current);
  return current;
}

export function getSettings(): Settings {
  return current;
}

/** What the renderer gets: the HenrikDev key is masked. */
export function publicSettings(s: Settings = current): Settings {
  return { ...s, henrikKey: s.henrikKey ? KEY_MASK + s.henrikKey.slice(-4) : '' };
}

export function onSettings(fn: (s: Settings, prev: Settings) => void): void {
  listeners.push(fn);
}

/** Validates every field: the renderer is not trusted to send sane values. */
export function updateSettings(patch: Partial<Settings>): Settings {
  const prev = current;
  const next: Settings = { ...current };
  if (typeof patch.launchAtStartup === 'boolean') next.launchAtStartup = patch.launchAtStartup;
  if (typeof patch.closeToTray === 'boolean') next.closeToTray = patch.closeToTray;
  if (typeof patch.notifications === 'boolean') next.notifications = patch.notifications;
  if (typeof patch.backgroundStore === 'boolean') next.backgroundStore = patch.backgroundStore;
  if (typeof patch.liveWatch === 'boolean') next.liveWatch = patch.liveWatch;
  if (typeof patch.dataSaver === 'boolean') next.dataSaver = patch.dataSaver;
  if (typeof patch.cacheVideos === 'boolean') next.cacheVideos = patch.cacheVideos;
  if (typeof patch.hoverPreviews === 'boolean') next.hoverPreviews = patch.hoverPreviews;
  if (typeof patch.soundOn === 'boolean') next.soundOn = patch.soundOn;
  if (typeof patch.videoCacheMaxMb === 'number' && Number.isFinite(patch.videoCacheMaxMb)) next.videoCacheMaxMb = Math.min(51200, Math.max(256, Math.round(patch.videoCacheMaxMb)));
  if (typeof patch.cacheLimitMb === 'number' && CACHE_LIMITS.includes(patch.cacheLimitMb)) {
    next.cacheLimitMb = patch.cacheLimitMb;
    next.videoCacheMaxMb = patch.cacheLimitMb / 2;
  }
  if (typeof patch.pollMs === 'number' && Number.isFinite(patch.pollMs)) next.pollMs = Math.min(30_000, Math.max(2000, Math.round(patch.pollMs)));
  if (typeof patch.historyQueue === 'string' && /^[a-z0-9_]{0,32}$/i.test(patch.historyQueue)) next.historyQueue = patch.historyQueue;
  if (ICONS.includes(patch.appIcon as any)) next.appIcon = patch.appIcon!;
  if (PLATFORMS.includes(patch.platformType as any)) next.platformType = patch.platformType!;
  if (patch.window && typeof patch.window === 'object') next.window = { ...current.window, ...patch.window };
  if (typeof patch.overlayEnabled === 'boolean') next.overlayEnabled = patch.overlayEnabled;
  if (OVERLAY_POSITIONS.includes(patch.overlayPosition as any)) next.overlayPosition = patch.overlayPosition!;
  if (OVERLAY_SCALES.includes(patch.overlayScale as any)) next.overlayScale = patch.overlayScale!;
  if (patch.overlayDisplay === null || (typeof patch.overlayDisplay === 'number' && Number.isSafeInteger(patch.overlayDisplay))) next.overlayDisplay = patch.overlayDisplay;
  if (typeof patch.overlayMatchFound === 'boolean') next.overlayMatchFound = patch.overlayMatchFound;
  if (typeof patch.overlayRanks === 'boolean') next.overlayRanks = patch.overlayRanks;
  if (typeof patch.overlayTab === 'boolean') next.overlayTab = patch.overlayTab;
  if (DENSITIES.includes(patch.liveDensity as any)) next.liveDensity = patch.liveDensity!;
  if (MMR_VIEWS.includes(patch.mmrView as any)) next.mmrView = patch.mmrView!;
  if (typeof patch.autoUpdate === 'boolean') next.autoUpdate = patch.autoUpdate;
  if (patch.accountMode === 'follow' || patch.accountMode === 'pinned') next.accountMode = patch.accountMode;
  if (typeof patch.stretchEnabled === 'boolean') next.stretchEnabled = patch.stretchEnabled;
  if (typeof patch.stretchNativeOnAltTab === 'boolean') next.stretchNativeOnAltTab = patch.stretchNativeOnAltTab;
  const r = patch.stretchRes;
  if (r && Number.isInteger(r.w) && Number.isInteger(r.h) && r.w >= 640 && r.w <= 7680 && r.h >= 480 && r.h <= 4320) next.stretchRes = { w: r.w, h: r.h };
  if (patch.stretchDevice === null || (typeof patch.stretchDevice === 'string' && /^\\\\\.\\DISPLAY\d{1,2}$/.test(patch.stretchDevice))) next.stretchDevice = patch.stretchDevice;
  if (typeof patch.boostEnabled === 'boolean') next.boostEnabled = patch.boostEnabled;
  if (patch.boostTweaks && typeof patch.boostTweaks === 'object') {
    const t: Record<string, boolean> = { ...current.boostTweaks };
    for (const [k, v] of Object.entries(patch.boostTweaks)) if (BOOST_IDS.includes(k) && typeof v === 'boolean') t[k] = v;
    next.boostTweaks = t;
  }
  // The masked value comes back unchanged from the form; only a real edit replaces the key.
  if (patch.netMode === 'direct' || patch.netMode === 'fallback' || patch.netMode === 'proxy') next.netMode = patch.netMode;
  // Shape only; parseProxy (shared/netRoute.ts) enforces loopback when the route is used and in Settings.
  if (typeof patch.proxyUrl === 'string' && patch.proxyUrl.length <= 200 && /^[!-~]*$/.test(patch.proxyUrl.trim())) next.proxyUrl = patch.proxyUrl.trim();
  if (patch.perfMode === 'auto' || patch.perfMode === 'always' || patch.perfMode === 'normal') next.perfMode = patch.perfMode;
  // Persistable, but the renderer flips it only through val:connect (consent-gated) / val:disconnect; see valWebSync.ts.
  if (typeof patch.valWebSync === 'boolean') next.valWebSync = patch.valWebSync;
  if (typeof patch.henrikKey === 'string' && patch.henrikKey.length <= 200 && !patch.henrikKey.startsWith(KEY_MASK)) next.henrikKey = patch.henrikKey.trim();
  if (next.launchAtStartup !== current.launchAtStartup) loginItem?.set(next.launchAtStartup);
  current = next;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void writeJson(file(), current), 300);
  for (const l of listeners) l(current, prev);
  return current;
}
