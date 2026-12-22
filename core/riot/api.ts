import { RateLimiter, withRetry } from '../../shared/rateLimit';
import { RiotSession, WaitingError } from './session';
import type { NetRoute } from '../platform';
import { HttpError, httpRequest, log, safePath, type HttpResult } from '../io';

type Kind = 'glz' | 'pd' | 'shared';

export const ITEM_TYPES = {
  agents: '01bb38e1-da47-4e6a-9b3d-945fe4655707',
  contracts: 'f85cb6f7-33e5-4dc8-b609-ec7212301948',
  sprays: 'd5f120f8-ff8c-4aac-92ea-f2b5acbe9475',
  buddies: 'dd3bf334-87f3-40bd-b043-682a57a8dc3a',
  cards: '3f296c07-64c3-494c-923b-fe692a4fa1bd',
  skins: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433',
  chromas: '3ad1b2b2-acdb-4524-852f-954a76ddae0a',
  titles: 'de7caa6b-adf7-4588-bbd1-143831e786c6',
} as const;

const enc = encodeURIComponent;

/**
 * pd limiter priorities, highest first. The live game leads: its ranks (names are one call for everyone, so they go
 * along), history lists, then match details (`live` down to `live` - 1, newest match first). Then the profile on
 * screen: rank, lists, a match you opened, its five newest rows, its other rows, older pages. Then other views and the
 * Estimated MMR. Below 0 nobody is waiting: those use two slots at most, so they can't hold up what is on screen.
 * `mmr` is the estimate beside a profile, `detail` a refresh in the background, `idle` a player made ready in advance.
 */
export const PRIORITY = { liveRank: 6, liveList: 5, live: 4, rank: 3, list: 2, open: 1.5, first: 1.2, row: 0.15, page: 0.1, view: 0.05, mmr: -0.5, detail: -1, idle: -2 } as const;

/** pd paths Riot only answers for the token's own player (anything else is 403 NONSELF_OPERATION); group 1 = puuid. */
const SELF_ONLY = /^\/(?:store\/v[123]\/(?:storefront|wallet|entitlements)|personalization\/v[23]\/players|contracts\/v1\/contracts|daily-ticket\/v1|account-xp\/v1\/players)\/([0-9a-fA-F-]{36})(?:[/?]|$)/;

/** Player reads shared by Live, Profiles, Lifetime and MMR: one request in flight, reused this long. */
const SHARED_TTL = 45_000;

/**
 * Thin wrapper over glz/pd/shared + the local Riot Client API.
 * Endpoints and shapes follow valapidocs.techchrism.me / valorant-api-types (unofficial; may change).
 */
export class RiotApi {
  readonly glzLimiter = new RateLimiter({ concurrency: 2 });
  readonly pdLimiter = new RateLimiter({ concurrency: 4, boost: 4, background: 2, stuckMs: 3000 });
  private lastForcedRefresh = 0;
  /** The forced token refresh in flight, if any, and how many have finished (a 401 older than one is resent). */
  private refreshing: Promise<void> | null = null;
  private authEpoch = 0;
  /** pd requests started (each call, plus the resend after a token refresh). Debug counts only. */
  pdCalls = 0;
  /** Smart Store Sync route for storefront + wallet (Settings > Network). Null = direct. */
  route: NetRoute | null = null;

  constructor(
    readonly session: RiotSession,
    private readonly onRaw: (key: string, data: unknown) => void,
  ) {}

