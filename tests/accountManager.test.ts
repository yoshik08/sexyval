// Every path a saved Riot sign-in can take, through the real AccountManager: the hidden re-auth window is
// replaced by scripted outcomes, Riot's HTTP calls and Electron's cookie jar by fakes, and the clock is ours.
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

process.env.SEXYVAL_QUIET = '1';

vi.mock('electron', () => {
  const jars = new Map<string, any[]>();
  const jar = (p: string) => ({
    get: async () => jars.get(p) ?? [],
    set: async (d: any) => {
      const list = jars.get(p) ?? [];
      const c = { name: d.name, value: d.value, domain: d.domain ?? 'auth.riotgames.com', path: d.path, hostOnly: !d.domain, secure: d.secure, httpOnly: d.httpOnly, session: false, expirationDate: d.expirationDate };
      const i = list.findIndex((x) => x.name === d.name);
      if (i >= 0) list[i] = c;
      else list.push(c);
      jars.set(p, list);
    },
    flushStore: async () => undefined,
  });
  return {
    BrowserWindow: class {},
    session: { fromPartition: (p: string) => ({ cookies: jar(p), clearStorageData: async () => void jars.delete(p) }) },
    app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0' },
    __jars: jars,
  };
});

type Answer = { status: number; json: any } | Error;
let riot: (url: string) => Answer;
const riotOk = (url: string): Answer =>
  url.includes('entitlements') ? { status: 200, json: { entitlements_token: 'ent' } } : url.includes('userinfo') ? { status: 200, json: { sub: 'puuid-1', acct: { game_name: 'Yoshi', tag_line: '767' } } } : { status: 200, json: { affinities: { live: 'ap' } } };
vi.mock('../main/riot/http', () => ({
  httpRequest: async (url: string) => {
    const a = riot(url);
    if (a instanceof Error) throw a;
    return { status: a.status, json: a.json, text: '', headers: new Headers(), url };
  },
}));

const electron = (await import('electron')) as any;
const { AccountManager, REAL_AUTH_URLS } = await import('../main/auth/accounts');
type Attempt = import('../main/auth/accounts').ReauthAttempt;

const H = 3600_000;
const T0 = Date.UTC(2026, 10, 30, 12, 0);
const OK: Attempt = { redirect: { accessToken: 'at', idToken: 'id', expiresIn: 3600 }, lastUrl: 'https://playvalorant.com/opt_in', loadFailed: false, finishedLoads: 1 };
const LOGIN: Attempt = { redirect: null, lastUrl: 'https://authenticate.riotgames.com/login', loadFailed: false, finishedLoads: 1, page: 'login-form' };
const NO_ANSWER: Attempt = { redirect: null, lastUrl: 'https://auth.riotgames.com/authorize', loadFailed: true, finishedLoads: 0 };
const CAPTCHA: Attempt = { redirect: null, lastUrl: 'https://authenticate.riotgames.com/', loadFailed: false, finishedLoads: 1, page: 'challenge' };
const STILL_LOADING: Attempt = { redirect: null, lastUrl: 'https://authenticate.riotgames.com/', loadFailed: false, finishedLoads: 1, page: 'other' };

const made: { stop(): void }[] = [];
afterEach(() => {
  for (const m of made.splice(0)) m.stop();
});

