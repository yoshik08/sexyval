// When SexyVal hands the Worker a fresh Riot cookie set: on open, on every re-auth, at least daily while
// running, quietly retried on transient errors, and never in the way of the UI.
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.SEXYVAL_QUIET = '1';
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0' } }));

type Res = { status: number; json: any } | Error;
const calls: string[] = [];
let answer: (url: string) => Res | Promise<Res> = () => ({ status: 200, json: { ok: true } });
vi.mock('../main/riot/http', () => ({
  httpRequest: async (url: string) => {
    calls.push(new URL(url).pathname);
    const a = await answer(url);
    if (a instanceof Error) throw a;
    return { status: a.status, json: a.json, text: '', headers: new Headers(), url };
  },
}));

const { ValWebSync, OPEN_DELAY_MS, DAILY_CHECK_MS, KEY_RETRY_MS, keyFailure } = await import('../main/services/valWebSync');

const A = { id: 'a1', puuid: 'puuid-a', region: 'ap', label: 'A#1' };
const keyOk = { status: 200, json: { ok: true, kept: 'desktop', keyValidUntil: '2026-12-30', server: { at: 1, outcome: 'ok' } } };
const keys = () => calls.filter((c) => c === '/api/key').length;

async function make(o: { lastKeyAt?: number; status?: string } = {}) {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'valup-')), 'val-web.json');
  await fs.writeFile(file, JSON.stringify({ linked: true, puuid: A.puuid, region: 'ap', label: 'A#1', uploadSecret: 'sec', lastKeyAt: o.lastKeyAt }));
  const svc = new ValWebSync({
    file,
    setEnabled: () => undefined,
    isEnabled: () => true,
    activeSignIn: () => A,
    signInByPuuid: (p) => (p === A.puuid ? { ...A, status: o.status ?? 'ok' } : null),
    ssoCookies: async () => [{ name: 'ssid', value: 'cookie', domain: 'auth.riotgames.com', path: '/', secure: true, httpOnly: true }],
    currentShop: () => null,
    onChange: () => undefined,
  });
  await svc.load();
  return svc;
}
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  answer = () => keyOk;
});
afterEach(() => vi.useRealTimers());

