// Android sign-in and re-auth (mobile/live/accounts.ts) against a fake RiotNative plugin and the in-memory platform:
// cancel, failed completion, restart, the val Worker's re-auth verdicts, and CLAUDE.md rules 4 and 6 (tokens never
// stored; an account is never removed on its own). No Electron, no device.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryPlatform, result } from './platform/memory';

const native = vi.hoisted(() => ({ signIn: vi.fn(), finishSignIn: vi.fn(async () => undefined), http: vi.fn(), forget: vi.fn(async () => undefined) }));
vi.mock('../mobile/plugins/riotNative', () => ({ RiotNative: native, nativeCode: (e: any) => (typeof e?.code === 'string' ? e.code : undefined) }));

const { RiotAccounts, riotTargets, COPY } = await import('../mobile/live/accounts');

const MOCK = 'http://10.0.2.2:5199';
const targets = riotTargets(MOCK);
const OK_REDIRECT = 'https://playvalorant.com/opt_in#access_token=AT1&id_token=IT1&expires_in=3600';

function platform(puuid = 'puuid-1') {
  return memoryPlatform({
    [targets.auth.entitlements]: (o) => result(200, { entitlements_token: `ENT-for-${String(o?.headers?.Authorization).slice(7)}` }),
    [targets.auth.userinfo]: () => result(200, { sub: puuid, acct: { game_name: 'Vibe', tag_line: '0001' } }),
    [targets.auth.geo]: () => result(200, { affinities: { live: 'eu' } }),
  });
}
const reply = (status: number, location?: string) => ({ status, url: targets.auth.authorize, headers: location ? { location } : {}, body: '', sentCookies: 2 });

beforeEach(() => {
  native.signIn.mockReset();
  native.finishSignIn.mockClear();
  native.http.mockReset();
  native.forget.mockClear();
});

describe('RiotAccounts.add', () => {
  it('signs in through Riot’s page and keeps tokens out of storage', async () => {
    const p = platform();
    const changes = vi.fn();
    const a = new RiotAccounts(p, targets, changes);
    await a.load();
    native.signIn.mockResolvedValue({ redirect: OK_REDIRECT, cookies: 3 });
    const info = await a.add();
    expect(native.signIn).toHaveBeenCalledWith(expect.objectContaining({ url: `${MOCK}/__auth/authorize`, cookieUrl: `${MOCK}/` }));
    expect(info).toMatchObject({ name: 'Vibe', tag: '0001', puuid: 'puuid-1', region: 'eu', status: 'ok', active: true });
    expect((await a.tokensFor(info!.id))?.entitlement).toBe('ENT-for-AT1');
    expect(changes).toHaveBeenCalled();
    const stored = [...p.files.values()].join('\n');
    expect(stored).toContain('puuid-1');
    expect(stored).not.toMatch(/AT1|IT1|ENT-for/);
  });

  it('closing Riot’s page is not an error and keeps nothing', async () => {
    const a = new RiotAccounts(platform(), targets, () => undefined);
    await a.load();
    native.signIn.mockRejectedValue(Object.assign(new Error('closed'), { code: 'cancelled' }));
    expect(await a.add()).toBeNull();
    expect(a.list()).toEqual([]);
  });

  it('a failed completion deletes the new sign-in and says why', async () => {
    const p = memoryPlatform({ [targets.auth.entitlements]: () => result(403, {}) });
    const a = new RiotAccounts(p, targets, () => undefined);
    await a.load();
    native.signIn.mockResolvedValue({ redirect: OK_REDIRECT, cookies: 3 });
    await expect(a.add()).rejects.toThrow('Entitlement request failed (HTTP 403)');
    expect(native.forget).toHaveBeenCalledTimes(1);
    expect(a.list()).toEqual([]);
  });

  it('the same Riot account signed in twice keeps only the newest sign-in', async () => {
    const a = new RiotAccounts(platform(), targets, () => undefined);
    await a.load();
    native.signIn.mockResolvedValue({ redirect: OK_REDIRECT, cookies: 3 });
    const first = await a.add();
    const second = await a.add();
    expect(a.list().map((x) => x.id)).toEqual([second!.id]);
    expect(native.forget).toHaveBeenCalledWith({ account: first!.id });
  });
});

