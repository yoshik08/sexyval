// Plain data types for the Part 2-4 screens. No tokens ever appear here.
import type { RankInfo } from './types';
import type { MmrEstimate, MmrMatchRow } from './mmr';
import type { SharedGame, SquadRow } from './team';
import type { FormStats, LifetimeAggregate, LifetimeTotals } from './lifetime';

// ---------- Catalog / collection ----------

export interface CatalogLevel {
  id: string;
  name: string;
  item?: string; // levelItem e.g. "EEquippableSkinLevelItem::Animation"
  icon?: string;
  video?: string;
}

export interface CatalogChroma {
  id: string;
  name: string;
  icon?: string;
  render?: string;
  swatch?: string;
  video?: string;
}

/** How a skin is obtained when it is a contract reward rather than a store item. */
export interface SkinSource {
  kind: 'battlepass' | 'event' | 'agent';
  /** Contract display name, e.g. "Dimension: Act 2" or "Gekko Gear". */
  name: string;
  /** Reward position inside the contract (1-based). */
  level: number;
}

export interface CatalogSkin {
  id: string;
  name: string;
  weaponId: string;
  tierId?: string;
  themeId?: string;
  /**
   * Base-look picture (shared/skinArt.ts): base level icon, else base variant render, else Riot's skin icon.
   * Screens pass catalogSkinArt(skin) to <Img>, so a picture that fails or is a placeholder falls back.
   */
  icon?: string;
  wallpaper?: string;
  order: number;
  firstSeen: number;
  levels: CatalogLevel[];
  chromas: CatalogChroma[];
  source?: SkinSource;
}

/**
 * A skin's price, or the reason there is none.
 * exact  - VP is the list price; `source` says where it came from: your store (daily / night market /
 *          bundle), the HenrikDev store offers, or the bundled wiki price list.
 * reward - not sold; it is a contract reward, `label` says which.
 * approx - newer skin missing from every list: `basis` says whether VP is its collection's price or its
 *          edition's usual price. Replaced as soon as the skin appears in your store.
 * none   - no price: `reason` is not-sold (a full offers list lacks it) or unavailable (no source has it).
 */
export interface PriceQuote {
  kind: 'exact' | 'reward' | 'approx' | 'none';
  basis?: 'collection' | 'tier';
  vp?: number;
  /** Full text for a reward, e.g. "Battle Pass · Season 2026 Act III". */
  label?: string;
  /** exact: 'store' or 'offers'; reward: which contract type. */
  source?: 'store' | 'offers' | 'list' | SkinSource['kind'];
  reason?: 'not-sold' | 'unavailable';
  seenAt?: number;
}

/** Skin id -> quote. Every catalog skin has an entry. */
export type PriceMap = Record<string, PriceQuote>;

/** HenrikDev store-offers source, for Settings. */
export interface OffersStatus {
  state: 'no-key' | 'loading' | 'ok' | 'bad-key' | 'removed' | 'rate-limited' | 'error';
  message?: string;
  fetchedAt?: number;
  /** Offers in the cache. */
  count?: number;
  api?: 'v1' | 'v2';
  coverage?: { total: number; priced: number; missing: number };
}

export type ExtraKind = 'buddy' | 'spray' | 'card' | 'title';

export interface CatalogExtra {
  kind: ExtraKind;
  id: string;
  name: string;
  icon?: string;
  /** Animated version (sprays: animationGif). */
  anim?: string;
  wide?: string;
  large?: string;
  text?: string;
  themeId?: string;
  /** IDs an entitlement may reference (item uuid + level uuids). */
  ownIds: string[];
  /** For buddies: the level id used when equipping. */
  levelId?: string;
}

export interface CatalogWeapon {
  id: string;
  name: string;
  category: string;
  icon?: string;
  defaultSkinId?: string;
  /** Standard skin ids (needed to unequip a skin in Loadout). */
  defaultSkin?: { id: string; levelId: string; chromaId: string; icon?: string };
}

export interface CatalogTier {
  id: string;
  name: string;
  color?: string;
  icon?: string;
  rank: number;
}

