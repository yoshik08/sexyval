import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, nativeTheme, Notification, screen, shell, Tray, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import type { AppState, Phase, Settings, Toast } from '../shared/types';
import { registerSchemes, handleApp, handleAssets, handleVideos, handleLocal, fetchVideo } from './protocol';
import { VideoStore } from './videoStore';
import { DiskCache, budgets } from './services/diskCache';
import { createViewCache, loadLastAccount, saveLastAccount, type LastAccount } from './services/desktopCache';
import { SavedApp } from '../core/savedApp';
import { readJson, writeJson } from './paths';
import { loadSettings, getSettings, updateSettings, onSettings, publicSettings } from './settings';
import { dataDir } from './paths';
import { log } from './log';
import { applyAppIcon, APP_ID } from './appIcon';
import { createApp, type App } from '../core/app';
import { desktopRiotPage } from './platform/riotPage';
import { defaultLockfilePath, defaultShooterLogPath, defaultVaultDir, demosDir } from './riot/localPaths';
import { AgentSelectOverlay, listDisplays } from './overlay';
import { RosterOverlay } from './rosterOverlay';
import { TabHold } from './tabHold';
import { helperExe } from './services/gameSystem';
import { promises as fsp } from 'node:fs';
import { ShopService } from './services/shop';
import { AccountManager, REAL_AUTH_URLS, type AuthUrls } from './auth/accounts';
import { GameLoop } from './loop';
import { ValWebSync } from './services/valWebSync';
import { artBytesFrom } from './artGuard';
import { createSystemServices, uninstallCleanup, type SystemServices } from './services/gameSystem';
import os from 'node:os';
import { RiotEvents } from './riot/events';
import { defaultValorantConfigDir, detectDisplayMode } from './services/displayMode';
import type { DisplayMode } from '../shared/fullscreen';
import type { MockHandle, MockPhase } from '../mock/server';
import { AppUpdater, RELEASES_URL } from './update';
import { ResumeStore } from './services/resume';
import type { ResumeFile } from '../shared/update';
import { WarpService } from './services/warp';
import { VaultService } from './services/vault';
import { writeListeners } from './paths';
import { NetRouter } from './riot/netRoute';
import { liteActive, PerfSampler } from './services/perf';
import type { PerfStatus } from '../shared/features';

const MOCK = process.env.MOCK === '1';
const SHOTS = process.env.SEXYVAL_SCREENSHOTS || process.env.SEXYVAL_LIVE_SHOTS;
if (MOCK) app.setPath('userData', path.join(app.getPath('appData'), 'SexyVal-mock'));
// Dev aid: run a separate profile (its own single-instance lock) next to an installed copy.
if (process.env.SEXYVAL_USER_DATA) app.setPath('userData', path.resolve(process.env.SEXYVAL_USER_DATA));

registerSchemes();
// Screenshot mode: keep painting even when the window is behind other windows.
if (SHOTS) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let loop: GameLoop | null = null;
let shop: ShopService | null = null;
let valWebSync: ValWebSync | null = null;
const overlay = new AgentSelectOverlay(getSettings);
let tabHold: TabHold | null = null;
// Ranks overlay. Tab is read only during a match (watchTab), never in mock mode: screenshots simulate it.
const rosterOverlay = new RosterOverlay(getSettings, (on) => {
  if (MOCK) return;
  if (on) (tabHold ??= new TabHold(helperExe(), (held) => rosterOverlay.setTab(held))).start();
  else tabHold?.stop();
});
let mock: MockHandle | null = null;
let accounts: AccountManager | null = null;
let events: RiotEvents | null = null;
let displayMode: DisplayMode | null = null;
let fullscreenWarned = false;
let valorantConfigDir = defaultValorantConfigDir();
/** The portable app (core/app.ts), once services have started. */
let coreApp: App | null = null;
const recentToasts = new Map<string, number>();
const rpc: Record<string, (...args: any[]) => unknown> = {};
/** Settles when the services behind the RPCs run (or failed to start): the window loads while they start. */
let servicesUp: () => void = () => undefined;
const servicesReady = new Promise<void>((r) => (servicesUp = r));
/** Disposable files (saved views, art, skin videos) and their one size limit (Settings > General > Offline cache). */
const disk = new DiskCache(app.getPath('userData'), () => getSettings().cacheLimitMb);
const videos = new VideoStore({
  dir: dataDir('videos'),
  saving: () => getSettings().cacheVideos && !getSettings().dataSaver,
  background: () => !quiet,
  maxBytes: () => budgets(getSettings().cacheLimitMb).videos,
  fetch: fetchVideo,
  index: disk,
});
let saved: SavedApp | null = null;
/** Whose data to show before Riot has answered, or while it can't: the account last on screen. */
let lastAccount: LastAccount | null = null;
/** Last work before the app exits (archives, native display, session tweaks). Awaited, max 8 s. */
const beforeQuit: (() => Promise<void>)[] = [];
let systems: SystemServices | null = null;
/** Lightweight mode (Settings > Performance, or Boost's "quiet" tweak): SexyVal gets out of the way. */
let quiet = false;
/** Boost's quiet tweak is applied (game running + tweak on). */
let boostQuiet = false;
/** Work postponed while lightweight (runs when it ends). */
const deferred = new Map<string, () => void>();
let gameRunning = (): boolean => false;

