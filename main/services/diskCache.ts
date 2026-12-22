// The desktop's disposable files (saved views, game art, skin videos): one index in memory, so usage, "least recently
// used" and the budgets never need a folder scan while you use the app. Android does the same with IndexedDB records
// and its native media cache (mobile/platform/android.ts, SvMedia.kt); the categories and the eviction order are
// shared (shared/cacheStorage.ts).
//
// What is not here is not cache: accounts, settings, watchlist, store history, match details and archives, presets,
// the Vault and your own lineups are never counted, evicted or cleared.
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { cacheGroup, evict } from '../../shared/cacheStorage';
import type { CacheStats } from '../../shared/savedViews';
import { writeFileAtomic } from '../paths';
import { log } from '../log';

export type CacheArea = 'videos' | 'images' | 'data';
interface Entry {
  bytes: number;
  used: number;
  /** When it was written: the newest saved view is "Last sync". */
  at: number;
}

/** Which budget a file (relative, "/" separated) counts against. Undefined: not cache. */
export function cacheArea(rel: string): CacheArea | undefined {
  if (/\.(tmp|part)$/.test(rel)) return undefined;
  if (rel.startsWith('videos/')) return rel.endsWith('.mp4') ? 'videos' : undefined;
  if (rel.startsWith('assets/img/')) return 'images';
  return cacheGroup(rel) ? 'data' : undefined;
}
export function cacheCategory(rel: string): string | undefined {
  const area = cacheArea(rel);
  return area === 'videos' ? 'Videos' : area === 'images' ? 'Images' : area ? cacheGroup(rel) : undefined;
}
/** The catalog and the saved stores keep the app usable offline and are small: counted and clearable, never evicted. */
const pinned = (rel: string) => ['Catalog', 'Store'].includes(cacheCategory(rel) ?? '');

/** Half for videos, a quarter each for images and data (Android 3.0's split). */
export function budgets(limitMb: number): Record<CacheArea, number> {
  const mb = 1024 * 1024;
  return { videos: (limitMb / 2) * mb, images: (limitMb / 4) * mb, data: (limitMb / 4) * mb };
}

const ROOTS = ['videos', 'assets', 'catalog', 'views', 'lineup-library', 'replays'];
const INDEX = 'cache-index.json';

export class DiskCache {
  private entries = new Map<string, Entry>();
  private totals: Record<CacheArea, number> = { videos: 0, images: 0, data: 0 };
  private saveTimer: NodeJS.Timeout | undefined;
  private evicting: Promise<void> | null = null;
  /** Files being written or served right now: Windows can't delete an open file, and a half-read clip must not vanish. */
  private busy = new Map<string, number>();
  private scanned: Promise<void> | null = null;

  constructor(private readonly root: string, private readonly limitMb: () => number, private readonly remove: (file: string) => Promise<void> = (f) => fs.rm(f, { force: true })) {}

  rel(file: string): string {
    const r = path.isAbsolute(file) ? path.relative(this.root, file) : file;
    return r.split(path.sep).join('/');
  }

