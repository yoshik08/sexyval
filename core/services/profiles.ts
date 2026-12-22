import type { MatchDetailView, MatchRow, ProfileView, ScoreboardRow } from '../../shared/features';
import type { MmrState } from '../../shared/types';
import { HISTORY_PAGE, historyPage, isCompetitive, isRoundBased, type ProfilePage, type TrimmedDetails } from '../../shared/last5';
import { queueTag } from '../../shared/queues';
import { peakTier, seasonRank } from '../../shared/stats';
import { PRIORITY, type RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import type { CatalogService } from './catalog';
import type { HistoryService, NameService } from './history';
import type { MatchArchiveStore } from './matchArchive';
import { savedRow, type MatchRowStore, type SavedRow } from './matchRows';
import { CancelledError } from '../../shared/rateLimit';
import { archivePage, endFromKept, oldestIn } from '../../shared/matchArchive';
import { assetUrl, log } from '../io';

/** Rows asked for ahead of everything but ranks and lists. */
const FIRST_ROWS = 5;

/** Profiles, match history with RR impact, full scoreboards. */
export class ProfileService {
  reset() {
    this.nameIndex.clear();
    this.rrPages.clear();
    this.riotEnd.clear();
  }

  private nameIndex = new Map<string, string>(); // "name#tag" lowercased -> puuid

  constructor(
    private readonly api: RiotApi,
    private readonly assets: AssetService,
    private readonly catalog: CatalogService,
    private readonly history: HistoryService,
    private readonly names: NameService,
    /** Matches kept past Riot's history window (Android 3.0); optional so tests and tools can leave it out. */
    private readonly archive?: MatchArchiveStore,
    /** Career's match lines, so a list needn't read whole matches (services/matchRows.ts); optional like the archive. */
    private readonly rows?: MatchRowStore,
  ) {}

  /** Where Riot's history ended for a player and queue: its last index and the oldest match it returned. */
  private riotEnd = new Map<string, { index: number; before: number }>();

  private remember(puuid: string, name?: string, tag?: string): void {
    if (puuid && name) this.nameIndex.set(`${name}#${tag ?? ''}`.toLowerCase(), puuid);
  }

  private currentActId(): string | undefined {
    const now = Date.now();
    return this.catalog.browse.seasons.find((s: any) => s.type === 'Act' && Date.parse(s.start) <= now && now < Date.parse(s.end))?.id;
  }

  /**
   * Name#Tag -> PUUID. Riot documents no direct lookup, so this checks players SexyVal has seen
   * (name-service results, match scoreboards) and the ranked leaderboard search.
   */
  async resolve(query: string): Promise<string> {
    const q = query.trim();
    if (/^[0-9a-f-]{36}$/i.test(q)) return q.toLowerCase();
    const m = /^(.+)#([^#]+)$/.exec(q);
    if (!m) throw new Error('Use Name#Tag');
    for (const [puuid, n] of this.names.entries()) this.remember(puuid, n.name, n.tag);
    const hit = this.nameIndex.get(q.toLowerCase());
    if (hit) return hit;
    // Friends list from the Riot Client's local chat API (only reachable while the client runs).
    try {
      const f = await this.api.local('GET', '/chat/v4/friends', undefined, 'friends');
      for (const x of Array.isArray(f.json?.friends) ? f.json.friends : []) if (x?.puuid) this.remember(x.puuid, x.game_name, x.game_tag);
      const friend = this.nameIndex.get(q.toLowerCase());
      if (friend) return friend;
    } catch {
      // Riot Client not running: fall through to the leaderboard search.
    }
    const act = this.currentActId();
    if (act) {
      try {
        const lb = await this.api.leaderboard(act, 0, 10, m[1]);
        const p = (lb.json?.Players ?? []).find((x: any) => `${x.gameName}#${x.tagLine}`.toLowerCase() === q.toLowerCase());
        if (p?.puuid) return p.puuid;
      } catch (e) {
        log.warn('leaderboard search failed', e);
      }
    }
    throw new Error(`Can't find ${q}. Riot has no documented Name#Tag lookup; SexyVal finds players you've played with or who are on the leaderboard.`);
  }

  /** One player's row in a match list (Profiles history, lifetime list). Also indexes the scoreboard's names. */
  matchRow(d: TrimmedDetails, puuid: string, rr?: { delta: number; tier: number }): MatchRow | null {
    const s = this.lineOf(d, puuid);
    return s && this.toRow(s, rr);
  }

  private toRow(s: SavedRow, rr: { delta: number; tier: number } | undefined = s.rr): MatchRow {
    const agent = this.assets.agent(s.characterId);
    return {
      matchId: s.matchId,
      startTime: s.startTime,
      queueId: s.queueId ?? '',
      queueTag: s.queueTag,
      mapId: s.mapId,
      mapName: this.assets.mapName(s.mapId),
      agentId: s.characterId,
      agentName: agent?.name,
      agentIcon: agent?.icon,
      result: s.result,
      score: s.score,
      kills: s.kills,
      deaths: s.deaths,
      assists: s.assists,
      acs: s.acs,
      adr: s.adr ?? null,
      hsPct: s.hsPct ?? null,
      rrChange: rr?.delta,
      tierAfter: rr?.tier,
      trs: s.trs,
      rating: s.rating,
    };
  }

  async header(query: string, cachedRank: (puuid: string) => MmrState | undefined): Promise<ProfileView> {
    const generation = this.api.session.generation;
    const puuid = await this.resolve(query);
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed. Open the profile again.');
    const isMe = puuid === this.api.session.puuid;
    const cached = cachedRank(puuid);
    const data = cached?.status === 'done' ? null : (await this.api.mmr(puuid)).json;
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed. Open the profile again.');
    const rank = data ? seasonRank(data, this.currentActId()) : undefined;
    const name = this.names.get(puuid);
    return {
      status: 'ready', puuid, isMe, name: name?.name, tag: name?.tag,
      rank: cached?.current?.rank ?? this.assets.rank(rank?.tier),
      peak: cached?.peak?.rank ?? this.assets.rank(data ? peakTier(data) : undefined),
      rr: cached?.current?.rr ?? rank?.rr, leaderboardRank: rank?.leaderboardRank || undefined,
      rrHistory: [], matches: [], matchesLoading: true,
    };
  }

  /**
   * One player and queue. Every request starts at once and none waits for another: the rank, the history list, the
   * competitive updates and the name each show when they arrive, and the matches are asked for the moment the list is
   * in, the newest five ahead of the rest. `onPart` gets each step.
   *
   * `deadlineMs` covers all of it, name lookup included: what Riot hasn't answered by then is left out, and
   * `matchesLoading` says more may come on a retry. Requests still running finish behind it and are kept, so the retry
   * finds them. `signal`: another player was opened; matches not asked for yet are dropped, unless something else wants
   * them too.
   */
  async profile(
    query: string,
    opts: {
      count?: number;
      queue?: string;
      deadlineMs?: number;
      /** Rank first, then each match as Riot answers: what is known so far (desktop shows it while the rest loads). */
      onPart?: (v: ProfileView) => void;
      signal?: AbortSignal;
      /** Nobody is looking at it (a refresh behind the scenes): every match waits its turn. */
      background?: boolean;
      /** The matches it asks for, newest first (so they can be moved up when the player is opened after all). */
      onMatches?: (ids: string[]) => void;
    } = {},
  ): Promise<ProfileView> {
    let late = false;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeUp = opts.deadlineMs ? new Promise<null>((r) => (timer = setTimeout(() => r(null), opts.deadlineMs))) : null;
    let stop: () => void = () => undefined;
    const stopped = opts.signal
      ? new Promise<never>((_, no) => {
          stop = () => no(new CancelledError());
          if (opts.signal!.aborted) stop();
          else opts.signal!.addEventListener('abort', stop, { once: true });
        })
      : null;
    stopped?.catch(() => undefined);
    /** The answer, or null once the time is up. */
    const inTime = <T>(p: Promise<T | null>): Promise<T | null> => {
      let settled = false;
      const own = p.finally(() => (settled = true));
      const others: Promise<T | null>[] = [];
      if (timeUp)
        others.push(
          timeUp.then(() => {
            if (!settled) late = true;
            return null;
          }),
        );
      if (stopped) others.push(stopped);
      if (!others.length) return own;
      own.catch(() => undefined);
      return Promise.race([own, ...others]);
    };
    try {
      const generation = this.api.session.generation;
      const live = () => this.api.session.isCurrent(generation);
      const changed = () => {
        if (!live()) throw new Error('Account changed. Open the profile again.');
      };
      const count = opts.count ?? 15;
      const puuid = await inTime(this.resolve(query));
      if (!puuid) throw new Error('Riot is answering slowly. Try again in a minute.');
      changed();
      const me = this.api.session.puuid;
      const view: ProfileView = { status: 'ready', puuid, isMe: puuid === me, rrHistory: [], matches: [], matchesLoading: false };

      /** Match ids in the list's order; rows and RR changes land in any order. */
      let order: string[] = [];
      const rows = new Map<string, SavedRow>();
      let rrBy = new Map<string, { delta: number; tier: number }>();
      let own: any = null;
      const list = () =>
        order
          .map((id) => rows.get(id))
          .filter((r): r is SavedRow => !!r)
          .map((r) => this.toRow(r, rrBy.get(r.matchId)))
          .sort((a, b) => b.startTime - a.startTime);
      /** Name, card, title and level: your own loadout, or how the player looked in their newest match. */
      const dress = () => {
        const last = [...rows.values()].filter((r) => order.includes(r.matchId)).sort((a, b) => b.startTime - a.startTime)[0]?.who;
        const cardId = own?.Identity?.PlayerCardID ?? last?.card;
        const titleId = own?.Identity?.PlayerTitleID ?? last?.title;
        view.level = Number(own?.Identity?.AccountLevel) || last?.level;
        view.cardId = cardId;
        view.cardWide = assetUrl(this.catalog.catalog.cards.find((c) => c.id === String(cardId ?? '').toLowerCase())?.wide);
        view.title = this.catalog.catalog.titles.find((t) => t.id === String(titleId ?? '').toLowerCase())?.text;
        const n = this.names.get(puuid);
        view.name = n?.name || last?.name;
        view.tag = n?.name ? n.tag : last?.tag;
      };
      const part = () => {
        if (closed || !opts.onPart || opts.signal?.aborted || !live()) return;
        dress();
        opts.onPart({ ...view, matches: list(), listed: listed ? order.filter((id) => !gone.has(id)) : undefined, matchesLoading: true });
      };
      /** Answered, without a line for this player (not in it, or Riot no longer has it). */
      const gone = new Set<string>();

      const namesReady = this.names.waitFor([puuid]).then(part);
      const rankJson = this.api.mmr(puuid).then((r) => {
        this.ranked(view, r.json);
        part();
        return r;
      });
      let updates: any[] = [];
      const updatesRead = this.api.competitiveUpdates(puuid, 20).then((r) => {
        updates = Array.isArray(r?.json?.Matches) ? r.json.Matches : [];
        rrBy = new Map(updates.map((u) => [u.MatchID, { delta: Number(u.RankedRatingEarned) || 0, tier: Number(u.TierAfterUpdate) || 0 }]));
        view.rrHistory = updates
          .map((u) => ({ t: Number(u.MatchStartTime) || 0, tier: Number(u.TierAfterUpdate) || 0, rr: Number(u.RankedRatingAfterUpdate) || 0, delta: Number(u.RankedRatingEarned) || 0, matchId: u.MatchID }))
          .sort((a, b) => a.t - b.t);
        part();
        return r;
      });
      const loadoutRead = puuid === me ? this.api.loadout().then((r) => ((own = r?.json ?? null), part()), () => undefined) : null;

      let listed = false;
      let missing = 0;
      let loads: Promise<unknown>[] = [];
      // Matches this PC has seen for the player and queue show before Riot has answered anything. The real list
      // replaces them; if it never comes, they stay.
      const seeded = opts.onPart ? this.seed(puuid, opts.queue, count).then((known) => {
        if (listed || closed || !known.length) return;
        order = known.map((r) => r.matchId);
        for (const r of known) rows.set(r.matchId, r);
        part();
      }).catch(() => undefined) : null;
      const historyRead = this.api.history(puuid, count, 0, opts.queue || undefined).then((r) => {
        const page = historyPage(r?.json, 0, count);
        listed = true;
        order = page.ids;
        opts.onMatches?.(page.ids);
        loads = page.ids.map((id, i) =>
          this.row(id, puuid, { priority: opts.background ? PRIORITY.detail : i < FIRST_ROWS ? PRIORITY.first - i / 1000 : PRIORITY.row - i / 1000, signal: opts.signal }).then(
            (row) => {
              if (row) rows.set(id, row);
              else gone.add(id);
              part();
            },
            (e) => {
              if (e instanceof CancelledError) return;
              missing++;
              gone.add(id);
              log.warn(`profile: match ${id.slice(0, 8)} didn't load`, (e as Error).message);
              part();
            },
          ),
        );
        part();
        return { json: r?.json, page };
      });

      // When neither the rank nor the history answered, throw instead of returning an empty "Unranked, 0 matches"
      // view: the screen keeps what it has and shows the plain error (Nord 4, airplane mode).
      let mmrError: unknown = null;
      let historyError: unknown = null;
      const [mmr, , hist] = await Promise.all([
        inTime(rankJson.catch((e) => (log.warn('mmr failed', e), (mmrError = e), null))),
        inTime(updatesRead.catch((e) => (log.warn('competitive updates failed', e), null))),
        inTime(historyRead.catch((e) => (log.warn('history failed', e), (historyError = e), null))),
        loadoutRead ? inTime(loadoutRead) : null,
      ]);
      if (mmrError && historyError) throw historyError;
      if (late && !mmr && !hist) throw new Error('Riot is answering slowly. Try again in a minute.');
      await inTime(Promise.all(loads));
      await inTime(namesReady);
      if (!hist && seeded) await inTime(seeded);
      changed();
      // Answers after this still arrive and are kept for next time: the list returned now must not grow under the caller.
      closed = true;
      if (!mmr) this.rankFromUpdates(view, updates);
      dress();
      view.matches = list();
      this.keepRR(puuid, order, rows, rrBy);
      this.remember(puuid, view.name, view.tag);

      const json = hist?.json;
      const hasList = Array.isArray(json?.History);
      let more = false;
      if (json) {
        await this.archive?.record(puuid, json);
        // Riot's list is short (its window shrank) but older matches were kept: the list goes on with those.
        more = hist!.page.done && (await this.keepsGoing(puuid, opts.queue, json, hist!.page.nextIndex));
        changed();
      }
      // Riot has nothing (any more) in this queue, but this PC does: the first page is the kept matches themselves.
      const kept = more && !order.length ? await inTime(this.archivedPage(puuid, hist!.page.nextIndex, count, this.riotEnd.get(`${puuid}|${opts.queue ?? ''}`)!, opts.queue, generation).catch(() => null)) : null;
      if (kept) view.matches = kept.matches;
      const waiting = hasList && late && order.some((id) => !rows.has(id) && !gone.has(id));
      view.historyCursor = hasList && !waiting ? { nextIndex: hist!.page.nextIndex, done: hist!.page.done && !more } : { nextIndex: 0, done: false };
      if (kept) view.historyCursor = { nextIndex: kept.nextIndex, done: kept.done };
      // A match Riot couldn't answer for doesn't hold up the profile: the rest is complete, and it is asked for again
      // soon. A match without a line for this player is nothing missing at all.
      if (missing) view.missing = missing;
      if (late || mmrError || !hasList || (missing && !view.matches.length)) {
        view.matchesLoading = true;
        if (late) log.warn(`profile: Riot was slow, returned ${view.matches.length} of ${order.length || '?'} matches at the deadline`);
      }
      return view;
    } finally {
      closed = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', stop);
    }
  }

  private ranked(view: ProfileView, json: any): void {
    const sr = seasonRank(json, this.currentActId());
    view.rank = this.assets.rank(sr.tier);
    view.rr = json ? sr.rr : undefined;
    view.peak = this.assets.rank(peakTier(json));
    view.leaderboardRank = sr.leaderboardRank || undefined;
  }

  /**
   * No answer from the rank endpoint is not "Unranked": that replaced a known rank. The last ranked game of this act
   * says the rank it ended on; without one the rank stays unknown and the screen keeps what it has.
   */
  private rankFromUpdates(view: ProfileView, updates: any[]): void {
    const act = this.currentActId();
    const last = [...updates].sort((a, b) => (Number(b.MatchStartTime) || 0) - (Number(a.MatchStartTime) || 0))[0];
    if (act && last?.SeasonID === act && Number(last.TierAfterUpdate) > 2) {
      view.rank = this.assets.rank(Number(last.TierAfterUpdate));
      view.rr = Number(last.RankedRatingAfterUpdate) || 0;
    }
  }

  /** One player's line in one match: the saved line, else the match's details (disk, then Riot), which leaves a line. */
  private async row(id: string, puuid: string, opts: { priority: number; signal?: AbortSignal }): Promise<SavedRow | null> {
    const saved = (await this.rows?.get(puuid))?.get(id);
    if (saved) return saved;
    const d = await this.history.getDetails(id, { ...opts, quick: true });
    const r = d ? this.lineOf(d, puuid) : null;
    if (r) void this.rows?.put(puuid, r);
    return r;
  }

  /** RR changes are saved with the lines: competitive updates only reach back so far, and a restart forgets them. */
  private keepRR(puuid: string, ids: string[], rows: ReadonlyMap<string, SavedRow>, rrBy: ReadonlyMap<string, { delta: number; tier: number }>): void {
    for (const id of ids) {
      const r = rows.get(id);
      const rr = rrBy.get(id);
      if (r && rr && r.rr?.delta !== rr.delta) void this.rows?.put(puuid, { ...r, rr });
    }
  }

  /** Match lines already on this PC, without asking Riot: the pages Career had loaded before a restart. */
  async known(puuid: string, ids: string[]): Promise<MatchRow[]> {
    const rows = await this.rows?.get(puuid);
    return ids.map((id) => rows?.get(id)).filter((r): r is SavedRow => !!r).map((r) => this.toRow(r));
  }

  private lineOf(d: TrimmedDetails, puuid: string): SavedRow | null {
    for (const p of d.players) this.remember(p.subject, p.gameName, p.tagLine);
    return savedRow(d, puuid);
  }

  /** The newest matches this PC already has a line for, in this queue. */
  private async seed(puuid: string, queue: string | undefined, count: number): Promise<SavedRow[]> {
    const q = (queue ?? '').toLowerCase();
    const rows = [...((await this.rows?.get(puuid))?.values() ?? [])];
    return rows.filter((r) => !q || String(r.queueId ?? '').toLowerCase() === q).sort((a, b) => b.startTime - a.startTime).slice(0, count);
  }

  /** "Clear cache": match lines kept in memory go with their files. */
  forgetRows(): void {
    this.rows?.forget();
  }

  /**
   * One older page of a player's match history for Career's endless list (Android 2.3). Every call goes through the
   * pd limiter (429s wait out Retry-After there); details come from the disk cache when seen before, so scrolling
   * back over matches costs nothing. A page whose details Riot didn't answer throws, so the caller backs off and asks
   * for the same page again instead of silently skipping matches.
   */
  async more(query: string, opts: { startIndex: number; queue?: string; count?: number }): Promise<ProfilePage> {
    const generation = this.api.session.generation;
    const puuid = await this.resolve(query);
    const changed = () => !this.api.session.isCurrent(generation);
    if (changed()) throw new Error('Account changed. Open the profile again.');
    const start = Math.max(0, Math.floor(opts.startIndex));
    const size = Math.max(1, Math.min(HISTORY_PAGE, Math.floor(opts.count ?? HISTORY_PAGE)));
    const key = `${puuid}|${opts.queue ?? ''}`;
    const end = this.riotEnd.get(key);
    // Past Riot's end: the kept matches older than the oldest one Riot still returns. No history call.
    if (this.archive && end && start >= end.index) return this.archivedPage(puuid, start, size, end, opts.queue, generation);
    const res = await this.api.history(puuid, start + size, start, opts.queue || undefined);
    if (changed()) throw new Error('Account changed. Open the profile again.');
    const page = historyPage(res.json, start, size);
    if (this.archive) {
      await this.archive.record(puuid, res.json);
      if (page.done && (await this.keepsGoing(puuid, opts.queue, res.json, page.nextIndex))) page.done = false;
      else if (!page.done) {
        const oldest = oldestIn(res.json) ?? this.riotEnd.get(key)?.before;
        if (oldest != null) this.riotEnd.set(key, { index: Number.MAX_SAFE_INTEGER, before: oldest });
      }
      // Riot had nothing at this index: answer with the kept matches now, not with an empty page.
      if (!page.ids.length && !page.done) return this.archivedPage(puuid, page.nextIndex, size, this.riotEnd.get(key)!, opts.queue, generation);
    }
    const lines = await this.lines(page.ids, puuid, generation);
    const rrBy = await this.rrFor(puuid, lines.filter(isCompetitive).map((r) => r.matchId), generation);
    if (changed()) throw new Error('Account changed. Open the profile again.');
    this.keepRR(puuid, page.ids, new Map(lines.map((r) => [r.matchId, r])), rrBy);
    return { puuid, matches: lines.map((r) => this.toRow(r, rrBy.get(r.matchId))), nextIndex: page.nextIndex, done: page.done };
  }

  /** Riot's history ended at `index`: whether older matches were kept, and from where the archive continues. */
  private async keepsGoing(puuid: string, queue: string | undefined, history: unknown, index: number): Promise<boolean> {
    if (!this.archive) return false;
    const key = `${puuid}|${queue ?? ''}`;
    const kept = await this.archive.get(puuid);
    // An empty last page has no oldest match. After a restart nobody remembers the page before it either (the cursor
    // came from a saved view): the kept list has every match Riot returned, so its index-th one is the last shown.
    const before = oldestIn(history) ?? this.riotEnd.get(key)?.before ?? endFromKept(kept, queue, index);
    this.riotEnd.set(key, { index, before });
    return archivePage(kept, { before, queue, offset: 0, size: 1 }).ids.length > 0;
  }

  /** A page of kept matches past Riot's history (shared/matchArchive.ts). Details come from disk when saved. */
  private async archivedPage(puuid: string, start: number, size: number, end: { index: number; before: number }, queue: string | undefined, generation: number): Promise<ProfilePage> {
    const kept = await this.archive!.get(puuid);
    const page = archivePage(kept, { before: end.before, queue, offset: start - end.index, size });
    const lines = await this.lines(page.ids, puuid, generation);
    // RR read for newer pages often reaches this far back; nothing is requested for it.
    const rrBy = this.rrPages.get(puuid)?.by;
    return { puuid, matches: lines.map((r) => this.toRow(r, rrBy?.get(r.matchId))), nextIndex: start + page.ids.length, done: page.done };
  }

  /**
   * The lines of one older page, newest first. A match Riot no longer has (404, null) is skipped. One it was too busy
   * to answer for is not: the page is asked for again, or that match would silently be missing from the list. What
   * did arrive is kept, so asking again costs only the rest.
   */
  private async lines(ids: string[], puuid: string, generation: number): Promise<SavedRow[]> {
    let failed = 0;
    const got = await Promise.all(
      ids.map((id, i) =>
        this.row(id, puuid, { priority: PRIORITY.page - i / 10_000 }).catch((e) => {
          failed++;
          log.warn(`profile page: match ${id.slice(0, 8)} didn't load`, (e as Error).message);
          return null;
        }),
      ),
    );
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed. Open the profile again.');
    if (failed) throw new Error('Riot is busy. Trying again shortly.');
    return got.filter((r): r is SavedRow => !!r).sort((a, b) => b.startTime - a.startTime);
  }

  /** Competitive updates read so far per player, for the RR column of older pages. */
  private rrPages = new Map<string, { by: Map<string, { delta: number; tier: number }>; next: number; done: boolean }>();

  /**
   * RR change for these competitive matches. Competitive updates are their own paged list; read further (one page at
   * a time, at most three per call) only while a match on screen still has none.
   */
  private async rrFor(puuid: string, ids: string[], generation: number): Promise<Map<string, { delta: number; tier: number }>> {
    let s = this.rrPages.get(puuid);
    if (!s) this.rrPages.set(puuid, (s = { by: new Map(), next: 0, done: false }));
    for (let reads = 0; reads < 3 && !s.done && ids.some((id) => !s!.by.has(id)); reads++) {
      const res = await this.api.competitiveUpdates(puuid, s.next + 20, 'competitive', s.next).catch((e) => (log.warn('competitive updates page failed', e), null));
      if (!res || !this.api.session.isCurrent(generation)) break;
      const list: any[] = Array.isArray(res.json?.Matches) ? res.json.Matches : [];
      for (const u of list) if (typeof u?.MatchID === 'string') s.by.set(u.MatchID, { delta: Number(u.RankedRatingEarned) || 0, tier: Number(u.TierAfterUpdate) || 0 });
      s.next += list.length;
      if (list.length < 20) s.done = true;
    }
    return s.by;
  }

  async matchDetail(matchId: string): Promise<MatchDetailView> {
    const generation = this.api.session.generation;
    const d = await this.history.getDetails(matchId, { needRounds: true, priority: PRIORITY.open });
    if (!d) throw new Error('Match details not available yet');
    // Riot's match details now send empty gameName/tagLine for everyone; the name service has them.
    await this.names.waitFor(d.players.filter((p) => (!p.gameName || !p.tagLine) && p.subject).map((p) => p.subject), 3000);
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed. Open the match again.');
    const rows: ScoreboardRow[] = d.players.map((p) => {
      const agent = this.assets.agent(p.characterId);
      const n = this.names.get(p.subject);
      const name = n?.name || p.gameName || undefined;
      const tag = n?.tag || p.tagLine || undefined;
      this.remember(p.subject, name, tag);
      return {
        puuid: p.subject,
        name,
        tag,
        teamId: p.teamId,
        agentId: p.characterId,
        agentName: agent?.name,
        agentIcon: agent?.icon,
        tier: p.tier ?? 0,
        rank: this.assets.rank(p.tier),
        kills: p.kills,
        deaths: p.deaths,
        assists: p.assists,
        acs: isRoundBased(p.roundsPlayed) ? Math.round(p.score / p.roundsPlayed) : 0,
        adr: p.adr ?? null,
        hsPct: p.hsPct ?? null,
        firstBloods: p.firstBloods ?? null,
        avgLoadout: p.avgLoadout ?? null,
        avgSpent: p.avgSpent ?? null,
      };
    });
    rows.sort((a, b) => a.teamId.localeCompare(b.teamId) || b.acs - a.acs);
    return {
      matchId,
      mapName: this.assets.mapName(d.mapId),
      queueTag: queueTag(d.queueId),
      startTime: d.startTime,
      lengthMs: d.lengthMs,
      teams: d.teams,
      rows,
      rounds: d.roundResults.map((r) => ({ n: r.roundNum, winner: r.winningTeam })),
    };
  }
}