export interface Catalog {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  fetchedAt?: number;
  /** Game version the catalog was built for (valorant-api.com /version). */
  version?: string;
  /** Cache layout version; a mismatch forces a rebuild so new fields appear after an update. */
  schema?: number;
  skins: CatalogSkin[];
  weapons: CatalogWeapon[];
  tiers: CatalogTier[];
  themes: Record<string, string>;
  buddies: CatalogExtra[];
  sprays: CatalogExtra[];
  cards: CatalogExtra[];
  titles: CatalogExtra[];
}

export interface OwnedState {
  status: 'idle' | 'loading' | 'ready' | 'error' | 'signed-out';
  fetchedAt?: number;
  levels: string[];
  chromas: string[];
  buddies: string[];
  sprays: string[];
  cards: string[];
  titles: string[];
  agents: string[];
  /** Buddy level id -> entitlement InstanceIDs (needed to equip). */
  buddyInstances: Record<string, string[]>;
  /** Per type: which response shape was seen, or the error. Debug aid. */
  shapes: Record<string, string>;
  error?: string;
}

export type OwnedFilter = 'all' | 'owned' | 'not-owned';
export type SkinSort = 'owned' | 'tier' | 'name' | 'newest' | 'price-desc' | 'price-asc';

/** Pseudo tier ids for the tier filter: contract rewards (Battle Pass, Event Pass, agent gear) and untiered standard skins. */
export const TIER_REWARD = 'reward';
export const TIER_STANDARD = 'standard';

export interface SkinFilter {
  owned: OwnedFilter;
  weaponId?: string;
  tierId?: string;
  /** Any of these (content tier ids, TIER_REWARD, TIER_STANDARD); empty or missing = every tier. */
  tierIds?: string[];
  themeId?: string;
  search?: string;
  sort: SkinSort;
  /** Hide contract rewards (Battle Pass, Event Pass, agent gear): they aren't bought with VP. */
  excludeBp?: boolean;
}

// ---------- Accounts / sign-in ----------

/** Sidebar account switcher: who the Riot Client is signed in as, and which account SexyVal shows. */
export interface AccountsOverview {
  /** follow: the Riot Client's account. pinned: the active saved account, whatever the client runs. */
  mode: 'follow' | 'pinned';
  /** The account SexyVal is showing now (null: none). */
  shownPuuid: string | null;
  /** Signed in to the Riot Client right now (null: client closed or signed out). */
  client: { puuid: string; name?: string; tag?: string } | null;
  saved: AccountInfo[];
  /** Set by accounts:recheck: the shown account changed during the check. */
  changed?: boolean;
}

export interface AccountInfo {
  id: string;
  name?: string;
  tag?: string;
  puuid?: string;
  region?: string;
  /**
   * ok: signed in. pending: not checked yet this run. recovering: silent re-login running.
   * offline: Riot unreachable (network); kept, retried with backoff. expired: Riot showed its sign-in form
   * three times in a row, hours apart; a sign-in is needed (data is kept). error: Riot answered but
   * something failed, or showed a check page (retried).
   */
  status: 'ok' | 'expired' | 'pending' | 'error' | 'offline' | 'recovering';
  /** When the next automatic retry runs (offline, error, recovering, expired). */
  retryAt?: number;
  active: boolean;
  lastOkAt?: number;
  error?: string;
  /** Riot turned the saved sign-in down at least once since it last worked: offer "Sign in again" early. */
  suggestSignIn?: boolean;
}

// ---------- Progression ----------

export interface MissionView {
  id: string;
  title: string;
  type: string; // Daily | Weekly | ...
  xp: number;
  progress: number;
  target: number;
  complete: boolean;
  activation?: string;
  expiration?: string;
}

export interface ContractView {
  id: string;
  name: string;
  kind: string; // Season | Event | Agent
  relationId?: string;
  agentName?: string;
  agentIcon?: string;
  level: number;
  maxLevel: number;
  xpIntoLevel: number;
  xpForNext: number;
  nextReward?: { type: string; name: string; icon?: string };
  active: boolean;
  isCurrent: boolean;
}