  async call(kind: Kind, method: string, path: string, body?: unknown, retries = 3, via?: unknown, priority = 0, storeOwner?: string): Promise<HttpResult> {
    const limiter = kind === 'glz' ? this.glzLimiter : this.pdLimiter;
    // The URL carries the puuid of the account active when the call was made, the headers that of the account active
    // when the limiter lets it go. For self-only paths a switch in between is Riot's 403 NONSELF_OPERATION (and, for
    // the loadout PUT, a write meant for the other account), so the owner is checked before every send.
    const owner = storeOwner ?? (kind === 'pd' ? SELF_ONLY.exec(path)?.[1] : undefined);
    const checkOwner = () => {
      if (owner && this.session.puuid !== owner) throw new WaitingError(storeOwner ? 'Store account changed' : 'Account changed');
    };
    const send = async () => {
      // Tokens are being replaced: wait for the new ones instead of failing on the empty session meanwhile.
      if (this.refreshing) await this.refreshing.catch(() => undefined);
      return withRetry(() => {
        checkOwner();
        return httpRequest(this.session.base(kind) + path, { method, headers: this.session.headers(), body, via });
      }, {
        limiter,
        maxRetries: retries,
        priority,
        key: path,
      });
    };
    if (kind === 'pd') this.pdCalls++;
    const epoch = this.authEpoch;
    let res = await send();
    const wrongPlayer = owner && res.status === 403 && res.json?.errorCode === 'NONSELF_OPERATION';
    if (res.status === 400 || res.status === 401 || wrongPlayer) {
      // Requests sent together with expired tokens (the store's storefront and wallet on resume) all get a 401;
      // one refreshes, the others wait for it and resend with the new tokens instead of failing.
      if (this.refreshing) await this.refreshing.catch(() => undefined);
      if (this.authEpoch !== epoch) {
        if (kind === 'pd') this.pdCalls++;
        res = await send();
      } else if (Date.now() - this.lastForcedRefresh > 30_000) {
        checkOwner();
        this.lastForcedRefresh = Date.now();
        log.warn(`${res.status} on ${safePath(res.url)}, refreshing tokens`);
        this.refreshing = (async () => {
          this.session.invalidateAuth();
          await this.session.refreshAuth();
        })().finally(() => {
          this.authEpoch++;
          this.refreshing = null;
        });
        await this.refreshing;
        if (kind === 'pd') this.pdCalls++;
        res = await send();
      }
    }
    return res;
  }

  /** Like call, but throws HttpError on non-2xx except allowed statuses. Raw goes to Debug. */
  async json(kind: Kind, method: string, path: string, opts: { body?: unknown; allow?: number[]; raw?: string; retries?: number; priority?: number } = {}): Promise<HttpResult> {
    const res = await this.call(kind, method, path, opts.body, opts.retries, undefined, opts.priority);
    if (opts.raw) this.onRaw(opts.raw, { status: res.status, path: safePath(res.url), body: res.json ?? res.text.slice(0, 4000) });
    if ((res.status < 200 || res.status > 299) && !(opts.allow ?? []).includes(res.status)) {
      throw new HttpError(res.status, safePath(res.url), res.text.slice(0, 500));
    }
    return res;
  }

  /** Local Riot Client API; throws WaitingError when the client isn't running. */
  async local(method: string, path: string, body?: unknown, raw?: string): Promise<HttpResult> {
    if (!this.session.localAvailable) throw new WaitingError('Needs the Riot Client running');
    const res = await this.session.local(path, { method, body });
    if (raw) this.onRaw(raw, { status: res.status, path, body: res.json ?? res.text.slice(0, 4000) });
    if (res.status < 200 || res.status > 299) throw new HttpError(res.status, path, res.text.slice(0, 500));
    return res;
  }

  /** key -> shared read (see SHARED_TTL). `end` lets a longer history page answer a shorter request. */
  private reads = new Map<string, { at: number; p: Promise<HttpResult>; end?: number; path: string }>();

  /**
   * One request per key in flight, and its answer reused for SHARED_TTL. Keys carry the signed-in
   * account, so a switch never serves another account's answer. Failures are not kept. One that still waits in the
   * queue moves up when someone more urgent asks for it.
   */
  private shared(key: string, path: string, priority: number, raw?: string, end?: number): Promise<HttpResult> {
    const k = `${this.session.generation}:${this.session.puuid ?? ''}|${key}`;
    const hit = this.reads.get(k);
    if (hit && Date.now() - hit.at < SHARED_TTL && (end == null || (hit.end ?? 0) >= end)) {
      this.pdLimiter.raise(hit.path, priority);
      return hit.p;
    }
    if (this.reads.size > 400) for (const [x, v] of this.reads) if (Date.now() - v.at >= SHARED_TTL) this.reads.delete(x);
    const p = this.json('pd', 'GET', path, { raw, priority });
    const entry = { at: Date.now(), p, end, path };
    this.reads.set(k, entry);
    p.catch(() => {
      if (this.reads.get(k) === entry) this.reads.delete(k);
    });
    return p;
  }

