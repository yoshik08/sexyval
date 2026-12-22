// The portable app (docs/android-port.md B2): every service wired together, the RPC registry the renderer calls
// through window.sexyval, and the events it pushes. Desktop (main/main.ts) and Android (mobile/) each create it
// with their AppShell: the window, sign-in, network route, dialogs and other platform pieces. Moved from
// main/main.ts startServices(); the wiring and every RPC behave as they did there.
import { catalogSkinArt } from '../shared/skinArt';
import { RiotChat, type ChatConnect } from './services/riotChat';
import type { AppState, MmrState, Settings, ShopView, Toast } from '../shared/types';
import type { CareerRow, ProfileView, AccountsOverview, NetworkStatus } from '../shared/features';
import type { RouteStatus as NetRouteStatus } from '../shared/netRoute';
import type { UiReport, UiResumeState } from '../shared/update';
import type { ActRef, AgentMeta } from '../shared/mastery';
import type { Act } from '../shared/warehouse';
import { computeHealth, type HealthReport } from '../shared/health';
import { trackerUrl } from '../shared/tracker';
import type { NetRoute } from './platform';
import { config, dataDir, files, httpRequest, log, platform, readJson, unref, writeJson } from './io';
import { getSettings, onSettings, publicSettings, updateSettings } from './settings';
import { RiotSession, type ConnectionCache, type SessionOptions } from './riot/session';
import { PRIORITY, RiotApi } from './riot/api';
import type { AccountsProvider } from './auth/provider';
import type { ArtBytes } from './artGuard';
import { GameLoop } from './loop';
import { AssetService } from './services/assets';
import { ContentNamesService } from './services/contentNames';
import { HistoryService, NameService } from './services/history';
import { ShopService } from './services/shop';
import { DebugStore } from './services/debug';
import { CatalogService } from './services/catalog';
import { OwnedService } from './services/owned';
import { PriceBook } from './services/prices';
import { ProgressionService } from './services/progression';
import { PartyService } from './services/party';
import { LoadoutService } from './services/loadout';
import { MatchArchiveStore } from './services/matchArchive';
import { HISTORY_FIRST_PAGE } from '../shared/last5';
import { careerQueue } from '../shared/career';
import { MatchRowStore } from './services/matchRows';
import { ProfileService } from './services/profiles';
import { HubService } from './services/hub';
import { MmrService } from './services/mmr';
import { MmrEstimateService } from './services/mmrEstimate';
import { SquadService } from './services/squad';
import { LifetimeService } from './services/lifetime';
import { StoreArchive } from './services/bundles';
import { StoreSync } from './services/storeSync';
import { ValWebSync } from './services/valWebSync';
import { PriceScrapeService } from './services/priceScrape';
import { OffersService } from './services/offers';
import { LineupLibrary } from './services/lineupLibrary';
import { ReplayService } from './services/replays';
import { SpendingService, type RiotPageHost } from './services/spending';
import { EncounterService } from './services/encounters';
import type { VaultService } from './services/vault';
import { WishlistStore } from './services/wishlist';
import { WarehouseService } from './services/warehouse';
import { MasteryService } from './services/mastery';
import { PerformanceService } from './services/performance';

/** Smart Store Sync (desktop: main/riot/netRoute.ts NetRouter): direct first, a local proxy when Riot blocks. */
export interface StoreRoute extends NetRoute {
  readonly status: NetRouteStatus;
  reset(): void;
  test(url: string, request: (via: any) => Promise<unknown>): Promise<{ ok: boolean; ms?: number; error?: string }>;
}

/** A file the user saves (desktop: a save dialog; Android: the system's "save to" picker). Resolves with where it went, or null when cancelled. */
export interface SaveRequest {
  title: string;
  name: string;
  ext: string;
  data: string | Uint8Array;
}

/** A file the user picks (desktop: an open dialog; Android: the system picker or, for images, the photo picker). */
export interface OpenRequest {
  title: string;
  exts: string[];
  /** Refused before reading when bigger. */
  maxBytes: number;
  image?: boolean;
}

/** Android's notification channels (android/.../Notify.kt; tests/androidParity.test.ts keeps them equal). */
export const NOTIFY_CHANNELS = ['store', 'friends', 'updates', 'account', 'match', 'live', 'watch'] as const;

/** What a notification is about (Android: its channel) and the screen a tap opens (a desktop nav string). */
export interface NotifyOptions {
  channel: (typeof NOTIFY_CHANNELS)[number];
  nav?: string;
  /** A new notification with the same tag replaces the last one. */
  tag?: string;
  /** Android: a picture for the expanded notification (the skin's art), drawn on `color`'s glow. */
  image?: string;
  color?: string;
  /** Android: the one skin it's about; a tap opens its sheet ("skin:<id>"). Desktop keeps `nav`. */
  skin?: string;
}

/** At most one `send` per `ms`: the first at once, then the newest of what came meanwhile. */
function batched<T>(ms: number, send: (v: T) => void): { push(v: T): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let next: { v: T } | null = null;
  const run = () => {
    timer = null;
    if (!next) return;
    const { v } = next;
    next = null;
    timer = setTimeout(run, ms);
    send(v);
  };
  return {
    push: (v) => {
      next = { v };
      if (!timer) run();
    },
    cancel: () => {
      if (timer) clearTimeout(timer);
      timer = null;
      next = null;
    },
  };
}

