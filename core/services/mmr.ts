import type { MmrState } from '../../shared/types';
import { actLabel, currentAndPeak } from '../../shared/stats';
import { PRIORITY, type RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import type { CatalogService } from './catalog';
import { log } from '../io';
import { PlayerDiskCache } from './playerCache';

const TTL = 10 * 60 * 1000;
const ERROR_RETRY = 30_000;

interface Entry {
  status: MmrState['status'];
  at: number;
  currentTier: number;
  rr: number;
  peakTier: number;
  peakSeasonId?: string;
  error?: string;
}

type Saved = Pick<Entry, 'at' | 'currentTier' | 'rr' | 'peakTier' | 'peakSeasonId'>;

/**
 * Current + peak rank per player for Live rows, from `mmr/v1/players/{puuid}`, hidden-name players
 * included. Cached 10 minutes per PUUID in memory and kept on disk, so a player seen before shows their
 * last known rank at once while the fresh read runs. Reads go through the pd limiter at rank priority
 * and share in-flight requests with Profiles (RiotApi.mmr).
 */
export class MmrService {
  private entries = new Map<string, Entry>();
  private inflight = new Set<string>();
  private disk: PlayerDiskCache<Saved>;

  constructor(
    private readonly api: RiotApi,
    private readonly assets: AssetService,
    private readonly catalog: CatalogService,
    private readonly onChange: () => void,
    file?: string,
  ) {
    this.disk = new PlayerDiskCache<Saved>(file);
    // Players asked for before the file was read get their cached rank as soon as it is.
    void this.disk.load().then(() => {
      let seeded = false;
      for (const [p, e] of this.entries) if (e.status === 'loading' && this.seed(p)) seeded = true;
      if (seeded) this.onChange();
    });
  }

  /** Last known rank from disk, shown while the fresh read is in flight (stays stale for ensure()). */
  private seed(puuid: string): Entry | undefined {
    const s = this.disk.get(puuid);
    if (!s) return undefined;
    const e: Entry = { status: 'done', at: Math.min(s.at, Date.now() - TTL), currentTier: s.currentTier, rr: s.rr, peakTier: s.peakTier, peakSeasonId: s.peakSeasonId };
    this.entries.set(puuid, e);
    return e;
  }

  private currentActId(): string | undefined {
    const now = Date.now();
    return this.catalog.browse.seasons.find((s: any) => s.type === 'Act' && Date.parse(s.start) <= now && now < Date.parse(s.end))?.id;
  }

  /** `live`: a player in your game, ahead of any profile (not so when `false`). */
  ensure(puuid: string, force = false, live = true): void {
    if (!puuid || this.inflight.has(puuid)) return;
    const e = this.entries.get(puuid) ?? this.seed(puuid);
    if (!force && e && e.status === 'done' && Date.now() - e.at < TTL) return;
    if (e && e.status === 'error' && Date.now() - e.at < ERROR_RETRY) return;
    this.inflight.add(puuid);
    if (!e) this.entries.set(puuid, { status: 'loading', at: Date.now(), currentTier: 0, rr: 0, peakTier: 0 });
    void this.load(puuid, live ? PRIORITY.liveRank : PRIORITY.rank).finally(() => this.inflight.delete(puuid));
  }

  /** Current + peak for one player, waiting for the lookup (cached like ensure). */
  async fetch(puuid: string): Promise<MmrState | undefined> {
    const e = this.entries.get(puuid) ?? this.seed(puuid);
    if (!(e && e.status === 'done' && Date.now() - e.at < TTL)) {
      if (!this.inflight.has(puuid)) {
        this.inflight.add(puuid);
        if (!e) this.entries.set(puuid, { status: 'loading', at: Date.now(), currentTier: 0, rr: 0, peakTier: 0 });
        await this.load(puuid).finally(() => this.inflight.delete(puuid));
      } else {
        const end = Date.now() + 15_000;
        while (this.inflight.has(puuid) && Date.now() < end) await new Promise((r) => setTimeout(r, 150));
      }
    }
    return this.get(puuid);
  }

  /** "Clear cache" (Players): the file is rewritten from memory, so that goes too. */
  forgetSaved(): Promise<void> {
    return this.disk.forget();
  }

  private async load(puuid: string, priority: number = PRIORITY.rank): Promise<void> {
    try {
      const gen = this.api.session?.generation;
      const res = await this.api.mmr(puuid, priority);
      if (gen !== this.api.session?.generation) return;
      if (!res.json || !Object.keys(res.json).length) throw new Error('Empty rank response');
      const r = currentAndPeak(res.json, this.currentActId());
      const at = Date.now();
      this.entries.set(puuid, { status: 'done', at, ...r });
      this.disk.set(puuid, { at, currentTier: r.currentTier, rr: r.rr, peakTier: r.peakTier, peakSeasonId: r.peakSeasonId });
    } catch (err) {
      const prev = this.entries.get(puuid);
      // Keep a previous good answer on screen; only a first failure shows "—".
      if (prev?.status === 'done') prev.at = Date.now() - TTL + ERROR_RETRY;
      else this.entries.set(puuid, { status: 'error', at: Date.now(), currentTier: 0, rr: 0, peakTier: 0, error: (err as Error).message });
      log.warn(`mmr ${puuid.slice(0, 8)} failed`, err);
    }
    this.onChange();
  }

  get(puuid: string): MmrState | undefined {
    const e = this.entries.get(puuid);
    if (!e) return undefined;
    if (e.status !== 'done') return { status: e.status, error: e.error };
    return {
      status: 'done',
      current: { rank: e.currentTier ? this.assets.rank(e.currentTier) : undefined, rr: e.rr },
      peak: { rank: e.peakTier ? this.assets.rank(e.peakTier) : undefined, act: actLabel(this.catalog.browse.seasons, e.peakSeasonId) },
    };
  }
}