  /** Drops shared reads for one player (their match just ended), or all of them. */
  forget(puuid?: string): void {
    for (const k of [...this.reads.keys()]) if (!puuid || k.includes(puuid)) this.reads.delete(k);
  }

  /** A player read behind the scenes is on screen now: their rank and lists stop waiting. */
  raiseReads(puuid: string): void {
    for (const e of this.reads.values()) if (e.path.includes(puuid)) this.pdLimiter.raise(e.path, e.path.endsWith(puuid) ? PRIORITY.rank : PRIORITY.list);
  }

  private me(): string {
    const p = this.session.puuid;
    if (!p) throw new WaitingError('Not authenticated');
    return p;
  }

  // --- live (pregame / core-game) ---
  pregamePlayer(puuid: string) {
    return this.json('glz', 'GET', `/pregame/v1/players/${puuid}`, { allow: [404], raw: 'pregamePlayer', retries: 1 });
  }
  pregameMatch(id: string) {
    return this.json('glz', 'GET', `/pregame/v1/matches/${id}`, { allow: [404], raw: 'pregameMatch', retries: 1 });
  }
  coreGamePlayer(puuid: string) {
    return this.json('glz', 'GET', `/core-game/v1/players/${puuid}`, { allow: [404], raw: 'coreGamePlayer', retries: 1 });
  }
  coreGameMatch(id: string) {
    return this.json('glz', 'GET', `/core-game/v1/matches/${id}`, { allow: [404], raw: 'coreGameMatch', retries: 1 });
  }