export interface AppShell {
  /** Phone: a TLS socket to Riot's chat service (friends without a Riot Client). */
  chatConnect?: ChatConnect;
  /** Mock mode: the built-in mock Riot server (desktop `npm run mock`; Android: the PC's mock server in a debug build). */
  mock: boolean;
  /** Mock mode only: canned data that would otherwise come from Riot. */
  mockData?: { shopHistory(): Promise<Parameters<StoreArchive['seedDays']>[0]>; riotHistory(): Promise<unknown> };
  accounts: AccountsProvider;
  /** Local Riot Client files and base URL overrides (mock server); empty on a phone. */
  userinfoUrl?: string;
  session: Pick<SessionOptions, 'lockfilePath' | 'shooterLogPath' | 'overrideGlz' | 'overridePd' | 'overrideShared' | 'onAccount'>;
  offersBase?: string;
  route?: StoreRoute | null;
  riotPage?: RiotPageHost | null;
  artBytes: ArtBytes;
  vault?: VaultService | null;
  /** Where Valorant keeps downloaded replays (desktop only). */
  demosDir?: string | null;
  /** Work done at quit (awaited by the shell, capped). Services push into it. */
  beforeQuit: (() => Promise<void>)[];
  emit(channel: string, payload: unknown): void;
  /** The game state after each poll (the shell may hold it while hidden). */
  emitState(s: AppState): void;
  toast(level: Toast['level'], message: string): void;
  notify(title: string, body: string, o?: NotifyOptions): void;
  /** Android: profile:get returns what Riot answered by then (ProfileService.profile deadlineMs). Desktop: none. */
  profileDeadlineMs?: number;
  /** Emit 'profile-part' while profile:get is still loading, 'profile-late' for what comes after its deadline, and 'profile-page' for older pages. */
  profileParts?: boolean;
  /** How often those are sent at most (ms). */
  batchMs?: number;
  /** Phone: your own Career stays open under another player's, so opening one doesn't drop what yours still loads. */
  keepOwnProfile?: boolean;
  /** Lightweight mode (desktop, while Valorant runs): heavy background work waits. */
  quiet(): boolean;
  deferWhileLite(name: string, fn: () => void): void;
  /** Every new game state, after it was sent (desktop: overlay, tray, display-mode check). */
  onState?(s: AppState): void;
  /** The Riot Client's local event socket (desktop). */
  eventsState?(): 'connected' | 'connecting' | 'off';
  reconnect?(): void;
  warpInfo?(): Promise<NetworkStatus['warp']>;
  /** Lineup images live here; the shell serves them as svlocal://img/<name>. */
  onLineupDir?(dir: string): void;
  onUiReport?(r: UiReport): void;
  openExternal(url: string): Promise<void> | void;
  clipboard(text: string): void;
  saveFile(r: SaveRequest): Promise<string | null>;
  openFile(r: OpenRequest): Promise<{ name: string; data: Uint8Array } | null>;
  /** Restart after a restore so nothing in memory is written back over it. */
  relaunch(message: string): void;
}

export type App = Awaited<ReturnType<typeof createApp>>;

