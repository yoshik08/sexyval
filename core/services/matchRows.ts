import { summarizeMatch, type RawMatchSummary, type TrimmedDetails } from '../../shared/last5';
import type { CompUpdate } from '../../shared/mmr';
import { files, log, readJson, writeJson } from '../io';

const ID = /^[0-9a-f-]{36}$/i;
/** Raised when a row gains a field or its maths changes: older files are then read as empty and filled again. */
const VERSION = 1;
/** Newest rows kept per player, and players kept in memory. */
const MAX_ROWS = 1500;
const MAX_PLAYERS = 16;

/** What competitive updates say about one ranked match. */
export interface RrLine {
  delta: number;
  tier: number;
  tierBefore?: number;
  rrBefore?: number;
  rrAfter?: number;
  bonus?: number;
}

/** One player's line in one match, and how they looked in it (card, title, level), before art and names are resolved. */
export interface SavedRow extends RawMatchSummary {
  /** RR change and the tier after it, once Riot's competitive updates said so. */
  rr?: RrLine;
  who?: { card?: string; title?: string; level?: number; name?: string; tag?: string };
}

/** A ranked match whose details aren't here yet: map, time and RR. */
export interface RankedLine {
  matchId: string;
  startTime: number;
  mapId?: string;
  rr: RrLine;
}

export function rankedLine(u: CompUpdate): RankedLine {
  return { matchId: u.matchId, startTime: u.startTime, mapId: u.mapId, rr: { delta: u.rrEarned, tier: u.tierAfter, tierBefore: u.tierBefore, rrBefore: u.rrBefore, rrAfter: u.rrAfter, bonus: u.perfBonus } };
}

/** Nothing to write: the same RR, and nothing new beside it. */
const knowsRr = (old: RrLine | undefined, rr: RrLine) => !!old && old.delta === rr.delta && old.tier === rr.tier && (old.rrAfter != null || rr.rrAfter == null);

interface Lines {
  rows: Map<string, SavedRow>;
  ranked: Map<string, RankedLine>;
}
const newest = <T extends { matchId: string; startTime: number }>(m: Map<string, T>) => (m.size <= MAX_ROWS ? m : new Map([...m.values()].sort((a, b) => b.startTime - a.startTime).slice(0, MAX_ROWS).map((r) => [r.matchId, r])));
const byId = <T extends { matchId: string; startTime: number }>(v: unknown) =>
  new Map((Array.isArray(v) ? (v as T[]) : []).filter((r) => r && typeof r.matchId === 'string' && Number.isFinite(r.startTime)).map((r) => [r.matchId, r]));

export function savedRow(d: TrimmedDetails, puuid: string): SavedRow | null {
  const s = summarizeMatch(d, puuid);
  if (!s) return null;
  const p = d.players.find((x) => x.subject === puuid);
  return { ...s, who: { card: p?.cardId, title: p?.titleId, level: p?.level, name: p?.gameName || undefined, tag: p?.tagLine || undefined } };
}

/**
 * views/Matches/rows/<puuid>.json: the match lines Career lists. A match's details are 50-100 KB with every round in
 * them; a line is about 300 bytes. Listing a page from here needs neither the details file nor Riot. A finished match
 * never changes, so a line stays right for good. `ranked` holds matches known only from competitive updates; it is its
 * own list, so a pending line can't replace a complete one and files from before it still read. Counted and cleared
 * with the "Matches" part of the offline cache.
 */
export class MatchRowStore {
  private players = new Map<string, Lines>();
  private reading = new Map<string, Promise<Lines>>();
  private dirty = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<unknown> = Promise.resolve();
  private epoch = 0;

  constructor(private readonly dir: string, private readonly delayMs = 2000) {}

  private file(puuid: string) {
    return files.join(this.dir, `${puuid.toLowerCase()}.json`);
  }

