import type { MatchDetailView, MatchRow, ProfileView, ScoreboardRow } from '../../shared/features';
import type { MmrState } from '../../shared/types';
import { HISTORY_PAGE, historyPage, isCompetitive, isRoundBased, summarizeMatch, type ProfilePage, type TrimmedDetails } from '../../shared/last5';
import { queueTag } from '../../shared/queues';
import { peakTier, seasonRank } from '../../shared/stats';
import { PRIORITY, type RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import type { CatalogService } from './catalog';
import type { HistoryService, NameService } from './history';
import type { MatchArchiveStore } from './matchArchive';
import { archivePage, endFromKept, oldestIn } from '../../shared/matchArchive';
import { assetUrl, log } from '../io';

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
    for (const p of d.players) this.remember(p.subject, p.gameName, p.tagLine);
    const s = summarizeMatch(d, puuid);
    if (!s) return null;
    const p = d.players.find((x) => x.subject === puuid);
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
      adr: p?.adr ?? null,
      hsPct: p?.hsPct ?? null,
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
   * `deadlineMs` (Android): Riot calls still unanswered by then are left out instead of waited for, so a busy rate
   * limiter can't keep Career on "Loading matches…" forever; `matchesLoading` then says more may come on a retry.
   * Desktop passes none and waits as before.
   */
  async profile(
    query: string,
    opts: {
      count?: number;
      queue?: string;
      deadlineMs?: number;
      /** Rank first, then each match as Riot answers: what is known so far (desktop shows it while the rest loads). */
      onPart?: (v: ProfileView) => void;
    } = {},
  ): Promise<ProfileView> {
    const deadline = opts.deadlineMs ? Date.now() + opts.deadlineMs : null;
    let late = false;
    const inTime = <T>(p: Promise<T | null>): Promise<T | null> => {
      if (deadline == null) return p;
      return Promise.race([
        p,
        new Promise<null>((r) =>
          setTimeout(() => {
            late = true;
            r(null);
          }, Math.max(0, deadline - Date.now())),
        ),
      ]);
    };
    const generation = this.api.session.generation;
    const puuid = await this.resolve(query);
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed. Open the profile again.');
    const me = this.api.session.puuid;
    const view: ProfileView = { status: 'ready', puuid, isMe: puuid === me, rrHistory: [], matches: [], matchesLoading: false };
    const namesReady = this.names.waitFor([puuid]);
    // Offline (Nord 4, airplane mode) every call failed and this still returned an empty "Unranked, 0 matches" view,
    // which replaced the profile Career already showed. When neither the rank nor the history answered, throw instead:
    // the screen keeps what it has and shows the plain error.
    let mmrError: unknown = null;
    let historyError: unknown = null;
    const part = () => {
      if (opts.onPart && this.api.session.isCurrent(generation)) opts.onPart({ ...view, matches: [...view.matches].sort((a, b) => b.startTime - a.startTime), matchesLoading: true });
    };
    if (opts.onPart)
      void namesReady.then(() => {
        const n = this.names.get(puuid);
        if (n?.name && !view.name) {
          Object.assign(view, { name: n.name, tag: n.tag });
          part();
        }
      });
    const ranked = (json: any) => {
      const sr = seasonRank(json, this.currentActId());
      view.rank = this.assets.rank(sr.tier);
      view.rr = json ? sr.rr : undefined;
      view.peak = this.assets.rank(peakTier(json));
      view.leaderboardRank = sr.leaderboardRank || undefined;
    };
    const [mmr, comp, hist, loadout] = await Promise.all([
      inTime(this.api.mmr(puuid).then((r) => (opts.onPart && (ranked(r.json), part()), r)).catch((e) => (log.warn('mmr failed', e), (mmrError = e), null))),
      inTime(this.api.competitiveUpdates(puuid, 20).catch((e) => (log.warn('competitive updates failed', e), null))),
      inTime(this.api.history(puuid, opts.count ?? 15, 0, opts.queue || undefined).catch((e) => (log.warn('history failed', e), (historyError = e), null))),
      puuid === me ? inTime(this.api.loadout().catch(() => null)) : Promise.resolve(null),
    ]);
    if (mmrError && historyError) throw historyError;
    if (hist?.json) await this.archive?.record(puuid, hist.json);
    // Same when the deadline passed before either answered: an empty "ready" view would read as Unranked, 0 matches.
    if (late && !mmr && !hist) throw new Error('Riot is answering slowly. Try again in a minute.');
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed. Open the profile again.');
    const updates: any[] = Array.isArray(comp?.json?.Matches) ? comp.json.Matches : [];
    // No answer from the rank endpoint is not "Unranked": that replaced a known rank. The last ranked game of this act
    // says the rank it ended on; without one the rank stays unknown and the screen keeps what it has.
    if (mmr) ranked(mmr.json);
    else {
      const act = this.currentActId();
      const last = [...updates].sort((a, b) => (Number(b.MatchStartTime) || 0) - (Number(a.MatchStartTime) || 0))[0];
      if (act && last?.SeasonID === act && Number(last.TierAfterUpdate) > 2) {
        view.rank = this.assets.rank(Number(last.TierAfterUpdate));
        view.rr = Number(last.RankedRatingAfterUpdate) || 0;
      }
    }
    const rrBy = new Map(updates.map((u) => [u.MatchID, { delta: Number(u.RankedRatingEarned) || 0, tier: Number(u.TierAfterUpdate) || 0 }]));
    view.rrHistory = updates
      .map((u) => ({ t: Number(u.MatchStartTime) || 0, tier: Number(u.TierAfterUpdate) || 0, rr: Number(u.RankedRatingAfterUpdate) || 0, delta: Number(u.RankedRatingEarned) || 0, matchId: u.MatchID }))
      .sort((a, b) => a.t - b.t);

    const page = historyPage(hist?.json, 0, opts.count ?? 15);
    const ids = page.ids;
    let missedDetail = false;
    const found: MatchRow[] = [];
    let answered = false;
    const details = await Promise.all(ids.map((id, i) => inTime(this.history.getDetails(id, { needRounds: true, priority: PRIORITY.row - i / 1000 }).then((d) => {
      const r = d ? this.matchRow(d, puuid, rrBy.get(d.matchId)) : null;
      if (r) {
        found.push(r);
        if (!answered) {
          view.matches = found;
          part();
        }
      }
      return d;
    }, () => { missedDetail = true; return null; }))));
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed.');
    // Answers after the deadline still arrive: the list returned now must not grow under the caller.
    answered = true;
    view.matches = [...found];
    // Riot's list is short (its window shrank) but older matches were kept: the list goes on with those.
    const more = !!hist?.json && page.done && (await this.keepsGoing(puuid, opts.queue, hist.json, page.nextIndex));
    view.historyCursor = missedDetail || late || !Array.isArray(hist?.json?.History)
      ? { nextIndex: 0, done: false }
      : { nextIndex: page.nextIndex, done: page.done && !more };
    view.matches.sort((a, b) => b.startTime - a.startTime);

    // Identity: own loadout, or the most recent scoreboard entry for others.
    const latest = details.filter(Boolean).sort((a, b) => b!.startTime - a!.startTime)[0];
    const pl = latest?.players.find((p) => p.subject === puuid);
    const cardId = loadout?.json?.Identity?.PlayerCardID ?? pl?.cardId;
    const titleId = loadout?.json?.Identity?.PlayerTitleID ?? pl?.titleId;
    view.level = Number(loadout?.json?.Identity?.AccountLevel) || pl?.level;
    const card = this.catalog.catalog.cards.find((c) => c.id === String(cardId ?? '').toLowerCase());
    view.cardId = cardId;
    view.cardWide = assetUrl(card?.wide);
    view.title = this.catalog.catalog.titles.find((t) => t.id === String(titleId ?? '').toLowerCase())?.text;
    await namesReady;
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed. Open the profile again.');
    const identity = this.names.get(puuid);
    view.name = identity?.name || pl?.gameName;
    view.tag = identity?.tag || pl?.tagLine;
    this.remember(puuid, view.name, view.tag);
    // Missing details are already counted (missedDetail, late). A match without a row for this player (not in its
    // details) is complete, not loading: counting it kept a profile "loading" forever, so it was never saved and
    // Settings › Refresh now reported 4 of 5 (mock, after an in-game scenario).
    if (late || !!mmrError || !Array.isArray(hist?.json?.History) || missedDetail) {
      view.matchesLoading = true;
      if (late) log.warn(`profile: Riot was slow, returned ${view.matches.length} of ${ids.length || '?'} matches at the deadline`);
    }
    return view;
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
    let failed = 0;
    const details = await Promise.all(
      page.ids.map((id) =>
        this.history.getDetails(id, { needRounds: true, priority: PRIORITY.page }).catch((e) => {
          failed++;
          log.warn(`profile page: details ${id.slice(0, 8)} failed`, e);
          return null;
        }),
      ),
    );
    if (changed()) throw new Error('Account changed. Open the profile again.');
    if (failed) throw new Error('Riot is busy. Trying again shortly.');
    const rrBy = await this.rrFor(puuid, details.filter((d): d is TrimmedDetails => !!d && isCompetitive(d)).map((d) => d.matchId), generation);
    const matches: MatchRow[] = [];
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed.');
    for (const d of details) {
      if (!d) continue;
      const r = this.matchRow(d, puuid, rrBy.get(d.matchId));
      if (r) matches.push(r);
    }
    matches.sort((a, b) => b.startTime - a.startTime);
    return { puuid, matches, nextIndex: page.nextIndex, done: page.done };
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
    // A kept match Riot no longer has details for (404, null) is skipped. One Riot was too busy to answer is not: the
    // page is asked for again, or those matches would silently be missing from the list.
    let busy = 0;
    const details = await Promise.all(page.ids.map((id) => this.history.getDetails(id, { needRounds: true, priority: PRIORITY.page }).catch(() => (busy++, null))));
    if (!this.api.session.isCurrent(generation)) throw new Error('Account changed. Open the profile again.');
    if (busy) throw new Error('Riot is busy. Trying again shortly.');
    // RR read for newer pages often reaches this far back; nothing is requested for it.
    const rrBy = this.rrPages.get(puuid)?.by;
    const matches: MatchRow[] = [];
    for (const d of details) {
      const r = d ? this.matchRow(d, puuid, rrBy?.get(d.matchId)) : null;
      if (r) matches.push(r);
    }
    matches.sort((a, b) => b.startTime - a.startTime);
    return { puuid, matches, nextIndex: start + page.ids.length, done: page.done };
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
    const d = await this.history.getDetails(matchId, { needRounds: true });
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
