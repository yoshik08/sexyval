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
  private index: PlayerDiskCache<{ at: number; ids: string[] }>;

  constructor(
    private readonly api: RiotApi,
    private readonly assets: AssetService,
    private readonly dir: string,
    private readonly onChange: () => void,
  ) {
    this.index = new PlayerDiskCache(files.join(dir, '..', 'last5-index.json'));
  }

  /** Rows from the last-5 ids seen before and match details already on disk; no network. */
  private async fromDisk(puuid: string, entry: Entry): Promise<void> {
    try {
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
    const fresh = e && e.status === 'done' && Date.now() - e.fetchedAt < HISTORY_TTL;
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
      if (ids.length) this.index.set(puuid, { at: Date.now(), ids });
      const keep = entry.rows;
      const rows: (RawMatchSummary | null)[] = ids.map(() => null);
      let failures = 0;
      await Promise.all(
        ids.map(async (id, i) => {
          try {
            const d = await this.getDetails(id, { needRounds: true });
            rows[i] = d ? summarizeMatch(d, puuid) : null;
          } catch (err) {
            failures++;
            log.warn(`details ${id.slice(0, 8)} failed`, err);
          }
          // Progressive render: publish what we have so far (cached rows stay until the fresh set is longer).
          const fresh = rows.filter((r): r is RawMatchSummary => !!r);
          if (fresh.length >= keep.length || fresh.length === ids.length) entry.rows = fresh;
          this.onChange();
        }),
      );
      entry.rows = rows.filter((r): r is RawMatchSummary => !!r);
      entry.status = failures && !entry.rows.length ? 'error' : 'done';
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
  async getDetails(id: string, opts: { cachedOnly?: boolean; needParty?: boolean; needRounds?: boolean } = {}): Promise<TrimmedDetails | null> {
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
        res = await this.api.matchDetails(id);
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

/**
 * Batches name lookups (PUT name-service) and caches forever in memory. Players a live match marked
 * incognito are masked for the rest of the session: Riot withholds their name in that view, so it is
 * never asked for, returned or indexed, even though their stats are.
 */
export class NameService {
  private names = new Map<string, { name: string; tag: string }>();
  private masked = new Set<string>();
  private queue = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failed = new Map<string, number>();

  constructor(
    private readonly api: RiotApi,
    private readonly onChange: () => void,
  ) {}

  get(puuid: string): { name: string; tag: string } | undefined {
    return this.masked.has(puuid) ? undefined : this.names.get(puuid);
  }

  /** Marks players whose name Riot withholds (PlayerIdentity.Incognito). */
  mask(puuids: string[]): void {
    for (const p of puuids) if (p) this.masked.add(p);
  }

  isMasked(puuid: string): boolean {
    return this.masked.has(puuid);
  }

  /** Requests names and waits (bounded) until they arrive. */
  async waitFor(puuids: string[], timeoutMs = 2500): Promise<void> {
    this.request(puuids);
    const end = Date.now() + timeoutMs;
    while (Date.now() < end && puuids.some((p) => !this.names.has(p) && !this.masked.has(p) && Date.now() - (this.failed.get(p) ?? 0) > 30_000)) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  entries(): [string, { name: string; tag: string }][] {
    return [...this.names.entries()].filter(([p]) => !this.masked.has(p));
  }

  request(puuids: string[]): void {
    for (const p of puuids) {
      if (this.names.has(p) || this.masked.has(p)) continue;
      if (Date.now() - (this.failed.get(p) ?? 0) < 30_000) continue;
      this.queue.add(p);
    }
    if (this.queue.size && !this.timer) this.timer = setTimeout(() => void this.flush(), 120);
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const batch = [...this.queue];
    this.queue.clear();
    if (!batch.length) return;
    try {
      const res = await this.api.names(batch);
      const list: any[] = Array.isArray(res.json) ? res.json : [];
      for (const n of list) {
        if (n && typeof n.Subject === 'string' && typeof n.GameName === 'string' && n.GameName) {
          this.names.set(n.Subject, { name: n.GameName, tag: String(n.TagLine ?? '') });
        }
      }
      this.onChange();
    } catch (e) {
      for (const p of batch) this.failed.set(p, Date.now());
      log.warn('name-service failed', e);
    }
  }
}
