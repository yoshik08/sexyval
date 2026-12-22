// core/savedApp.ts: the one wrapper around both apps' RPCs. Freshness windows, account switches, writes, offline.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataFiles } from '../core/platform';
import { SavedApp } from '../core/savedApp';
import { ViewCache } from '../core/services/viewCache';
import { mergeFirstPage } from '../shared/savedViews';
import { memoryPlatform } from './platform/memory';

const ME = '11111111-2222-3333-4444-555555555555';
const ALT = '22222222-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';
const min = 60_000;
const profile = (puuid: string, ids = ['m1'], over = {}) => ({ status: 'ready', puuid, name: 'Name', tag: puuid.slice(0, 2), rank: { tier: 9 }, matches: ids.map((matchId, i) => ({ matchId, startTime: 100 - i })), rrHistory: [], matchesLoading: false, ...over });

function setup() {
  const m = memoryPlatform();
  const files = { ...m.json, removeDir: async (p: string) => { for (const k of m.files.keys()) if (k.startsWith(p + '/')) m.files.delete(k); } } as DataFiles;
  const events: [string, unknown][] = [];
  const session = { puuid: ME as string | undefined, generation: 1, isCurrent: (g: number) => g === session.generation };
  const calls: string[] = [];
  let answer: (method: string, args: unknown[]) => unknown = (_m, a) => profile(a[0] as string);
  const handler = (name: string) => async (...a: unknown[]) => { calls.push(`${name} ${a[0] ?? ''}`.trim()); return answer(name, a); };
  const app = {
    session,
    rpc: Object.fromEntries(['profile:get', 'profile:more', 'mmr:chip', 'loadout:get', 'loadout:apply', 'progress:get', 'party:action', 'wishlist:toggle'].map((n) => [n, handler(n)])),
    channels: {},
    owned: { account: ME, state: { status: 'idle' } },
    shop: { view: { status: 'idle', daily: [] }, saved: () => null, clearSaved: () => undefined, wish: { ids: () => ['w'] }, toggleWish: async (id: string, who: string) => [id, who] },
  };
  let online = true;
  const open = () => {
    const s = new SavedApp(new ViewCache(files), { prefix: 'riot', emit: (e, v) => events.push([e, v]), online: () => online, localWishlist: true, storage: async () => ({ groups: {}, limitMb: 512, synced: 0 }), missing: (x) => `no ${x}` });
    s.attach(app as never);
    s.select(ME);
    return s;
  };
  return { s: open(), open, app, session, calls, events, disk: m.files, offline: (v = true) => { online = !v; }, answers: (f: typeof answer) => { answer = f; } };
}

beforeEach(() => vi.useFakeTimers({ now: Date.UTC(2026, 11, 1) }));
afterEach(() => vi.useRealTimers());

describe('freshness', () => {
  it('your own profile: one minute; another player: fifteen, to the millisecond', async () => {
    const { s, calls } = setup();
    for (const [who, window] of [[ME, min], [OTHER, 15 * min]] as const) {
      calls.length = 0;
      await s.rpc('profile:get', who, 'competitive');
      vi.advanceTimersByTime(window - 1);
      expect(await s.rpc('profile:get', who, 'competitive')).toHaveProperty('savedAt');
      expect(calls).toHaveLength(1);
      vi.advanceTimersByTime(1);
      await s.rpc('profile:get', who, 'competitive');
      expect(calls).toHaveLength(2);
    }
  });
  it('holds across a restart, and the queue is part of the key', async () => {
    const { s, open, calls } = setup();
    await s.rpc('profile:get', OTHER, 'competitive');
    vi.advanceTimersByTime(14 * min);
    const next = open();
    await next.rpc('profile:get', OTHER, 'competitive');
    expect(calls).toHaveLength(1);
    expect(await next.rpc('cache:peek', 'profile:get', OTHER, 'swiftplay')).toBeNull();
  });
  it('a Riot ID and its PUUID are one saved view and one request', async () => {
    const { s, calls, answers } = setup();
    answers(() => profile(OTHER));
    await s.rpc('profile:get', 'Name#99', '');
    await s.rpc('profile:get', OTHER, '');
    await s.rpc('profile:get', ' name#99 ', '');
    expect(calls).toHaveLength(2); // the ID was unknown the first time; after that both read one view
  });
  it('a finished match makes your views stale at once', async () => {
    const { s, calls, events } = setup();
    await s.rpc('profile:get', ME, '');
    const state = (phase: string) => ({ phase, conn: { puuid: ME } }) as never;
    s.onState(state('ingame'));
    s.onState(state('idle'));
    expect(events.at(-1)).toEqual(['cache:expired', ME]);
    vi.advanceTimersByTime(1);
    await s.rpc('profile:get', ME, '');
    expect(calls).toHaveLength(2);
  });
});