export interface ProgressionView {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  accountLevel?: number;
  accountXp?: number;
  dailies: MissionView[];
  /** Daily ticket: four checkpoints (progress out of `target` each) and when they refill. */
  /** refillsAt: when the checkpoints refill, or 0 when Riot gave no time (it sends none once all four are done). */
  dailyTicket?: { milestones: { progress: number; target: number; bonus: boolean }[]; refillsAt: number };
  weeklies: MissionView[];
  queuedWeeklies: MissionView[];
  weeklyCheckpoint?: string;
  weeklyRefill?: string;
  battlepass?: ContractView;
  eventpass?: ContractView;
  agentContracts: ContractView[];
  activeSpecialContract?: string;
}

// ---------- Party ----------

export interface PartyMemberView {
  puuid: string;
  name?: string;
  tag?: string;
  cardIcon?: string;
  level?: number;
  rank?: RankInfo;
  isOwner: boolean;
  isReady: boolean;
  isMe: boolean;
  pings: { pod: string; ping: number }[];
}

export interface PartyView {
  status: 'idle' | 'loading' | 'ready' | 'none' | 'error';
  error?: string;
  partyId?: string;
  state?: string;
  queueId?: string;
  eligibleQueues: string[];
  accessibility?: 'OPEN' | 'CLOSED';
  inviteCode?: string;
  members: PartyMemberView[];
  requests: { id: string; by?: string; subjects: string[] }[];
  preferredPods: string[];
  isOwner: boolean;
  queueEntryTime?: string;
  /** MatchmakingData.SkillDisparityRRPenalty as a 0–1 fraction of RR lost (Riot's own number for this party). */
  rrPenalty?: number;
}

// ---------- Loadout ----------

export interface LoadoutGun {
  weaponId: string;
  skinId: string;
  skinLevelId: string;
  chromaId: string;
  charmId?: string;
  charmLevelId?: string;
  charmInstanceId?: string;
  attachments: unknown[];
}

export interface LoadoutView {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  version?: number;
  /** Which personalization API answered (v3 is current; v2 is the retired one). */
  api?: 'v3' | 'v2';
  guns: LoadoutGun[];
  /** Spray wheel in slot order. v3 stores these as `ActiveExpressions` of the spray type. */
  sprays: { slot: number; sprayId: string }[];
  cardId?: string;
  titleId?: string;
  levelBorderId?: string;
  accountLevel?: number;
  hideAccountLevel?: boolean;
  incognito?: boolean;
}

export interface LoadoutPreset {
  id: string;
  name: string;
  createdAt: number;
  loadout: LoadoutView;
}

// ---------- Profiles / history ----------

export interface ScoreboardRow {
  puuid: string;
  name?: string;
  tag?: string;
  /** Name withheld (incognito in a live match this session). */
  hidden?: boolean;
  teamId: string;
  agentId?: string;
  agentName?: string;
  agentIcon?: string;
  tier: number;
  rank?: RankInfo;
  kills: number;
  deaths: number;
  assists: number;
  acs: number;
  adr: number | null;
  hsPct: number | null;
  firstBloods: number | null;
  avgLoadout: number | null;
  avgSpent: number | null;
}

/** What a line in a match list always has, and what Riot's competitive updates say about a ranked match. */
export interface RowBase {
  matchId: string;
  startTime: number;
  queueId: string;
  queueTag: string;
  mapId?: string;
  mapName?: string;
  rrChange?: number;
  tierAfter?: number;
  tierBefore?: number;
  rrBefore?: number;
  rrAfter?: number;
  /** RR on top for playing well, when Riot said so. */
  perfBonus?: number;
}

/**
 * A ranked match known from competitive updates only: its details haven't arrived. The missing fields are typed as
 * absent, so nothing can count them as zero, and the result is never guessed from the RR.
 */
export interface PendingRow extends RowBase {
  pending: true;
  agentId?: undefined;
  agentName?: undefined;
  agentIcon?: undefined;
  result?: undefined;
  score?: undefined;
  kills?: undefined;
  deaths?: undefined;
  assists?: undefined;
  acs?: undefined;
  adr?: undefined;
  hsPct?: undefined;
  trs?: undefined;
  rating?: undefined;
}

