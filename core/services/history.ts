import { lacksPartyData, lacksRounds, pickHistoryIds, summarizeMatch, summarizePlayer, trimDetails, type RawMatchSummary, type TrimmedDetails } from '../../shared/last5';
import type { Last5State, MatchSummary, SvScore } from '../../shared/types';
import { svScore } from '../../shared/score';
import type { RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import { files, log, readJson, writeJson } from '../io';
import { PlayerDiskCache } from './playerCache';

const HISTORY_TTL = 10 * 60 * 1000;

interface Entry {
  status: Last5State['status'];
  fetchedAt: number;
  rows: RawMatchSummary[];
  error?: string;
}

/** Last-5 per player. History cached 10 min; match details cached forever on disk. */
export class HistoryService {
  private entries = new Map<string, Entry>();
  private details = new Map<string, TrimmedDetails>();
  private detailInflight = new Map<string, Promise<TrimmedDetails | null>>();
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

  /** Starts a load if not cached or stale. Safe to call every tick. */
  ensure(puuid: string, force = false): void {
    const e = this.entries.get(puuid);
    const fresh = e && e.status === 'done' && Date.now() - e.fetchedAt < (e.error ? 30_000 : HISTORY_TTL);
    if ((fresh && !force) || this.loadInflight.has(puuid)) return;
    if (e?.status === 'error' && Date.now() - e.fetchedAt < 30_000 && !force) return;
    const p = this.load(puuid).finally(() => this.loadInflight.delete(puuid));
    this.loadInflight.set(puuid, p);
  }

  invalidate(puuid: string): void {
    const e = this.entries.get(puuid);
    if (e) e.fetchedAt = 0;
  }

  private async load(puuid: string): Promise<void> {
    const prev = this.entries.get(puuid);
    const entry: Entry = { status: 'loading', fetchedAt: Date.now(), rows: prev?.rows ?? [] };
    this.entries.set(puuid, entry);
    this.onChange();
    // Cached rows first (in parallel with the list request, which waits in the pd queue anyway).
    const cached = prev ? Promise.resolve() : this.fromDisk(puuid, entry);
    try {
      const res = await this.api.history(puuid, 5);
      const ids = pickHistoryIds(res.json, 5);
      await cached;
      this.index.set(puuid, { at: Date.now(), ids });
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
            const d = await this.getDetails(id, { needRounds: true, liveIndex: i });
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
      entry.rows = rows.filter((r): r is RawMatchSummary => !!r);
      entry.status = failures && !entry.rows.length ? 'error' : 'done';
      if (!failures) this.summaries.set(puuid, { at: Date.now(), rows: entry.rows });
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

  private file(id: string): string {
    return files.join(this.dir, `${id.replace(/[^a-zA-Z0-9-]/g, '')}.v2.json`);
  }

  /**
   * Memory -> disk -> network. Returns null on 404 (e.g. match not finished).
   * cachedOnly: never touches the network (null when not cached).
   * needParty: a cached copy from before partyId was kept is fetched again, once per session.
   */
  async getDetails(id: string, opts: { cachedOnly?: boolean; needParty?: boolean; needRounds?: boolean; liveIndex?: number } = {}): Promise<TrimmedDetails | null> {
    // needRounds: a copy cached before rounds were kept (2.5) is fetched again, once per session.
    const stale = (d: TrimmedDetails) => !this.partyRefetched.has(id) && ((!!opts.needParty && lacksPartyData(d)) || (!!opts.needRounds && lacksRounds(d)));
    const mem = this.details.get(id);
    if (mem && !stale(mem)) return mem;
    const inflight = this.detailInflight.get(id);
    if (inflight) return inflight;
    if (opts.cachedOnly && !mem) {
      const disk = await readJson<TrimmedDetails | null>(this.file(id), null);
      if (disk && disk.matchId) this.details.set(id, disk);
      return disk && disk.matchId ? disk : null;
    }
    if (opts.cachedOnly) return mem ?? null;
    if (!mem && Date.now() - (this.notFound.get(id) ?? 0) < 5 * 60 * 1000) return null;
    const p = (async () => {
      const disk = mem ?? (await readJson<TrimmedDetails | null>(this.file(id), null));
      if (disk && disk.matchId && !stale(disk)) {
        this.details.set(id, disk);
        return disk;
      }
      const old = disk && disk.matchId ? disk : null;
      // A failed re-fetch keeps the old copy (no party data, still a match) and may be retried later in
      // the session; only an answer from Riot marks it as done.
      const keepOld = () => (old ? (this.details.set(id, old), old) : null);
      let res;
      try {
        res = await this.api.matchDetails(id, opts.liveIndex);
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
      this.details.set(id, t);
      await writeJson(this.file(id), t).catch((e) => log.warn('persist details failed', e));
      return t;
    })().finally(() => this.detailInflight.delete(id));
    this.detailInflight.set(id, p);
    return p;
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
  private failed = new Map<string, number>();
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
    const publicId = this.names.get(puuid);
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
    return this.failed.has(puuid) && !this.get(puuid);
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
    return [...this.names.entries()];
  }

  request(puuids: string[]): void {
    for (const p of puuids) {
      if (this.identity && p === this.api.session.puuid) void this.readSelf(p);
      if (!p || this.names.has(p) || this.pending.has(p)) continue;
      if (this.failed.has(p) && Date.now() - this.failed.get(p)! < 30_000) continue;
      this.queue.add(p);
    }
    if (this.queue.size && !this.timer) this.timer = setTimeout(() => void this.flush(), 0);
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const batch = [...this.queue];
    this.queue.clear();
    if (!batch.length) return;
    for (const id of batch) this.pending.add(id);
    try {
      const res = await this.api.names(batch);
      const list: any[] = Array.isArray(res.json) ? res.json : [];
      for (const n of list) {
        if (n && batch.includes(n.Subject) && typeof n.GameName === 'string' && n.GameName.trim()) {
          this.names.set(n.Subject, { name: n.GameName, tag: String(n.TagLine ?? '') });
        }
      }
    } catch (e) {
      log.warn('name-service failed', e);
    } finally {
      for (const id of batch) {
        this.pending.delete(id);
        if (this.names.has(id)) this.failed.delete(id);
        else this.failed.set(id, Date.now());
      }
      this.onChange();
    }
  }
}