  async get(puuid: string): Promise<ReadonlyMap<string, SavedRow>> {
    return (await this.lines(puuid)).rows;
  }

  /** Ranked matches still without details. */
  async ranked(puuid: string): Promise<ReadonlyMap<string, RankedLine>> {
    return (await this.lines(puuid)).ranked;
  }

  private async lines(puuid: string): Promise<Lines> {
    if (!ID.test(puuid)) return { rows: new Map(), ranked: new Map() };
    const hit = this.players.get(puuid);
    if (hit) {
      this.players.delete(puuid);
      this.players.set(puuid, hit);
      return hit;
    }
    const running = this.reading.get(puuid);
    if (running) return running;
    const epoch = this.epoch;
    const read = readJson<{ version?: number; rows?: unknown; ranked?: unknown }>(this.file(puuid), {})
      .then((raw) => {
        const ok = epoch === this.epoch && raw?.version === VERSION;
        const lines: Lines = { rows: byId<SavedRow>(ok && raw.rows), ranked: byId<RankedLine>(ok && raw.ranked) };
        for (const [id, r] of lines.ranked) if (!r.rr || lines.rows.has(id)) lines.ranked.delete(id);
        this.players.set(puuid, lines);
        for (const [p] of this.players) {
          if (this.players.size <= MAX_PLAYERS) break;
          if (p !== puuid && !this.dirty.has(p)) this.players.delete(p);
        }
        return lines;
      })
      .finally(() => {
        if (this.reading.get(puuid) === read) this.reading.delete(puuid);
      });
    this.reading.set(puuid, read);
    return read;
  }

  async put(puuid: string, row: SavedRow): Promise<void> {
    if (!ID.test(puuid)) return;
    const { rows, ranked } = await this.lines(puuid);
    const old = rows.get(row.matchId);
    const rr = row.rr ?? old?.rr ?? ranked.get(row.matchId)?.rr;
    // A copy from before rounds were kept has no score of its own: never replaces a fuller line.
    if (old && (old.trs != null || row.trs == null) && (!rr || knowsRr(old.rr, rr))) return;
    rows.set(row.matchId, { ...(old && old.trs != null && row.trs == null ? old : row), rr });
    ranked.delete(row.matchId);
    this.changed(puuid);
  }

  /** What competitive updates said: RR for the lines already here, a pending line for the rest. */
  async putRanked(puuid: string, list: RankedLine[]): Promise<void> {
    if (!ID.test(puuid) || !list.length) return;
    const { rows, ranked } = await this.lines(puuid);
    let changed = false;
    for (const l of list) {
      const full = rows.get(l.matchId);
      if (knowsRr((full ?? ranked.get(l.matchId))?.rr, l.rr)) continue;
      if (full) rows.set(l.matchId, { ...full, rr: l.rr });
      else if (l.startTime > 0) ranked.set(l.matchId, l);
      else continue;
      changed = true;
    }
    if (changed) this.changed(puuid);
  }

  private changed(puuid: string): void {
    this.dirty.add(puuid);
    this.timer ??= setTimeout(() => void this.flush(), this.delayMs);
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const jobs = [...this.dirty];
    this.dirty.clear();
    const epoch = this.epoch;
    const run = async () => {
      for (const p of jobs) {
        const lines = this.players.get(p);
        if (!lines || epoch !== this.epoch) continue;
        lines.rows = newest(lines.rows);
        lines.ranked = newest(lines.ranked);
        await writeJson(this.file(p), { version: VERSION, rows: [...lines.rows.values()], ranked: [...lines.ranked.values()] }).catch((e) => log.warn('match lines not saved', (e as Error).message));
      }
    };
    const job = this.writing.then(run);
    this.writing = job;
    return job;
  }

  /** The files are being cleared: nothing kept here may write them again. Resolves once a write under way is over. */
  async forget(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.epoch++;
    this.players.clear();
    this.reading.clear();
    this.dirty.clear();
    await this.writing;
  }
}