function setQuiet(on: boolean): void {
  boostQuiet = on;
  applyLite();
}

function deferWhileLite(name: string, fn: () => void): void {
  if (!quiet) return fn();
  deferred.set(name, fn);
}

/** Recomputes lightweight mode from the setting, the Valorant process and Boost. */
function applyLite(): void {
  const on = liteActive(process.env.SEXYVAL_PERF_MODE === 'always' || process.env.SEXYVAL_PERF_MODE === 'normal' ? (process.env.SEXYVAL_PERF_MODE as 'always' | 'normal') : getSettings().perfMode, gameRunning(), boostQuiet);
  if (on === quiet) return;
  quiet = on;
  win?.webContents.setBackgroundThrottling(on || !SHOTS);
  const level = on ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL;
  for (const m of app.getAppMetrics()) {
    try {
      os.setPriority(m.pid, level);
    } catch {
      // a process that just exited
    }
  }
  send('quiet', on);
  log.info(`lightweight mode ${on ? 'on' : 'off'}`);
  if (!on) {
    const jobs = [...deferred.values()];
    deferred.clear();
    // Resume deferred work one at a time, not in a burst right as the game closes.
    jobs.forEach((j, i) => setTimeout(j, 5_000 + i * 3_000).unref?.());
  }
}
let resume: ResumeStore | null = null;
let resumed: ResumeFile | null = null;
let updater: AppUpdater | null = null;
let warpService: WarpService | null = null;
const perfSampler = new PerfSampler();
let pushHealth: () => void = () => undefined;
let vault: VaultService | null = null;
let recoveredNote = '';

function relaunchSoon(msg: string): void {
  toast('info', msg);
  setTimeout(() => {
    quitting = true;
    app.relaunch();
    app.exit(0);
  }, 1500);
}

/** Side calibration was removed (the rule is hardcoded now); delete what it stored. Nothing to do once gone. */
async function removeOldCalibrationData(): Promise<void> {
  for (const f of ['calibration.json', 'observations.json', 'snapshots.json']) {
    const p = dataDir(f);
    try {
      await fsp.rm(p);
      log.info(`removed old ${f}`);
    } catch {
      // already gone
    }
  }
}

function iconPath(name = getSettings().appIcon): string {
  return path.join(app.getAppPath(), 'build', 'icons', `${name}.png`);
}

function send(channel: string, payload: unknown): void {
  // The saved copy replaces an empty answer, and full answers are saved (core/savedApp.ts).
  const out = saved?.outgoing(channel, payload);
  if (out && !out.send) return;
  if (out) payload = out.value;
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// Game state is pushed after every poll (1-5 s). Only a real change reaches the renderer (lastPollAt is
// the only field that moves on a quiet poll and nothing shows it), and nothing is sent while the window
// is hidden or minimized: the newest state goes out the moment it is shown again.
let stateKey = '';
let heldState: AppState | null = null;
/** Offline or still connecting: the saved account unlocks browsing. The status stays as it is, so nothing looks live. */
function shownState(s: AppState): AppState {
  if (s.conn.puuid || !saved?.owner) return s;
  return { ...s, conn: { ...s.conn, puuid: saved.owner, account: s.conn.account ?? (lastAccount?.puuid === saved.owner ? lastAccount.label : undefined) } };
}
function sendState(raw: AppState): void {
  const s = shownState(raw);
  const key = JSON.stringify(s, (k, v) => (k === 'lastPollAt' ? undefined : v));
  if (key === stateKey) return;
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) {
    heldState = raw;
    return;
  }
  stateKey = key;
  heldState = null;
  win.webContents.send('state', s);
}
function flushHeldState(): void {
  if (heldState) sendState(heldState);
}

