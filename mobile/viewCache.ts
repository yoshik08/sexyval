import type { DataFiles } from '../core/platform';
import { eligible, mergeProfile, ruleFor, savedModel, ttlFor } from '../shared/savedViews';

interface Entry {
  version: number;
  at: number;
  data: any;
}

const unsafe = /"(?:access[_-]?token|refresh[_-]?token|id[_-]?token|entitlements?(?:[_-]?token)?|authorization|headers|cookie|password|secret|token|x-riot-entitlements-jwt)"\s*:|Bearer\s+\S+|(?:access_token|id_token)=/i;
const root = (owner: string, method: string) => 'views/' + ruleFor(method)!.group + '/' + encodeURIComponent(owner) + '/' + method + '/';

/** The worker owns the memory tier and the disk records. Only the renderer's parsed read models are eligible. */
export class ViewCache {
  private epoch = 0;
  private staleBefore = 0;

  expire() {
    this.staleBefore = Date.now();
    this.reset();
  }
  private owner = '';
  private memory = new Map<string, Entry>();
  private pending = new Map<string, Promise<any>>();
  private reading = new Map<string, Promise<Entry | null>>();

  constructor(private files: DataFiles, private touch: (path: string) => void = () => {}) {}

  select(owner: string) {
    if (this.owner === owner) return;
    this.owner = owner;
    this.reset();
  }

  reset() {
    this.epoch++;
    this.memory.clear();
    this.pending.clear();
    this.reading.clear();
  }

  private path(method: string, args: unknown[]) {
    const rule = ruleFor(method);
    if (!rule || !this.owner) return;
    const key = JSON.stringify(rule.force == null ? args : args.slice(0, rule.force));
    if (key.length > 2048 || unsafe.test(key)) return;
    return root(this.owner, method) + encodeURIComponent(key) + '.json';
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
    const hit = this.memory.get(key);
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
    await this.files.writeJson(key, entry).catch(() => undefined);
  }

  async invalidate(methods: string[]) {
    const owner = this.owner;
    this.reset();
    if (owner) await Promise.all(methods.map(m => this.files.removeDir(root(owner, m).slice(0, -1))));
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
      if (old && old.at > this.staleBefore && !force && !(rule.force != null && args[rule.force] === true) && Date.now() - old.at < ttlFor(method, args, this.owner)) return saved();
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