export async function createApp(shell: AppShell) {
  const debug = new DebugStore();
  const onRaw = (k: string, d: unknown) => debug.put(k, d);
  let emitLater = () => {};
  const accounts = shell.accounts;
  const vault = shell.vault ?? null;
  let loop: GameLoop | null = null;


  const cacheFile = dataDir('connection-cache.json');
  const session = new RiotSession({
    ...shell.session,
    // Phone: the party service says whether the game is open on the PC. A 200 with a party id means online; a
    // 404 means the game is closed. Read-only, the same endpoint the Party screen reads.
    gameProbe: shell.session.lockfilePath
      ? undefined
      : async () => {
          const me = session.puuid;
          if (!me) return false;
          const r = await httpRequest(`${session.base('glz')}/parties/v1/players/${me}`, { headers: session.headers(), timeoutMs: 6000 });
          return r.status === 200 && typeof r.json?.CurrentPartyID === 'string' && r.json.CurrentPartyID !== '';
        },
    onRaw,
    signin: accounts,
    accountMode: () => getSettings().accountMode,
    loadCache: () => readJson<ConnectionCache>(cacheFile, {}),
    saveCache: (c) => writeJson(cacheFile, c),
    platformType: () => getSettings().platformType,
  });
  const api = new RiotApi(session, onRaw);
  // Smart Store Sync route (Settings > Network): store requests only; sign-in never uses it.
  const route = shell.route ?? null;
  api.route = route;
  const assets = new AssetService((n) => files.join(dataDir('assets'), n), platform());
  const history = new HistoryService(api, assets, dataDir('matches'), () => emitLater());
  const names = new NameService(api, () => emitLater(), {
    saved: (id) => accounts.list().find((a) => a.puuid === id),
    userinfo: shell.userinfoUrl ? async () => {
      const headers = { Authorization: session.headers().Authorization };
      const result = await httpRequest(shell.userinfoUrl!, { headers, timeoutMs: 2000 });
      return result.status === 200 ? result.json : null;
    } : undefined,
  });
  // Price loads below fire this before `offers` and `catalog` exist; wait until both are built.
  let pricesReady = false;
  const sendPrices = () => {
    if (pricesReady) shell.emit('prices', prices.quotes(catalog.catalog, offers.prices(catalog.catalog)));
  };
  const prices = new PriceBook(dataDir('prices.json'), () => sendPrices());
  await prices.load();
  // Wiki prices re-scraped once per game version (user data folder); the bundled list is the fallback.
  const priceScrape = new PriceScrapeService(dataDir('skin-prices.json'), (l) => prices.setList(l));
  await priceScrape.load();
  const archive = new StoreArchive(dataDir());
  await archive.load();
  shell.beforeQuit.push(() => archive.flush());
  // Last vault snapshot on the way out (beforeQuit is capped at 8 s overall).
  shell.beforeQuit.push(async () => {
    await vault?.snapshot('quit');
  });
  // A snapshot soon after start when the last one is old (or there is none yet), then the reminder.
  unref(setTimeout(() => {
    void (async () => {
      if (!vault) return;
      const st = await vault.status();
      if (!st.lastSnapshotAt || Date.now() - st.lastSnapshotAt > 6 * 60 * 60_000) await vault.snapshot('startup');
      if (vault.reminderDue()) shell.emit('vault-tip', { location: vault.root });
      pushHealth();
    })();
  }, 45_000));
  if (shell.mockData) archive.seedDays(await shell.mockData.shopHistory());
  let storeSync: StoreSync | null = null;
  const offers = new OffersService(dataDir('offers.json'), shell.offersBase ?? 'https://api.henrikdev.xyz', () => getSettings().henrikKey, () => sendPrices(), onRaw);
  await offers.load();
  const contentNames = new ContentNamesService(dataDir('content-names.json'), shell.offersBase ?? 'https://api.henrikdev.xyz', () => getSettings().henrikKey);
  await contentNames.load();
  let reportedFor = '';
  /** The first hit's art and tier colour, for the watchlist notification's picture. */
  const wishArt = (skinId?: string): { image?: string; color?: string } => {
    const c = catalog?.catalog;
    const s = c?.skins.find((x) => x.id === skinId);
    return s ? { image: catalogSkinArt(s)[0], color: c.tiers.find((t) => t.id === s.tierId)?.color } : {};
  };
  const catalog = new CatalogService((n) => files.join(dataDir('catalog'), n), () => {
    shell.emit('catalog', catalog.catalog);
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
  }, platform());
  pricesReady = true;
  const owned = new OwnedService(api, (s) => {
    shell.emit('owned', s);
    shop.refreshOwnedFlags();
  });
  const wishlist = new WishlistStore(dataDir('wishlist.json'), platform().files);
  await wishlist.load();
  const shop = new ShopService(
    api,
    {
      // valorant-api.com first (names, pictures, tiers); Riot's content list via HenrikDev fills in just the name
      // on patch day, before valorant-api.com has the skin.
      skin: (id) => {
        const full = assets.skin(id);
        if (full) return full;
        const n = contentNames.skin(id);
        return n ? { name: n.name, partial: true } : undefined;
      },
      // New skins learned for the store also refresh the catalog, so Collection and skin details know them too.
      refresh: async () => {
        const [learned, named] = await Promise.all([assets.refresh(), contentNames.refresh()]);
        if (learned) void catalog.load(true);
        return learned || named;
      },
    },
    {
      onChange: (v: ShopView) => shell.emit('shop', v),
      onError: (m) => shell.toast('error', m),
      isOwnedLevel: (id) => owned.state.levels.includes(id.toLowerCase()),
      onWishlistHit: (hits) =>
        shell.notify(
          'Wishlist skin in your store',
          hits.map((h) => `${h.name}${h.kind === 'night' ? ' (Night Market)' : h.kind === 'bundle' ? ' (bundle)' : ''}`).join(', '),
          // One skin opens its own sheet; Android shows its art on the tier's glow (design spec C8).
          { channel: 'store', nav: hits.every((h) => h.kind === 'night') ? 'shop:night' : 'shop', tag: 'wishlist', skin: hits.length === 1 ? hits[0].skinId : undefined, ...wishArt(hits[0]?.skinId) },
        ),
      onLoaded: (v) => {
        prices.record(v);
        if (v.puuid) valWebSync.onShop(v, v.puuid);
      },
      onRaw: (sf, puuid) => storeSync?.ingestActive(sf, puuid),
      afterRefresh: (walletChanged) => {
        if (walletChanged) void owned.refresh(); // purchase likely: refresh owned items
      },
    },
    wishlist,
    dataDir('store-cache.json'),
    platform(),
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
    onNewBundles: (list) => shell.notify('New bundle in the store', list.map((b) => b.name ?? 'Featured bundle').join(', '), { channel: 'store', nav: 'shop:bundles', tag: 'bundles' }),
    onChange: () => shell.emit('store-archive', Date.now()),
    wish: wishlist,
    onWishlistHit: (hits, puuid, label) => shell.notify(`Wishlist skin in ${label}’s store`, hits.map((h) => h.name).join(', '), { channel: 'store', tag: `wishlist:${puuid}` }),
    deferred: () => shell.quiet(),
  });
  const valWebSync = new ValWebSync({
    file: dataDir('val-web.json'),
    setEnabled: (on) => updateSettings({ valWebSync: on }),
    isEnabled: () => getSettings().valWebSync,
    activeSignIn: () => accounts.activeSignIn(),
    signInByPuuid: (p) => accounts.signInByPuuid(p),
    ssoCookies: (id) => accounts.ssoCookies(id),
    currentShop: () => shop.view ?? null,
    onChange: () => shell.emit('val', valWebSync.status()),
    // The shell's image cache: pictures already on screen are checked without a download.
    artBytes: shell.artBytes,
  });
  await valWebSync.load();
  valWebSync.start();
  const progression = new ProgressionService(api, catalog, assets);
  const party = new PartyService(api, assets, catalog, names);
  const loadout = new LoadoutService(api, dataDir('loadout-presets.json'), () => void owned.refresh());
  const matchArchive = new MatchArchiveStore(dataDir('match-archive'));
  const matchRows = new MatchRowStore(dataDir('views', 'Matches', 'rows'));
  const profiles = new ProfileService(api, assets, catalog, history, names, matchArchive, matchRows);
  shell.beforeQuit.push(() => Promise.all([matchArchive.flush(), matchRows.flush(), history.flush()]).then(() => undefined));
  /** Profiles being read, and the one on screen (desktop says so, `profile:viewing`; without that every read counts). */
  interface ProfileJob {
    query: string;
    ac: AbortController;
    ids: string[];
    foreground: boolean;
    own: boolean;
    /** Answered; what is still on its way goes out as 'profile-late'. */
    done: boolean;
    /** Sends what is known so far (it was read behind the scenes until now). */
    show(): void;
  }
  const profileJobs = new Map<string, ProfileJob>();
  /** Players about to be made ready in advance (SavedApp.warm): behind every other read. */
  const idleProfiles = new Set<string>();
  /** The queue a profile call names, or the one Career opens on. */
  const queueArg = (q: unknown) => (typeof q === 'string' ? q : careerQueue(getSettings().historyQueue));
  let viewing: string | null = null;
  const jobKey = (q: string, queue: string) => `${q.toLowerCase()}|${queue}`;
  const mmr = new MmrService(api, assets, catalog, () => emitLater(), dataDir('rank-cache.json'));
  const mmrEstimate = new MmrEstimateService(api, assets, catalog, history, names, profiles, dataDir('mmr-updates'));
  const lifetime = new LifetimeService(api, assets, catalog, history, profiles);
  const squad = new SquadService({ api, assets, catalog, history, names, profiles, mmr: mmrEstimate, livePenalty: () => loop?.partyPenalty(), onUpdate: (v) => shell.emit('mmr-team', v) });
  const hub = new HubService(api, assets, catalog, dataDir('lineups.json'), dataDir('lineups'), shell.chatConnect ? new RiotChat(shell.chatConnect, () => session.tokens()) : undefined);
  const lineupLibrary = new LineupLibrary(dataDir('lineup-library'));
  const encounters = new EncounterService(dataDir('matches'), () => session.puuid);
  // Round-by-round performance (2.5): per-match breakdowns and the last 25 matches' form.
  const performance = new PerformanceService(api, assets, history, names, profiles);
  const replays = new ReplayService(api, assets, catalog, history, names, dataDir('replays'), shell.demosDir ?? null, () => (accounts.list() ?? []).flatMap((a) => (a.puuid ? [a.puuid] : [])));
  const spending = new SpendingService(
    api,
    catalog,
    dataDir('spending.json'),
    dataDir('fx.json'),
    () => shell.emit('spending', Date.now()),
    (puuid) => {
      const a = accounts.signInByPuuid(puuid);
      return a ? accounts.jarFor(a.id) : null;
    },
    shell.mockData?.riotHistory,
    shell.riotPage ?? null,
  );
  shell.onLineupDir?.(dataDir('lineups'));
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
    paused: () => shell.quiet(),
  });
  const ingestSoon = (why: string) => {
    const p = session.puuid;
    if (p) shell.deferWhileLite('warehouse', () => void warehouse.ingest(p, true).catch((e) => log.warn(`warehouse ingest (${why}) failed`, e)));
  };
  unref(setInterval(() => ingestSoon('timer'), 15 * 60_000));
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
    onUpdate: (v) => shell.emit('mastery', v),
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
    if (p) shell.deferWhileLite('mastery', () => void mastery.refresh(p).catch((e) => log.warn(`mastery refresh (${why}) failed`, e)));
  };
  let lastPhase = '';
  // Friend watch: watched friends coming online / finishing a match, from the Riot Client's local chat API.
  setInterval(() => {
    if (shell.quiet()) return;
    void hub
      .pollWatched()
      .then((msgs) => msgs.forEach((m) => shell.notify('Friend', m, { channel: 'friends', nav: 'hub:friends' })))
      .catch(() => undefined);
  }, 20_000);

  let lastPenalty: number | undefined;
  loop = new GameLoop({
    session,
    api,
    assets,
    history,
    names,
    shop,
    emit: (s: AppState) => {
      shell.emitState(s);
      if (s.phase !== lastPhase) {
        if (lastPhase === 'ingame' && s.phase !== 'ingame') {
          // The rank and history read a moment ago are the ones from before this match.
          api.forget();
          unref(setTimeout(() => ingestSoon('match end'), 90_000));
          // Riot grants MP once the match is processed; ask again a little later.
          unref(setTimeout(() => masterySoon('match end'), 120_000));
        }
        lastPhase = s.phase;
      }
      const penalty = loop?.partyPenalty();
      if (penalty !== lastPenalty) {
        lastPenalty = penalty;
        squad.partyChanged();
      }
      pushHealth();
      shell.onState?.(s);
      onVersion(s.conn.version);
    },
    toast: shell.toast,
    mock: shell.mock,
    pollMs: () => Number(config('SEXYVAL_POLL_MS')) || (shell.mock ? 2000 : getSettings().pollMs),
    mmr,
    eventsState: () => shell.eventsState?.() ?? 'off',
    onAccount: (puuid) => {
      for (const job of profileJobs.values()) job.ac.abort();
      profileJobs.clear();
      viewing = null;
      profiles.reset();
      mmrEstimate.reset();
      squad.reset();
      owned.ensure(puuid);
      shell.emit('wishlist', wishlist.ids(puuid));
      ingestSoon('account');
      masterySoon('account');
      void storeSync?.syncOthers('tokens');
      valWebSync.onAccountActive(puuid);
    },
    onNoTokens: () => {
      if (owned.state.status !== 'signed-out') owned.signedOut();
    },
  });
  emitLater = () => loop?.requestEmit();
  const overview = (): AccountsOverview => {
    const c = session.clientSubject;
    const n = c ? names.get(c) : undefined;
    if (c && !n) names.request([c]);
    return {
      mode: getSettings().accountMode === 'pinned' ? 'pinned' : 'follow',
      shownPuuid: session.puuid,
      client: c ? { puuid: c, name: n?.name, tag: n?.tag } : null,
      saved: accounts.list() ?? [],
    };
  };
  // Connection health (status pill → details): recomputed on every state emit, sent only when it changed.
  let lastHealth = '';
  const healthNow = (): HealthReport => {
    const c = loop?.state.conn;
    return computeHealth({
      riotClient: session.riotClient,
      lockfile: session.hasLockfile,
      tokenSource: session.tokenSource,
      connStatus: c?.status ?? 'connecting',
      connMessage: c?.message,
      events: shell.eventsState?.() ?? 'off',
      accounts: (accounts.list() ?? []).map((a) => ({ label: `${a.name ?? '?'}#${a.tag ?? '?'}`, status: a.status, retryAt: a.retryAt })),
      accountsReadOnly: accounts.storageReadOnly ?? false,
      pinned: getSettings().accountMode === 'pinned' && session.tokenSource === 'signin',
      vault: vault ? { ...vault.quickHealth(), now: Date.now() } : undefined,
      store: shop ? { status: shop.view.status, cached: shop.view.cached, fetchedAt: shop.view.fetchedAt, error: shop.view.error, blocked: shop.view.status === 'error' && route?.status.lastBlocked === true } : undefined,
      // No proxy entered = requests go direct (NetRouter), so there is no proxy state to warn about.
      proxy: getSettings().netMode !== 'direct' && getSettings().proxyUrl.trim() ? { mode: getSettings().netMode as 'fallback' | 'proxy', state: route?.status.proxyState ?? 'unused', error: route?.status.proxyError } : undefined,
    });
  };
  const pushHealth = () => {
    const h = healthNow();
    const key = JSON.stringify(h);
    if (key !== lastHealth) {
      lastHealth = key;
      shell.emit('health', h);
    }
  };
  loop.start();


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
      if (shell.quiet()) return void setTimeout(followUp, 60_000);
      if (!shell.mock || config('SEXYVAL_SCRAPE') === '1') priceScrape.ensure(v);
      if (changed) void catalog.load(true);
    };
    followUp();
    if (!changed) return;
    log.info(`game version changed to ${v}`);
    shop.clearBundleNames();
    void storeSync?.syncAll('game update');
  }

  // Public catalog loads regardless of login.
  void catalog.load();
  assets
    .load()
    .then(() => {
      loop?.requestEmit();
      shop.reresolve();
    })
    .catch((e) => {
      log.error('assets load failed', e);
      shell.toast('warn', 'Could not load game art from valorant-api.com; showing names only');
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
  const rpc: Record<string, (...args: any[]) => unknown> = {
    'catalog:get': () => catalog.catalog,
    'catalog:refresh': () => catalog.load(true).then(() => catalog.catalog),
    'browse:get': () => catalog.browse,
    'owned:get': () => owned.state,
    'owned:refresh': () => owned.refresh(),
    // Every catalog skin gets a quote: an exact price (your store, then HenrikDev offers), a contract reward, or the reason there is none.
    'prices:get': () => prices.quotes(catalog.catalog, offers.prices(catalog.catalog)),
    'offers:status': () => offers.status,
    'offers:refresh': () => offers.refresh(catalog.catalog, true).then(() => (sendPrices(), offers.status)),
    'open:tracker': (name: unknown, tag: unknown) => {
      const url = trackerUrl(str(name, 32), str(tag, 16));
      if (!url) throw new Error('bad Riot ID');
      return shell.openExternal(url);
    },
    'store:bundles': () => archive.bundles(),
    'store:history': () => archive.days(),
    'wishlist:get': () => shop.wishlistIds ?? [],
    'wishlist:info': () => wishlist.info(session.puuid),
    // ---- Smart Store Sync (Settings > Network) ----
    'network:status': async (): Promise<NetworkStatus> => {
      const v = shop.view;
      return {
        route: route?.status ?? { mode: 'direct', proxyState: 'unused' },
        active: v && session.puuid ? { label: session.accountLabel ?? 'Active account', fetchedAt: v.fetchedAt, cached: !!v.cached, error: v.error, status: v.status } : null,
        others: [...(storeSync?.accountStatus.values() ?? [])],
        warp: (await shell.warpInfo?.().catch(() => null)) ?? { installed: false },
      };
    },
    // One HTTPS request to valorant-api.com through the proxy: no Riot tokens are sent.
    'network:test': (url: unknown) => {
      if (!route) throw new Error('No proxy route on this device');
      return route.test(str(url, 200), (via) => httpRequest('https://valorant-api.com/v1/version', { via, timeoutMs: 10_000 }).then((r) => { if (r.status !== 200) throw new Error(`HTTP ${r.status}`); }));
    },
    'network:syncNow': async () => {
      await shop.refresh();
      await storeSync?.syncOthers('manual');
      return true;
    },
    // ---- yoshik.xyz/val web store sync ----
    'val:status': () => valWebSync.status() ?? null,
    'val:connect': (consented: unknown) => {
      if (!valWebSync) throw new Error('not ready');
      return valWebSync.connect(consented === true);
    },
    'val:disconnect': () => valWebSync.disconnect() ?? null,
    'val:syncNow': () => valWebSync.pushNow() ?? null,
    'val:addDevice': (pin: unknown) => {
      if (!valWebSync) throw new Error('not ready');
      return valWebSync.addDevice(typeof pin === 'string' ? pin : '');
    },
    'val:cancelDevice': () => valWebSync.cancelDevice() ?? null,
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
      const text = await warehouse.export(p, f);
      return shell.saveFile({ title: 'Export match history', name: `SexyVal-history-${new Date().toISOString().slice(0, 10)}.${f}`, ext: f, data: f === 'csv' ? '\uFEFF' + text : text });
    },
    'wishlist:toggle': (id: unknown) => shop.toggleWish(str(id, 64)),
    'accounts:list': () => accounts.list() ?? [],
    'accounts:overview': () => overview(),
    // Switcher: 'client' follows the Riot Client; a saved account id is pinned, so it shows even while the
    // client runs another account (in follow mode a saved account was only used with the client closed).
    'accounts:use': async (target: unknown) => {
      const t = str(target, 32);
      if (t === 'client') updateSettings({ accountMode: 'follow' });
      else {
        if (!(accounts.list() ?? []).some((a) => a.id === t)) throw new Error('That account is no longer saved');
        accounts.switchTo(t);
        updateSettings({ accountMode: 'pinned' });
      }
      session.checkAccountNow();
      await loop?.tickNow();
      return overview();
    },
    // Force refresh: ask the Riot Client who is signed in now, then reload the store and collection.
    'accounts:recheck': async () => {
      const before = session.puuid;
      session.checkAccountNow();
      await loop?.tickNow();
      const after = session.puuid;
      if (after && after === before) {
        // Same account: the switch handler didn't run, so reload what it would have.
        void shop.refresh();
        void owned.refresh();
      }
      return { ...overview(), changed: before !== after };
    },
    'accounts:add': async () => {
      try {
        const a = await accounts.add();
        loop?.pollNow();
        return a;
      } catch (e) {
        shell.toast('error', `Sign-in failed: ${(e as Error).message}`);
        return null;
      }
    },
    'accounts:switch': (id: unknown) => {
      accounts.switchTo(str(id, 32));
      loop?.pollNow();
    },
    'accounts:remove': async (id: unknown) => {
      const key = str(id, 32);
      const puuid = accounts.list().find((a) => a.id === key)?.puuid;
      await accounts.remove(key);
      // Removing the account /val is linked to also deletes its key from the Worker (best effort: on failure
      // the link stays, with the error shown in Settings > Network, so it can be disconnected there).
      if (puuid && valWebSync.status().puuid === puuid) await valWebSync.disconnect().catch((e) => log.warn('val: disconnect after account removal failed', e));
      void loop?.pollNow();
    },
    'accounts:signInAgain': (id: unknown) =>
      accounts.signInAgain(str(id, 32)).then(async (ok) => {
        if (ok && platform().kind === 'android') {
          // A switch starts its own store load. Replacing credentials for the same player does not.
          const before = session.puuid;
          await loop?.tickNow();
          if (before && before === session.puuid && before === accounts.activeSignIn()?.puuid) void shop.refresh();
        } else loop?.pollNow();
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
      if (n === 'invite') shell.toast('info', `Invite sent to ${String(arg).trim()}`);
      if (n === 'join-code') shell.toast('info', 'Joined the party');
      return v;
    },
    'party:configs': () => api.customGameConfigs().then((r) => r.json),
    'loadout:get': () => loadout.refresh(),
    'loadout:apply': (v: unknown) => loadout.apply(v as any),
    'loadout:presets': () => loadout.presets(),
    'loadout:savePreset': (name: unknown, v: unknown) => loadout.savePreset(str(name, 60), v as any),
    'loadout:deletePreset': (id: unknown) => loadout.deletePreset(str(id, 64)),
    'profile:header': (q: unknown) => profiles.header(str(q, 64), (p) => {
      mmr.ensure(p);
      return mmr.get(p);
    }),
    // Career shows another player or queue: matches the last one still waits for are dropped, and one already being
    // read behind the scenes moves to the front.
    'profile:viewing': (q: unknown, queue: unknown) => {
      viewing = jobKey(str(q, 64), queueArg(queue));
      for (const [key, job] of profileJobs) {
        if (key === viewing) {
          if (job.foreground) continue;
          job.foreground = true;
          api.raiseReads(job.query);
          job.ids.forEach((id, i) => api.raiseDetails(id, i < 5 ? PRIORITY.first - i / 1000 : PRIORITY.row - i / 1000));
          job.show();
        } else if (job.foreground && !job.own) {
          job.ac.abort();
          if (job.done) profileJobs.delete(key);
        }
      }
    },
    'profile:get': (q: unknown, queue: unknown) => {
      const query = str(q, 64);
      const qu = queueArg(queue);
      const key = jobKey(query, qu);
      const idle = idleProfiles.delete(key);
      const owner = session.puuid;
      const generation = session.generation;
      const own = !!shell.keepOwnProfile && query === owner;
      const before = profileJobs.get(key);
      // The new read covers what the last answer still waited for.
      if (before?.done) before.ac.abort();
      // Career fills in while Riot answers. The first of a burst goes at once, the rest follow together.
      const ac = new AbortController();
      const batch = batched<{ event: string; view: ProfileView }>(shell.batchMs ?? 80, ({ event, view }) => {
        if (job.foreground && !ac.signal.aborted && session.isCurrent(generation)) shell.emit(event, { query, owner, queue: qu, view });
      });
      let latest: { event: string; view: ProfileView } | null = null;
      const job: ProfileJob = {
        query, ac, own, ids: [], done: false,
        foreground: own || (viewing ? viewing === key : !idle),
        show: () => latest && batch.push(latest),
      };
      profileJobs.set(key, job);
      const push = (event: string) => (view: ProfileView) => batch.push((latest = { event, view }));
      return profiles
        .profile(query, {
          count: HISTORY_FIRST_PAGE,
          queue: qu,
          deadlineMs: shell.profileDeadlineMs,
          signal: ac.signal,
          background: () => (job.foreground ? undefined : idle ? PRIORITY.idle : PRIORITY.detail),
          onMatches: (ids) => (job.ids = ids),
          onPart: shell.profileParts ? push('profile-part') : undefined,
          onLate: shell.profileParts ? push('profile-late') : undefined,
        })
        .finally(() => {
          batch.cancel();
          latest = null;
          job.done = true;
          job.ids = [];
          // Kept while it is on screen: what Riot still sends goes there, until another player is opened.
          if (!job.foreground && profileJobs.get(key) === job) profileJobs.delete(key);
        });
    },
    'profile:known': (q: unknown, ids: unknown) => {
      if (!Array.isArray(ids) || ids.length > 400) throw new Error('bad argument');
      return profiles.known(str(q, 64), ids.map((x) => str(x, 64)));
    },
    // Career's endless match list (Android 2.3): one older page per call, from Riot's index `startIndex`.
    'profile:more': (q: unknown, startIndex: unknown, queue: unknown, count: unknown) => {
      if (typeof startIndex !== 'number' || !Number.isInteger(startIndex) || startIndex < 0 || startIndex > 100_000) throw new Error('bad argument');
      if (count != null && (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 20)) throw new Error('bad argument');
      const qu = queueArg(queue == null ? undefined : str(queue, 32));
      if (!/^[a-z0-9_]*$/i.test(qu)) throw new Error('bad argument');
      const query = str(q, 64);
      const generation = session.generation;
      const batch = batched<CareerRow[]>(shell.batchMs ?? 80, (matches) => {
        if (session.isCurrent(generation)) shell.emit('profile-page', { puuid: query, queue: qu, start: startIndex, matches });
      });
      return profiles
        .more(query, { startIndex, queue: qu, count: typeof count === 'number' ? count : undefined, onPart: shell.profileParts ? batch.push : undefined })
        .finally(batch.cancel);
    },
    'profile:match': (id: unknown) => profiles.matchDetail(str(id, 64)),
    // Scoreboard peak ranks: one mmr lookup per player (pd limiter, 10 min cache, shared with Live).
    'profile:peaks': async (ids: unknown) => {
      if (!Array.isArray(ids) || ids.length > 12) throw new Error('bad argument');
      const out: Record<string, MmrState | undefined> = {};
      await Promise.all(ids.map(async (x) => {
        const p = str(x, 64);
        out[p] = await mmr.fetch(p).catch(() => undefined);
      }));
      return out;
    },
    'mmr:get': (q: unknown, force: unknown) => mmrEstimate.get(str(q, 64), force === true),
    // The chip agrees with the MMR tab: the team-adjusted estimate when it has enough games, else the solo one.
    // The solo estimate, everywhere a chip shows. The team one has its own label on the MMR screen.
    'mmr:chip': (p: unknown) => mmrEstimate.chip(str(p, 64)),
    'mmr:team': (q: unknown, force: unknown) => squad.get(str(q, 64), force === true),
    'perf:match': (id: unknown) => performance.match(str(id, 64)),
    'perf:form': (q: unknown, force: unknown) => performance.form(str(q, 64), force === true),
    'lifetime:get': (p: unknown, count: unknown) => lifetime.get(str(p, 64), Number(count) || 20),
    'hub:friends': (force: unknown) => hub.friends(force === true),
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
    'spending:openRiot': () => spending.openRiot(),
    'spending:fetchRiot': () => spending.fetchRiot(),
    'encounters:get': (ids: unknown) => {
      if (!Array.isArray(ids) || ids.length > 40) throw new Error('bad argument');
      return encounters.get(ids.map((x) => str(x, 64)).filter(Boolean));
    },
    'encounters:recent': async () => {
      const list = await encounters.recent(40);
      await names.waitFor(list.map((e) => e.puuid), 2500);
      return list.map((e) => ({ ...e, name: names.get(e.puuid)?.name, tag: names.get(e.puuid)?.tag, agentIcon: assets.agent(e.lastAgent)?.icon, mapName: assets.mapName(e.lastMap) }));
    },
    // Vault (Settings > Data & Recovery). Restores overwrite data files, then relaunch with app.exit so no
    // in-memory copy (settings, window bounds) is written back over what was just restored.
    'vault:status': () => vault?.status(),
    'vault:snapshot': async () => (await vault?.snapshot('auto'), vault?.status()),
    'vault:reminders': async (on: unknown) => (await vault?.setReminders(on === true), vault?.status()),
    'vault:reminderSeen': (disable: unknown) => vault?.reminderSeen(disable === true),
    'vault:export': async (withMatches: unknown) => {
      if (!vault) throw new Error('Vault unavailable');
      const data = await vault.exportBytes(withMatches === true);
      const where = await shell.saveFile({ title: 'Export SexyVal data', name: `SexyVal-${new Date().toISOString().slice(0, 10)}.sxyval`, ext: 'sxyval', data });
      return where ? { path: where, size: data.length } : null;
    },
    'vault:import': async () => {
      if (!vault) throw new Error('Vault unavailable');
      const picked = await shell.openFile({ title: 'Restore SexyVal data', exts: ['sxyval', 'json'], maxBytes: 600 * 1024 * 1024 });
      if (!picked) return null;
      const res = await vault.importBytes(picked.data);
      shell.relaunch(`Restored ${res.count} item${res.count === 1 ? '' : 's'}. Restarting…`);
      return res;
    },
    'vault:restore': async (name: unknown) => {
      if (!vault) throw new Error('Vault unavailable');
      const n = await vault.restoreVersion(str(name, 120));
      shell.relaunch(`Restored ${n} item${n === 1 ? '' : 's'} from the vault. Restarting…`);
      return n;
    },
    'spending:csv': async (csv: unknown) => {
      // BOM: Excel reads ₹ correctly
      return shell.saveFile({ title: 'Export purchases', name: `SexyVal-purchases-${new Date().toISOString().slice(0, 10)}.csv`, ext: 'csv', data: '\uFEFF' + str(csv, 2_000_000) });
    },
    // Once per new version: that release's notes from GitHub (none on a first install or a failed fetch).
    'app:whatsNew': async () => {
      const file = dataDir('last-version.txt');
      const v = platform().appVersion;
      const prev = (await files.readText(file).catch(() => '')).trim();
      await files.writeText(file, v).catch(() => undefined);
      if (!prev || prev === v || shell.mock) return null;
      try {
        const r = await httpRequest(`https://api.github.com/repos/yoshik08/sexyval/releases/tags/v${v}`, { headers: { Accept: 'application/vnd.github+json' }, timeoutMs: 8000 });
        const j: any = r.json;
        return typeof j?.body === 'string' && j.body.trim() ? { version: v, from: prev, notes: j.body.slice(0, 8000) } : null;
      } catch {
        return null;
      }
    },
    'health:get': () => healthNow(),
    // Manual reconnect: forget the Riot Client handshake and event socket, then poll at once.
    'health:reconnect': () => {
      session.reset();
      route?.reset();
      void shop.refresh();
      shell.reconnect?.();
      for (const a of accounts.list() ?? []) if (a.status === 'offline' || a.status === 'error') void accounts.retry(a.id);
      loop?.pollNow();
    },
    'accounts:retry': (id: unknown) => accounts.retry(str(id, 32)).then((ok) => (loop?.pollNow(), ok)),
    'replays:list': () => replays.list(),
    'replays:get': (id: unknown, force: unknown) => replays.get(str(id, 64), force === true),
    'open:url': (u: unknown) => {
      // Only the credited lineup source opens from here.
      const url = new URL(str(u, 300));
      if (url.protocol !== 'https:' || url.hostname !== 'blitz.gg') throw new Error('bad url');
      return shell.openExternal(url.href);
    },
    'hub:pickImage': async () => {
      const picked = await shell.openFile({ title: 'Pick an image', exts: ['png', 'jpg', 'jpeg', 'gif', 'webp'], maxBytes: 15 * 1024 * 1024, image: true });
      return picked ? hub.importImage(picked.name, picked.data) : null;
    },
    'ui:report': (v: unknown) => shell.onUiReport?.(uiReport(v)),
    'clipboard:write': (text: unknown) => shell.clipboard(str(text, 4000)),
  };

  // Settings that change how the app talks to Riot (the shell handles its own: overlay, tray, stretch, boost).
  onSettings((s: Settings, prev: Settings) => {
    if (s.platformType !== prev.platformType || s.accountMode !== prev.accountMode) loop?.pollNow();
    if (s.netMode !== prev.netMode || s.proxyUrl !== prev.proxyUrl) route?.reset();
    if (s.henrikKey !== prev.henrikKey) {
      void offers.refresh(catalog.catalog, true).then(sendPrices);
      // A new key can name skins valorant-api.com doesn't know yet: look again now, not in 30 minutes.
      contentNames.resetThrottle();
      shop.reresolve();
    }
  });

  /** The fixed channels next to `rpc` (desktop: their own IPC channels; preload.ts names them). */
  const channels = {
    'state:get': () => loop?.state,
    'shop:get': () => shop.view ?? { status: 'idle', daily: [], wallet: null },
    // The refresh button (both apps); automatic refreshes call shop.refresh() directly.
    'shop:refresh': () => shop.refresh({ minAgeMs: 10_000 }),
    // The renderer never sees the HenrikDev key, only that one is set.
    'settings:get': () => publicSettings(),
    // valWebSync is flipped only by val:connect (consent-gated) / val:disconnect, never by a generic settings write.
    'settings:set': (patch: Partial<Settings>) => {
      const { valWebSync: _ignored, ...rest } = patch ?? {};
      return publicSettings(updateSettings(rest));
    },
    'debug:get': () => debug.dump(),
  };

  return {
    rpc,
    channels,
    get loop() {
      return loop!;
    },
    session,
    api,
    /** Your current party's RR penalty, for a saved team estimate (core/savedApp.ts). */
    partyPenalty: () => loop?.partyPenalty(),
    /** One part of the offline cache is being cleared: what services keep of it in memory goes too. */
    async forgetCached(category: string) {
      const has = (c: string) => category === 'all' || category === c;
      await Promise.all([has('Matches') && profiles.forgetRows(), has('Players') && history.forgetSaved(), has('Players') && mmr.forgetSaved()]);
    },
    /** A saved profile or page, with the match details that arrived after it was saved. */
    completeRows: <T extends { puuid: string; matches: CareerRow[] }>(v: T) => profiles.complete(v),
    /** The next `profile:get` for this player and queue is only getting ready. */
    idleProfile: (puuid: string, queue: string) => void idleProfiles.add(jobKey(puuid, queue)),
    /** Android may end the app once it is in the background: what waits to be saved is saved now. */
    flushSaved: () => Promise.all([matchArchive.flush(), matchRows.flush(), history.flush()]).then(() => undefined),
    assets,
    shop,
    catalog,
    offers,
    owned,
    replays,
    valWebSync,
    storeSync: storeSync!,
    healthNow,
    pushHealth,
    sendPrices,
    stop() {
      loop?.stop();
      valWebSync.stop();
    },
  };
}