function toast(level: Toast['level'], message: string): void {
  const now = Date.now();
  if (now - (recentToasts.get(message) ?? 0) < 30_000) return;
  recentToasts.set(message, now);
  send('toast', { id: `${now}-${Math.random().toString(36).slice(2, 7)}`, level, message, at: now } satisfies Toast);
}

function notify(title: string, body: string): void {
  toast('info', `${title}: ${body}`);
  if (getSettings().notifications && Notification.isSupported()) new Notification({ title, body, icon: iconPath() }).show();
}

function trusted(e: IpcMainInvokeEvent): boolean {
  return (e.senderFrame?.url ?? '').startsWith('app://sexyval/');
}

function handle(channel: string, fn: (...args: any[]) => unknown): void {
  ipcMain.handle(channel, (e, ...args) => {
    if (!trusted(e)) throw new Error('untrusted sender');
    return fn(...args);
  });
}

function createWindow(): BrowserWindow {
  const s = getSettings().window;
  const onScreen =
    s.x != null &&
    s.y != null &&
    screen.getAllDisplays().some((d) => s.x! >= d.bounds.x - 50 && s.y! >= d.bounds.y - 50 && s.x! < d.bounds.x + d.bounds.width && s.y! < d.bounds.y + d.bounds.height);
  // Capture runs render off-screen: even an inactive window on screen covers the game being played.
  // SEXYVAL_SHOTS_VISIBLE=1 puts it back on screen for watching a run.
  const offscreen = !!SHOTS && process.env.SEXYVAL_SHOTS_VISIBLE !== '1';
  // Started at Windows login (--hidden), or relaunching hidden after a silent update, with close-to-tray on: stay in the tray until clicked.
  const startHidden = !SHOTS && (process.argv.includes('--hidden') || !!resumed?.hiddenInTray) && getSettings().closeToTray;
  const w = new BrowserWindow({
    width: Math.max(1100, s.width),
    height: Math.max(680, s.height),
    x: offscreen ? -20000 : onScreen ? s.x : undefined,
    y: offscreen ? 0 : onScreen ? s.y : undefined,
    skipTaskbar: offscreen,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    // A window that starts in the tray must not paint: Electron's default kept it "visible", so the Live
    // radar and status animations ran at full frame rate in the tray (~2% CPU in the GPU process).
    paintWhenInitiallyHidden: !startHidden,
    backgroundColor: '#000000',
    title: 'SexyVal',
    icon: iconPath(),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#000000', symbolColor: '#a1a1a6', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
      backgroundThrottling: !SHOTS,
    },
  });
  if (s.maximized && !offscreen) w.maximize();
  w.removeMenu();
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://sexyval/')) e.preventDefault();
  });
  // Capture modes must never take focus: a focused test window catches keystrokes meant for the game.
  w.once('ready-to-show', () => (SHOTS || process.env.SEXYVAL_SHOW_INACTIVE === '1' ? w.showInactive() : startHidden ? undefined : w.show()));
  const saveBounds = () => {
    if (w.isDestroyed() || w.isMinimized()) return;
    const maximized = w.isMaximized();
    const b = maximized ? getSettings().window : w.getNormalBounds();
    updateSettings({ window: { width: b.width, height: b.height, x: b.x, y: b.y, maximized } });
  };
  // Boost quiet mode: a minimized window goes to the tray while Valorant runs.
  w.on('minimize', () => {
    if (boostQuiet && tray) w.hide();
  });
  w.on('resize', saveBounds);
  w.on('move', saveBounds);
  w.on('show', flushHeldState);
  w.on('restore', flushHeldState);
  // A reload (dev) or a renderer crash recovery starts from nothing: resend the next state in full.
  w.webContents.on('did-finish-load', () => {
    stateKey = '';
    if (loop) sendState(loop.state);
  });
  w.on('close', (e) => {
    if (!quitting && getSettings().closeToTray && !SHOTS) {
      e.preventDefault();
      w.hide();
    }
  });
  void w.loadURL('app://sexyval/index.html');
  return w;
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 }));
  tray.setToolTip('SexyVal');
  tray.on('click', () => (win?.isVisible() && win.isFocused() ? win.hide() : showMain()));
  updateTrayMenu();
}