/** A line in Career: complete, or still waiting for its match details. */
export type CareerRow = MatchRow | PendingRow;

export interface MatchRow extends RowBase {
  pending?: undefined;
  agentId?: string;
  agentName?: string;
  agentIcon?: string;
  result: 'W' | 'L' | 'D' | '-';
  score: string;
  kills: number;
  deaths: number;
  assists: number;
  acs: number;
  adr: number | null;
  hsPct: number | null;
  /** 2.5: ≈ Tracker Score and round-impact rating (shared/rounds.ts), when the match has round data. */
  trs?: number;
  rating?: number;
}

export interface ProfileView {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  puuid: string;
  name?: string;
  tag?: string;
  /** The player hides their name (a live match marked them incognito): shown as "Hidden", stats still shown. */
  hidden?: boolean;
  isMe: boolean;
  cardId?: string;
  cardWide?: string;
  title?: string;
  level?: number;
  rank?: RankInfo;
  rr?: number;
  peak?: RankInfo;
  leaderboardRank?: number;
  rrHistory: { t: number; tier: number; rr: number; delta: number; matchId: string }[];
  matches: CareerRow[];
  /** Ranked matches older than this page, from competitive updates: shown below it until their own page arrives. */
  ahead?: PendingRow[];
  matchesLoading: boolean;
  /** While loading: the match ids Riot listed, newest first, so rows still on their way have their place. */
  listed?: string[];
  /** Matches Riot listed but didn't answer for. The rest of the view is complete. */
  missing?: number;
  historyCursor?: { nextIndex: number; done: boolean };
  /** Set on a saved copy (core/services/viewCache.ts): when it was saved, and whether refreshing it just failed. */
  savedAt?: number;
  refreshFailed?: boolean;
}

// ---------- Estimated MMR (Task 1) ----------

export interface MmrMatchView extends MmrMatchRow {
  mapName?: string;
  agentName?: string;
  agentIcon?: string;
  rankAfter?: RankInfo;
  lobbyRank?: RankInfo;
  /** Team view: premade names in the match ("Hidden teammate" for hidden ones). */
  premadeNames?: string[];
  /** Team view: enemy party sizes ("2+3", "solo"); undefined without party data. */
  enemyStacks?: string;
}

/** Our own estimate; Riot doesn't expose MMR. */
export interface MmrView {
  puuid: string;
  name?: string;
  tag?: string;
  isMe: boolean;
  estimate: Omit<MmrEstimate, 'matches'>;
  matches: MmrMatchView[];
  est?: RankInfo;
  mine?: RankInfo;
  lobby?: RankInfo;
  next?: RankInfo;
  fetchedAt: number;
}

// ---------- Team-based MMR and Squad (1.4) ----------

export interface SharedGameView extends SharedGame {
  mapName?: string;
  agentIcon?: string;
}

export interface SquadRowView extends Omit<SquadRow, 'shared'> {
  /** Name-service first, then the match details; never for hidden players. */
  name?: string;
  tag?: string;
  cardIcon?: string;
  /** Their current rank (their own data). */
  rank?: RankInfo;
  /** Their estimated MMR as a rank icon. */
  estRank?: RankInfo;
  shared: SharedGameView[];
}

/** Your MMR tab in team view: our own estimate; Riot doesn't expose MMR. */
export interface MmrTeamView {
  puuid: string;
  /** The 1.3 estimate on the same matches (Solo view). */
  solo: MmrView;
  /** Team-adjusted estimate: estimate.team is set (its squad is in `squad`, resolved). */
  team: MmrView;
  squad: SquadRowView[];
  /** Live party RR penalty (0–1) when Valorant reports one; drives the next-match forecast. */
  livePenalty?: number;
  /** Premade lookups (rank + their own competitive updates): finished / queued. */
  lookups: { done: number; total: number };
  soloLobby?: RankInfo;
  stackedLobby?: RankInfo;
  fetchedAt: number;
}