async function make(o: { dir?: string; boot?: string; wallH?: number; ssid?: boolean } = {}) {
  riot = riotOk;
  const dir = o.dir ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'sv-signin-')));
  const file = path.join(dir, 'accounts.json');
  if (!o.dir) {
    await fs.writeFile(file, JSON.stringify({ accounts: [{ id: 'a1', puuid: 'puuid-1', name: 'Yoshi', tag: '767', region: 'ap', addedAt: 1 }], activeId: 'a1' }));
    electron.__jars.set('persist:riot-a1', o.ssid === false ? [] : [{ name: 'ssid', value: 'S', domain: 'auth.riotgames.com', path: '/', hostOnly: true, secure: true, httpOnly: true, session: false, expirationDate: T0 / 1000 + 30 * 86400 }]);
  }
  const clock = { wall: T0 + (o.wallH ?? 0) * H, mono: 0, boot: o.boot ?? 'run1' };
  const answers: Attempt[] = [];
  const expired: string[] = [];
  const signedIn: string[] = [];
  const m = new AccountManager(file, REAL_AUTH_URLS, () => undefined, (l) => expired.push(l), {
    clock: () => ({ ...clock }),
    attempt: async () => answers.shift() ?? OK,
    startupCheckMs: 0,
    onSignedIn: (a) => signedIn.push(a.puuid),
  });
  made.push(m);
  await m.load();
  const advance = (h: number, monoH = h) => {
    clock.wall += h * H;
    clock.mono += monoH * H;
  };
  const tryWith = (a: Attempt) => {
    answers.push(a);
    return m.silentReauth('a1');
  };
  const saved = async () => JSON.parse(await fs.readFile(file, 'utf8'));
  return { m, dir, file, advance, tryWith, expired, signedIn, saved, acct: () => m.list()[0] };
}
/** accounts.json is written in the background: wait until it holds what we expect (slow CI disks). */
const savedStrikes = (t: { saved: () => Promise<any> }, n: number) => vi.waitFor(async () => expect((await t.saved()).accounts[0].loginStreak?.strikes).toBe(n), { timeout: 5000 });

