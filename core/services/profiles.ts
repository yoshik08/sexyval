import type { CareerRow, MatchDetailView, MatchRow, PendingRow, ProfileView, ScoreboardRow } from '../../shared/features';
import type { MmrState } from '../../shared/types';
import { HISTORY_PAGE, historyPage, isCompetitive, isFull, isRoundBased, mergeMatchPages, mergeSources, type ProfilePage, type TrimmedDetails } from '../../shared/last5';
import { parseUpdate } from '../../shared/mmr';
import { queueTag } from '../../shared/queues';
import { peakTier, seasonRank } from '../../shared/stats';
import { PRIORITY, type RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import type { CatalogService } from './catalog';
import type { HistoryService, NameService } from './history';
import type { MatchArchiveStore } from './matchArchive';
import { rankedLine, savedRow, type MatchRowStore, type RankedLine, type RrLine, type SavedRow } from './matchRows';
import { CancelledError } from '../../shared/rateLimit';
import { archivePage, endFromKept, oldestIn } from '../../shared/matchArchive';
import { assetUrl, log } from '../io';

/** Rows asked for ahead of everything but ranks and lists. */
const FIRST_ROWS = 5;

/** Ranked matches in one competitive-updates answer. */
const UPDATES_PAGE = 20;

export interface ProfileOptions {
  count?: number;
  queue?: string;
  deadlineMs?: number;
  /** Rank first, then each match as Riot answers: what is known so far. */
  onPart?: (v: ProfileView) => void;
  /** The same after the deadline: `profile` has answered (or given up), and what Riot still sends goes here. */
  onLate?: (v: ProfileView) => void;
  signal?: AbortSignal;
  /** The priority when nobody is looking at it (a refresh behind the scenes, a player made ready in advance). */
  background?: () => number | undefined;
  /** The matches it asks for, newest first (so they can be moved up when the player is opened after all). */
  onMatches?: (ids: string[]) => void;
}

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
  matchRow(d: TrimmedDetails, puuid: string, rr?: RrLine): MatchRow | null {
    const s = this.lineOf(d, puuid);
    return s && this.toRow(s, rr);
  }

  private toRow(s: SavedRow, rr: RrLine | undefined = s.rr): MatchRow {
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
      ...this.rrFields(rr),
      trs: s.trs,
      rating: s.rating,
    };
  }

  private rrFields(rr?: RrLine) {
    return { rrChange: rr?.delta, tierAfter: rr?.tier, tierBefore: rr?.tierBefore, rrBefore: rr?.rrBefore, rrAfter: rr?.rrAfter, perfBonus: rr?.bonus };
  }

  /** A ranked match whose details aren't here yet. */
  private toPending(l: RankedLine): PendingRow {
    return { pending: true, matchId: l.matchId, startTime: l.startTime, queueId: 'competitive', queueTag: queueTag('competitive'), mapId: l.mapId, mapName: l.mapId ? this.assets.mapName(l.mapId) : undefined, ...this.rrFields(l.rr) };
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
      // The rank store answered "done" without a rank: that is Unranked. No answer at all throws above.
      rank: cached?.current?.rank ?? this.assets.rank(rank?.tier ?? 0),
      peak: cached?.peak?.rank ?? this.assets.rank(data ? peakTier(data) : undefined),
      rr: cached?.current?.rr ?? rank?.rr, leaderboardRank: rank?.leaderboardRank || undefined,
      rrHistory: [], matches: [], matchesLoading: true,
    };
  }

  /**
   * One player and queue. Every request starts at once and none waits for another: the rank, the history list, the
   * competitive updates and the name each show when they arrive. The first of history and updates to answer starts the
   * match details, the newest five ahead of the rest, and no match is asked for twice. Ranked matches show from the
   * updates alone (map, rank, RR) until their details are in. `onPart` gets each step.
   *
   * `deadlineMs` covers all of it, name lookup included: what Riot hasn't answered by then is left out, and
   * `matchesLoading` says more may come. Requests still running finish behind it, go to `onLate` and are kept, so a
   * retry finds them. `signal`: another player was opened; matches not asked for yet are dropped, unless something
   * else wants them too.
   */
  async profile(query: string, opts: ProfileOptions = {}): Promise<ProfileView> {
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
      const queue = (opts.queue ?? '').toLowerCase();
      const puuid = await inTime(this.resolve(query));
      if (!puuid) throw new Error('Riot is answering slowly. Try again in a minute.');
      changed();
      const me = this.api.session.puuid;
      const view: ProfileView = { status: 'ready', puuid, isMe: puuid === me, rrHistory: [], matches: [], matchesLoading: false };

      /** Riot's list for this page; null until it answered. */
      let page: { id: string; t: number }[] | null = null;
      let pageDone = false;
      let noList = false;
      let cursor: ProfileView['historyCursor'];
      /** Matches this PC already had, and ranked ones: Riot's answer now, else what was saved. */
      let seeds: { matchId: string; startTime: number }[] = [];
      let answered: RankedLine[] | null = null;
      const ranked = new Map<string, RankedLine>();
      const rows = new Map<string, SavedRow>();
      /** Answered, without a line for this player (not in it, or Riot no longer has it), or failed. */
      const gone = new Set<string>();
      let missing = 0;
      let own: any = null;

      const arrange = (): { ids: string[]; ahead: string[] } => {
        const rr = queue && queue !== 'competitive' ? [] : (answered ?? (page ? [] : [...ranked.values()]));
        if (page) return mergeSources(page, rr, pageDone);
        const all = new Map([...seeds, ...rr].map((r) => [r.matchId, { matchId: r.matchId, startTime: r.startTime }]));
        const { ids } = mergeSources(null, [...all.values()]);
        return { ids: ids.slice(0, count), ahead: ids.slice(count) };
      };
      const line = (id: string): CareerRow | null => {
        const full = rows.get(id);
        const rr = ranked.get(id);
        return full ? this.toRow(full, rr?.rr ?? full.rr) : rr && rr.startTime > 0 ? this.toPending(rr) : null;
      };
      const list = (ids: string[]) => ids.map(line).filter((r): r is CareerRow => !!r).sort((a, b) => b.startTime - a.startTime);
      const older = (ids: string[]) => {
        const out = ids.map((id) => ranked.get(id)).filter((r): r is RankedLine => !!r).map((r) => this.toPending(r));
        return out.length ? out : undefined;
      };
      const waiting = (ids: string[]) => ids.some((id) => !rows.has(id) && !gone.has(id));
      /** Name, card, title and level: your own loadout, or how the player looked in their newest match. */
      const dress = (ids: string[]) => {
        const last = ids.map((id) => rows.get(id)).filter((r): r is SavedRow => !!r).sort((a, b) => b.startTime - a.startTime)[0]?.who;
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
      /** Requests still running. */
      let open = 0;
      let mmrError: unknown = null;
      let historyError: unknown = null;
      const part = () => {
        const to = closed ? (late ? opts.onLate : undefined) : opts.onPart;
        if (!to || opts.signal?.aborted || !live()) return;
        const { ids, ahead } = arrange();
        dress(ids);
        const matches = list(ids);
        const v: ProfileView = { ...view, matches, ahead: older(ahead), listed: page ? ids.filter((id) => !gone.has(id) || ranked.has(id)) : undefined, matchesLoading: true };
        // Scrolling on needn't wait for the slowest request, only for this page's rows.
        if (cursor && !cursor.done && !waiting(ids)) v.historyCursor = cursor;
        if (closed) {
          v.missing = missing || undefined;
          v.matchesLoading = open > 0 || !page || !!mmrError || (missing > 0 && !matches.some(isFull));
        }
        to(v);
      };
      const track = <T>(p: Promise<T>): Promise<T> => {
        open++;
        return p.finally(() => {
          open--;
          part();
        });
      };

      const asked = new Map<string, Promise<void>>();
      /** Asks for the details of these matches, newest first; one already asked for only moves up. */
      const want = (ids: string[]) => {
        ids.forEach((id, i) => {
          const back = opts.background?.();
          const priority = back != null ? back : i < FIRST_ROWS ? PRIORITY.first - i / 1000 : PRIORITY.row - i / 1000;
          if (asked.has(id)) {
            if (!rows.has(id) && !gone.has(id)) this.api.raiseDetails?.(id, priority);
            return;
          }
          asked.set(
            id,
            track(
              this.row(id, puuid, { priority, signal: opts.signal }).then(
                (row) => void (row ? rows.set(id, row) : gone.add(id)),
                (e) => {
                  if (e instanceof CancelledError) return;
                  missing++;
                  gone.add(id);
                  log.warn(`profile: match ${id.slice(0, 8)} didn't load`, (e as Error).message);
                },
              ),
            ),
          );
        });
        opts.onMatches?.([...asked.keys()]);
      };
      /** What either source has listed so far. Before Riot's list, "all queues" can only be sure of the newest few. */
      const wantListed = () => {
        if (opts.signal?.aborted || !live()) return;
        const { ids } = arrange();
        if (page || noList) want(ids);
        else if (answered) want(ids.filter((id) => ranked.has(id)).slice(0, queue ? count : FIRST_ROWS));
      };

      const back = opts.background?.();
      const prio: [] | [number] = back == null ? [] : [back];
      const namesReady = track(this.names.waitFor([puuid]).then(() => undefined));
      const rankJson = track(
        this.api.mmr(puuid, ...prio).then((r) => {
          this.ranked(view, r.json);
          return r;
        }),
      );
      let updates: any[] = [];
      const updatesRead = track(
        (back == null ? this.api.competitiveUpdates(puuid, UPDATES_PAGE) : this.api.competitiveUpdates(puuid, UPDATES_PAGE, 'competitive', 0, back)).then((r) => {
          updates = Array.isArray(r?.json?.Matches) ? r.json.Matches : [];
          const lines = this.rankedLines(puuid, updates, 0);
          for (const l of lines) ranked.set(l.matchId, l);
          answered = lines;
          view.rrHistory = lines.map((l) => ({ t: l.startTime, tier: l.rr.tier, rr: l.rr.rrAfter ?? 0, delta: l.rr.delta, matchId: l.matchId })).sort((a, b) => a.t - b.t);
          wantListed();
          return r;
        }),
      );
      const loadoutRead = puuid === me ? track(this.api.loadout().then((r) => void (own = r?.json ?? null), () => undefined)) : null;
      // Matches this PC has seen for the player and queue show before Riot has answered anything. The real list
      // replaces them; if it never comes, they stay.
      const seeded = track(
        this.seed(puuid, opts.queue, count)
          .then((known) => {
            for (const l of known.ranked) if (!ranked.has(l.matchId)) ranked.set(l.matchId, l);
            if (!opts.onPart || page) return;
            seeds = known.rows;
            for (const r of known.rows) rows.set(r.matchId, r);
          })
          .catch(() => undefined),
      );
      const historyRead = track(
        this.api.history(puuid, count, 0, opts.queue || undefined, ...prio).then(
          (r) => {
            const p = historyPage(r?.json, 0, count);
            const times = new Map<string, number>((Array.isArray(r?.json?.History) ? r.json.History : []).map((h: any) => [h?.MatchID, Number(h?.GameStartTime) || 0]));
            page = p.ids.map((id) => ({ id, t: times.get(id) ?? 0 }));
            pageDone = p.done;
            if (Array.isArray(r?.json?.History)) cursor = { nextIndex: p.nextIndex, done: p.done };
            wantListed();
            return { json: r?.json, page: p };
          },
          (e) => {
            noList = true;
            wantListed();
            throw e;
          },
        ),
      );

      // When nothing answered, throw instead of returning an empty "Unranked, 0 matches" view: the screen keeps what
      // it has and shows the plain error (Nord 4, airplane mode).
      const [mmr, , hist] = await Promise.all([
        inTime(rankJson.catch((e) => (log.warn('mmr failed', e), (mmrError = e), null))),
        inTime(updatesRead.catch((e) => (log.warn('competitive updates failed', e), null))),
        inTime(historyRead.catch((e) => (log.warn('history failed', e), (historyError = e), null))),
        loadoutRead ? inTime(loadoutRead) : null,
      ]);
      if (mmrError && historyError && !answered) throw historyError;
      if (late && !mmr && !hist && !answered) throw new Error('Riot is answering slowly. Try again in a minute.');
      if (!hist) {
        if (!late) noList = true;
        await inTime(seeded);
      }
      await inTime(Promise.all(asked.values()));
      await inTime(namesReady);
      changed();
      // Answers after this still arrive and are kept for next time: the list returned now must not grow under the caller.
      closed = true;
      const { ids, ahead } = arrange();
      const out: ProfileView = view;
      if (!mmr) this.rankFromUpdates(out, updates);
      dress(ids);
      out.matches = list(ids);
      this.remember(puuid, out.name, out.tag);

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
      const kept = more && !hist!.page.ids.length ? await inTime(this.archivedPage(puuid, hist!.page.nextIndex, count, this.riotEnd.get(`${puuid}|${opts.queue ?? ''}`)!, opts.queue, generation).catch(() => null)) : null;
      if (kept) out.matches = mergeMatchPages(kept.matches, out.matches);
      cursor = hasList && !(late && waiting(ids)) ? { nextIndex: hist!.page.nextIndex, done: hist!.page.done && !more } : { nextIndex: 0, done: false };
      if (kept) cursor = { nextIndex: kept.nextIndex, done: kept.done };
      out.historyCursor = cursor;
      if (!kept) out.ahead = older(ahead);
      // A match Riot couldn't answer for doesn't hold up the profile: the rest is complete, and it is asked for again
      // soon. A match without a line for this player is nothing missing at all.
      if (missing) out.missing = missing;
      if (late || mmrError || !hasList || (missing && !out.matches.some(isFull))) {
        out.matchesLoading = true;
        if (late) log.warn(`profile: Riot was slow, returned ${out.matches.length} of ${ids.length || '?'} matches at the deadline`);
      }
      // A copy: what comes later goes to `onLate`, not into the answer.
      return { ...out };
    } finally {
      closed = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', stop);
    }
  }

  /** Competitive updates as ranked lines, saved for next time and for the RR of older pages. */
  private rankedLines(puuid: string, matches: unknown, start: number): RankedLine[] {
    const list = Array.isArray(matches) ? matches : [];
    const lines = list.map(parseUpdate).filter((u) => !!u).map(rankedLine);
    let s = this.rrPages.get(puuid);
    if (!s) this.rrPages.set(puuid, (s = { by: new Map(), next: 0, done: false }));
    for (const l of lines) s.by.set(l.matchId, l);
    if (s.next <= start) {
      s.next = start + list.length;
      s.done = list.length < UPDATES_PAGE;
    }
    void this.rows?.putRanked(puuid, lines).catch(() => undefined);
    return lines;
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

  /** Match lines already on this PC, without asking Riot: the pages Career had loaded before a restart. */
  async known(puuid: string, ids: string[]): Promise<CareerRow[]> {
    const rows = await this.rows?.get(puuid);
    const ranked = await this.rows?.ranked(puuid);
    return ids.flatMap((id): CareerRow[] => {
      const full = rows?.get(id);
      const rr = ranked?.get(id);
      return full ? [this.toRow(full)] : rr ? [this.toPending(rr)] : [];
    });
  }

  /** A saved profile or page whose rows were still waiting for details that have arrived since. */
  async complete<T extends { puuid: string; matches: CareerRow[] }>(v: T): Promise<T> {
    if (!Array.isArray(v?.matches) || v.matches.every(isFull)) return v;
    const rows = await this.rows?.get(v.puuid);
    return { ...v, matches: v.matches.map((m) => {
      const full = !isFull(m) && rows?.get(m.matchId);
      return full ? this.toRow(full) : m;
    }) };
  }

  private lineOf(d: TrimmedDetails, puuid: string): SavedRow | null {
    for (const p of d.players) this.remember(p.subject, p.gameName, p.tagLine);
    return savedRow(d, puuid);
  }

  /** The newest matches this PC already has a line for, in this queue, and the ranked ones it knows only the RR of. */
  private async seed(puuid: string, queue: string | undefined, count: number): Promise<{ rows: SavedRow[]; ranked: RankedLine[] }> {
    const q = (queue ?? '').toLowerCase();
    const newest = <T extends { startTime: number }>(l: T[]) => l.sort((a, b) => b.startTime - a.startTime).slice(0, count);
    const rows = [...((await this.rows?.get(puuid))?.values() ?? [])].filter((r) => !q || String(r.queueId ?? '').toLowerCase() === q);
    return { rows: newest(rows), ranked: newest([...((await this.rows?.ranked(puuid))?.values() ?? [])]) };
  }

  /** "Clear cache": match lines kept in memory go with their files. */
  async forgetRows(): Promise<void> {
    this.rrPages.clear();
    await this.rows?.forget();
  }

  /**
   * One older page of a player's match history for Career's endless list (Android 2.3). Every call goes through the
   * pd limiter (429s wait out Retry-After there); details come from the disk cache when seen before, so scrolling
   * back over matches costs nothing. A page whose details Riot didn't answer throws, so the caller backs off and asks
   * for the same page again instead of silently skipping matches.
   */
  async more(query: string, opts: { startIndex: number; queue?: string; count?: number; /** Rows as they arrive, before the page is complete. */ onPart?: (rows: CareerRow[]) => void }): Promise<ProfilePage> {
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
    const res = await this.api.history(puuid, start + size, start, opts.queue || undefined, PRIORITY.page);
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
    const queueOf = new Map<string, unknown>((Array.isArray(res.json?.History) ? res.json.History : []).map((h: any) => [h?.MatchID, h?.QueueID]));
    const rankedIds = page.ids.filter((id) => isCompetitive({ queueId: opts.queue || (queueOf.get(id) as string) }));
    const got = new Map<string, SavedRow>();
    let rrBy: ReadonlyMap<string, RankedLine> = this.rrPages.get(puuid)?.by ?? new Map();
    const list = () =>
      page.ids
        .flatMap((id): CareerRow[] => {
          const row = got.get(id);
          const rr = rrBy.get(id);
          return row ? [this.toRow(row, rr?.rr ?? row.rr)] : rr && rr.startTime > 0 ? [this.toPending(rr)] : [];
        })
        .sort((a, b) => b.startTime - a.startTime);
    const part = () => {
      if (opts.onPart && !changed()) opts.onPart(list());
    };
    part();
    // The RR list and the details don't wait for each other: whichever is first shows first.
    const rr = this.rrFor(puuid, rankedIds, generation).then((by) => {
      rrBy = by;
      part();
    });
    const lines = await this.lines(page.ids, puuid, generation, (row) => {
      got.set(row.matchId, row);
      part();
    });
    await rr;
    // Riot's list didn't say which were ranked: their details do.
    if (!rankedIds.length) rrBy = await this.rrFor(puuid, lines.filter(isCompetitive).map((l) => l.matchId), generation);
    if (changed()) throw new Error('Account changed. Open the profile again.');
    return { puuid, matches: list(), nextIndex: page.nextIndex, done: page.done };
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
    return { puuid, matches: lines.map((r) => this.toRow(r, rrBy?.get(r.matchId)?.rr ?? r.rr)), nextIndex: start + page.ids.length, done: page.done };
  }

  /**
   * The lines of one older page, newest first. A match Riot no longer has (404, null) is skipped. One it was too busy
   * to answer for is not: the page is asked for again, or that match would silently be missing from the list. What
   * did arrive is kept, so asking again costs only the rest.
   */
  private async lines(ids: string[], puuid: string, generation: number, onRow?: (r: SavedRow) => void): Promise<SavedRow[]> {
    let failed = 0;
    const got = await Promise.all(
      ids.map((id, i) =>
        this.row(id, puuid, { priority: PRIORITY.page - i / 10_000 }).then((r) => {
          if (r) onRow?.(r);
          return r;
        }).catch((e) => {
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
  private rrPages = new Map<string, { by: Map<string, RankedLine>; next: number; done: boolean }>();

  /**
   * RR change for these competitive matches. Competitive updates are their own paged list; read further (one page at
   * a time, at most three per call) only while a match on screen still has none.
   */
  private async rrFor(puuid: string, ids: string[], generation: number): Promise<ReadonlyMap<string, RankedLine>> {
    let s = this.rrPages.get(puuid);
    if (!s) this.rrPages.set(puuid, (s = { by: new Map(), next: 0, done: false }));
    for (let reads = 0; reads < 3 && !s.done && ids.some((id) => !s!.by.has(id)); reads++) {
      const res = await this.api.competitiveUpdates(puuid, s.next + UPDATES_PAGE, 'competitive', s.next, PRIORITY.page).catch((e) => (log.warn('competitive updates page failed', e), null));
      if (!res || !this.api.session.isCurrent(generation)) break;
      this.rankedLines(puuid, res.json?.Matches, s.next);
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
    // Opening one of these players shows this match at once, before Riot has listed anything.
    for (const p of d.players) {
      const line = savedRow(d, p.subject);
      if (line) void this.rows?.put(p.subject, line).catch(() => undefined);
    }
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