function showMain(): void {
  win?.show();
  win?.focus();
}

/** Rebuilt whenever the overlay setting changes so the checkbox stays in sync. */
function updateTrayMenu(): void {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show SexyVal', click: showMain },
      { label: 'Agent select overlay', type: 'checkbox', checked: getSettings().overlayEnabled, click: (item) => void updateSettings({ overlayEnabled: item.checked }) },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

// Tray text + display-mode check follow the phase.
let lastPhaseKey = '';
function onPhase(s: AppState): void {
  const key = `${s.conn.message}|${s.conn.valorant}`;
  if (key === lastPhaseKey) return;
  lastPhaseKey = key;
  tray?.setToolTip(s.conn.status === 'connected' ? `SexyVal · ${s.conn.message}` : 'SexyVal');
  if (s.conn.valorant) void checkDisplayMode();
}

async function startServices(): Promise<void> {
  let lockfilePath: string | undefined;
  let overrideGlz: string | undefined;
  let overridePd: string | undefined;
  let overrideShared: string | undefined;
  let authUrls: AuthUrls = REAL_AUTH_URLS;
  let shooterLogPath: string | undefined;
  if (MOCK) {
    const { startMockServer } = await import('../mock/server');
    const durations = process.env.MOCK_FAST === '1' ? { idle: 6000, queue: 4000, pregame: 12000, ingame: 10000 } : undefined;
    mock = await startMockServer({ quiet: false, durations });
    lockfilePath = mock.lockfilePath;
    overrideGlz = `${mock.base}/glz`;
    overridePd = `${mock.base}/pd`;
    overrideShared = `${mock.base}/shared`;
    shooterLogPath = path.join(app.getPath('temp'), 'sexyval-mock', 'no-shooter-log');
    authUrls = {
      authorize: `${mock.base}/__auth/authorize`,
      entitlements: `${mock.base}/__auth/entitlements`,
      userinfo: `${mock.base}/__auth/userinfo`,
      geo: `${mock.base}/__auth/geo`,
    };
    if (process.env.MOCK_PHASE) mock.setPhase(process.env.MOCK_PHASE as MockPhase, 20_000);
    valorantConfigDir = mock.valorantConfigDir;
  }

  accounts = new AccountManager(
    dataDir('accounts.json'),
    authUrls,
    () => {
      pickOwner();
      send('accounts', accounts?.list());
      pushHealth();
    },
    (label) => {
      send('alert', { kind: 'session-expired', label });
      notify('Sign-in needed', `${label}: Riot asked for a new login. Your account and its data are kept.`);
    },
    // Every working re-auth refreshes the Riot cookies: hand the fresh set to the web store.
    { onSignedIn: ({ puuid }) => valWebSync?.onReauth(puuid) },
  );
  await accounts.load();
  // Saved views first: they can be shown before anything below has reached Riot.
  await disk.load();
  lastAccount = await loadLastAccount();
  const local = lockfilePath ?? defaultLockfilePath();
  const clientRunning = await fsp.access(local).then(() => true, () => false);
  const cache = createViewCache(disk, () => coreApp?.session.region ?? lastAccount?.region);
  const connecting = () => !coreApp || coreApp.loop.state.conn.status === 'connecting';
  saved = new SavedApp(cache, {
    prefix: MOCK ? 'mock' : 'riot',
    emit: send,
    online: () => net.isOnline(),
    busy: () => quiet,
    localWishlist: true,
    settle: async (until) => {
      for (let i = 0; i < 200 && connecting(); i++) {
        if (until === 'owner' ? saved?.owner : coreApp?.session.puuid === saved?.owner && coreApp?.session.ready) return;
        await new Promise((r) => setTimeout(r, 50));
      }
    },
    missing: (method) => `unknown rpc ${method}`,
    onRemoved: (puuid) => {
      removedAccount = puuid;
      if (lastAccount?.puuid === puuid) void saveLastAccount((lastAccount = null));
      pickOwner();
    },
    storage: async (clear, limit) => {
      if (limit) updateSettings({ cacheLimitMb: limit });
      if (clear === 'all' || clear === 'Videos') videos.stop();
      return disk.info(clear);
    },
    ids: {
      load: () => readJson<Record<string, string>>(dataDir('views', 'Players', 'ids.json'), {}),
      save: (v) => void writeJson(dataDir('views', 'Players', 'ids.json'), v).catch(() => undefined),
    },
  });
  // The Riot Client says who is playing within a moment; only without it is the last account shown straight away.
  if (clientRunning && getSettings().accountMode !== 'pinned') setTimeout(() => pickOwner(true), 1500).unref?.();
  else pickOwner(true);
  writeListeners.add((f) => void disk.noteFile(f));
  beforeQuit.push(async () => {
    videos.stop();
    await cache.flush();
    await disk.flush();
  });
  // After the first screens are up; lightweight mode puts it off until the game closes.
  setTimeout(() => deferWhileLite('cache-scan', () => void disk.scan().catch((e) => log.warn('cache scan', e))), 12_000).unref?.();
  // Smart Store Sync route (Settings > Network): store requests only; sign-in never uses it.
  const netRouter = new NetRouter(() => ({ mode: getSettings().netMode, proxyUrl: getSettings().proxyUrl }), undefined, () => pushHealth());
  const mockHandle = mock;

  // Everything portable (services, RPCs, the game loop) is core/app.ts; this is the desktop shell around it.
  const core = await createApp({
    mock: MOCK,
    mockData: MOCK
      ? { shopHistory: async () => (await import('../mock/shopSeed')).mockShopHistory(), riotHistory: () => import('../mock/spending').then((m) => m.MOCK_RIOT_HISTORY) }
      : undefined,
    accounts,
    userinfoUrl: authUrls.userinfo,
    session: { onAccount: (p) => ((sessionAccount = p), pickOwner()), lockfilePath: local, shooterLogPath: shooterLogPath ?? defaultShooterLogPath(), overrideGlz, overridePd, overrideShared },
    offersBase: MOCK && mockHandle ? `${mockHandle.base}/henrik` : undefined,
    route: netRouter,
    riotPage: desktopRiotPage(() => win),
    // The svasset:// disk cache (handleAssets): pictures already on screen are checked without a download.
    artBytes: artBytesFrom(dataDir('assets', 'img')),
    vault,
    demosDir: demosDir(),
    beforeQuit,
    emit: send,
    emitState: sendState,
    toast,
    notify,
    // A slow or rate limited Riot: show what arrived and offer the rest, like Android's Career.
    profileDeadlineMs: 14_000,
    profileParts: true,
    quiet: () => quiet,
    deferWhileLite,
    onState: (s) => {
      saved?.onState(s);
      rememberAccount(s);
      overlay.update(s);
      rosterOverlay.update(s);
      onPhase(s);
    },
    eventsState: () => events?.state ?? 'off',
    // Manual reconnect also restarts the Riot Client's event socket.
    reconnect: () => {
      events?.stop();
      events?.start();
    },
    warpInfo: async () => (await warpService?.modeInfo()) ?? { installed: false },
    onLineupDir: (dir) => handleLocal(dir),
    onUiReport: (r) => resume?.report(r),
    openExternal: (url) => shell.openExternal(url),
    clipboard: (text) => clipboard.writeText(text),
    async saveFile(r) {
      const res = await dialog.showSaveDialog(win!, { title: r.title, defaultPath: r.name, filters: [{ name: r.ext === 'sxyval' ? 'SexyVal vault' : r.ext.toUpperCase(), extensions: [r.ext] }] });
      if (res.canceled || !res.filePath) return null;
      await fsp.writeFile(res.filePath, r.data);
      return res.filePath;
    },
    async openFile(r) {
      const res = await dialog.showOpenDialog(win!, { title: r.title, properties: ['openFile'], filters: [{ name: r.image ? 'Images' : 'SexyVal vault or backup', extensions: r.exts }] });
      const file = res.canceled ? undefined : res.filePaths[0];
      if (!file) return null;
      // Checked before reading so a huge file is never loaded just to be refused.
      if ((await fsp.stat(file)).size > r.maxBytes) throw new Error(r.image ? 'Image too large (15 MB max)' : 'File too large');
      return { name: path.basename(file), data: new Uint8Array(await fsp.readFile(file)) };
    },
    relaunch: relaunchSoon,
  });
  coreApp = core;
  saved.attach(core);
  // Attached after the account was picked: what the window asked for meanwhile is sent now.
  if (saved.owner) {
    send('shop', saved.shop());
    send('wishlist', core.shop.wish.ids(saved.owner));
  }
  servicesUp();
  loop = core.loop;
  shop = core.shop;
  valWebSync = core.valWebSync;
  pushHealth = core.pushHealth;
  if (process.env.SEXYVAL_PERF_LOG) perfSampler.startLog(process.env.SEXYVAL_PERF_LOG, () => (quiet ? 'lite' : 'normal'));
  // Instant phase changes from the Riot Client's own event socket; polling stays as the fallback.
  events = new RiotEvents(
    () => core.session.lockInfo,
    (uri) => {
      log.info(`event ${uri.replace(/[0-9a-f-]{36}/gi, '…')}`);
      loop?.nudge(uri);
    },
    () => loop?.requestEmit(),
  );
  events.start();

  Object.assign(rpc, {
    // ---- desktop only ----
    'overlay:displayMode': () => checkDisplayMode().then(() => displayMode),
    'overlay:displays': () => listDisplays(),
    'vault:openFolder': () => (vault ? shell.openPath(vault.root) : undefined),
    'replays:reveal': async (id: unknown) => {
      const f = typeof id === 'string' && id.length <= 64 && id ? await core.replays.filePath(id) : null;
      if (f) shell.showItemInFolder(f);
      else await shell.openPath(demosDir());
    },
    'update:status': () => updater?.status,
    'update:check': () => updater?.checkNow(),
    'update:install': () => updater?.installNow(),
    'update:openReleases': () => shell.openExternal(RELEASES_URL),
  });

  // Stretch + Boost (Settings tabs). Mock: dry-run helper, pretend Windows, the mock's phase as the game.
  systems = await createSystemServices({
    mock: MOCK,
    mockGameRunning: () => !!mock && mock.phase() !== 'offline' && mock.phase() !== 'noval',
    dataDir,
    configDir: valorantConfigDir,
    settings: getSettings,
    setQuiet,
    onStretch: (s) => send('stretch', s),
    onBoost: (s) => send('boost', s),
  });
  const sys = systems;
  beforeQuit.push(async () => {
    await sys.stretch.shutdown();
    await sys.boost.shutdown();
    sys.game.stop();
  });
  Object.assign(rpc, {
    'stretch:status': () => sys.stretch.status,
    'perf:status': (sample: unknown): Promise<PerfStatus> | PerfStatus => {
      const base = { mode: getSettings().perfMode, active: quiet, valorantRunning: sys.game.running, deferred: [...deferred.keys()] };
      return sample === true ? perfSampler.sample().then((metrics) => ({ ...base, metrics })) : base;
    },
    'stretch:monitors': () => sys.stretch.refreshMonitors().then(() => sys.stretch.status),
    'boost:status': () => sys.boost.emit(),
    'boost:preset': () => sys.boost.applyPreset(),
    'boost:restorePreset': () => sys.boost.restorePreset(),
  });

  gameRunning = () => sys.game.running;
  sys.game.on(() => applyLite());
  applyLite();
  onSettings((s, prev) => {
    void sys.stretch.onSettings(s, prev);
    if (s.perfMode !== prev.perfMode) applyLite();
    if (s.boostEnabled !== prev.boostEnabled || JSON.stringify(s.boostTweaks) !== JSON.stringify(prev.boostTweaks)) sys.boost.onSettings();
    if (s.appIcon !== prev.appIcon) {
      applyAppIcon(win, s.appIcon, iconPath());
      tray?.setImage(nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 }));
    }
    if (s.overlayEnabled !== prev.overlayEnabled) {
      updateTrayMenu();
      overlay.update(loop?.state);
    }
    if (s.overlayPosition !== prev.overlayPosition || s.overlayScale !== prev.overlayScale || s.overlayDisplay !== prev.overlayDisplay) overlay.relayout();
    if (s.overlayDisplay !== prev.overlayDisplay) rosterOverlay.relayout();
    if (s.overlayRanks !== prev.overlayRanks || s.overlayTab !== prev.overlayTab) rosterOverlay.update(loop?.state);
    if (s.overlayEnabled && !prev.overlayEnabled) void checkDisplayMode();
  });
}

