import { recordHistory, type ArchivedMatch } from '../../shared/matchArchive';
import { files, log, readJson, writeJson } from '../io';

const ID = /^[0-9a-f-]{36}$/i;

/**
 * match-archive/<puuid>.json: every match id SexyVal has seen in a player's Riot history (shared/matchArchive.ts).
 * Not part of the offline cache: clearing the cache keeps it, like the warehouse and the saved match details.
 */
export class MatchArchiveStore {
  private lists = new Map<string, ArchivedMatch[]>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly dir: string) {}

  private file(puuid: string) {
    return files.join(this.dir, `${puuid.toLowerCase()}.json`);
  }

  async get(puuid: string): Promise<ArchivedMatch[]> {
    if (!ID.test(puuid)) return [];
    const hit = this.lists.get(puuid);
    if (hit) return hit;
    const raw = await readJson<{ matches?: ArchivedMatch[] }>(this.file(puuid), {});
    const list = Array.isArray(raw.matches) ? raw.matches.filter((m) => m && typeof m.id === 'string' && Number.isFinite(m.t)) : [];
    if (!this.lists.has(puuid)) this.lists.set(puuid, list);
    return this.lists.get(puuid)!;
  }

  /** Records one Riot history answer; written a moment later so a burst of pages is one write. */
  async record(puuid: string, history: unknown): Promise<void> {
    if (!ID.test(puuid)) return;
    const kept = await this.get(puuid);
    const next = recordHistory(kept, history);
    if (next === kept) return;
    this.lists.set(puuid, next);
    if (this.timers.has(puuid)) return;
    this.timers.set(puuid, setTimeout(() => void this.write(puuid), 1500));
  }

  private write(puuid: string): Promise<void> {
    clearTimeout(this.timers.get(puuid));
    this.timers.delete(puuid);
    return writeJson(this.file(puuid), { version: 1, matches: this.lists.get(puuid) ?? [] }).catch((e) => log.warn('match archive save failed', e));
  }

  /** At quit: what was recorded in the last moment. */
  async flush(): Promise<void> {
    await Promise.all([...this.timers.keys()].map((p) => this.write(p)));
  }
}