/** Small "Estimated MMR" chip on Profiles / Live; links to the MMR tab. */
export interface MmrChip {
  puuid: string;
  /** The solo estimate, always: it never changes because the slower team lookup finished. */
  est?: RankInfo;
  /** `est` against the current rank; undefined when unrated. */
  label?: string;
  rankGap?: number;
  confidence: string;
  usable: number;
}

// ---------- Lifetime profile (Task 9) ----------

export interface LifetimeGroupView {
  key: string;
  name: string;
  icon?: string;
  games: number;
  winRate?: number;
  kd: number;
  acs: number;
}

export interface LifetimeView {
  puuid: string;
  status: 'ready' | 'loading' | 'error';
  error?: string;
  totals: LifetimeTotals;
  competitive: LifetimeAggregate['competitive'];
  currentAct: { last10: FormStats; last20: FormStats };
  byAgent: LifetimeGroupView[];
  byMap: LifetimeGroupView[];
  best: { agent?: LifetimeGroupView; worstAgent?: LifetimeGroupView; map?: LifetimeGroupView; worstMap?: LifetimeGroupView };
  timeline: LifetimeAggregate['timeline'];
  actStarts: (LifetimeAggregate['actStarts'][number] & { name?: string })[];
  /** Newest first; details loaded so far. */
  matches: MatchRow[];
  /** Every match in the history list (all queues). */
  totalMatches: number;
  /** How many of them have details loaded (aggregates are over these). */
  loaded: number;
  hasMore: boolean;
  fetchedAt: number;
}

export interface MatchDetailView {
  matchId: string;
  mapName?: string;
  queueTag: string;
  startTime: number;
  lengthMs?: number;
  teams: { teamId: string; won: boolean; roundsWon: number }[];
  rows: ScoreboardRow[];
  rounds: { n: number; winner?: string; result?: string }[];
}

// ---------- Hub ----------

export interface FriendView {
  puuid: string;
  name: string;
  tag: string;
  online: boolean;
  state?: string;
  product?: string;
  status?: string; // decoded valorant presence summary
  /** Where they are: in Valorant, only on the Riot Mobile app, the Riot Client / another game, or offline. */
  platform: 'valorant' | 'mobile' | 'client' | 'offline';
  partySize?: number;
  level?: number;
  rank?: RankInfo;
  note?: string;
  lastOnline?: number;
}

export interface FriendRequestView {
  puuid: string;
  name: string;
  tag: string;
  direction: 'in' | 'out';
}

export interface LeaderboardView {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  seasonId?: string;
  seasonName?: string;
  region?: string;
  total?: number;
  players: { rank: number; name: string; tag: string; rr: number; wins: number; tier: number; rankInfo?: RankInfo; anonymized: boolean; cardIcon?: string }[];
}

export interface Lineup {
  id: string;
  agentId?: string;
  mapId?: string;
  site?: string;
  title: string;
  notes?: string;
  links: string[];
  images: string[]; // svlocal:// urls
  createdAt: number;
}

/** One community lineup (Blitz.gg library). x/y are percentages on Blitz's map layout image. */
export interface LibraryLineup {
  id: string;
  title: string;
  description?: string;
  ability?: string;
  difficulty?: string;
  side?: 'attack' | 'defense';
  video?: string;
  thumbnail?: string;
  x?: number;
  y?: number;
}

export interface LineupMapArt {
  /** Blitz's top-down layout (SVG). */
  layout?: string;
  attackRotation: number;
  defenseRotation: number;
}

export interface LineupLibraryView {
  status: 'ready' | 'error';
  error?: string;
  /** Blitz keys, e.g. "sova" / "ascent". */
  agent: string;
  map: string;
  lineups: LibraryLineup[];
  /** The Blitz page these come from (credited and linked in the UI). */
  source: string;
  fetchedAt?: number;
  /** A refresh failed; this is the last copy on disk. */
  stale?: boolean;
  mapArt?: LineupMapArt;
}

// ---------- Vault ----------