/**
 * Exclusive Fullscreen hides every normal window, the overlay included. Read Valorant's own settings
 * file (read-only) and warn once per run; say nothing when the file can't be found.
 */
async function checkDisplayMode(): Promise<void> {
  const found = await detectDisplayMode(valorantConfigDir, loop?.state.conn.puuid).catch(() => null);
  displayMode = found?.mode ?? null;
  if (displayMode === 'fullscreen' && getSettings().overlayEnabled && !fullscreenWarned) {
    fullscreenWarned = true;
    toast('warn', 'Valorant is in Fullscreen. Switch Display Mode to Windowed Fullscreen to see the overlay.');
  }
}

/** Whose saved views are in use: the session's account, else the pinned one, else the last one on screen. */
let ownerSettled = false;
let sessionAccount: string | null = null;
/** Its sign-in was removed: not shown again unless the Riot Client signs in to it. */
let removedAccount: string | undefined;
function pickOwner(settled = false): void {
  if (settled) ownerSettled = true;
  if (!saved) return;
  if (removedAccount && accounts?.list().some((a) => a.puuid === removedAccount)) removedAccount = undefined; // added again
  const pinned = getSettings().accountMode === 'pinned' ? accounts?.list().find((a) => a.active)?.puuid : undefined;
  const last = saved.owner ?? (ownerSettled ? lastAccount?.puuid : undefined);
  const next = sessionAccount ?? pinned ?? (last === removedAccount ? undefined : last);
  if (saved.select(next) && loop) sendState(loop.state);
}
function rememberAccount(s: AppState): void {
  const { puuid, status } = s.conn;
  if (!puuid || status !== 'connected' || (puuid === removedAccount && s.conn.tokenSource === 'signin')) return;
  const label = s.conn.account ?? (s.me?.name ? `${s.me.name}#${s.me.tag ?? ''}` : lastAccount?.puuid === puuid ? lastAccount.label : undefined);
  const region = coreApp?.session.region ?? undefined;
  if (lastAccount?.puuid === puuid && lastAccount.label === label && lastAccount.region === region) return;
  lastAccount = { puuid, label, region };
  void saveLastAccount(lastAccount);
}

