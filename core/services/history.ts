import { lacksPartyData, lacksRounds, pickHistoryIds, summarizeMatch, summarizePlayer, trimDetails, type RawMatchSummary, type TrimmedDetails } from '../../shared/last5';
import type { Last5State, MatchSummary, SvScore } from '../../shared/types';
import { svScore } from '../../shared/score';
import { CancelledError } from '../../shared/rateLimit';
import { PRIORITY, type RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import { files, HttpError, log, readJson, writeJson } from '../io';
import { PlayerDiskCache } from './playerCache';

const HISTORY_TTL = 10 * 60 * 1000;

interface Entry {
  status: Last5State['status'];
  fetchedAt: number;
  rows: RawMatchSummary[];
  checkedSavedNames?: boolean;
  error?: string;
}

/** Last-5 per player. History cached 10 min; match details cached forever on disk. */
export class HistoryService {
  private entries = new Map<string, Entry>();
  private details = new Map<string, TrimmedDetails>();
  private detailInflight = new Map<string, { job: Promise<TrimmedDetails | null>; /** Callers that may walk away. */ watching: Set<AbortSignal>; /** Someone needs it whatever happens. */ keep: boolean }>();
  /** Match files being written. */
  private writes = new Map<string, Promise<void>>();
  /** Matches re-fetched this session because their cached copy predates partyId (at most once each). */
  private partyRefetched = new Set<string>();
  private loadInflight = new Map<string, Promise<void>>();
  /** Matches Riot answered 404 for (remakes, some penalty games): not asked again for a while. */
  private notFound = new Map<string, number>();
  /** Each player's last-5 match ids, so a known player's rows paint from cached details before the network answers. */
  private summaries: PlayerDiskCache<{ at: number; rows: RawMatchSummary[] }>;
  private index: PlayerDiskCache<{ at: number; ids: string[] }>;

  constructor(
    private readonly api: RiotApi,
    private readonly assets: AssetService,
    private readonly dir: string,
    private readonly onChange: () => void,
  ) {
    this.index = new PlayerDiskCache(files.join(dir, '..', 'last5-index.json'));
    // Bounded, versioned separately from the larger ID index. No Riot names or tokens.
    this.summaries = new PlayerDiskCache(files.join(dir, '..', 'last5-summaries-v1.json'), 250);
    void this.summaries.load();
    void this.index.load();
  }

  /** Rows from the last-5 ids seen before and match details already on disk; no network. */
  private async fromDisk(puuid: string, entry: Entry): Promise<void> {
    try {
      await this.summaries.load();
      const saved = this.summaries.get(puuid)?.rows;
      if (Array.isArray(saved) && saved.length && saved.every(r => r && typeof r.matchId === 'string')) {
        entry.rows = saved;
        this.onChange();
        return;
      }
      await this.index.load();
      const ids = this.index.get(puuid)?.ids ?? [];
      if (!ids.length) return;
      const got = await Promise.all(ids.map((id) => this.getDetails(id, { cachedOnly: true }).catch(() => null)));
      const rows = got.map((d) => (d ? summarizeMatch(d, puuid) : null)).filter((r): r is RawMatchSummary => !!r);
      if (rows.length && !entry.rows.length) {
        entry.rows = rows;
        this.onChange();
      }
    } catch (e) {
      log.debug('last5 disk read failed', (e as Error).message);
    }
  }

  get(puuid: string): Last5State {
    const e = this.entries.get(puuid);
    if (!e) return { status: 'idle', matches: [] };
    const matches = e.rows.map((r) => this.resolve(r));
    return {
      status: e.status,
      matches,
      summary: matches.length ? summarizePlayer(matches) : undefined,
      error: e.error,
    };
  }

  /** Display only. A name from a past match may predate a rename. Never add it to the current ID index. */
  recentName(puuid: string): string | undefined {
    const entry = this.entries.get(puuid);
    if (!entry?.rows.length || !puuid) return;
    // Rows are newest first. Check the saved copy if a newer match is missing from memory.
    for (const { matchId } of entry.rows) {
      if (!this.details.has(matchId) && entry.status !== 'loading' && !entry.checkedSavedNames) {
        entry.checkedSavedNames = true;
        void this.checkSavedNames(puuid, entry);
      }
      const name = this.matchName(puuid, matchId);
      if (name) return name;
    }
    return undefined;
  }

  private matchName(puuid: string, matchId: string): string | undefined {
    const detail = this.details.get(matchId);
    if (!detail || detail.matchId !== matchId || !Array.isArray(detail.players)) return;
    const player = detail.players.find(p => p?.subject === puuid);
    return typeof player?.gameName === 'string' ? player.gameName.trim() || undefined : undefined;
  }

  private async checkSavedNames(puuid: string, entry: Entry): Promise<void> {
    for (const { matchId } of entry.rows) {
      if (this.details.has(matchId)) {
        if (this.matchName(puuid, matchId)) return;
        continue;
      }
      await this.getDetails(matchId, { cachedOnly: true }).catch(() => null);
      if (this.entries.get(puuid) !== entry) return;
      if (this.matchName(puuid, matchId)) {
        this.onChange();
        return;
      }
    }
  }

  /** SV Score from the cached last 5 (null under 3 matches with round data). */
  score(puuid: string): SvScore | null {
    const e = this.entries.get(puuid);
    const sv = e ? svScore(e.rows) : null;
    if (!sv || !e) return sv;
    // Round analysis (shared/rounds.ts) for the same matches: ≈ Tracker Score and the impact rating.
    const lines = e.rows.filter((r) => r.trs != null);
    if (!lines.length) return sv;
    const avg = (f: (r: RawMatchSummary) => number) => lines.reduce((a, r) => a + f(r), 0) / lines.length;
    return { ...sv, trs: Math.round(avg((r) => r.trs!)), rating: Math.round(avg((r) => r.rating ?? 1) * 100) / 100 };
  }

  private resolve(r: RawMatchSummary): MatchSummary {
    return {
      matchId: r.matchId,
      startTime: r.startTime,
      result: r.result,
      agent: this.assets.agent(r.characterId),
      kills: r.kills,
      deaths: r.deaths,
      assists: r.assists,
      acs: r.acs,
      map: this.assets.mapName(r.mapId),
      queueTag: r.queueTag,
      score: r.score,
      trs: r.trs,
      rating: r.rating,
    };
  }

  /** Starts a load if not cached or stale. Safe to call every tick. `live`: a player in your game, ahead of all else (not so when `false`). */
  ensure(puuid: string, force = false, live = true): void {
    const e = this.entries.get(puuid);
    const fresh = e && e.status === 'done' && Date.now() - e.fetchedAt < (e.error ? 30_000 : HISTORY_TTL);
    if ((fresh && !force) || this.loadInflight.has(puuid)) return;
    if (e?.status === 'error' && Date.now() - e.fetchedAt < 30_000 && !force) return;
    const p = this.load(puuid, live).finally(() => this.loadInflight.delete(puuid));
    this.loadInflight.set(puuid, p);
  }

  invalidate(puuid: string): void {
    const e = this.entries.get(puuid);
    if (e) e.fetchedAt = 0;
  }

  private async load(puuid: string, live: boolean): Promise<void> {
    const gen = this.api.session?.generation;
    const prev = this.entries.get(puuid);
    const entry: Entry = { status: 'loading', fetchedAt: Date.now(), rows: prev?.rows ?? [] };
    this.entries.set(puuid, entry);
    this.onChange();
    // Cached rows first (in parallel with the list request, which waits in the pd queue anyway).
    const cached = prev ? Promise.resolve() : this.fromDisk(puuid, entry);
    try {
      const res = await this.api.history(puuid, 5, 0, undefined, live ? PRIORITY.liveList : PRIORITY.list);
      const ids = pickHistoryIds(res.json, 5);
      await cached;
      if (gen !== this.api.session?.generation) {
        if (this.entries.get(puuid) === entry) this.entries.delete(puuid);
        return;
      }
      if (!ids.length && entry.rows.length) throw new Error('Empty history');
      if (ids.length) this.index.set(puuid, { at: Date.now(), ids });
      const previous = new Map(entry.rows.map(r => [r.matchId, r]));
      const rows: (RawMatchSummary | null)[] = ids.map(() => null);
      let failures = 0;
      await Promise.all(
        ids.map(async (id, i) => {
          try {
            const cachedRow = previous.get(id);
            if (cachedRow?.trs != null) {
              rows[i] = cachedRow;
              return;
            }
            const d = await this.getDetails(id, live ? { needRounds: true, liveIndex: i, priority: PRIORITY.live - i / 5 } : { needRounds: true, priority: PRIORITY.first - i / 5 });
            rows[i] = d ? summarizeMatch(d, puuid) : null;
          } catch (err) {
            failures++;
            rows[i] = previous.get(id) ?? null;
            log.warn(`details ${id.slice(0, 8)} failed`, err);
          }
          // Merge by ID in Riot order, so a new result need not wait for four older games.
          entry.rows = ids.map((key, j) => rows[j] ?? previous.get(key)).filter((r): r is RawMatchSummary => !!r);
          this.onChange();
        }),
      );
      if (gen !== this.api.session?.generation) {
        if (this.entries.get(puuid) === entry) this.entries.delete(puuid);
        return;
      }
      entry.rows = rows.filter((r): r is RawMatchSummary => !!r);
      entry.status = failures && !entry.rows.length ? 'error' : 'done';
      if (!failures && entry.rows.length && entry.rows.length === ids.length) this.summaries.set(puuid, { at: Date.now(), rows: entry.rows });
      if (failures) entry.error = `${failures} match(es) failed to load`;
      entry.fetchedAt = Date.now();
    } catch (err) {
      entry.status = 'error';
      entry.error = (err as Error).message;
      entry.fetchedAt = Date.now();
      log.warn(`history ${puuid.slice(0, 8)} failed`, err);
    }
    this.onChange();
  }

  /** Details in memory, least recently used out first. Reads from disk count too: they used to pile up without a limit. */
  private hold(id: string, d: TrimmedDetails): TrimmedDetails {
    this.details.delete(id);
    this.details.set(id, d);
    if (this.details.size > 200) this.details.delete(this.details.keys().next().value!);
    return d;
  }

  /** A caller that may stop caring (Career moved to another player). The last one to go takes a waiting request along. */
  private follow(id: string, signal: AbortSignal | undefined): void {
    const entry = this.detailInflight.get(id);
    if (!entry) return;
    if (!signal) return void (entry.keep = true);
    if (signal.aborted || entry.watching.has(signal)) return;
    entry.watching.add(signal);
    const leave = () => {
      entry.watching.delete(signal);
      if (entry.keep || entry.watching.size || this.detailInflight.get(id) !== entry) return;
      // Out of the map first: whoever asks next starts afresh instead of getting the cancelled one.
      if (this.api.cancelDetails?.(id)) this.detailInflight.delete(id);
    };
    signal.addEventListener('abort', leave, { once: true });
    void entry.job.catch(() => undefined).finally(() => signal.removeEventListener('abort', leave));
  }

  private file(id: string): string {
    return files.join(this.dir, `${id.replace(/[^a-zA-Z0-9-]/g, '')}.v2.json`);
  }

  /**
   * Memory -> disk -> network. Returns null on 404 (e.g. match not finished).
   * cachedOnly: never touches the network (null when not cached).
   * needParty: a cached copy from before partyId was kept is fetched again, once per session.
   */
  async getDetails(id: string, opts: { cachedOnly?: boolean; needParty?: boolean; needRounds?: boolean; liveIndex?: number; /** Limiter priority; raises a read already waiting. */ priority?: number; /** Aborted: this caller no longer needs it. */ signal?: AbortSignal; /** Someone is watching the row: don't wait for the match to be saved first. */ quick?: boolean } = {}): Promise<TrimmedDetails | null> {
    const d = await this.read(id, opts);
    if (d && !opts.quick) await this.writes.get(id);
    return d;
  }

  /** "Clear cache" (Players): the last-5 files are rewritten from memory, so what they came from goes too. */
  async forgetSaved(): Promise<void> {
    await Promise.all([this.index.forget(), this.summaries.forget()]);
  }

  /** At quit: what is still being saved. */
  async flush(): Promise<void> {
    await Promise.all(this.writes.values());
  }

  private async read(id: string, opts: NonNullable<Parameters<HistoryService['getDetails']>[1]>): Promise<TrimmedDetails | null> {
    // needRounds: a copy cached before rounds were kept (2.5) is fetched again, once per session.
    const stale = (d: TrimmedDetails) => !this.partyRefetched.has(id) && ((!!opts.needParty && lacksPartyData(d)) || (!!opts.needRounds && lacksRounds(d)));
    const valid = (d: TrimmedDetails | null): d is TrimmedDetails => !!d && d.matchId === id && Array.isArray(d.players);
    const mem = this.details.get(id);
    if (mem && !stale(mem)) return this.hold(id, mem);
    const inflight = this.detailInflight.get(id);
    if (inflight) {
      if (opts.priority) this.api.raiseDetails?.(id, opts.priority);
      if (!opts.cachedOnly) this.follow(id, opts.signal);
      return inflight.job;
    }
    if (opts.cachedOnly && !mem) {
      const disk = await readJson<TrimmedDetails | null>(this.file(id), null);
      return valid(disk) ? this.hold(id, disk) : null;
    }
    if (opts.cachedOnly) return mem ?? null;
    if (!mem && Date.now() - (this.notFound.get(id) ?? 0) < 5 * 60 * 1000) return null;
    const p = (async () => {
      const disk = mem ?? (await readJson<TrimmedDetails | null>(this.file(id), null));
      if (valid(disk) && !stale(disk)) {
        return this.hold(id, disk);
      }
      const old = valid(disk) ? disk : null;
      // A failed re-fetch keeps the old copy (no party data, still a match) and may be retried later in
      // the session; only an answer from Riot marks it as done.
      const keepOld = () => (old ? this.hold(id, old) : null);
      // Everyone who wanted it left while the disk was being read: nothing is sent.
      const waiting = this.detailInflight.get(id);
      if (waiting && !waiting.keep && !waiting.watching.size) throw new CancelledError();
      let res;
      try {
        res = await this.api.matchDetails(id, opts.liveIndex, opts.priority);
      } catch (e) {
        if (old) return keepOld();
        throw e;
      }
      if (old) this.partyRefetched.add(id);
      if (res.status === 404 || !res.json) {
        if (res.status === 404 && !old) this.notFound.set(id, Date.now());
        return keepOld();
      }
      const t = trimDetails(res.json, id);
      if (!t.players.length || (old && t.players.length < old.players.length)) return keepOld();
      this.hold(id, t);
      const write = writeJson(this.file(id), t)
        .catch((e) => log.warn('persist details failed', e))
        .finally(() => this.writes.delete(id));
      this.writes.set(id, write);
      return t;
    })();
    const entry = { job: p, watching: new Set<AbortSignal>(), keep: false };
    entry.job = p.finally(() => {
      if (this.detailInflight.get(id) === entry) this.detailInflight.delete(id);
    });
    this.detailInflight.set(id, entry);
    this.follow(id, opts.signal);
    return entry.job;
  }

  async cacheSize(): Promise<number> {
    try {
      return (await files.list(this.dir)).length;
    } catch {
      return 0;
    }
  }
}

/** Cache only names returned by Riot. An incognito flag is not a name-service result. */
export class NameService {
  private names = new Map<string, { name: string; tag: string }>();
  private queue = new Set<string>();
  private pending = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failed = new Map<string, { after: number; misses: number }>();
  private generation: number | undefined;
  private self?: { id: string; generation: number; name: string; tag: string };
  private selfRead?: { generation: number; id: string; promise: Promise<void>; at: number };

  constructor(
    private readonly api: RiotApi,
    private readonly onChange: () => void,
    private readonly identity?: {
      saved(id: string): { name?: string; tag?: string } | undefined;
      userinfo?: () => Promise<any>;
    },
  ) {}

  get(puuid: string): { name: string; tag: string } | undefined {
    const publicId = this.generation === this.api.session?.generation ? this.names.get(puuid) : undefined;
    if (publicId || !this.identity || !puuid || puuid !== this.api.session.puuid) return publicId;
    const self = this.self;
    if (self?.id === puuid && this.api.session.isCurrent(self.generation)) return { name: self.name, tag: self.tag };
    const saved = this.identity.saved(puuid);
    if (saved?.name?.trim()) return { name: saved.name, tag: saved.tag ?? '' };
    return undefined;
  }

  // A Riot Client session need not have a saved sign-in. Share a bounded self lookup
  // between the header, scoreboard and live rows without persisting userinfo.
  private readSelf(id: string): Promise<void> | undefined {
    const read = this.identity?.userinfo;
    if (!read || !id || id !== this.api.session.puuid || this.get(id)) return;
    const generation = this.api.session.generation;
    const prev = this.selfRead;
    if (prev?.id === id && prev.generation === generation && Date.now() - prev.at < 30_000) return prev.promise;
    const promise = read().then((info) => {
      if (!this.api.session.isCurrent(generation) || id !== this.api.session.puuid || info?.sub !== id) return;
      const name = info.acct?.game_name;
      if (typeof name !== 'string' || !name.trim()) return;
      this.self = { id, generation, name, tag: String(info.acct.tag_line ?? '') };
      this.onChange();
    }).catch(() => undefined);
    this.selfRead = { id, generation, at: Date.now(), promise };
    return promise;
  }

  unavailable(puuid: string): boolean {
    return this.generation === this.api.session?.generation && this.failed.has(puuid) && !this.get(puuid);
  }

  /** Requests names and waits (bounded) until they arrive. */
  async waitFor(puuids: string[], timeoutMs = 2500): Promise<void> {
    this.request(puuids);
    const self = this.selfRead;
    const end = Date.now() + timeoutMs;
    if (self && puuids.includes(self.id) && !this.get(self.id)) {
      await Promise.race([self.promise, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
    }
    while (Date.now() < end && puuids.some((p) => !this.get(p) && (this.queue.has(p) || this.pending.has(p)))) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  entries(): [string, { name: string; tag: string }][] {
    return this.generation === this.api.session?.generation ? [...this.names.entries()] : [];
  }

  request(puuids: string[]): void {
    const generation = this.api.session?.generation;
    if (generation !== this.generation) {
      this.generation = generation;
      this.failed.clear();
      this.queue.clear();
      this.pending.clear();
      this.names.clear();
    }
    for (const p of puuids) {
      if (this.identity && p === this.api.session.puuid) void this.readSelf(p);
      if (!p || this.names.has(p) || this.pending.has(p)) continue;
      if (Date.now() < (this.failed.get(p)?.after ?? 0)) continue;
      this.queue.add(p);
    }
    if (this.queue.size && !this.timer) this.timer = setTimeout(() => void this.flush(), 0);
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const batch = [...this.queue];
    this.queue.clear();
    if (!batch.length) return;
    const generation = this.generation;
    if (generation !== this.api.session?.generation) return;
    for (const id of batch) this.pending.add(id);
    let cooldown = false;
    try {
      const res = await this.api.names(batch);
      if (generation !== this.api.session?.generation) return;
      const list: any[] = Array.isArray(res.json) ? res.json : [];
      for (const n of list) {
        const id = n?.Subject ?? n?.subject;
        const name = n?.GameName ?? n?.gameName;
        const tag = n?.TagLine ?? n?.tagLine;
        if (batch.includes(id) && typeof name === 'string' && name.trim()) {
          this.names.set(id, { name: name.trim(), tag: String(tag ?? '').trim() });
        }
      }
    } catch (e) {
      cooldown = e instanceof HttpError && e.status >= 400 && e.status < 500;
      log.warn('name-service failed', e);
    } finally {
      if (generation === this.api.session?.generation) {
        for (const id of batch) {
          this.pending.delete(id);
          if (this.names.has(id)) {
            this.failed.delete(id);
            continue;
          }
          // Only a later request for a still-relevant player retries. No timers for departed rosters.
          const misses = (this.failed.get(id)?.misses ?? 0) + 1;
          const delay = cooldown || misses >= 3 ? 30_000 : misses === 1 ? 2_000 : 8_000;
          this.failed.set(id, { after: Date.now() + delay, misses });
        }
        this.onChange();
      }
    }
  }
}