describe('a saved sign-in is never signed out on its own', () => {
  it('no answer from Riot: kept, "offline", retried with backoff', async () => {
    const t = await make();
    expect(await t.tryWith(NO_ANSWER)).toBe(false);
    expect(t.acct()).toMatchObject({ status: 'offline', suggestSignIn: false });
    expect(t.acct().retryAt).toBeGreaterThan(Date.now());
    expect(t.expired).toEqual([]);
  });

  it('Riot 5xx after the redirect: kept, retried, never a sign-out', async () => {
    const t = await make();
    riot = (url) => (url.includes('entitlements') ? { status: 503, json: null } : riotOk(url));
    expect(await t.tryWith(OK)).toBe(false);
    expect(t.acct()).toMatchObject({ status: 'error', suggestSignIn: false });
    expect(t.acct().error).toMatch(/HTTP 503/);
    expect(t.acct().retryAt).toBeGreaterThan(Date.now());
    // Riot recovers: back to signed in.
    riot = riotOk;
    expect(await t.tryWith(OK)).toBe(true);
    expect(t.acct().status).toBe('ok');
  });

  it('a network error inside the token calls is the network', async () => {
    const t = await make();
    riot = () => new Error('ECONNRESET');
    expect(await t.tryWith(OK)).toBe(false);
    expect(t.acct().status).toBe('offline');
  });

  it('a captcha / bot check: kept, retried, no strike', async () => {
    const t = await make();
    expect(await t.tryWith(CAPTCHA)).toBe(false);
    expect(t.acct()).toMatchObject({ status: 'error', suggestSignIn: false });
    expect((await t.saved()).accounts[0].loginStreak).toBeUndefined();
  });

  it('Riot’s page still loading when time ran out: the network, no strike', async () => {
    const t = await make();
    await t.tryWith(STILL_LOADING);
    expect(t.acct()).toMatchObject({ status: 'offline', suggestSignIn: false });
  });

  it('the sign-in form again and again within minutes stays one strike: "Sign in again" is offered, not forced', async () => {
    const t = await make();
    for (let i = 0; i < 6; i++) {
      await t.tryWith(LOGIN);
      t.advance(0.1);
    }
    expect(t.acct()).toMatchObject({ status: 'recovering', suggestSignIn: true });
    expect(t.expired).toEqual([]);
    expect(t.m.list()).toHaveLength(1); // nothing removed
  });

  it('three sign-in forms hours apart: "Sign in again", announced once; a network blip doesn’t undo it', async () => {
    const t = await make();
    await t.tryWith(LOGIN);
    t.advance(2);
    await t.tryWith(LOGIN);
    expect(t.acct().status).toBe('recovering');
    t.advance(2);
    await t.tryWith(LOGIN);
    expect(t.acct().status).toBe('expired');
    expect(t.expired).toEqual(['Yoshi#767']);
    t.advance(6);
    await t.tryWith(LOGIN);
    await t.tryWith(NO_ANSWER);
    expect(t.acct().status).toBe('expired');
    expect(t.expired).toHaveLength(1);
    expect(await t.m.getTokens()).toBeNull();
  });

  it('a success in between starts the count over', async () => {
    const t = await make();
    await t.tryWith(LOGIN);
    t.advance(2);
    await t.tryWith(LOGIN);
    t.advance(1);
    expect(await t.tryWith(OK)).toBe(true);
    expect(t.acct()).toMatchObject({ status: 'ok', suggestSignIn: false });
    expect(t.signedIn).toEqual(['puuid-1']);
    t.advance(1);
    await t.tryWith(LOGIN);
    t.advance(2);
    await t.tryWith(LOGIN);
    expect(t.acct().status).toBe('recovering'); // two strikes since the success, not four
  });

  it('a wall clock that jumps forward can’t fake the hours', async () => {
    const t = await make();
    await t.tryWith(LOGIN);
    t.advance(3, 0.02);
    await t.tryWith(LOGIN);
    t.advance(3, 0.02);
    await t.tryWith(LOGIN);
    expect(t.acct().status).toBe('recovering');
    expect(t.expired).toEqual([]);
  });

  it('a restart or an update continues the count from disk, and never resets a real sign-out', async () => {
    const a = await make();
    await a.tryWith(LOGIN);
    a.advance(2);
    await a.tryWith(LOGIN);
    await savedStrikes(a, 2);
    a.m.stop();
    // The new process: another boot id, monotonic clock back at 0, the wall clock 2 h on.
    const b = await make({ dir: a.dir, boot: 'run2', wallH: 4 });
    expect(b.acct()).toMatchObject({ status: 'pending', suggestSignIn: true });
    await b.tryWith(LOGIN);
    expect(b.acct().status).toBe('expired');
    await savedStrikes(b, 3);
    b.m.stop();
    const c = await make({ dir: a.dir, boot: 'run3', wallH: 5 });
    expect(c.acct().status).toBe('expired'); // still needs the new sign-in after another restart
  });

  it('a restart with no Riot cookie on disk doesn’t sign out: Riot decides at the next re-auth', async () => {
    const t = await make({ ssid: false });
    expect(t.acct().status).toBe('pending');
    expect(t.expired).toEqual([]);
    await t.tryWith(LOGIN);
    expect(t.acct()).toMatchObject({ status: 'recovering', suggestSignIn: true });
  });

  it('a login form can’t take the saved cookies with it', async () => {
    const t = await make();
    const m = t.m as any;
    const orig = m.opts.attempt;
    // Riot's login page clears the partition's sign-in cookies while it loads.
    m.opts.attempt = async () => {
      electron.__jars.set('persist:riot-a1', []);
      return LOGIN;
    };
    await t.m.silentReauth('a1');
    m.opts.attempt = orig;
    // They were snapshotted before the try and put back, so the next try still has a session to offer.
    expect((await t.m.ssoCookies('a1')).map((c) => [c.name, c.value])).toEqual([['ssid', 'S']]);
  });

  it('every working re-auth tells the web store (fresh cookies to upload)', async () => {
    const t = await make();
    await t.tryWith(OK);
    t.advance(1);
    await t.tryWith(OK);
    expect(t.signedIn).toEqual(['puuid-1', 'puuid-1']);
  });
});