describe('RiotAccounts re-auth after a restart', () => {
  async function restarted() {
    const p = platform();
    const first = new RiotAccounts(p, targets, () => undefined);
    await first.load();
    native.signIn.mockResolvedValue({ redirect: OK_REDIRECT, cookies: 3 });
    const info = await first.add();
    // A new process: same files, no tokens in memory.
    const a = new RiotAccounts(p, targets, () => undefined);
    await a.load();
    return { a, id: info!.id, p };
  }

  it('mints tokens with the saved cookies, once for concurrent callers', async () => {
    const { a, id } = await restarted();
    native.http.mockResolvedValue(reply(303, 'https://playvalorant.com/opt_in#access_token=AT2&id_token=IT2&expires_in=3600'));
    const [t1, t2] = await Promise.all([a.tokensFor(id), a.tokensFor(id)]);
    expect(native.http).toHaveBeenCalledTimes(1);
    expect(native.http).toHaveBeenCalledWith(expect.objectContaining({ url: `${MOCK}/__auth/authorize`, redirect: 'manual', cookiesFrom: id }));
    expect(native.http.mock.calls[0][0].headers.Accept).not.toContain('application/json');
    expect(t1).toEqual(t2);
    expect(t1?.entitlement).toBe('ENT-for-AT2');
    expect(a.list()[0].status).toBe('ok');
  });

  it('Riot’s login page counts like desktop: three times, hours apart, before “Sign in again” (rule 6)', async () => {
    const p = platform();
    const first = new RiotAccounts(p, targets, () => undefined);
    await first.load();
    native.signIn.mockResolvedValue({ redirect: OK_REDIRECT, cookies: 3 });
    const { id } = (await first.add())!;
    let wall = Date.parse('2026-12-17T10:00:00Z');
    let mono = 1000;
    const retries: number[] = [];
    const needed = vi.fn();
    const a = new RiotAccounts(p, targets, () => undefined, 'default', { clock: () => ({ wall, mono, boot: 'run-1' }), later: (_fn, ms) => void retries.push(ms), onSignInNeeded: needed });
    await a.load();
    native.http.mockResolvedValue(reply(303, 'https://authenticate.riotgames.com/login?client_id=x'));
    expect(await a.tokensFor(id)).toBeNull();
    expect(a.list()[0].status).toBe('offline');
    expect(a.problem).toBe(COPY.retrying);
    expect(retries).toEqual([2 * 60_000]);
    // Minutes later: doesn't count again.
    wall += 5 * 60_000;
    mono += 5 * 60_000;
    expect(await a.tokensFor(id)).toBeNull();
    expect(a.list()[0].status).toBe('offline');
    // Two more, each 2 h apart: the third counted answer asks for a new sign-in, once.
    for (let i = 0; i < 2; i++) {
      wall += 2 * 3600_000;
      mono += 2 * 3600_000;
      expect(await a.tokensFor(id)).toBeNull();
    }
    expect(a.list()[0].status).toBe('expired');
    expect(a.problem).toBe(COPY.session);
    expect(needed).toHaveBeenCalledTimes(1);
    expect(a.list()).toHaveLength(1);
    expect(native.forget).not.toHaveBeenCalled();
    // The count survives a restart (accounts.json), and a success ends it.
    const b = new RiotAccounts(p, targets, () => undefined, 'default', { clock: () => ({ wall, mono, boot: 'run-2' }), later: () => undefined });
    await b.load();
    expect(JSON.stringify([...p.files.values()])).toContain('strikes');
    native.http.mockResolvedValue(reply(303, 'https://playvalorant.com/opt_in#access_token=AT9&id_token=IT9&expires_in=3600'));
    expect((await b.tokensFor(id))?.entitlement).toBe('ENT-for-AT9');
    expect(JSON.stringify([...p.files.values()])).not.toContain('strikes');
  });

  it('network failures, 5xx and odd answers keep everything and retry next time', async () => {
    const { a, id } = await restarted();
    native.http.mockRejectedValueOnce(Object.assign(new Error('UnknownHostException'), { code: 'network' }));
    expect(await a.tokensFor(id)).toBeNull();
    expect(a.list()[0].status).toBe('offline');
    native.http.mockResolvedValueOnce(reply(503));
    expect(await a.tokensFor(id)).toBeNull();
    expect(a.problem).toBe(COPY.network);
    native.http.mockResolvedValueOnce(reply(406));
    expect(await a.tokensFor(id)).toBeNull();
    expect(a.problem).toBe(COPY.refused);
    native.http.mockResolvedValueOnce(reply(303, 'https://playvalorant.com/opt_in#access_token=AT3&id_token=IT3'));
    expect((await a.tokensFor(id))?.entitlement).toBe('ENT-for-AT3');
    expect(a.problem).toBeNull();
    expect(a.list()).toHaveLength(1);
    expect(native.forget).not.toHaveBeenCalled();
  });

  it('ignores a late renewal after signing in again under the same saved id', async () => {
    const { a, id } = await restarted();
    let finish!: (res: ReturnType<typeof reply>) => void;
    native.http.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const old = a.tokensFor(id);
    await a.signInAgain(id);
    expect(native.finishSignIn).toHaveBeenCalledWith({ account: id, commit: true });
    finish(reply(303, OK_REDIRECT.replace('AT1', 'OLD')));
    expect(await old).toBeNull();
    expect((await a.getTokens())?.accessToken).toBe('AT1');
  });

  it('rejects saved cookies belonging to a different player without removing the account', async () => {
    const { a, id, p } = await restarted();
    const request = p.http.request;
    p.http.request = async (url, opts) => url === targets.auth.userinfo ? result(200, { sub: 'other' }) : request(url, opts);
    native.http.mockResolvedValue(reply(303, OK_REDIRECT));
    expect(await a.tokensFor(id)).toBeNull();
    expect(a.active()?.puuid).toBe('puuid-1');
    expect(a.problem).toContain('Sign in again');
    expect(native.forget).not.toHaveBeenCalled();
  });

  it('does not replace either saved account when the wrong player signs in again', async () => {
    const { a, id, p } = await restarted();
    const request = p.http.request;
    p.http.request = async (url, opts) => url === targets.auth.userinfo ? result(200, { sub: 'other' }) : request(url, opts);
    const other = await a.add();
    await expect(a.signInAgain(id)).rejects.toThrow('different Riot account');
    expect(a.list().map((x) => x.puuid)).toEqual(['puuid-1', 'other']);
    expect(a.active()?.id).toBe(other!.id);
    expect(native.finishSignIn).toHaveBeenCalledWith(expect.objectContaining({ account: id, commit: false }));
    expect(native.forget).not.toHaveBeenCalled();
  });

  it('does not reopen a removed account from a stale settings button', async () => {
    const { a, id } = await restarted();
    await a.remove(id);
    native.signIn.mockClear();
    expect(await a.signInAgain(id)).toBe(false);
    expect(native.signIn).not.toHaveBeenCalled();
  });

  it('discards the pending replacement when Riot userinfo fails', async () => {
    const { a, id, p } = await restarted();
    const request = p.http.request;
    p.http.request = async (url, opts) => url === targets.auth.userinfo ? result(503, {}) : request(url, opts);
    await expect(a.signInAgain(id)).rejects.toThrow('userinfo failed');
    expect(native.finishSignIn).toHaveBeenCalledWith(expect.objectContaining({ account: id, commit: false }));
    expect(a.active()?.puuid).toBe('puuid-1');
  });

  it('keeps automatic polling from retrying a failed renewal immediately but allows manual retry', async () => {
    const { a, id } = await restarted();
    native.http.mockResolvedValueOnce(reply(503)).mockResolvedValue(reply(303, OK_REDIRECT));
    expect(await a.getTokens()).toBeNull();
    expect(await a.getTokens()).toBeNull();
    expect(native.http).toHaveBeenCalledTimes(1);
    expect(await a.retry(id)).toBe(true);
    expect((await a.getTokens())?.accessToken).toBe('AT1');
  });

  it('lets a manual retry recover during the login form backoff', async () => {
    const { id, p } = await restarted();
    const a = new RiotAccounts(p, targets, () => undefined, 'default', { later: () => undefined });
    await a.load();
    native.http.mockResolvedValueOnce(reply(303, 'https://authenticate.riotgames.com/login?client_id=x')).mockResolvedValue(reply(303, OK_REDIRECT));
    expect(await a.getTokens()).toBeNull();
    expect(await a.getTokens()).toBeNull();
    expect(native.http).toHaveBeenCalledTimes(1);
    expect(await a.retry(id)).toBe(true);
    expect((await a.getTokens())?.subject).toBe('puuid-1');
  });

  it('only Remove deletes an account and its sign-in', async () => {
    const { a, id } = await restarted();
    const gen = a.generation;
    await a.remove(id);
    expect(native.forget).toHaveBeenCalledWith({ account: id });
    expect(a.list()).toEqual([]);
    expect(a.generation).toBe(gen + 1);
  });
});
