import type { DataFiles } from '../platform';
import { eligible, mergeProfile, ruleFor, savedModel, ttlFor, viewGroups } from '../../shared/savedViews';

interface Entry {
  version: number;
  at: number;
  data: any;
}

const unsafe = /"(?:access[_-]?token|refresh[_-]?token|id[_-]?token|entitlements?(?:[_-]?token)?|authorization|headers|cookie|password|secret|token|x-riot-entitlements-jwt)"\s*:|Bearer\s+\S+|(?:access_token|id_token)=/i;

export interface ViewCacheOptions {
  /**
   * Folder and file name of an entry, from the method and its arguments. Default (Android's IndexedDB store): both
   * as they are, percent-encoded. Windows refuses ":" and names over 255 characters, so desktop passes its own.
   */
  name?: (method: string, key: string) => { dir: string; file: string };
  /** Several saves of one view within this long become one write (desktop). 0 writes at once (Android: the worker can be killed any time). */
  delayMs?: number;
  /** An unchanged answer is written again only when the copy on disk is at least this old. 0 always writes. */
  unchangedMs?: number;
  /** The account's region, for views that show a region's data (the leaderboard). */
  region?: () => string | undefined;
}

const plain = (method: string, key: string) => ({ dir: method, file: encodeURIComponent(key) + '.json' });

/**
 * Saved views (shared/savedViews.ts): memory, then disk, then the network. The backend owns both tiers (Android: the
 * worker; desktop: the main process). Only the renderer's parsed read models are eligible.
 */
export class ViewCache {
  private epoch = 0;
  private staleBefore = 0;

  expire() {
    this.staleBefore = Date.now();
    this.reset();
  }
  private owner = '';
  /** The signed-in player. The owner folder also names the server ("riot:<puuid>"), so it can't be compared with a query. */
  private me = '';
  private memory = new Map<string, Entry>();
  private pending = new Map<string, Promise<any>>();
  private reading = new Map<string, Promise<Entry | null>>();
  /** Writes waiting for `delayMs`, newest entry per file. Not tied to the account: the path names its owner. */
  private queued = new Map<string, Entry>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** File writes under way, so a clear can wait for them instead of having them land after it. */
  private writing = new Set<Promise<void>>();
  /** What the file holds, so an unchanged answer isn't written again. */
  private onDisk = new Map<string, { json: string; at: number }>();

  constructor(private files: DataFiles, private touch: (path: string) => void = () => {}, private options: ViewCacheOptions = {}) {}

  select(owner: string, me = owner) {
    if (this.owner === owner) return;
    this.owner = owner;
    this.me = me;
    this.reset();
  }

  reset() {
    this.epoch++;
    this.memory.clear();
    this.pending.clear();
    this.reading.clear();
  }

  /** The files are about to be cleared from outside: a queued write, or one under way, would bring them back. */
  async cleared(): Promise<void> {
    this.queued.clear();
    this.onDisk.clear();
    this.reset();
    await Promise.all(this.writing);
  }

  private folder(method: string, owner = this.owner) {
    return 'views/' + ruleFor(method)!.group + '/' + encodeURIComponent(owner) + '/' + (this.options.name ?? plain)(method, '').dir + '/';
  }

  private path(method: string, args: unknown[]) {
    const rule = ruleFor(method);
    if (!rule || !this.owner) return;
    // A changed model (Estimated MMR) must not show an answer the old one computed.
    const region = rule.regional ? this.options.region?.() : undefined;
    const key = JSON.stringify(rule.force == null ? args : args.slice(0, rule.force)) + (rule.model ? `#${rule.model}` : '') + (region ? `@${region}` : '');
    if (key.length > 2048 || unsafe.test(key)) return;
    return this.folder(method) + (this.options.name ?? plain)(method, key).file;
  }

  private remember(key: string, e: Entry) {
    this.memory.delete(key);
    this.memory.set(key, e);
    if (this.memory.size > 48) this.memory.delete(this.memory.keys().next().value!);
  }

  async peek(method: string, args: unknown[]) {
    const key = this.path(method, args);
    if (!key) return null;
    this.touch(key);
    const hit = this.memory.get(key) ?? this.queued.get(key);
    if (hit) {
      this.remember(key, hit);
      return hit;
    }
    const active = this.reading.get(key);
    if (active) return active;
    const epoch = this.epoch;
    const read = this.files.readJson<Entry | null>(key, null).then(e => {
      if (epoch !== this.epoch || !e || e.version !== 1 || !Number.isFinite(e.at) || e.at <= 0 ||
          e.at > Date.now() + 60_000 || !eligible(method, e.data) || unsafe.test(JSON.stringify(e.data))) return null;
      this.remember(key, e);
      return e;
    }).catch(() => null).finally(() => {
      if (epoch === this.epoch) this.reading.delete(key);
    });
    this.reading.set(key, read);
    return read;
  }

