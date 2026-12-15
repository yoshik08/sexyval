// Valorant's own replay files (.vrf). The bulk of a file is the game's network stream, and the player data in it
// (positions, aim) is scrambled by Riot's anti-cheat, so SexyVal never decodes that part. What it reads is
// the plain part: the file header and Riot's replay events (round starts, deaths, ults, spike events), each
// with its exact time. Lined up with match details, they give every ult and spike explosion to the
// millisecond: things match details don't record. Pure: no I/O, no Buffer.

export interface VrfEvent {
  /** Riot's event group: roundStarted, characterDeath, characterUltimateUsed, spikePlanted, spikeDefused, spikeExploded, switchTeams. */
  group: string;
  /** ms since the recording started. */
  t: number;
  meta: string;
  /** characterDeath: killer; characterUltimateUsed: the player. An in-file id, the same for a player all match. */
  a?: number;
  /** characterDeath: victim. */
  b?: number;
}

export interface VrfFile {
  /** Riot's in-file magic: 0x43F4EFDD on every replay seen (Unreal's stock value is 0x1CA2E27F). */
  magic: number;
  lengthMs: number;
  /** "release-13.11": replays only play in Valorant on the patch they were recorded on. */
  patch?: string;
  /** "/Game/Maps/Jam" */
  mapPath?: string;
  events: VrfEvent[];
}

const MAGICS = new Set([0x43f4efdd, 0x1ca2e27f]);