describe('key upload', () => {
  it('on app open: once, shortly after start (after the start-up re-auth)', async () => {
    const svc = await make({ lastKeyAt: Date.now() - 60_000 });
    svc.start();
    await tick(OPEN_DELAY_MS - 1000);
    expect(keys()).toBe(0);
    await tick(2000);
    expect(keys()).toBe(1);
    svc.stop();
  });

  it('on app open: skipped when a re-auth already uploaded this run', async () => {
    const svc = await make();
    svc.start();
    svc.onReauth(A.puuid);
    await tick(OPEN_DELAY_MS + 1000);
    expect(keys()).toBe(1);
    svc.stop();
  });

  it('on every re-auth, even minutes apart; account-switch events are throttled', async () => {
    const svc = await make();
    svc.onReauth(A.puuid);
    await tick(10);
    await tick(60_000);
    svc.onReauth(A.puuid);
    await tick(10);
    expect(keys()).toBe(2);
    svc.onAccountActive(A.puuid);
    await tick(10);
    expect(keys()).toBe(2);
    svc.onReauth('someone-else');
    await tick(10);
    expect(keys()).toBe(2);
  });

  it('at least daily while running (tray included): uploads once the last good one is 20 h old', async () => {
    const svc = await make({ lastKeyAt: Date.now() - 2 * 3600_000 });
    svc.start();
    await tick(OPEN_DELAY_MS + 1000);
    calls.length = 0;
    for (let h = 0; h < 19; h++) await tick(DAILY_CHECK_MS);
    expect(keys()).toBe(0);
    await tick(DAILY_CHECK_MS * 2);
    expect(keys()).toBe(1);
    svc.stop();
  });

  it('transient failures stay quiet and retry with backoff until one works', async () => {
    const svc = await make();
    let fails = 3;
    answer = () => (fails-- > 0 ? new Error('ECONNRESET') : keyOk);
    svc.onReauth(A.puuid);
    await tick(10);
    expect(svc.status().lastError).toBeNull();
    expect(keys()).toBe(1);
    await tick(KEY_RETRY_MS[0]);
    expect(keys()).toBe(2);
    await tick(KEY_RETRY_MS[1] - 1000);
    expect(keys()).toBe(2); // backing off
    await tick(1000);
    expect(keys()).toBe(3);
    await tick(KEY_RETRY_MS[2]);
    expect(keys()).toBe(4);
    expect(svc.status()).toMatchObject({ lastError: null, keyValidUntil: '2026-12-30' });
    // Done: no more retries.
    await tick(KEY_RETRY_MS[4] * 3);
    expect(keys()).toBe(4);
  });

  it('a 5xx or 429 is transient too', async () => {
    expect(keyFailure({ status: 503, json: null })).toEqual({ transient: true });
    expect(keyFailure({ status: 429, json: null })).toEqual({ transient: true });
    expect(keyFailure(null)).toEqual({ transient: true });
  });

  it('only after a day of failing does Settings say so, softly', async () => {
    const svc = await make();
    answer = () => ({ status: 502, json: null });
    svc.onReauth(A.puuid);
    await tick(10);
    for (let h = 0; h < 23; h++) await tick(3600_000);
    expect(svc.status().lastError).toBeNull();
    await tick(4 * 3600_000);
    expect(svc.status().lastError).toMatch(/since .*Still trying/);
    svc.stop();
  });

  it('a 401 is something only the user can fix: it says so and stops retrying', async () => {
    const svc = await make();
    answer = () => ({ status: 401, json: { error: 'unauthorized' } });
    svc.onReauth(A.puuid);
    await tick(10);
    expect(svc.status().lastError).toMatch(/off and on again/);
    await tick(KEY_RETRY_MS[0] * 5);
    expect(keys()).toBe(1);
  });

  it('the server’s fresher copy being kept is not an error; its refresh status is shown', async () => {
    const svc = await make();
    answer = () => ({ status: 200, json: { ok: true, kept: 'server', keyValidUntil: '2026-12-31', server: { at: 123, outcome: 'ok', detail: 'v3 POST' } } });
    svc.onReauth(A.puuid);
    await tick(10);
    expect(svc.status()).toMatchObject({ lastError: null, keyValidUntil: '2026-12-31', serverRefresh: { at: 123, outcome: 'ok' } });
  });

  it('a re-auth during an upload is not dropped: it uploads again right after', async () => {
    vi.useRealTimers(); // the second upload waits for a real file write
    const svc = await make();
    let release!: () => void;
    answer = () => new Promise<Res>((r) => (release = () => r(keyOk)));
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    svc.onReauth(A.puuid);
    await wait(20);
    svc.onReauth(A.puuid); // newer cookies arrive while the first upload is in flight
    await wait(20);
    expect(keys()).toBe(1);
    answer = () => keyOk;
    release();
    await vi.waitFor(() => expect(keys()).toBe(2), { timeout: 2000 });
  });

  it('never blocks the caller, even while the Worker hangs', async () => {
    const svc = await make();
    answer = () => new Promise<Res>(() => undefined);
    const t0 = performance.now();
    svc.onReauth(A.puuid);
    svc.onAccountActive(A.puuid);
    expect(performance.now() - t0).toBeLessThan(50);
    await tick(10); // let the (hanging) request start inside this test
    expect(keys()).toBe(1);
  });

  it('an account Riot signed out (three login forms, hours apart) isn’t uploaded', async () => {
    const svc = await make({ status: 'expired' });
    svc.onReauth(A.puuid);
    await tick(10);
    expect(keys()).toBe(0);
    expect(svc.status().lastError).toMatch(/Sign in again/);
  });
});
