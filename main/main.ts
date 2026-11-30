import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen, shell, Tray, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import type { AppState, MmrState, Phase, Settings, ShopView, Toast } from '../shared/types';
import { registerSchemes, handleApp, handleAssets, handleVideos, handleLocal, videoCacheInfo, clearVideoCache, MB } from './protocol';
import { loadSettings, getSettings, updateSettings, onSettings, publicSettings } from './settings';
import { dataDir, readJson, writeJson } from './paths';
import { log } from './log';
import { applyAppIcon, APP_ID } from './appIcon';
import { RiotSession, type ConnectionCache } from './riot/session';
import { RiotApi } from './riot/api';
import { AssetService } from './services/assets';
import { HistoryService, NameService } from './services/history';
import { AgentSelectOverlay, listDisplays } from './overlay';
import { promises as fsp } from 'node:fs';
import { ShopService } from './services/shop';
import { DebugStore } from './services/debug';
import { CatalogService } from './services/catalog';
import { OwnedService } from './services/owned';
import { PriceBook } from './services/prices';
import { ProgressionService } from './services/progression';
import { PartyService } from './services/party';
import { LoadoutService } from './services/loadout';
import { ProfileService } from './services/profiles';
import { HubService } from './services/hub';
import { AccountManager, REAL_AUTH_URLS, type AuthUrls } from './auth/accounts';
import { GameLoop } from './loop';
import { MmrService } from './services/mmr';
import { MmrEstimateService } from './services/mmrEstimate';
import { SquadService } from './services/squad';
import { LifetimeService } from './services/lifetime';
import { StoreArchive } from './services/bundles';
import { StoreSync } from './services/storeSync';
import { ValWebSync } from './services/valWebSync';
import { artBytesFrom } from './artGuard';
import { PriceScrapeService } from './services/priceScrape';
import { createSystemServices, uninstallCleanup, type SystemServices } from './services/gameSystem';
import os from 'node:os';
import { OffersService } from './services/offers';
import { RiotEvents } from './riot/events';
import { defaultValorantConfigDir, detectDisplayMode } from './services/displayMode';
import type { DisplayMode } from '../shared/fullscreen';
import { trackerUrl } from '../shared/tracker';
import type { MockHandle, MockPhase } from '../mock/server';
import { AppUpdater, RELEASES_URL } from './update';
import { ResumeStore } from './services/resume';
import type { ResumeFile, UiReport, UiResumeState } from '../shared/update';
import { WarpService } from './services/warp';
import { LineupLibrary } from './services/lineupLibrary';
import { ReplayService, demosDir } from './services/replays';
import { SpendingService } from './services/spending';
import { EncounterService } from './services/encounters';
import { VaultService } from './services/vault';
import { writeListeners } from './paths';
import { computeHealth, type HealthReport } from '../shared/health';
import { NetRouter } from './riot/netRoute';
import { httpRequest } from './riot/http';
import { WishlistStore } from './services/wishlist';
import { WarehouseService } from './services/warehouse';
import { MasteryService } from './services/mastery';
import type { ActRef, AgentMeta } from '../shared/mastery';
import { liteActive, PerfSampler } from './services/perf';
import type { NetworkStatus, PerfStatus } from '../shared/features';
import type { Act } from '../shared/warehouse';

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
let mock: MockHandle | null = null;
let accounts: AccountManager | null = null;
let events: RiotEvents | null = null;
let displayMode: DisplayMode | null = null;
let fullscreenWarned = false;
let valorantConfigDir = defaultValorantConfigDir();
const debug = new DebugStore();
const recentToasts = new Map<string, number>();
const rpc: Record<string, (...args: any[]) => unknown> = {};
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
let healthNow: () => HealthReport = () => ({ overall: 'connecting', summary: 'Starting', items: [] });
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
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// Game state is pushed after every poll (1-5 s). Only a real change reaches the renderer (lastPollAt is
// the only field that moves on a quiet poll and nothing shows it), and nothing is sent while the window
// is hidden or minimized: the newest state goes out the moment it is shown again.
let stateKey = '';
let heldState: AppState | null = null;
function sendState(s: AppState): void {
  const key = JSON.stringify(s, (k, v) => (k === 'lastPollAt' ? undefined : v));
  if (key === stateKey) return;
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) {
    heldState = s;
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
  const w = new BrowserWindow({
    width: Math.max(1100, s.width),
    height: Math.max(680, s.height),
    x: offscreen ? -20000 : onScreen ? s.x : undefined,
    y: offscreen ? 0 : onScreen ? s.y : undefined,
    skipTaskbar: offscreen,
    minWidth: 1100,
    minHeight: 680,
    show: false,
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
  // Started at Windows login (--hidden), or relaunching hidden after a silent update, with close-to-tray on: stay in the tray until clicked.
  const startHidden = (process.argv.includes('--hidden') || resumed?.hiddenInTray) && getSettings().closeToTray;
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

  const onRaw = (k: string, d: unknown) => debug.put(k, d);
  let emitLater = () => {};
  accounts = new AccountManager(
    dataDir('accounts.json'),
    authUrls,
    () => {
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

  const cacheFile = dataDir('connection-cache.json');
  const session = new RiotSession({
    lockfilePath,
    shooterLogPath,
    overrideGlz,
    overridePd,
    overrideShared,
    onRaw,
    signin: accounts,
    accountMode: () => getSettings().accountMode,
    loadCache: () => readJson<ConnectionCache>(cacheFile, {}),
    saveCache: (c) => writeJson(cacheFile, c),
    platformType: () => getSettings().platformType,
  });
  const api = new RiotApi(session, onRaw);
  // Smart Store Sync route (Settings > Network): store requests only; sign-in never uses it.
  const netRouter = new NetRouter(() => ({ mode: getSettings().netMode, proxyUrl: getSettings().proxyUrl }), undefined, () => pushHealth());
  api.route = netRouter;
  const assets = new AssetService(dataDir('assets'));
  const history = new HistoryService(api, assets, dataDir('matches'), () => emitLater());
  const names = new NameService(api, () => emitLater());
  // Price loads below fire this before `offers` and `catalog` exist; wait until both are built.
  let pricesReady = false;
  const sendPrices = () => {
    if (pricesReady) send('prices', prices.quotes(catalog.catalog, offers.prices(catalog.catalog)));
  };
  const prices = new PriceBook(dataDir('prices.json'), () => sendPrices());
  await prices.load();
  // Wiki prices re-scraped once per game version (user data folder); the bundled list is the fallback.
  const priceScrape = new PriceScrapeService(dataDir('skin-prices.json'), (l) => prices.setList(l));
  await priceScrape.load();
  const archive = new StoreArchive(dataDir());
  await archive.load();
  beforeQuit.push(() => archive.flush());
  // Last vault snapshot on the way out (beforeQuit is capped at 8 s overall).
  beforeQuit.push(async () => {
    await vault?.snapshot('quit');
  });
  // A snapshot soon after start when the last one is old (or there is none yet), then the reminder.
  setTimeout(() => {
    void (async () => {
      if (!vault) return;
      const st = await vault.status();
      if (!st.lastSnapshotAt || Date.now() - st.lastSnapshotAt > 6 * 60 * 60_000) await vault.snapshot('startup');
      if (vault.reminderDue()) send('vault-tip', { location: vault.root });
      pushHealth();
    })();
  }, 45_000).unref?.();
  if (MOCK) {
    const { mockShopHistory } = await import('../mock/shopSeed');
    archive.seedDays(mockShopHistory());
  }
  let storeSync: StoreSync | null = null;
  const offers = new OffersService(dataDir('offers.json'), MOCK && mock ? `${mock.base}/henrik` : 'https://api.henrikdev.xyz', () => getSettings().henrikKey, () => sendPrices(), onRaw);
  await offers.load();
  let reportedFor = '';
  const catalog = new CatalogService(dataDir('catalog'), () => {
    send('catalog', catalog.catalog);
    sendPrices();
    // Once per catalog: how many skins have a known price, an approximation, or nothing.
    if (catalog.catalog.skins.length && reportedFor !== String(catalog.catalog.version)) {
      reportedFor = String(catalog.catalog.version);
      const counts: Record<string, number> = {};
      for (const q of Object.values(prices.quotes(catalog.catalog, offers.prices(catalog.catalog)))) {
        const k = q.kind === 'exact' ? `exact:${q.source}` : q.kind === 'approx' ? `approx:${q.basis}` : q.kind;
        counts[k] = (counts[k] ?? 0) + 1;
      }
      log.info(`prices: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')} (of ${catalog.catalog.skins.length} skins)`);
    }
    void offers.refresh(catalog.catalog).then(sendPrices);
  });
  pricesReady = true;
  const owned = new OwnedService(api, (s) => {
    send('owned', s);
    shop?.refreshOwnedFlags();
  });
  const wishlist = new WishlistStore(dataDir('wishlist.json'));
  await wishlist.load();
  shop = new ShopService(
    api,
    assets,
    {
      onChange: (v: ShopView) => send('shop', v),
      onError: (m) => toast('error', m),
      isOwnedLevel: (id) => owned.state.levels.includes(id.toLowerCase()),
      onWishlistHit: (hits) => notify('Wishlist skin in your store', hits.map((h) => `${h.name}${h.kind === 'night' ? ' (Night Market)' : h.kind === 'bundle' ? ' (bundle)' : ''}`).join(', ')),
      onLoaded: (v) => {
        prices.record(v);
        if (v.puuid) valWebSync?.onShop(v, v.puuid);
      },
      onRaw: (sf, puuid) => storeSync?.ingestActive(sf, puuid),
      afterRefresh: (walletChanged) => {
        if (walletChanged) void owned.refresh(); // purchase likely: refresh owned items
      },
    },
    wishlist,
    dataDir('store-cache.json'),
  );
  await shop.loadCache();
  const shopRef = shop;
  storeSync = new StoreSync({
    api,
    archive,
    shop: shopRef,
    assets,
    prices,
    accounts,
    activePuuid: () => session.puuid,
    activeLabel: () => session.accountLabel ?? (session.puuid ? (names.get(session.puuid) ? `${names.get(session.puuid)!.name}#${names.get(session.puuid)!.tag}` : 'Riot Client account') : 'account'),
    onNewBundles: (list) => notify('New bundle in the store', list.map((b) => b.name ?? 'Featured bundle').join(', ')),
    onChange: () => send('store-archive', Date.now()),
    wish: wishlist,
    onWishlistHit: (hits, _puuid, label) => notify(`Wishlist skin in ${label}’s store`, hits.map((h) => h.name).join(', ')),
    deferred: () => quiet,
  });
  valWebSync = new ValWebSync({
    file: dataDir('val-web.json'),
    setEnabled: (on) => updateSettings({ valWebSync: on }),
    isEnabled: () => getSettings().valWebSync,
    activeSignIn: () => accounts!.activeSignIn(),
    signInByPuuid: (p) => accounts!.signInByPuuid(p),
    ssoCookies: (id) => accounts!.ssoCookies(id),
    currentShop: () => shop?.view ?? null,
    onChange: () => send('val', valWebSync?.status()),
    // The svasset:// disk cache (handleAssets below): pictures already on screen are checked without a download.
    artBytes: artBytesFrom(dataDir('assets', 'img')),
  });
  await valWebSync.load();
  valWebSync.start();
  const progression = new ProgressionService(api, catalog, assets);
  const party = new PartyService(api, assets, catalog, names);
  const loadout = new LoadoutService(api, dataDir('loadout-presets.json'), () => void owned.refresh());
  const profiles = new ProfileService(api, assets, catalog, history, names);
  const mmr = new MmrService(api, assets, catalog, () => emitLater());
  const hiddenInMatch = (p: string) => loop?.isHidden(p) ?? false;
  const mmrEstimate = new MmrEstimateService(api, assets, catalog, history, names, profiles, dataDir('mmr-updates'), hiddenInMatch);
  const lifetime = new LifetimeService(api, assets, catalog, history, profiles, hiddenInMatch);
  const squad = new SquadService({ api, assets, catalog, history, names, profiles, mmr: mmrEstimate, isHidden: hiddenInMatch, livePenalty: () => loop?.partyPenalty(), onUpdate: (v) => send('mmr-team', v) });
  const hub = new HubService(api, assets, catalog, dataDir('lineups.json'), dataDir('lineups'));
  const lineupLibrary = new LineupLibrary(dataDir('lineup-library'));
  const encounters = new EncounterService(dataDir('matches'), () => session.puuid);
  const replays = new ReplayService(api, assets, catalog, history, names, dataDir('replays'));
  const spending = new SpendingService(api, catalog, dataDir('spending.json'), dataDir('fx.json'), () => send('spending', Date.now()), (puuid) => {
    const a = accounts?.signInByPuuid(puuid);
    return a ? `persist:riot-${a.id}` : null;
  }, MOCK ? () => import('../mock/spending').then((m) => m.MOCK_RIOT_HISTORY) : undefined);
  handleLocal(dataDir('lineups'));
  const acts = (): Act[] => {
    const all: any[] = catalog.browse.seasons ?? [];
    return all
      .filter((x) => x.type === 'Act' && x.start && x.end)
      .map((x) => {
        const ep = all.find((e) => e.id === x.parentId);
        const own = String(x.title ?? x.name ?? 'Act');
        const parent = ep?.title ?? ep?.name;
        return { id: String(x.id), label: parent && !own.includes(parent) ? `${parent} · ${own}` : own, start: Date.parse(x.start), end: Date.parse(x.end) };
      });
  };
  const warehouse = new WarehouseService(dataDir('matches'), dataDir('mmr-updates'), dataDir('warehouse'), {
    acts,
    mapName: (id) => (id ? assets.mapName(id) : undefined),
    agentName: (id) => (id ? assets.agent(id)?.name : undefined),
    paused: () => quiet,
  });
  const ingestSoon = (why: string) => {
    const p = session.puuid;
    if (p) deferWhileLite('warehouse', () => void warehouse.ingest(p, true).catch((e) => log.warn(`warehouse ingest (${why}) failed`, e)));
  };
  setInterval(() => ingestSoon('timer'), 15 * 60_000).unref?.();
  // ---- Agent Mastery (Riot's "Bloomline" pd endpoint; read-only) ----
  const currentAct = (): ActRef | null => {
    const now = Date.now();
    return acts().find((a) => a.start <= now && now < a.end) ?? null;
  };
  const masteryAgents = (): AgentMeta[] =>
    (catalog.browse.agents ?? []).map((a: any) => ({ id: a.id, name: a.name, role: a.role, roleIcon: a.roleIcon, icon: a.icon, portrait: a.portrait, background: a.background, colors: a.colors }));
  const mastery = new MasteryService({
    api,
    dir: dataDir('mastery'),
    activePuuid: () => session.puuid,
    agents: masteryAgents,
    currentAct,
    onUpdate: (v) => send('mastery', v),
    owned: (p) => {
      const s = owned.state;
      if (owned.account !== p || s.status !== 'ready') return null;
      return { at: s.fetchedAt, ids: { sprays: new Set(s.sprays), cards: new Set(s.cards), titles: new Set(s.titles), buddies: new Set(s.buddies), skins: new Set(s.levels) } };
    },
    gearLevels: (id) => catalog.browse.contracts.find((c: any) => c.relationType === 'Agent' && c.relationId === id)?.levels ?? [],
    resolveItem: (type, id) => catalog.rewardName(type, id),
    masteryCard: (id) => {
      const dev = catalog.browse.agents.find((a: any) => a.id === id)?.developerName;
      const cardId = dev ? catalog.browse.masteryCards?.[String(dev).toLowerCase()] : undefined;
      const card = cardId ? catalog.catalog.cards.find((c) => c.id === cardId) : undefined;
      return cardId ? { type: 'card', id: cardId, name: card?.name ?? 'Mastery card', icon: card?.icon, art: card?.large ?? card?.icon } : undefined;
    },
    rows: (p) => warehouse.ingest(p).then((f) => f.rows),
  });
  const masterySoon = (why: string) => {
    const p = session.puuid;
    if (p) deferWhileLite('mastery', () => void mastery.refresh(p).catch((e) => log.warn(`mastery refresh (${why}) failed`, e)));
  };
  if (process.env.SEXYVAL_PERF_LOG) perfSampler.startLog(process.env.SEXYVAL_PERF_LOG, () => (quiet ? 'lite' : 'normal'));
  let lastPhase = '';
  // Friend watch: watched friends coming online / finishing a match, from the Riot Client's local chat API.
  setInterval(() => {
    if (quiet) return;
    void hub
      .pollWatched()
      .then((msgs) => msgs.forEach((m) => notify('Friend', m)))
      .catch(() => undefined);
  }, 20_000);

  loop = new GameLoop({
    session,
    api,
    assets,
    history,
    names,
    shop,
    emit: (s: AppState) => {
      sendState(s);
      if (s.phase !== lastPhase) {
        if (lastPhase === 'ingame' && s.phase !== 'ingame') {
          setTimeout(() => ingestSoon('match end'), 90_000).unref?.();
          // Riot grants MP once the match is processed; ask again a little later.
          setTimeout(() => masterySoon('match end'), 120_000).unref?.();
        }
        lastPhase = s.phase;
      }
      pushHealth();
      overlay.update(s);
      onPhase(s);
      onVersion(s.conn.version);
    },
    toast,
    mock: MOCK,
    pollMs: () => Number(process.env.SEXYVAL_POLL_MS) || (MOCK ? 2000 : getSettings().pollMs),
    mmr,
    eventsState: () => events?.state ?? 'off',
    onAccount: (puuid) => {
      owned.ensure(puuid);
      send('wishlist', wishlist.ids(puuid));
      ingestSoon('account');
      masterySoon('account');
      void storeSync?.syncOthers('tokens');
      valWebSync?.onAccountActive(puuid);
    },
    onNoTokens: () => {
      if (owned.state.status !== 'signed-out') owned.signedOut();
    },
  });
  emitLater = () => loop?.requestEmit();
  // Connection health (status pill → details): recomputed on every state emit, sent only when it changed.
  let lastHealth = '';
  healthNow = (): HealthReport => {
    const c = loop?.state.conn;
    return computeHealth({
      riotClient: session.riotClient,
      lockfile: session.hasLockfile,
      tokenSource: session.tokenSource,
      connStatus: c?.status ?? 'connecting',
      connMessage: c?.message,
      events: events?.state ?? 'off',
      accounts: (accounts?.list() ?? []).map((a) => ({ label: `${a.name ?? '?'}#${a.tag ?? '?'}`, status: a.status, retryAt: a.retryAt })),
      accountsReadOnly: accounts?.storageReadOnly ?? false,
      pinned: getSettings().accountMode === 'pinned' && session.tokenSource === 'signin',
      vault: vault ? { ...vault.quickHealth(), now: Date.now() } : undefined,
      store: shop ? { status: shop.view.status, cached: shop.view.cached, fetchedAt: shop.view.fetchedAt, error: shop.view.error, blocked: shop.view.status === 'error' && netRouter.status.lastBlocked === true } : undefined,
      // No proxy entered = requests go direct (NetRouter), so there is no proxy state to warn about.
      proxy: getSettings().netMode !== 'direct' && getSettings().proxyUrl.trim() ? { mode: getSettings().netMode as 'fallback' | 'proxy', state: netRouter.status.proxyState, error: netRouter.status.proxyError } : undefined,
    });
  };
  pushHealth = () => {
    const h = healthNow();
    const key = JSON.stringify(h);
    if (key !== lastHealth) {
      lastHealth = key;
      send('health', h);
    }
  };
  loop.start();
  // Instant phase changes from the Riot Client's own event socket; polling stays as the fallback.
  events = new RiotEvents(
    () => session.lockInfo,
    (uri) => {
      log.info(`event ${uri.replace(/[0-9a-f-]{36}/gi, '…')}`);
      loop?.nudge();
    },
    () => loop?.requestEmit(),
  );
  events.start();

  storeSync.start();

  // A new game version: fresh catalog (new skins, bundle names, art), every account's store, and one
  // wiki price scrape for that version. None of it blocks the UI; failures keep what was there.
  let seenVersion = '';
  function onVersion(v: string | undefined): void {
    if (!v || v === seenVersion) return;
    const changed = !!seenVersion;
    seenVersion = v;
    const followUp = () => {
      // Boost quiet mode: heavy background work waits until Valorant closes (the store fetch never waits).
      if (quiet) return void setTimeout(followUp, 60_000);
      if (!MOCK || process.env.SEXYVAL_SCRAPE === '1') priceScrape.ensure(v);
      if (changed) void catalog.load(true);
    };
    followUp();
    if (!changed) return;
    log.info(`game version changed to ${v}`);
    shop?.clearBundleNames();
    void storeSync?.syncAll('game update');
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

  // Public catalog loads regardless of login.
  void catalog.load();
  assets
    .load()
    .then(() => {
      loop?.requestEmit();
      shop?.reresolve();
    })
    .catch((e) => {
      log.error('assets load failed', e);
      toast('warn', 'Could not load game art from valorant-api.com; showing names only');
    });

  // ---- RPC registry: renderer -> main. Arguments are validated here or by each service. ----
  const str = (v: unknown, max = 200) => {
    if (typeof v !== 'string' || v.length > max) throw new Error('bad argument');
    return v;
  };
  const uiReport = (v: unknown): UiReport => {
    const o = v as Partial<UiReport> | null;
    if (!o || typeof o !== 'object' || !o.nav || typeof o.nav.view !== 'string') throw new Error('bad ui report');
    const nav: UiResumeState = {
      view: o.nav.view.slice(0, 32),
      sub: typeof o.nav.sub === 'string' ? o.nav.sub.slice(0, 32) : undefined,
      scrollTop: typeof o.nav.scrollTop === 'number' && Number.isFinite(o.nav.scrollTop) ? Math.max(0, Math.round(o.nav.scrollTop)) : 0,
      profileQuery: typeof o.nav.profileQuery === 'string' ? o.nav.profileQuery.slice(0, 64) : undefined,
    };
    return { nav, videoPlaying: !!o.videoPlaying, unsavedLoadoutChanges: !!o.unsavedLoadoutChanges };
  };
  Object.assign(rpc, {
    'catalog:get': () => catalog.catalog,
    'catalog:refresh': () => catalog.load(true).then(() => catalog.catalog),
    'browse:get': () => catalog.browse,
    'owned:get': () => owned.state,
    'owned:refresh': () => owned.refresh(),
    // Every catalog skin gets a quote: an exact price (your store, then HenrikDev offers), a contract reward, or the reason there is none.
    'prices:get': () => prices.quotes(catalog.catalog, offers.prices(catalog.catalog)),
    'offers:status': () => offers.status,
    'offers:refresh': () => offers.refresh(catalog.catalog, true).then(() => (sendPrices(), offers.status)),
    'overlay:displayMode': () => checkDisplayMode().then(() => displayMode),
    'open:tracker': (name: unknown, tag: unknown) => {
      const url = trackerUrl(str(name, 32), str(tag, 16));
      if (!url) throw new Error('bad Riot ID');
      return shell.openExternal(url);
    },
    'store:bundles': () => archive.bundles(),
    'store:history': () => archive.days(),
    'wishlist:get': () => shop?.wishlistIds ?? [],
    'wishlist:info': () => wishlist.info(session.puuid),
    // ---- Smart Store Sync (Settings > Network) ----
    'network:status': async (): Promise<NetworkStatus> => {
      const v = shop?.view;
      return {
        route: netRouter.status,
        active: v && session.puuid ? { label: session.accountLabel ?? 'Active account', fetchedAt: v.fetchedAt, cached: !!v.cached, error: v.error, status: v.status } : null,
        others: [...(storeSync?.accountStatus.values() ?? [])],
        warp: (await warpService?.modeInfo().catch(() => null)) ?? { installed: false },
      };
    },
    // One HTTPS request to valorant-api.com through the proxy: no Riot tokens are sent.
    'network:test': (url: unknown) => netRouter.test(str(url, 200), (d) => httpRequest('https://valorant-api.com/v1/version', { dispatcher: d, timeoutMs: 10_000 }).then((r) => { if (r.status !== 200) throw new Error(`HTTP ${r.status}`); })),
    'network:syncNow': async () => {
      await shop?.refresh();
      await storeSync?.syncOthers('manual');
      return true;
    },
    // ---- yoshik.xyz/val web store sync ----
    'val:status': () => valWebSync?.status() ?? null,
    'val:connect': (consented: unknown) => {
      if (!valWebSync) throw new Error('not ready');
      return valWebSync.connect(consented === true);
    },
    'val:disconnect': () => valWebSync?.disconnect() ?? null,
    'val:syncNow': () => valWebSync?.pushNow() ?? null,
    'val:addDevice': (pin: unknown) => {
      if (!valWebSync) throw new Error('not ready');
      return valWebSync.addDevice(typeof pin === 'string' ? pin : '');
    },
    'val:cancelDevice': () => valWebSync?.cancelDevice() ?? null,
    'val:clearDevices': () => {
      if (!valWebSync) throw new Error('not ready');
      return valWebSync.clearDevices();
    },
    // ---- Agent Mastery. The renderer names the account it shows: a mismatch means it switched. ----
    'mastery:get': (puuid: unknown) => {
      const p = session.puuid;
      if (!p) return mastery.snapshot(str(puuid, 40)); // no session: the saved copy only
      if (puuid !== p) throw new Error('account changed');
      return mastery.get(p);
    },
    'mastery:refresh': (puuid: unknown) => {
      const p = session.puuid;
      if (!p) throw new Error('Not signed in');
      if (puuid !== p) throw new Error('account changed');
      return mastery.refresh(p);
    },
    'mastery:agent': (puuid: unknown, agentId: unknown) => {
      const p = session.puuid ?? str(puuid, 40);
      if (puuid !== p) throw new Error('account changed');
      return mastery.detail(p, str(agentId, 40).toLowerCase(), !session.puuid);
    },
    // ---- Lifetime warehouse + Performance Intelligence ----
    'warehouse:get': (queue: unknown) => {
      const p = session.puuid;
      if (!p) throw new Error('Not signed in');
      const q = typeof queue === 'string' && /^[a-z]{0,20}$/.test(queue) && queue ? queue : 'competitive';
      return warehouse.view(p, q);
    },
    'warehouse:export': async (format: unknown) => {
      const p = session.puuid;
      if (!p) throw new Error('Not signed in');
      const f = format === 'json' ? 'json' : 'csv';
      const r = await dialog.showSaveDialog(win!, { title: 'Export match history', defaultPath: `SexyVal-history-${new Date().toISOString().slice(0, 10)}.${f}`, filters: [{ name: f.toUpperCase(), extensions: [f] }] });
      if (r.canceled || !r.filePath) return null;
      const text = await warehouse.export(p, f);
      await fsp.writeFile(r.filePath, f === 'csv' ? '﻿' + text : text);
      return r.filePath;
    },
    'wishlist:toggle': (id: unknown) => shop?.toggleWish(str(id, 64)),
    'overlay:displays': () => listDisplays(),
    'videos:info': () => videoCacheInfo(dataDir('videos')),
    'videos:clear': () => clearVideoCache(dataDir('videos')).then(() => videoCacheInfo(dataDir('videos'))),
    'accounts:list': () => accounts?.list() ?? [],
    'accounts:add': async () => {
      try {
        const a = await accounts?.add();
        loop?.pollNow();
        return a;
      } catch (e) {
        toast('error', `Sign-in failed: ${(e as Error).message}`);
        return null;
      }
    },
    'accounts:switch': (id: unknown) => {
      accounts?.switchTo(str(id, 32));
      loop?.pollNow();
    },
    'accounts:remove': async (id: unknown) => {
      const key = str(id, 32);
      const puuid = accounts?.list().find((a) => a.id === key)?.puuid;
      await accounts?.remove(key);
      // Removing the account /val is linked to also deletes its key from the Worker (best effort: on failure
      // the link stays, with the error shown in Settings > Network, so it can be disconnected there).
      if (puuid && valWebSync?.status().puuid === puuid) await valWebSync.disconnect().catch((e) => log.warn('val: disconnect after account removal failed', e));
      void loop?.pollNow();
    },
    'accounts:signInAgain': (id: unknown) =>
      accounts?.signInAgain(str(id, 32)).then((ok) => {
        loop?.pollNow();
        return ok;
      }),
    'progress:get': () => progression.refresh(),
    'progress:future': (ms: unknown) => progression.futureWeeklies(Number(ms) || Date.now()),
    'progress:activate': (id: unknown) => progression.activate(str(id, 64)),
    'party:get': () => party.refresh(),
    'party:action': async (name: unknown, arg: unknown) => {
      const n = str(name, 32);
      const v = await party.action(n, typeof arg === 'string' || typeof arg === 'boolean' ? arg : undefined);
      // Actions whose result isn't visible on the page get a confirmation.
      if (n === 'invite') toast('info', `Invite sent to ${String(arg).trim()}`);
      if (n === 'join-code') toast('info', 'Joined the party');
      return v;
    },
    'party:configs': () => api.customGameConfigs().then((r) => r.json),
    'loadout:get': () => loadout.refresh(),
    'loadout:apply': (v: unknown) => loadout.apply(v as any),
    'loadout:presets': () => loadout.presets(),
    'loadout:savePreset': (name: unknown, v: unknown) => loadout.savePreset(str(name, 60), v as any),
    'loadout:deletePreset': (id: unknown) => loadout.deletePreset(str(id, 64)),
    'profile:get': (q: unknown, queue: unknown) => profiles.profile(str(q, 64), { count: 15, queue: typeof queue === 'string' ? queue : getSettings().historyQueue }),
    'profile:match': (id: unknown) => profiles.matchDetail(str(id, 64)),
    // Scoreboard peak ranks: one mmr lookup per player (pd limiter, 10 min cache); hidden live players skipped.
    'profile:peaks': async (ids: unknown) => {
      if (!Array.isArray(ids) || ids.length > 12) throw new Error('bad argument');
      const out: Record<string, MmrState | undefined> = {};
      await Promise.all(ids.map(async (x) => {
        const p = str(x, 64);
        if (hiddenInMatch(p)) return;
        out[p] = await mmr.fetch(p).catch(() => undefined);
      }));
      return out;
    },
    'mmr:get': (q: unknown, force: unknown) => mmrEstimate.get(str(q, 64), force === true),
    'mmr:chip': (p: unknown) => mmrEstimate.chip(str(p, 64)),
    'mmr:team': (q: unknown, force: unknown) => squad.get(str(q, 64), force === true),
    'lifetime:get': (p: unknown, count: unknown) => lifetime.get(str(p, 64), Number(count) || 20),
    'hub:friends': () => hub.friends(),
    'hub:friendRequest': (nt: unknown) => hub.sendFriendRequest(str(nt, 64)),
    'hub:cancelRequest': (p: unknown) => hub.cancelFriendRequest(str(p, 64)),
    'hub:leaderboard': (season: unknown, start: unknown, q: unknown) => hub.leaderboard(typeof season === 'string' ? season : undefined, Number(start) || 0, typeof q === 'string' ? q.slice(0, 32).trim() : undefined),
    'hub:watchList': () => hub.watchList(),
    'hub:watch': (p: unknown, on: unknown) => hub.setWatch(str(p, 64), on === true),
    'hub:acts': () => hub.acts(),
    'hub:lineups': () => hub.lineups(),
    'hub:saveLineup': (l: unknown) => hub.saveLineup(l as any),
    'hub:deleteLineup': (id: unknown) => hub.deleteLineup(str(id, 64)),
    'lineups:library': (agent: unknown, map: unknown, force: unknown) => lineupLibrary.get(str(agent, 40), str(map, 40), force === true),
    'spending:get': () => spending.state(),
    'spending:add': (p: unknown) => spending.add((p ?? {}) as any),
    'spending:remove': (id: unknown) => spending.remove(str(id, 120)),
    'spending:refunded': (id: unknown, on: unknown) => spending.setRefunded(str(id, 120), on === true),
    'spending:clear': () => spending.clear(),
    'spending:battlePasses': (n: unknown) => spending.setBattlePasses(n == null ? null : Number(n)),
    'spending:preview': (text: unknown, dayFirst: unknown) => spending.preview(str(text, 500_000), dayFirst === true),
    'spending:commit': (rows: unknown) => spending.commit(rows as any),
    'spending:openRiot': () => spending.openRiot(win),
    'spending:fetchRiot': () => spending.fetchRiot(),
    'encounters:get': (ids: unknown) => {
      if (!Array.isArray(ids) || ids.length > 40) throw new Error('bad argument');
      return encounters.get(ids.map((x) => str(x, 64)).filter((p) => !hiddenInMatch(p)));
    },
    'encounters:recent': async () => {
      const list = (await encounters.recent(40)).filter((e) => !hiddenInMatch(e.puuid));
      await names.waitFor(list.map((e) => e.puuid), 2500);
      return list.map((e) => ({ ...e, name: names.get(e.puuid)?.name, tag: names.get(e.puuid)?.tag, agentIcon: assets.agent(e.lastAgent)?.icon, mapName: assets.mapName(e.lastMap) }));
    },
    // Vault (Settings > Data & Recovery). Restores overwrite data files, then relaunch with app.exit so no
    // in-memory copy (settings, window bounds) is written back over what was just restored.
    'vault:status': () => vault?.status(),
    'vault:snapshot': async () => (await vault?.snapshot('auto'), vault?.status()),
    'vault:openFolder': () => (vault ? shell.openPath(vault.root) : undefined),
    'vault:reminders': async (on: unknown) => (await vault?.setReminders(on === true), vault?.status()),
    'vault:reminderSeen': (disable: unknown) => vault?.reminderSeen(disable === true),
    'vault:export': async (withMatches: unknown) => {
      if (!vault) throw new Error('Vault unavailable');
      const r = await dialog.showSaveDialog(win!, { title: 'Export SexyVal data', defaultPath: `SexyVal-${new Date().toISOString().slice(0, 10)}.sxyval`, filters: [{ name: 'SexyVal vault', extensions: ['sxyval'] }] });
      if (r.canceled || !r.filePath) return null;
      return { path: r.filePath, size: await vault.exportTo(r.filePath, withMatches === true) };
    },
    'vault:import': async () => {
      if (!vault) throw new Error('Vault unavailable');
      const r = await dialog.showOpenDialog(win!, { title: 'Restore SexyVal data', properties: ['openFile'], filters: [{ name: 'SexyVal vault or backup', extensions: ['sxyval', 'json'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      const res = await vault.importFile(r.filePaths[0]);
      relaunchSoon(`Restored ${res.count} item${res.count === 1 ? '' : 's'}. Restarting…`);
      return res;
    },
    'vault:restore': async (name: unknown) => {
      if (!vault) throw new Error('Vault unavailable');
      const n = await vault.restoreVersion(str(name, 120));
      relaunchSoon(`Restored ${n} item${n === 1 ? '' : 's'} from the vault. Restarting…`);
      return n;
    },
    'spending:csv': async (csv: unknown) => {
      const r = await dialog.showSaveDialog(win!, { title: 'Export purchases', defaultPath: `SexyVal-purchases-${new Date().toISOString().slice(0, 10)}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] });
      if (r.canceled || !r.filePath) return null;
      await fsp.writeFile(r.filePath, '﻿' + str(csv, 2_000_000)); // BOM: Excel reads ₹ correctly
      return r.filePath;
    },
    // Once per new version: that release's notes from GitHub (none on a first install or a failed fetch).
    'app:whatsNew': async () => {
      const file = dataDir('last-version.txt');
      const v = app.getVersion();
      const prev = (await fsp.readFile(file, 'utf8').catch(() => '')).trim();
      await fsp.writeFile(file, v).catch(() => undefined);
      if (!prev || prev === v || MOCK) return null;
      try {
        const r = await fetch(`https://api.github.com/repos/yoshik08/sexyval/releases/tags/v${v}`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
        const j: any = await r.json();
        return typeof j?.body === 'string' && j.body.trim() ? { version: v, from: prev, notes: j.body.slice(0, 8000) } : null;
      } catch {
        return null;
      }
    },
    'health:get': () => healthNow(),
    // Manual reconnect: forget the Riot Client handshake and event socket, then poll at once.
    'health:reconnect': () => {
      session.reset();
      netRouter.reset();
      void shop?.refresh();
      events?.stop();
      events?.start();
      for (const a of accounts?.list() ?? []) if (a.status === 'offline' || a.status === 'error') void accounts?.retry(a.id);
      loop?.pollNow();
    },
    'accounts:retry': (id: unknown) => accounts?.retry(str(id, 32)).then((ok) => (loop?.pollNow(), ok)),
    'replays:list': () => replays.list(),
    'replays:get': (id: unknown, force: unknown) => replays.get(str(id, 64), force === true),
    'replays:reveal': async (id: unknown) => {
      const f = id ? await replays.filePath(str(id, 64)) : null;
      if (f) shell.showItemInFolder(f);
      else await shell.openPath(demosDir());
    },
    'open:url': (u: unknown) => {
      // Only the credited lineup source opens from here.
      const url = new URL(str(u, 300));
      if (url.protocol !== 'https:' || url.hostname !== 'blitz.gg') throw new Error('bad url');
      return shell.openExternal(url.href);
    },
    'hub:pickImage': async () => {
      const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      return hub.importImage(r.filePaths[0]);
    },
    'ui:report': (v: unknown) => resume?.report(uiReport(v)),
    'clipboard:write': (text: unknown) => clipboard.writeText(str(text, 4000)),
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
    if (s.platformType !== prev.platformType || s.accountMode !== prev.accountMode) loop?.pollNow();
    if (s.overlayEnabled !== prev.overlayEnabled) {
      updateTrayMenu();
      overlay.update(loop?.state);
    }
    if (s.overlayPosition !== prev.overlayPosition || s.overlayScale !== prev.overlayScale || s.overlayDisplay !== prev.overlayDisplay) overlay.relayout();
    if (s.overlayEnabled && !prev.overlayEnabled) void checkDisplayMode();
    if (s.netMode !== prev.netMode || s.proxyUrl !== prev.proxyUrl) netRouter.reset();
    if (s.henrikKey !== prev.henrikKey) void offers.refresh(catalog.catalog, true).then(sendPrices);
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

function registerIpc(): void {
  handle('state:get', () => loop?.state);
  handle('shop:get', () => shop?.view ?? { status: 'idle', daily: [], wallet: null });
  handle('shop:refresh', () => shop?.refresh());
  // The renderer never sees the HenrikDev key, only that one is set.
  handle('settings:get', () => publicSettings());
  // valWebSync is flipped only by val:connect (consent-gated) / val:disconnect, never by a generic settings write.
  handle('settings:set', (patch: Partial<Settings>) => {
    const { valWebSync: _ignored, ...rest } = patch ?? {};
    return publicSettings(updateSettings(rest));
  });
  handle('debug:get', () => debug.dump());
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
    if (typeof method !== 'string' || !Object.prototype.hasOwnProperty.call(rpc, method)) throw new Error(`unknown rpc ${String(method)}`);
    try {
      return await rpc[method](...(Array.isArray(args) ? args : []));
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
        vault = new VaultService(dataDir, app.getVersion(), MOCK ? dataDir('Vault') : undefined);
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
    handleAssets(dataDir('assets', 'img'));
    handleVideos({ dir: dataDir('videos'), cacheEnabled: () => getSettings().cacheVideos && !quiet, maxBytes: () => getSettings().videoCacheMaxMb * MB });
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
      log.error('startup failed', e);
      const msg = `SexyVal couldn't start: ${(e as Error).message}`;
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => toast('error', msg));
      else toast('error', msg);
    }
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.on(ev as any, () => overlay.relayout());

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
      await runScreenshots(win, mock, () => loop?.pollNow(), path.resolve(process.env.SEXYVAL_SCREENSHOTS), () => overlay.webContents);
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