export interface VaultStatus {
  location: string;
  /** ok: current snapshot valid. none: no snapshot yet. recovered: current missing/broken but an older one is valid. corrupt: nothing valid. */
  health: 'ok' | 'none' | 'recovered' | 'corrupt';
  error?: string;
  lastSnapshotAt?: number;
  size?: number;
  matchesMirrored: number;
  matchCount?: number;
  versions: { name: string; createdAt: number; size: number; ok: boolean; reason?: string; appVersion?: string; error?: string }[];
  reminders: boolean;
  recoveredAt?: number;
  recoveredFiles?: number;
}

// ---------- Encounters ----------

/** You and another player in the same cached matches (from your side). */
export interface Encounter {
  puuid: string;
  with: number;
  against: number;
  winsWith: number;
  winsAgainst: number;
  lastAt: number;
  lastMatchId: string;
  lastAgent?: string;
  lastMap?: string;
  /** Filled for lists (recent players). */
  name?: string;
  tag?: string;
  agentIcon?: string;
  mapName?: string;
}

// ---------- Spending ----------

export interface SpendingState {
  purchases: import('./spending').VpPurchase[];
  fx: import('./spending').FxRates;
  /** Battle Passes counted against the account value (override, else detected). */
  battlePasses?: number;
  battlePassesDetected?: number;
  battlePassOverride?: number;
  battlePassError?: string;
  /** Riot region of the active account (sets the default currency). */
  region?: string;
  /** Riot's purchase-history sign-in window is open. */
  riotWindowOpen: boolean;
  /** Last good fetch of Riot's purchase history for this account (ms). */
  riotFetchedAt?: number;
  riotFetching: boolean;
  riotError?: string;
  /** The last fetch failed because Riot wants a sign-in on its page. */
  riotNeedsSignIn?: boolean;
}

// ---------- Replays ----------

export interface ReplayListItem {
  matchId: string;
  startTime: number;
  mapName?: string;
  mapImage?: string;
  queueTag?: string;
  agentIcon?: string;
  result?: 'W' | 'L' | 'D' | '-';
  score?: string;
  kda?: string;
  /** A Valorant replay file (.vrf) for this match is on this PC. */
  file?: { size: number; savedAt: number };
}

export interface ReplayView extends Omit<import('./replay').ReplayData, 'players'> {
  players: (import('./replay').ReplayPlayer & { agentName?: string; agentIcon?: string })[];
  me?: string;
  mapName?: string;
  /** Minimap image (svasset:// url); positions are 0..1 on it. */
  minimap?: string;
  callouts: { name: string; x: number; y: number }[];
  /** Weapon uuid -> name + killfeed icon. */
  weapons: Record<string, { name: string; icon?: string }>;
  /** "<agentId>:<slot>" -> ability name + icon. */
  abilities: Record<string, { name: string; icon?: string }>;
  queueTag: string;
  hasFile: boolean;
  /** Read from this PC's .vrf when there is one: exact ult and spike-explosion times (shared/vrf.ts). */
  vrf?: import('./vrf').VrfTimeline;
}

// ---- Phoenix phases 3–5 ----

/** One signed-in account's last store sync (Settings > Network). */
export interface AccountSync {
  puuid: string;
  label: string;
  ok: boolean;
  lastOkAt?: number;
  lastTryAt: number;
  error?: string;
  route?: 'direct' | 'proxy';
}

export interface NetworkStatus {
  route: import('./netRoute').RouteStatus;
  /** Active account's store (from ShopService). */
  active: { label: string; fetchedAt?: number; cached: boolean; error?: string; status: string } | null;
  others: AccountSync[];
  /** Cloudflare WARP as warp-cli reports it (read-only; SexyVal never changes its mode). */
  warp: { installed: boolean; mode?: string; proxyPort?: number };
}

export interface WarehouseGroup {
  key: string;
  label?: string;
  games: number;
  wins: number;
  losses: number;
  kd: number;
  acs: number;
  rr: number;
  atk?: [number, number];
  def?: [number, number];
}