describe('failures', () => {
  it('a failed refresh keeps the saved profile and says so; the next one tries again', async () => {
    const { s, answers } = setup();
    await s.rpc('profile:get', ME, '');
    vi.advanceTimersByTime(2 * min);
    answers(() => { throw new Error('429'); });
    expect(await s.rpc('profile:get', ME, '')).toMatchObject({ refreshFailed: true, matches: [{ matchId: 'm1' }] });
    answers((_m, a) => profile(a[0] as string, ['m2', 'm1']));
    expect((await s.rpc('profile:get', ME, '')).matches).toHaveLength(2);
  });
  it('offline: saved is shown, nothing saved is an error, and actions are refused', async () => {
    const { s, calls, offline } = setup();
    await s.rpc('profile:get', ME, '');
    offline();
    vi.advanceTimersByTime(60 * min);
    expect(await s.rpc('profile:get', ME, '')).toMatchObject({ refreshFailed: true });
    await expect(s.rpc('profile:get', OTHER, '')).rejects.toThrow(/Offline/);
    for (const m of ['party:action', 'loadout:apply']) await expect(s.rpc(m)).rejects.toThrow(/Reconnect/);
    expect(calls).toHaveLength(1);
  });
});

describe('accounts', () => {
  it('an answer that arrives after a switch is dropped, not shown or saved', async () => {
    const { s, session, answers, disk } = setup();
    let finish!: (v: unknown) => void;
    answers(() => new Promise((r) => { finish = r; }));
    const late = s.rpc('loadout:get').catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(0);
    session.generation++;
    session.puuid = ALT;
    s.select(ALT);
    finish({ guns: [{ weaponId: 'w', skinId: 's' }], sprays: [] });
    expect(await late).toMatch(/changed/i);
    expect([...disk.keys()].filter((k) => k.includes('loadout'))).toEqual([]);
  });
  it('one account never reads another’s saved views', async () => {
    const { s } = setup();
    await s.rpc('profile:get', OTHER, '');
    s.select(ALT);
    expect(await s.rpc('cache:peek', 'profile:get', OTHER, '')).toBeNull();
    s.select(ME);
    expect(await s.rpc('cache:peek', 'profile:get', OTHER, '')).toMatchObject({ puuid: OTHER });
  });
  it('the watchlist belongs to the account on screen and works offline', async () => {
    const { s, offline } = setup();
    offline();
    expect(await s.rpc('wishlist:toggle', 'skin')).toEqual(['skin', ME]);
  });
});

describe('mergeFirstPage', () => {
  const P = (ids: string[], next: number, over = {}) => ({ ...profile(ME, ids), historyCursor: { nextIndex: next, done: false }, ...over }) as never;
  const rows = (s: { profile: { matches: { matchId: string }[] } }) => s.profile.matches.map((m) => m.matchId);
  const old = { profile: { ...(profile(ME, []) as object), matches: ['c', 'd', 'e', 'f'].map((matchId, i) => ({ matchId, startTime: 50 - i })) }, cursor: { nextIndex: 40, done: false } } as never;
  it('keeps the pages loaded below when the new page reaches them', () => {
    const s = mergeFirstPage(old, P(['a', 'c'], 20));
    expect(rows(s)).toEqual(['a', 'c', 'd', 'e', 'f']);
    expect(s.cursor?.nextIndex).toBe(40);
  });
  it('starts over when there would be a gap', () => {
    const s = mergeFirstPage(old, P(['x', 'y'], 20));
    expect(rows(s)).toEqual(['x', 'y']);
    expect(s.cursor?.nextIndex).toBe(20);
  });
  it('a header or an empty answer keeps every row; another player replaces them', () => {
    expect(rows(mergeFirstPage(old, P([], 0)))).toHaveLength(4);
    expect(rows(mergeFirstPage(old, P(['a'], 0, { matchesLoading: true })))).toHaveLength(5);
    expect(rows(mergeFirstPage(old, { ...(P(['z'], 5) as object), puuid: OTHER } as never))).toEqual(['z']);
  });
});
