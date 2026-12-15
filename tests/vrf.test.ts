import { describe, expect, it } from 'vitest';
import { alignVrf, parseVrf } from '../shared/vrf';

// Builds a tiny .vrf the way Valorant lays one out: file header, then typed chunks (0 = replay header,
// 1 = network data, 3 = event).
class W {
  parts: number[] = [];
  u32(v: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    this.parts.push(...b);
    return this;
  }
  i32(v: number) {
    return this.u32(v);
  }
  bytes(b: ArrayLike<number>) {
    this.parts.push(...Array.from(b));
    return this;
  }
  fstr(s: string) {
    this.i32(s.length + 1);
    for (const c of s) this.parts.push(c.charCodeAt(0));
    this.parts.push(0);
    return this;
  }
  fstr16(s: string) {
    this.i32(-(s.length + 1));
    for (const c of s) this.parts.push(c.charCodeAt(0), 0);
    this.parts.push(0, 0);
    return this;
  }
}

function event(group: string, t: number, meta: string, a?: number, b?: number) {
  const p = new W().i32(7);
  if (a != null) p.u32(a);
  if (b != null) p.u32(b);
  p.fstr(`EReplayEventGroup::${group}`).u32(0);
  const body = new W().fstr(`match_${group}_${t}`).fstr(group).fstr(meta).u32(t).u32(t).i32(p.parts.length).bytes(p.parts);
  return new W().u32(3).i32(body.parts.length).bytes(body.parts).parts;
}

function vrf(events: number[][], magic = 0x43f4efdd) {
  const w = new W().u32(magic).u32(7).i32(1).bytes(new Array(20).fill(1)).u32(1_530_142).u32(1).u32(2).fstr16('match-id   ').u32(0).bytes(new Array(8).fill(0)).u32(1).u32(0).i32(0);
  const header = new W().fstr('++Ares-Core+release-13.11').fstr('/Game/Maps/Jam/Jam');
  w.u32(0).i32(header.parts.length).bytes(header.parts);
  w.u32(1).i32(4).u32(0xdeadbeef); // a data chunk: skipped, never decoded
  for (const e of events) w.bytes(e);
  return new Uint8Array(w.parts);
}

// Two rounds: round 0 has a 45 s buy phase, round 1 a 30 s one. Ids 11/12 are players p1/p2.
const FILE = vrf([
  event('roundStarted', 100, '0'),
  event('characterUltimateUsed', 20_000, '', 11), // in the buy phase
  event('characterDeath', 100 + 45_000 + 5_000, '', 11, 12),
  event('characterDeath', 100 + 45_000 + 9_001, '', 12, 13),
  event('roundStarted', 80_000, '1'),
  event('characterUltimateUsed', 80_000 + 30_000 + 2_000, '', 12),
  event('characterDeath', 80_000 + 30_000 + 4_000, '', 11, 13),
  event('spikeExploded', 80_000 + 30_000 + 40_000, ''),
]);
const ROUNDS = [
  { n: 0, kills: [{ t: 5_000, killer: 'p1', victim: 'p2' }, { t: 9_000, killer: 'p2', victim: 'p3' }] },
  { n: 1, kills: [{ t: 4_000, killer: 'p1', victim: 'p3' }] },
];

describe('vrf', () => {
  it('reads the header, patch, map and events without touching the data chunks', () => {
    const f = parseVrf(FILE)!;
    expect(f.patch).toBe('release-13.11');
    expect(f.mapPath).toBe('/Game/Maps/Jam');
    expect(f.lengthMs).toBe(1_530_142);
    expect(f.events.map((e) => e.group)).toEqual(['roundStarted', 'characterUltimateUsed', 'characterDeath', 'characterDeath', 'roundStarted', 'characterUltimateUsed', 'characterDeath', 'spikeExploded']);
    expect(f.events[2]).toMatchObject({ a: 11, b: 12 });
  });

  it('rejects other files and truncated ones instead of throwing', () => {
    expect(parseVrf(vrf([], 0x12345678))).toBeNull();
    expect(parseVrf(new Uint8Array([1, 2, 3]))).toBeNull();
    const cut = parseVrf(FILE.subarray(0, FILE.length - 10));
    expect(cut === null || cut.events.length < 8).toBe(true);
  });

  it('lines deaths up with kills and puts every ult on the round clock with its player', () => {
    const tl = alignVrf(parseVrf(FILE)!, ROUNDS);
    expect(tl.aligned).toEqual([0, 1]);
    expect(tl.patch).toBe('release-13.11');
    expect(tl.ults).toEqual([
      { round: 0, t: 0, player: 'p1', buy: true },
      { round: 1, t: 2_000, player: 'p2' },
    ]);
    expect(tl.explosions).toEqual([{ round: 1, t: 40_000 }]);
  });

  it('skips a round whose deaths do not match the kills', () => {
    const tl = alignVrf(parseVrf(FILE)!, [ROUNDS[0], { n: 1, kills: [] }]);
    expect(tl.aligned).toEqual([0]);
    expect(tl.ults.every((u) => u.round === 0)).toBe(true);
    expect(tl.explosions).toEqual([]);
  });
});
