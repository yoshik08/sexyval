import { log, readJson, writeJson } from '../io';

/**
 * Small per-player disk cache (last known rank, last-5 match ids) so a player seen before shows
 * instantly in Live while the fresh lookup runs. Newest `max` players kept; writes are debounced.
 * Holds no tokens or names: only puuid-keyed game data Riot already returned.
 */
export class PlayerDiskCache<T extends { at: number }> {
  private data = new Map<string, T>();
  private loaded: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly file: string | undefined,
    private readonly max = 1500,
  ) {}

  /** Reads the file once; later calls return the same promise. */
  load(): Promise<void> {
    if (!this.file) return Promise.resolve();
    this.loaded ??= readJson<Record<string, T>>(this.file, {})
      .then((obj) => {
        for (const [k, v] of Object.entries(obj ?? {})) if (v && typeof v.at === 'number' && !this.data.has(k)) this.data.set(k, v);
      })
      .catch((e) => log.warn('player cache read failed', e));
    return this.loaded;
  }

  get(puuid: string): T | undefined {
    return this.data.get(puuid);
  }

  set(puuid: string, v: T): void {
    this.data.delete(puuid);
    this.data.set(puuid, v);
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => void this.save(), 2000);
  }

  /** The file is being cleared: nothing kept here may write it again. Resolves once a write under way is over. */
  async forget(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.data.clear();
    await this.writing;
  }

  private async save(): Promise<void> {
    this.saveTimer = null;
    if (!this.file) return;
    const newest = [...this.data.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, this.max);
    this.writing = writeJson(this.file, Object.fromEntries(newest)).catch((e) => log.warn('player cache write failed', e));
    await this.writing;
  }
}