  /** Last run's index. Wrong or missing entries are put right by the one scan() after startup. */
  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(this.root, INDEX), 'utf8')) as Record<string, unknown>;
      for (const [rel, v] of Object.entries(raw)) {
        const [bytes, used, at] = Array.isArray(v) ? (v as number[]) : [];
        if (cacheArea(rel) && !this.entries.has(rel) && [bytes, used, at].every((n) => Number.isFinite(n) && n >= 0)) this.put(rel, { bytes, used, at });
      }
    } catch {
      // first run, or a damaged index
    }
  }

  private put(rel: string, e: Entry | null): void {
    const area = cacheArea(rel);
    if (!area) return;
    const old = this.entries.get(rel);
    if (old) this.totals[area] -= old.bytes;
    if (e) {
      this.entries.set(rel, e);
      this.totals[area] += e.bytes;
    } else this.entries.delete(rel);
    this.saveSoon();
  }

  /** A cache file was written: counted, and its budget checked. */
  wrote(file: string, bytes: number): void {
    const rel = this.rel(file);
    if (!cacheArea(rel)) return;
    const now = Date.now();
    this.put(rel, { bytes, used: now, at: now });
    void this.trim(cacheArea(rel)!);
  }

  /** A JSON file a service wrote itself (catalog, saved stores…): its size is read, not the folder's. */
  async noteFile(file: string): Promise<void> {
    if (!cacheArea(this.rel(file))) return;
    const st = await fs.stat(file).catch(() => null);
    if (st) this.wrote(file, st.size);
  }

  touch(file: string): void {
    const e = this.entries.get(this.rel(file));
    if (!e) return;
    const now = Date.now();
    // Saved with the next write; an hour's precision is plenty for "least recently used".
    if (now - e.used > 60 * 60_000) this.saveSoon();
    e.used = now;
  }

  /** The size it was written with; undefined for a file the index doesn't know yet. */
  size(file: string): number | undefined {
    return this.entries.get(this.rel(file))?.bytes;
  }

  gone(file: string): void {
    this.put(this.rel(file), null);
  }

  hold(file: string): () => void {
    const rel = this.rel(file);
    this.busy.set(rel, (this.busy.get(rel) ?? 0) + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const n = (this.busy.get(rel) ?? 1) - 1;
      if (n) this.busy.set(rel, n);
      else this.busy.delete(rel);
    };
  }

  /** One pass over the cache folders, a moment after startup: unknown files, files that are gone, leftovers of an interrupted save. */
  scan(): Promise<void> {
    this.scanned ??= (async () => {
      const started = Date.now();
      const seen = new Set<string>();
      const visit = async (rel: string): Promise<void> => {
        const full = path.join(this.root, rel);
        let names;
        try {
          names = await fs.readdir(full, { withFileTypes: true });
        } catch {
          return;
        }
        for (const n of names) {
          const child = `${rel}/${n.name}`;
          if (n.isDirectory()) await visit(child);
          else await this.look(child, seen, started);
        }
      };
      for (const r of ROOTS) await visit(r);
      // Files only: the folders "assets" and "catalog" matched too, and "Clear all" then said two files were in use.
      for (const n of await fs.readdir(this.root, { withFileTypes: true }).catch(() => [])) if (n.isFile() && cacheArea(n.name)) await this.look(n.name, seen, started);
      for (const [rel, e] of this.entries) if (!seen.has(rel) && e.at < started) this.put(rel, null);
      for (const area of ['videos', 'images', 'data'] as const) await this.trim(area);
    })();
    return this.scanned;
  }

  private async look(rel: string, seen: Set<string>, started: number): Promise<void> {
    seen.add(rel);
    const file = path.join(this.root, rel);
    if (/\.(tmp|part)$/.test(rel)) {
      const st = await fs.stat(file).catch(() => null);
      // Written before this run began: nobody will finish it.
      if (st && st.mtimeMs < started - 60_000 && !this.busy.has(rel)) await this.remove(file).catch(() => undefined);
      return;
    }
    if (!cacheArea(rel) || this.entries.has(rel)) return;
    const st = await fs.stat(file).catch(() => null);
    if (st) this.put(rel, { bytes: st.size, used: st.mtimeMs, at: st.mtimeMs });
  }

  /** Brings a budget back under its limit, least recently used first. A file that can't be deleted stays counted and is tried next time. */
  trim(area: CacheArea): Promise<void> {
    const limit = () => budgets(this.limitMb())[area];
    if (this.totals[area] <= limit()) return this.evicting ?? Promise.resolve();
    const run = async () => {
      const list = [...this.entries].filter(([rel]) => cacheArea(rel) === area && !this.busy.has(rel) && !pinned(rel)).map(([rel, e]) => ({ path: rel, bytes: e.bytes, used: e.used, group: '' }));
      const kept = this.totals[area] - list.reduce((n, e) => n + e.bytes, 0);
      await this.drop(evict(list, Math.max(0, limit() - kept)));
    };
    const job = (this.evicting ?? Promise.resolve()).then(run).catch((e) => log.warn('cache cleanup failed', e));
    this.evicting = job;
    void job.finally(() => {
      if (this.evicting === job) this.evicting = null;
    });
    return job;
  }

  private async drop(rels: string[]): Promise<{ files: number; bytes: number }> {
    const kept = { files: 0, bytes: 0 };
    for (const rel of rels) {
      try {
        await this.remove(path.join(this.root, rel));
        this.put(rel, null);
      } catch (e) {
        log.warn(`cache file kept, it couldn't be deleted: ${path.basename(rel)}`, (e as NodeJS.ErrnoException).code ?? e);
        kept.files++;
        kept.bytes += this.entries.get(rel)?.bytes ?? 0;
      }
    }
    return kept;
  }

  async info(clear?: string): Promise<CacheStats> {
    await this.scan();
    let kept: CacheStats['kept'];
    if (clear) {
      const all = [...this.entries.keys()].filter((rel) => clear === 'all' || cacheCategory(rel) === clear);
      const open = all.filter((rel) => this.busy.has(rel));
      kept = await this.drop(all.filter((rel) => !this.busy.has(rel)));
      // Being played right now: said so, instead of counting as cleared.
      for (const rel of open) {
        const e = this.entries.get(rel);
        if (!e) continue;
        kept.files++;
        kept.bytes += e.bytes;
      }
    } else for (const area of ['videos', 'images', 'data'] as const) await this.trim(area);
    const groups: Record<string, number> = {};
    let synced = 0;
    for (const [rel, e] of this.entries) {
      const g = cacheCategory(rel)!;
      groups[g] = (groups[g] ?? 0) + e.bytes;
      if (rel.startsWith('views/')) synced = Math.max(synced, e.at);
    }
    return { groups, limitMb: this.limitMb(), synced, ...(kept ? { kept } : {}) };
  }

  /** Files of one area (Settings' "3 videos"). */
  count(area: CacheArea): { files: number; bytes: number } {
    let files = 0;
    for (const rel of this.entries.keys()) if (cacheArea(rel) === area) files++;
    return { files, bytes: this.totals[area] };
  }

  /** Files removed by someone else (an invalidated view's folder). */
  forgetFolder(dir: string): void {
    const rel = this.rel(dir) + '/';
    for (const k of [...this.entries.keys()]) if (k.startsWith(rel)) this.put(k, null);
  }

  private saveSoon(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => void this.flush(), 20_000);
    this.saveTimer.unref?.();
  }

  async flush(): Promise<void> {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const out: Record<string, number[]> = {};
    for (const [rel, e] of this.entries) out[rel] = [e.bytes, Math.round(e.used), Math.round(e.at)];
    await writeFileAtomic(path.join(this.root, INDEX), JSON.stringify(out)).catch((e) => log.warn('cache index not saved', e));
  }
}
