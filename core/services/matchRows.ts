import { summarizeMatch, type RawMatchSummary, type TrimmedDetails } from '../../shared/last5';
import { files, log, readJson, writeJson } from '../io';

const ID = /^[0-9a-f-]{36}$/i;
/** Raised when a row gains a field or its maths changes: older files are then read as empty and filled again. */
const VERSION = 1;
/** Newest rows kept per player, and players kept in memory. */
const MAX_ROWS = 1500;
const MAX_PLAYERS = 16;

/** One player's line in one match, and how they looked in it (card, title, level), before art and names are resolved. */
export interface SavedRow extends RawMatchSummary {
  /** RR change and the tier after it, once Riot's competitive updates said so. */
  rr?: { delta: number; tier: number };
  who?: { card?: string; title?: string; level?: number; name?: string; tag?: string };
}

export function savedRow(d: TrimmedDetails, puuid: string): SavedRow | null {
  const s = summarizeMatch(d, puuid);
  if (!s) return null;
  const p = d.players.find((x) => x.subject === puuid);
  return { ...s, who: { card: p?.cardId, title: p?.titleId, level: p?.level, name: p?.gameName || undefined, tag: p?.tagLine || undefined } };
}

/**
 * views/Matches/rows/<puuid>.json: the match lines Career lists. A match's details are 50-100 KB with every round in
 * them; a line is about 300 bytes. Listing a page from here needs neither the details file nor Riot. A finished match
 * never changes, so a line stays right for good. Counted and cleared with the "Matches" part of the offline cache.
 */
export class MatchRowStore {
  private players = new Map<string, Map<string, SavedRow>>();
  private reading = new Map<string, Promise<Map<string, SavedRow>>>();
  private dirty = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private epoch = 0;

  constructor(private readonly dir: string, private readonly delayMs = 2000) {}

  private file(puuid: string) {
    return files.join(this.dir, `${puuid.toLowerCase()}.json`);
  }

  async get(puuid: string): Promise<ReadonlyMap<string, SavedRow>> {
    if (!ID.test(puuid)) return new Map();
    const hit = this.players.get(puuid);
    if (hit) {
      this.players.delete(puuid);
      this.players.set(puuid, hit);
      return hit;
    }
    const running = this.reading.get(puuid);
    if (running) return running;
    const epoch = this.epoch;
    const read = readJson<{ version?: number; rows?: SavedRow[] }>(this.file(puuid), {})
      .then((raw) => {
        const rows = epoch === this.epoch && raw?.version === VERSION && Array.isArray(raw.rows) ? raw.rows : [];
        const map = new Map(rows.filter((r) => r && typeof r.matchId === 'string' && Number.isFinite(r.startTime)).map((r) => [r.matchId, r]));
        this.players.set(puuid, map);
        for (const [p] of this.players) {
          if (this.players.size <= MAX_PLAYERS) break;
          if (p !== puuid && !this.dirty.has(p)) this.players.delete(p);
        }
        return map;
      })
      .finally(() => this.reading.delete(puuid));
    this.reading.set(puuid, read);
    return read;
  }

  async put(puuid: string, row: SavedRow): Promise<void> {
    if (!ID.test(puuid)) return;
    const rows = (await this.get(puuid)) as Map<string, SavedRow>;
    const old = rows.get(row.matchId);
    // A copy from before rounds were kept has no score of its own: never replaces a fuller line.
    if (old && (old.trs != null || row.trs == null) && (!row.rr || old.rr?.delta === row.rr.delta)) return;
    rows.set(row.matchId, { ...row, rr: row.rr ?? old?.rr });
    this.dirty.add(puuid);
    this.timer ??= setTimeout(() => void this.flush(), this.delayMs);
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const jobs = [...this.dirty];
    this.dirty.clear();
    for (const p of jobs) {
      const rows = this.players.get(p);
      if (!rows) continue;
      let list = [...rows.values()];
      if (list.length > MAX_ROWS) {
        list = list.sort((a, b) => b.startTime - a.startTime).slice(0, MAX_ROWS);
        this.players.set(p, new Map(list.map((r) => [r.matchId, r])));
      }
      await writeJson(this.file(p), { version: VERSION, rows: list }).catch((e) => log.warn('match lines not saved', (e as Error).message));
    }
  }

  /** The files are being cleared: nothing kept here may write them again. */
  forget(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.epoch++;
    this.players.clear();
    this.dirty.clear();
  }
}
