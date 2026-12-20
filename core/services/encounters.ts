import type { TrimmedDetails } from '../../shared/last5';
import type { Encounter } from '../../shared/features';
import { files, log, readJson, writeJson } from '../io';

interface Snapshot {
  owner: string;
  files: string[];
  entries: Encounter[];
}

const REBUILD_MS = 5 * 60 * 1000;

/**
 * "Played with you before": every cached match (the on-disk match-details cache, all queues) that has you
 * in it, indexed by the other players. Pure local data: no Riot calls. Rebuilt at most every 5 minutes.
 */
export class EncounterService {
  private index = new Map<string, Encounter>();
  private builtFor: string | null = null;
  private builtAt = 0;
  private building: Promise<void> | null = null;

  constructor(
    private readonly dir: string,
    private readonly me: () => string | null,
  ) {}

  private async build(me: string): Promise<void> {
    const idx = new Map<string, Encounter>();
    let names: string[];
    try {
      names = (await files.list(this.dir)).filter((f) => f.endsWith('.v2.json'));
    } catch {
      names = [];
    }
    // Completed match files are immutable. Reuse the aggregate only for the
    // same account and rebuild from scratch if any source file disappeared.
    const path = files.join(this.dir, '..', 'encounters-v1.json');
    const saved = await readJson<Snapshot | null>(path, null);
    const present = new Set(names);
    const indexed = new Set<string>();
    if (saved?.owner === me && Array.isArray(saved.files) && saved.files.every(f => present.has(f))
      && Array.isArray(saved.entries) && saved.entries.every(e => e && typeof e.puuid === 'string')) {
      for (const e of saved.entries) idx.set(e.puuid, e);
      for (const f of saved.files) indexed.add(f);
    }
    const reused = indexed.size;
    for (const f of names) {
      if (indexed.has(f)) continue;
      let d: TrimmedDetails;
      try {
        d = JSON.parse(await files.readText(files.join(this.dir, f)));
      } catch {
        continue;
      }
      if (!Array.isArray(d?.players)) continue;
      indexed.add(f);
      const mine = d.players.find((p) => p.subject === me);
      if (!mine) continue;
      const myTeam = d.teams?.find((t) => t.teamId === mine.teamId);
      const won = myTeam?.won ?? false;
      const teamMode = mine.teamId === 'Blue' || mine.teamId === 'Red';
      for (const p of d.players) {
        if (p.subject === me) continue;
        const e = idx.get(p.subject) ?? { puuid: p.subject, with: 0, against: 0, winsWith: 0, winsAgainst: 0, lastAt: 0, lastMatchId: '' };
        const same = teamMode && p.teamId === mine.teamId;
        if (same) {
          e.with++;
          if (won) e.winsWith++;
        } else {
          e.against++;
          if (won) e.winsAgainst++;
        }
        if (d.startTime > e.lastAt) {
          e.lastAt = d.startTime;
          e.lastMatchId = d.matchId;
          e.lastAgent = p.characterId;
          e.lastMap = d.mapId;
        }
        idx.set(p.subject, e);
      }
    }
    if (this.me() !== me) return;
    if (indexed.size !== reused) {
      const snapshot: Snapshot = { owner: me, files: [...indexed], entries: [...idx.values()] };
      await writeJson(path, snapshot).catch(e => log.warn('encounter index save failed', e));
    }
    this.index = idx;
    this.builtFor = me;
    this.builtAt = Date.now();
    log.info(`encounters: ${idx.size} players from ${names.length} cached matches`);
  }

  private async ready(): Promise<string | null> {
    const me = this.me();
    if (!me) return null;
    if (this.builtFor !== me || Date.now() - this.builtAt > REBUILD_MS) {
      this.building ??= this.build(me).finally(() => (this.building = null));
      await this.building;
      if (this.me() !== me) return null;
      if (this.builtFor !== me) return this.ready();
    }
    return this.builtFor === me && this.me() === me ? me : null;
  }

  async get(puuids: string[]): Promise<Record<string, Encounter>> {
    if (!(await this.ready())) return {};
    const out: Record<string, Encounter> = {};
    for (const p of puuids) {
      const e = this.index.get(p);
      if (e) out[p] = e;
    }
    return out;
  }

  /** Players you've shared the most recent matches with (min. 2 games), newest first. */
  async recent(limit = 40): Promise<Encounter[]> {
    if (!(await this.ready())) return [];
    return [...this.index.values()]
      .filter((e) => e.with + e.against >= 2)
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, limit);
  }
}