  // --- pvp ---
  async history(puuid: string, endIndex = 5, startIndex = 0, queue?: string, priority: number = PRIORITY.list): Promise<HttpResult> {
    const q = queue ? `&queue=${enc(queue)}` : '';
    const res = await this.shared(
      `history:${puuid}:${startIndex}:${queue ?? ''}`,
      `/match-history/v1/history/${puuid}?startIndex=${startIndex}&endIndex=${endIndex}${q}`,
      priority,
      undefined,
      endIndex,
    );
    // A longer page answered: hand back just the slice asked for (callers detect the last page by length).
    const list = res.json?.History;
    const want = endIndex - startIndex;
    return Array.isArray(list) && list.length > want ? { ...res, json: { ...res.json, History: list.slice(0, want), EndIndex: endIndex } } : res;
  }
  matchDetails(id: string, liveIndex?: number, priority: number = liveIndex == null ? PRIORITY.detail : PRIORITY.live - liveIndex / 5) {
    // Prioritize the newest available match across the roster. Don't wait for
    // slow players before using spare slots. Lists and ranks still go first.
    return this.json('pd', 'GET', `/match-details/v1/matches/${id}`, { allow: [404], priority, retries: priority > 0 ? 2 : 3 });
  }
  /** Career opened a match that background analysis had already queued: it moves up instead of waiting its turn. */
  raiseDetails(id: string, priority: number): void {
    this.pdLimiter.raise(`/match-details/v1/matches/${id}`, priority);
  }
  /** The profile that wanted it is gone. False: it was sent already, so its answer is kept like any other. */
  cancelDetails(id: string): boolean {
    return this.pdLimiter.cancel(`/match-details/v1/matches/${id}`);
  }
  names(puuids: string[]) {
    return this.json('pd', 'PUT', '/name-service/v2/players', { body: puuids, priority: PRIORITY.liveRank });
  }
  accountXp() {
    return this.json('pd', 'GET', `/account-xp/v1/players/${this.me()}`, { raw: 'accountXp' });
  }
  mmr(puuid: string, priority: number = PRIORITY.rank) {
    return this.shared(`mmr:${puuid}`, `/mmr/v1/players/${puuid}`, priority, 'mmr');
  }
  competitiveUpdates(puuid: string, endIndex = 20, queue = 'competitive', startIndex = 0, priority: number = PRIORITY.list) {
    return this.shared(`updates:${puuid}:${startIndex}:${endIndex}:${queue}`, `/mmr/v1/players/${puuid}/competitiveupdates?startIndex=${startIndex}&endIndex=${endIndex}&queue=${enc(queue)}`, priority, 'competitiveUpdates');
  }
  leaderboard(seasonId: string, startIndex = 0, size = 50, query?: string) {
    const region = this.session.region ?? 'na';
    const q = query ? `&query=${enc(query)}` : '';
    return this.json('pd', 'GET', `/mmr/v1/leaderboards/affinity/${region}/queue/competitive/season/${seasonId}?startIndex=${startIndex}&size=${size}${q}`, {
      raw: 'leaderboard',
    });
  }
  content() {
    return this.json('shared', 'GET', '/content-service/v3/content', { raw: 'content' });
  }
  /**
   * Personalization moved to v3 (the game client calls it; v2 answers 404 and `Sprays` became
   * `ActiveExpressions`). v2 stays as a fallback for shards that have not moved. The version that
   * answered is remembered so the write goes to the same place.
   */
  private loadoutVersion: 'v3' | 'v2' = 'v3';
  async loadout(): Promise<HttpResult & { apiVersion: 'v3' | 'v2' }> {
    const me = this.me();
    const order: ('v3' | 'v2')[] = this.loadoutVersion === 'v2' ? ['v2', 'v3'] : ['v3', 'v2'];
    let last: HttpResult | null = null;
    for (const v of order) {
      const res = await this.json('pd', 'GET', `/personalization/${v}/players/${me}/playerloadout`, { allow: [404], raw: 'loadout', retries: 1 });
      if (res.status !== 404) {
        this.loadoutVersion = v;
        return Object.assign(res, { apiVersion: v });
      }
      last = res;
    }
    throw new HttpError(404, safePath(last?.url ?? ''), 'Neither personalization v3 nor v2 returned a loadout for this account');
  }
  setLoadout(body: unknown) {
    return this.json('pd', 'PUT', `/personalization/${this.loadoutVersion}/players/${this.me()}/playerloadout`, { body, raw: 'setLoadout', retries: 0 });
  }