function registerIpc(): void {
  handle('state:get', () => loop && shownState(loop.state));
  handle('shop:get', () => servicesReady.then(() => (coreApp && saved ? saved.shop() : { status: 'idle', daily: [], wallet: null })));
  handle('shop:refresh', () => shop?.refresh());
  // The renderer never sees the HenrikDev key, only that one is set.
  handle('settings:get', () => publicSettings());
  // valWebSync is flipped only by val:connect (consent-gated) / val:disconnect, never by a generic settings write.
  handle('settings:set', (patch: Partial<Settings>) => {
    const { valWebSync: _ignored, ...rest } = patch ?? {};
    return publicSettings(updateSettings(rest));
  });
  handle('debug:get', () => coreApp?.channels['debug:get']() ?? { raw: {}, unknownKeys: [], logs: log.tail(300) });
  handle('mock:is', () => MOCK);
  handle('mock:phase', (p: Phase | 'auto' | 'offline' | 'noval') => {
    if (!mock) return;
    mock.setPhase(p as any, p === 'pregame' ? 15_000 : 0);
    loop?.pollNow();
  });
  // Cloudflare WARP through the official warp-cli (sidebar row). Real machine state in every mode.
  const warp = new WarpService({ onStatus: (s) => send('warp', s) });
  warpService = warp;
  Object.assign(rpc, {
    'warp:status': () => warp.refresh(),
    'warp:set': (on: unknown) => warp.set(on === true),
    'warp:install': () => warp.installWarp(),
  });
  handle('rpc', async (method: unknown, args: unknown) => {
    if (typeof method !== 'string') throw new Error(`unknown rpc ${String(method)}`);
    const list = Array.isArray(args) ? args : [];
    try {
      // This window's own (update, stretch, warp…); everything else goes through the saved views (core/savedApp.ts).
      if (Object.prototype.hasOwnProperty.call(rpc, method)) return await rpc[method](...list);
      await servicesReady;
      if (Object.prototype.hasOwnProperty.call(rpc, method)) return await rpc[method](...list);
      if (!coreApp || !saved) throw new Error('SexyVal is still starting. Try again in a moment.');
      return await saved.rpc(method, ...list);
    } catch (e) {
      log.warn(`rpc ${method} failed`, e);
      throw e;
    }
  });
}