class Reader {
  o = 0;
  private readonly b: Uint8Array;
  private readonly dv: DataView;
  constructor(b: Uint8Array) {
    this.b = b;
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get left() {
    return this.b.length - this.o;
  }
  need(n: number) {
    if (n < 0 || n > this.left) throw new Error('vrf: truncated');
  }
  u32() {
    this.need(4);
    const v = this.dv.getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  i32() {
    this.need(4);
    const v = this.dv.getInt32(this.o, true);
    this.o += 4;
    return v;
  }
  skip(n: number) {
    this.need(n);
    this.o += n;
  }
  fstr(): string {
    const l = this.i32();
    if (l === 0) return '';
    if (l < 0) {
      const n = -l * 2;
      this.need(n);
      const s = new TextDecoder('utf-16le').decode(this.b.subarray(this.o, this.o + n - 2));
      this.o += n;
      return s;
    }
    this.need(l);
    const s = new TextDecoder('latin1').decode(this.b.subarray(this.o, this.o + l - 1));
    this.o += l;
    return s;
  }
}

/** Header + events of a .vrf, or null when the bytes aren't a replay this reader understands. */
export function parseVrf(bytes: Uint8Array): VrfFile | null {
  try {
    const r = new Reader(bytes);
    const magic = r.u32();
    if (!MAGICS.has(magic)) return null;
    const version = r.u32();
    if (version >= 7) r.skip(r.i32() * 20); // custom versions: guid + int each
    const lengthMs = r.u32();
    r.u32(); // network version
    r.u32(); // changelist
    r.fstr(); // friendly name (the match id, space-padded)
    r.u32(); // is live
    if (version >= 3) r.skip(8); // recorded timestamp
    if (version >= 2) r.u32(); // compressed
    if (version >= 6) {
      if (r.u32()) return null; // encrypted: never seen on Valorant replays; don't guess
      r.skip(r.i32());
    }
    const out: VrfFile = { magic, lengthMs, events: [] };
    while (r.left >= 8) {
      const type = r.u32();
      const size = r.i32();
      if (size < 0 || size > r.left) break;
      const start = r.o;
      if (type === 0) {
        // Replay header: the branch and map are plain strings in it.
        const text = new TextDecoder('latin1').decode(bytes.subarray(start, start + Math.min(size, 4096)));
        out.patch = /release-\d+(?:\.\d+)+/.exec(text)?.[0];
        out.mapPath = /\/Game\/Maps\/[A-Za-z0-9_]+/.exec(text)?.[0];
      } else if (type === 3) {
        r.fstr(); // event id
        const group = r.fstr();
        const meta = r.fstr();
        const t = r.u32();
        r.u32(); // end time (= start)
        const len = r.i32();
        const p = r.o;
        const ev: VrfEvent = { group, t, meta };
        // Payload: int32 kind, then the actor ids (if any), then the group name again and a float time.
        const dv = new DataView(bytes.buffer, bytes.byteOffset + p, Math.max(0, Math.min(len, start + size - p)));
        if (group === 'characterDeath' && dv.byteLength >= 12) {
          ev.a = dv.getUint32(4, true);
          ev.b = dv.getUint32(8, true);
        } else if (group === 'characterUltimateUsed' && dv.byteLength >= 8) {
          ev.a = dv.getUint32(4, true);
        }
        out.events.push(ev);
      }
      r.o = start + size;
    }
    out.events.sort((x, y) => x.t - y.t);
    return out;
  } catch {
    return null;
  }
}

export interface VrfTimeline {
  patch?: string;
  /** Rounds whose deaths lined up one-for-one with Riot's kills (only those get events). */
  aligned: number[];
  roundsInFile: number;
  /** t = ms since the round started, the same clock as match-details kills. */
  /** buy: used before the round clock started (the buy phase); t is then 0. */
  ults: { round: number; t: number; player?: string; buy?: boolean }[];
  explosions: { round: number; t: number }[];
}

/** Kills within a round may land a few ms apart in the two sources; more than this and the round isn't trusted. */
const SLACK = 250;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * Line the file's events up with match details. Per round, the k-th death in the file is the k-th kill in
 * match details (checked: same count, one constant offset = the buy phase). That gives the offset to
 * convert file time to round time, and the in-file id of every killer and victim, so ults get a player.
 */
export function alignVrf(file: VrfFile, rounds: { n: number; kills: { t: number; killer?: string; victim: string }[] }[]): VrfTimeline {
  const starts = file.events.filter((e) => e.group === 'roundStarted').map((e) => ({ n: Number(e.meta), t: e.t })).filter((s) => Number.isFinite(s.n));
  const windowOf = (n: number) => {
    const i = starts.findIndex((s) => s.n === n);
    if (i < 0) return undefined;
    return { start: starts[i].t, end: starts.slice(i + 1).find((s) => s.t > starts[i].t)?.t ?? Infinity };
  };
  const votes = new Map<number, Map<string, number>>();
  const vote = (id: number | undefined, puuid: string | undefined) => {
    if (!id || !puuid) return;
    const m = votes.get(id) ?? new Map<string, number>();
    m.set(puuid, (m.get(puuid) ?? 0) + 1);
    votes.set(id, m);
  };
  const offsets = new Map<number, { start: number; end: number; offset: number }>();
  for (const r of rounds) {
    const w = windowOf(r.n);
    if (!w) continue;
    const deaths = file.events.filter((e) => e.group === 'characterDeath' && e.t >= w.start && e.t < w.end);
    const kills = [...r.kills].sort((x, y) => x.t - y.t);
    if (!kills.length || deaths.length !== kills.length) continue;
    const diffs = deaths.map((d, i) => d.t - w.start - kills[i].t);
    const offset = median(diffs);
    if (diffs.some((d) => Math.abs(d - offset) > SLACK)) continue;
    offsets.set(r.n, { ...w, offset });
    deaths.forEach((d, i) => {
      vote(d.a, kills[i].killer);
      vote(d.b, kills[i].victim);
    });
  }
  const idToPlayer = new Map<number, string>();
  for (const [id, m] of votes) idToPlayer.set(id, [...m].sort((x, y) => y[1] - x[1])[0][0]);

  const placed = (group: string) =>
    file.events
      .filter((e) => e.group === group)
      .flatMap((e) => {
        for (const [n, w] of offsets) if (e.t >= w.start && e.t < w.end) return [{ round: n, t: e.t - w.start - w.offset, e }];
        return [];
      });
  return {
    patch: file.patch,
    aligned: [...offsets.keys()].sort((a, b) => a - b),
    roundsInFile: starts.length,
    ults: placed('characterUltimateUsed').map(({ round, t, e }) => ({ round, t: Math.max(0, t), player: e.a ? idToPlayer.get(e.a) : undefined, ...(t < 0 ? { buy: true } : {}) })),
    explosions: placed('spikeExploded').map(({ round, t }) => ({ round, t: Math.max(0, t) })),
  };
}