export interface WarehouseView {
  puuid: string;
  queue: string;
  /** Rows across all queues. */
  total: number;
  /** Rows in the selected queue. */
  matches: number;
  first?: number;
  last?: number;
  updatedAt: number;
  gaps: { missing: number; oldest?: number; newest?: number };
  rank: { t: number; tier: number; rr: number; delta: number; matchId: string }[];
  maps: WarehouseGroup[];
  agents: WarehouseGroup[];
  acts: WarehouseGroup[];
  months: WarehouseGroup[];
  insights: import('./insights').InsightReport;
}

export type PerfMode = 'auto' | 'always' | 'normal';

export interface PerfStatus {
  mode: PerfMode;
  /** Lightweight right now (always, or auto while Valorant runs). */
  active: boolean;
  valorantRunning: boolean;
  /** Work waiting for Valorant to close. */
  deferred: string[];
  /** app.getAppMetrics() summary, sampled on request. */
  metrics?: { cpuPercent: number; memoryMB: number; processes: number; at: number };
}

// ---------- Round analysis (2.5, shared/rounds.ts) ----------

export interface ReasonView {
  weight: number;
  text: string;
}

export interface RoundPlayerView {
  puuid: string;
  name?: string;
  agentIcon?: string;
  team: string;
  isMe: boolean;
  /** win-probability points this player added (+) or cost (−) this round */
  swing: number;
  kills: number;
  deaths: number;
  damage: number;
  tags: string[];
}

export interface RoundView {
  n: number;
  won?: boolean;
  winner?: string;
  attackers: string;
  wpStart: number;
  /** attackers' win chance after each event */
  events: { t: number; kind: 'kill' | 'plant' | 'defuse' | 'end'; wp: number; actor?: string; victim?: string; delta: number }[];
  players: RoundPlayerView[];
  mvp?: string;
  buys: Record<string, string>;
}

export interface PlayerAnalysisView {
  puuid: string;
  name?: string;
  tag?: string;
  agentIcon?: string;
  agentName?: string;
  team: string;
  isMe: boolean;
  rank?: RankInfo;
  swing: number;
  rating: number;
  trs: number;
  kast: number;
  adr: number;
  ddelta: number;
  acs: number;
  kills: number;
  deaths: number;
  assists: number;
  openingWins: number;
  openingLosses: number;
  trades: number;
  untradedDeaths: number;
  clutchesWon: number;
  clutchesLost: number;
  multiKills: number;
  exitFrags: number;
  utilKills: number;
  castsPerRound?: number;
  praise: ReasonView[];
  blame: ReasonView[];
}

export interface MatchAnalysisView {
  matchId: string;
  mapName?: string;
  queueTag: string;
  startTime: number;
  myTeam?: string;
  teams: { teamId: string; won: boolean; roundsWon: number }[];
  players: PlayerAnalysisView[];
  rounds: RoundView[];
  /** why each team won or lost */
  story: Record<string, ReasonView[]>;
  /** the round-win model used (refitted on the recent matches when they were analysed) */
  learned: boolean;
}

export interface FormView {
  status: 'ready' | 'loading' | 'error';
  error?: string;
  puuid: string;
  name?: string;
  tag?: string;
  matches: number;
  rounds: number;
  swing: number;
  rating: number;
  kast: number;
  adr: number;
  ddelta: number;
  trs: number;
  openingRate: number;
  tradeRate: number;
  clutches: { won: number; lost: number };
  castsPerRound?: number;
  strengths: ReasonView[];
  weaknesses: ReasonView[];
  /** the round model learned from these matches vs the published prior: first-kill conversion, post-plant edge */
  model: { firstKill: number; postPlant: number; fullVsEco: number };
  recent: { matchId: string; startTime: number; mapName?: string; agentIcon?: string; result: 'W' | 'L' | 'D' | '-'; score: string; rating: number; swing: number; trs: number; top?: string; worst?: string }[];
  /** teammates in these matches (2+ games together), best impact first */
  mates: { puuid: string; name?: string; tag?: string; games: number; wins: number; rating: number; swing: number; trs: number; verdict: string; praise: ReasonView[]; blame: ReasonView[] }[];
  fetchedAt: number;
}