process.on('uncaughtException', (e) => {
  log.error('uncaught', e);
  toast('error', `Internal error: ${e.message}`);
});
process.on('unhandledRejection', (e) => {
  log.error('unhandled rejection', e as Error);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    win?.show();
    win?.focus();
  });

  app.whenReady().then(async () => {
    nativeTheme.themeSource = 'dark';
    // Dev and mock runs are electron.exe: give them their own app ID, or Windows caches the Electron
    // atom as the taskbar icon for the installed app's ID.
    app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.dev`);
    // Vault first: after a reinstall or a lost file, bring back what's missing before anything reads it.
    // Mock runs keep their own vault so they never touch the real one.
    if (!process.argv.includes('--sexyval-uninstall')) {
      try {
        vault = new VaultService(dataDir, app.getVersion(), MOCK ? dataDir('Vault') : defaultVaultDir());
        await vault.init();
        const rec = await vault.recoverMissing();
        if (rec.restored.length) recoveredNote = `Restored ${rec.restored.length} missing item${rec.restored.length === 1 ? '' : 's'} from your SexyVal vault`;
        writeListeners.add((f) => vault?.covers(f) && vault.markDirty());
      } catch (e) {
        log.error('vault unavailable', e);
        vault = null;
      }
    }
    await loadSettings();
    // Run by the NSIS uninstaller (build/installer.nsh): undo Stretch and Boost, remove the helper task, exit.
    if (process.argv.includes('--sexyval-uninstall')) {
      const s = await createSystemServices({ mock: false, dataDir, configDir: valorantConfigDir, settings: getSettings, setQuiet: () => undefined, onStretch: () => undefined, onBoost: () => undefined });
      await uninstallCleanup(s);
      app.exit(0);
      return;
    }
    resume = new ResumeStore(dataDir('resume.json'));
    resumed = await resume.consume().catch(() => null);
    handleApp(path.join(app.getAppPath(), 'dist-renderer'));
    handleAssets(dataDir('assets', 'img'), disk);
    handleVideos(videos);
    registerIpc();
    win = createWindow();
    if (recoveredNote) win.webContents.once('did-finish-load', () => toast('info', recoveredNote));
    applyAppIcon(win, getSettings().appIcon, iconPath()); // re-apply the saved choice (shortcuts may have been recreated by an update)
    if (resumed) {
      const r = resumed;
      win.webContents.once('did-finish-load', () => {
        if (r.ui) send('resume', r.ui);
        if (r.version !== app.getVersion()) toast('info', `Updated to ${app.getVersion()}`);
      });
    }
    if (!SHOTS) createTray();
    await removeOldCalibrationData();
    // A failure here must not take the updater down with it: that is how a fixed build gets in.
    try {
      await startServices();
    } catch (e) {
      servicesUp();
      log.error('startup failed', e);
      const msg = `SexyVal couldn't start: ${(e as Error).message}`;
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => toast('error', msg));
      else toast('error', msg);
    }
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.on(ev as any, () => {
        overlay.relayout();
        rosterOverlay.relayout();
      });

    updater = new AppUpdater({
      getWindow: () => win,
      getPhase: () => loop?.state.phase ?? 'idle',
      getSettings,
      resume,
      onStatus: (s) => send('update', s),
    });
    if (!SHOTS) updater.start(); // start() itself no-ops unless packaged (or SEXYVAL_UPDATE_FEED_URL is set for manual testing)

    if (process.env.SEXYVAL_LIVE_SHOTS && !MOCK) {
      const { runLiveShots } = await import('./screenshots');
      await runLiveShots(win, path.resolve(process.env.SEXYVAL_LIVE_SHOTS));
      quitting = true;
      app.quit();
    }

    if (process.env.SEXYVAL_SCREENSHOTS && mock) {
      const { runScreenshots } = await import('./screenshots');
      await runScreenshots(win, mock, () => loop?.pollNow(), path.resolve(process.env.SEXYVAL_SCREENSHOTS), () => overlay.webContents, { webContents: () => rosterOverlay.webContents, tab: (held) => rosterOverlay.setTab(held) });
      quitting = true;
      app.quit();
    }
  });

  let cleanedUp = false;
  app.on('before-quit', (e) => {
    // Native display and session tweaks must be back before the process ends: finish them first.
    if (!cleanedUp && beforeQuit.length) {
      e.preventDefault();
      cleanedUp = true;
      const all = Promise.all(beforeQuit.map((f) => f().catch((err) => log.warn('quit cleanup', err))));
      void Promise.race([all, new Promise((r) => setTimeout(r, 8000))]).finally(() => app.quit());
      return;
    }
    overlay.destroy();
    rosterOverlay.update(null);
    rosterOverlay.destroy();
    quitting = true;
    loop?.stop();
    events?.stop();
    accounts?.stop();
    valWebSync?.stop();
    updater?.stop();
    void mock?.close();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
  });
}