  // --- store ---
  /** The game itself POSTs v3; v2 GET stays as a fallback. */
  private routed<T>(fn: (via?: unknown) => Promise<T>): Promise<T> {
    return this.route ? this.route.run(fn) : fn(undefined);
  }
  storefront(puuid: string): Promise<{ res: HttpResult; source: string; v2Status: number }> {
    return this.routed((via) => this.storefrontVia(puuid, via));
  }
  private async storefrontVia(puuid: string, via?: unknown): Promise<{ res: HttpResult; source: string; v2Status: number }> {
    const v3 = await this.call('pd', 'POST', `/store/v3/storefront/${puuid}`, {}, 3, via, 0, puuid);
    this.onRaw('storefrontV3', { status: v3.status, path: safePath(v3.url), body: v3.json ?? v3.text.slice(0, 4000) });
    if (v3.status === 200 && v3.json) return { res: v3, source: 'v3 POST', v2Status: 0 };
    const v2 = await this.call('pd', 'GET', `/store/v2/storefront/${puuid}`, undefined, 3, via, 0, puuid);
    this.onRaw('storefrontV2', { status: v2.status, path: safePath(v2.url), body: v2.json ?? v2.text.slice(0, 4000) });
    if (v2.status === 200 && v2.json) return { res: v2, source: `v2 GET (v3 returned ${v3.status})`, v2Status: v2.status };
    throw new HttpError(v3.status, safePath(v3.url), v3.text.slice(0, 500));
  }
  /**
   * Storefront for a signed-in account that isn't the active one (stores differ per account). Same
   * v3-then-v2 order and the same pd rate limiter; the tokens are only used for this request.
   */
  storefrontFor(auth: { accessToken: string; entitlement: string; puuid: string; region: string }): Promise<HttpResult> {
    return this.routed((via) => this.storefrontForVia(auth, via));
  }
  private async storefrontForVia(auth: { accessToken: string; entitlement: string; puuid: string; region: string }, via?: unknown): Promise<HttpResult> {
    const base = this.session.pdBaseFor(auth.region);
    const headers = this.session.headersFor(auth);
    const send = (method: string, p: string, body?: unknown) => withRetry(() => httpRequest(base + p, { method, headers, body, via }), { limiter: this.pdLimiter, maxRetries: 2 });
    const v3 = await send('POST', `/store/v3/storefront/${auth.puuid}`, {});
    if (v3.status === 200 && v3.json) return v3;
    const v2 = await send('GET', `/store/v2/storefront/${auth.puuid}`);
    if (v2.status === 200 && v2.json) return v2;
    throw new HttpError(v3.status, safePath(v3.url), v3.text.slice(0, 300));
  }
  wallet(puuid: string) {
    return this.routed(async (via) => {
      const res = await this.call('pd', 'GET', `/store/v1/wallet/${puuid}`, undefined, 3, via, 0, puuid);
      this.onRaw('wallet', { status: res.status, path: safePath(res.url), body: res.json ?? res.text.slice(0, 4000) });
      if (res.status < 200 || res.status > 299) throw new HttpError(res.status, safePath(res.url), res.text.slice(0, 500));
      return res;
    });
  }
  ownedItems(itemTypeId: string) {
    return this.json('pd', 'GET', `/store/v1/entitlements/${this.me()}/${itemTypeId}`, { raw: `owned:${itemTypeId.slice(0, 8)}` });
  }

  // --- contracts ---
  /** The daily ticket (replaced daily missions in 2024): four checkpoints that refill every day. */
  dailyTicket() {
    return this.json('pd', 'GET', `/daily-ticket/v1/${this.me()}`, { allow: [404], raw: 'dailyTicket', retries: 1 });
  }
  contracts() {
    return this.json('pd', 'GET', `/contracts/v1/contracts/${this.me()}`, { raw: 'contracts' });
  }
  activateContract(contractId: string) {
    return this.json('pd', 'POST', `/contracts/v1/contracts/${this.me()}/special/${contractId}`, { raw: 'activateContract', retries: 0 });
  }

  // --- Agent Mastery ("Bloomline" internally). Undocumented by Riot; read-only: SexyVal never calls the
  // POST that changes an Agent ID. The puuid is passed explicitly so a request can't drift to another
  // account if the active one changes while it is in flight.
  bloomlinePlayer(puuid: string) {
    return this.json('pd', 'GET', `/bloomline/v0/players/${enc(puuid)}`, { allow: [404], raw: 'bloomlinePlayer', retries: 2 });
  }
  bloomlineBonsai(puuid: string, agentId: string) {
    return this.json('pd', 'GET', `/bloomline/v0/players/${enc(puuid)}/bonsai/${enc(agentId)}`, { allow: [404], raw: 'bloomlineBonsai', retries: 1 });
  }
  bloomlineValidQueues() {
    return this.json('pd', 'GET', '/bloomline/v0/config/valid-queues', { allow: [404], raw: 'bloomlineQueues', retries: 1 });
  }

  // --- party (glz). Manual button presses only. ---
  partyPlayer() {
    return this.json('glz', 'GET', `/parties/v1/players/${this.me()}`, { allow: [404], raw: 'partyPlayer', retries: 1 });
  }
  party(partyId: string) {
    return this.json('glz', 'GET', `/parties/v1/parties/${partyId}`, { allow: [404], raw: 'party', retries: 1 });
  }
  customGameConfigs() {
    return this.json('glz', 'GET', '/parties/v1/parties/customgameconfigs', { raw: 'customGameConfigs' });
  }
  partyAction(method: string, path: string, body?: unknown) {
    return this.json('glz', method, path, { body, raw: 'partyAction', retries: 0 });
  }
}