  async save(method: string, args: unknown[], value: any) {
    const key = this.path(method, args);
    if (!key || !eligible(method, value)) return;
    const data = savedModel(method, value);
    const json = JSON.stringify(data);
    if (json.length > 1_500_000 || unsafe.test(json)) return;
    const entry = { version: 1, at: Date.now(), data };
    this.remember(key, entry);
    const same = this.onDisk.get(key);
    if (this.options.unchangedMs && same?.json === json && entry.at - same.at < this.options.unchangedMs) return;
    if (this.options.unchangedMs) {
      this.onDisk.delete(key);
      this.onDisk.set(key, { json, at: entry.at });
      if (this.onDisk.size > 48) this.onDisk.delete(this.onDisk.keys().next().value!);
    }
    if (!this.options.delayMs) return this.write(key, entry);
    this.queued.set(key, entry);
    this.timer ??= setTimeout(() => void this.flush(), this.options.delayMs);
  }

  /** A full or locked disk never costs the answer: it stays in memory and the next save tries again. */
  private write(key: string, entry: Entry): Promise<void> {
    const job = this.files.writeJson(key, entry).catch(() => void this.onDisk.delete(key)).finally(() => this.writing.delete(job));
    this.writing.add(job);
    return job;
  }

  /** Writes what is queued (after `delayMs`, and at quit). */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    // One at a time from the queue itself, so a clear in between also drops the ones not written yet.
    for (let next; (next = this.queued.entries().next().value); ) {
      this.queued.delete(next[0]);
      await this.write(next[0], next[1]);
    }
  }

  async invalidate(methods: string[]) {
    const owner = this.owner;
    this.reset();
    if (!owner) return;
    await Promise.all(methods.map(m => {
      const dir = this.folder(m, owner);
      for (const map of [this.queued, this.onDisk]) for (const key of map.keys()) if (key.startsWith(dir)) map.delete(key);
      return Promise.all(this.writing).then(() => this.files.removeDir(dir.slice(0, -1)));
    }));
  }

  /** A removed account takes its saved views with it. */
  async forget(owner: string) {
    if (owner === this.owner) this.reset();
    const mark = `/${encodeURIComponent(owner)}/`;
    for (const map of [this.queued, this.onDisk]) for (const key of map.keys()) if (key.includes(mark)) map.delete(key);
    await Promise.all(this.writing);
    await Promise.all(viewGroups.map(g => this.files.removeDir(`views/${g}/${encodeURIComponent(owner)}`).catch(() => undefined)));
  }

  async read(method: string, args: unknown[], fetch: () => Promise<any>, current: () => boolean, force = false) {
    const key = this.path(method, args);
    if (!key) return fetch();
    const other = this.pending.get(key);
    if (other) return other;
    const epoch = this.epoch;
    const check = () => {
      if (this.epoch !== epoch || !current()) throw new Error('Account or cache changed.');
    };
    const run = async () => {
      const old = await this.peek(method, args);
      check();
      const rule = ruleFor(method)!;
      const saved = () => ({ ...old!.data, savedAt: old!.at });
      if (old && old.at > this.staleBefore && !force && !(rule.force != null && args[rule.force] === true) && Date.now() - old.at < ttlFor(method, args, this.me)) return saved();
      let value;
      try {
        value = await fetch();
      } catch (e) {
        check();
        if (old) return { ...saved(), refreshFailed: true };
        throw e;
      }
      check();
      if (method === 'profile:get' && old && value?.status === 'ready') {
        if (!value.rank && old.data.rank) value = { ...value, matchesLoading: true };
        value = mergeProfile(old.data, value);
        if (value.matchesLoading) return { ...value, savedAt: old.at };
      }
      if (old && (!eligible(method, value) ||
        (method === 'lifetime:get' && value.loaded < old.data.loaded) ||
        (method === 'loadout:get' && value.guns.length < old.data.guns.length) ||
        (method === 'progress:get' && ((old.data.dailyTicket && !value.dailyTicket) || (old.data.accountLevel && !value.accountLevel))) ||
        (method === 'replays:list' && value.items.some((i: any) => !i.startTime)))) {
        return { ...saved(), refreshFailed: true };
      }
      await this.save(method, args, value);
      check();
      return value;
    };
    const job = run().finally(() => {
      if (epoch === this.epoch) this.pending.delete(key);
    });
    this.pending.set(key, job);
    return job;
  }
}
