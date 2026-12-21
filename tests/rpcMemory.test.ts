// useRpc's in-memory answers (renderer/src/lib/rpcMemory.ts). Device QA 2026-12-21: More's Friends tile lost its
// "N online now" because live presence was never kept in memory; it must come back without ever presenting a saved
// (disk) copy of presence as current.
import { beforeEach, describe, expect, it } from 'vitest';
import { clearMemory, fromMemory, LIVE_MS, remember } from '../renderer/src/lib/rpcMemory';

const FRIENDS = 'hub:friends\u0000[]';
const PARTY = 'party:get\u0000[]';
const PROFILE = 'profile:get\u0000["me"]';

describe('rpcMemory', () => {
  beforeEach(() => clearMemory());

  it('keeps a live friends answer for one minute, then forgets it', () => {
    const live = { friends: [{ online: true }] };
    remember(FRIENDS, live, 1_000);
    expect(fromMemory(FRIENDS, 1_000 + LIVE_MS - 1)).toBe(live);
    expect(fromMemory(FRIENDS, 1_000 + LIVE_MS + 1)).toBeUndefined();
  });

  it('never keeps a saved copy of presence or party', () => {
    remember(FRIENDS, { friends: [{ online: true }], savedAt: 5 }, 1_000);
    remember(PARTY, { members: [], savedAt: 5 }, 1_000);
    expect(fromMemory(FRIENDS, 1_001)).toBeUndefined();
    expect(fromMemory(PARTY, 1_001)).toBeUndefined();
  });

  it('a saved copy replaces, not extends, an older live answer', () => {
    remember(FRIENDS, { friends: [] }, 1_000);
    remember(FRIENDS, { friends: [], savedAt: 5 }, 2_000);
    expect(fromMemory(FRIENDS, 2_001)).toBeUndefined();
  });

  it('other answers stay until cleared, at most 64', () => {
    remember(PROFILE, { rank: 1 }, 0);
    expect(fromMemory(PROFILE, 10 * LIVE_MS)).toEqual({ rank: 1 });
    for (let i = 0; i < 64; i++) remember(`x\u0000${i}`, i);
    expect(fromMemory(PROFILE)).toBeUndefined();
    expect(fromMemory('x\u00000')).toBe(0);
    clearMemory();
    expect(fromMemory('x\u00000')).toBeUndefined();
  });
});
