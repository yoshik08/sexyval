import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopView } from '../shared/types';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0' } }));

// Every Worker call goes through httpRequest: record them and answer per path.
const calls: { url: string; body: any; auth?: string }[] = [];
let answer: (url: string) => { status: number; json: any } | Error = () => ({ status: 200, json: { ok: true } });
vi.mock('../main/riot/http', () => ({
  httpRequest: async (url: string, opts: { body?: unknown; headers?: Record<string, string> }) => {
    calls.push({ url, body: opts.body, auth: opts.headers?.Authorization });
    const a = answer(url);
    if (a instanceof Error) throw a;
    return { status: a.status, json: a.json, text: '', headers: new Headers(), url };
  },
}));

const { ValWebSync } = await import('../main/services/valWebSync');

const A = { id: 'a1', puuid: 'puuid-a', region: 'ap', label: 'A#1' };
const B = { id: 'b1', puuid: 'puuid-b', region: 'ap', label: 'B#2' };
const shopFor = (puuid: string): ShopView => ({ status: 'done', puuid, daily: [{ offerId: 'o1', name: 'Reaver Vandal', cost: 1775 }], dailyEndsAt: Date.now() + 3600e3, wallet: { vp: 1, rad: 2, kc: 3 }, fetchedAt: Date.now() }) as ShopView;

async function make(active: typeof A) {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'valweb-')), 'val-web.json');
  let enabled = false;
  let current = active;
  const svc = new ValWebSync({
    file,
    setEnabled: (on) => (enabled = on),
    isEnabled: () => enabled,
    activeSignIn: () => current,
    signInByPuuid: (p) => [A, B].find((x) => x.puuid === p) ?? null,
    ssoCookies: async () => [{ name: 'ssid', value: 'secret-cookie', domain: 'auth.riotgames.com', path: '/', secure: true, httpOnly: true }],
    currentShop: () => shopFor(current.puuid),
    onChange: () => undefined,
  });
  await svc.load();
  return { svc, file, setActive: (x: typeof A) => (current = x), isOn: () => enabled };
}
const flush = () => new Promise((r) => setTimeout(r, 20));
const paths = () => calls.map((c) => new URL(c.url).pathname);

beforeEach(() => {
  calls.length = 0;
  answer = () => ({ status: 200, json: { ok: true, keyValidUntil: '2026-12-28' } });
});

describe('Add device', () => {
  it('needs the web store on and a 4-digit PIN', async () => {
    const { svc } = await make(A);
    await expect(svc.addDevice('1111')).rejects.toThrow(/Turn on/);
    await svc.connect(true);
    await flush();
    await expect(svc.addDevice('11')).rejects.toThrow(/4 digits/);
    await expect(svc.addDevice('abcd')).rejects.toThrow(/4 digits/);
  });

  it('sends the linked account’s Riot ID with the PIN; the PIN never reaches disk', async () => {
    const { svc, file } = await make(A);
    await svc.connect(true);
    await flush();
    calls.length = 0;
    answer = () => ({ status: 200, json: { ok: true, expiresAt: Date.now() + 600_000 } });
    const st = await svc.addDevice('1111');
    const post = calls.find((c) => c.url.endsWith('/api/device'))!;
    expect(post.body).toEqual({ puuid: 'puuid-a', riotId: 'A#1', pin: '1111' });
    expect(post.auth).toMatch(/^Bearer /);
    expect(st.device).toMatchObject({ riotId: 'A#1', pin: '1111', claimedAt: null, ended: null });
    expect(await fs.readFile(file, 'utf8')).not.toMatch(/1111/);
    await svc.cancelDevice();
  });

  it('says "phone added" once the Worker reports a claim, and stops polling', async () => {
    const { svc } = await make(A);
    await svc.connect(true);
    await flush();
    vi.useFakeTimers();
    try {
      answer = (u) => (u.includes('/api/device?') ? { status: 200, json: { pending: true, expiresAt: Date.now() + 600_000, claimedAt: null } } : { status: 200, json: { ok: true, expiresAt: Date.now() + 600_000 } });
      await svc.addDevice('4242');
      await vi.advanceTimersByTimeAsync(2600);
      expect(svc.status().device?.claimedAt).toBeNull();
      answer = () => ({ status: 200, json: { pending: false, expiresAt: Date.now() + 500_000, claimedAt: 1234 } });
      await vi.advanceTimersByTimeAsync(2600);
      expect(svc.status().device?.claimedAt).toBe(1234);
      const polls = calls.filter((c) => c.url.includes('/api/device?')).length;
      expect(calls.find((c) => c.url.includes('/api/device?'))!.url).toContain('riotId=A%231');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(calls.filter((c) => c.url.includes('/api/device?')).length).toBe(polls);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a window cancelled by 5 wrong PINs', async () => {
    const { svc } = await make(A);
    await svc.connect(true);
    await flush();
    vi.useFakeTimers();
    try {
      answer = (u) => (u.includes('/api/device?') ? { status: 200, json: { pending: false, expiresAt: Date.now() + 500_000, claimedAt: null } } : { status: 200, json: { ok: true, expiresAt: Date.now() + 600_000 } });
      await svc.addDevice('4242');
      await vi.advanceTimersByTimeAsync(2600);
      expect(svc.status().device?.ended).toMatch(/5 wrong PINs/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancel closes the window on the Worker and here', async () => {
    const { svc } = await make(A);
    await svc.connect(true);
    await flush();
    await svc.addDevice('1111');
    calls.length = 0;
    const st = await svc.cancelDevice();
    expect(paths()).toEqual(['/api/device/cancel']);
    expect(calls[0].body).toEqual({ puuid: 'puuid-a', riotId: 'A#1' });
    expect(st.device).toBeNull();
  });

  it('refuses when SexyVal has no Riot ID for the account', async () => {
    const { svc } = await make({ ...A, puuid: 'puuid-x', label: '?#?' });
    await svc.connect(true);
    await flush();
    await expect(svc.addDevice('1111')).rejects.toThrow(/Riot ID/);
  });
});

describe('ValWebSync', () => {
  it('connect needs consent and sends link, key and the store on screen', async () => {
    const { svc, isOn } = await make(A);
    await expect(svc.connect(false)).rejects.toThrow(/Consent/);
    expect(calls).toHaveLength(0);
    const st = await svc.connect(true);
    await flush();
    expect(st.linked).toBe(true);
    // 2.1: no one-time code any more; phones are added with Add device (Riot ID + PIN).
    expect(st.device).toBeNull();
    expect(calls.find((c) => c.url.endsWith('/api/link'))!.body.code).toBeUndefined();
    expect(st.url).toBe('https://yoshik.xyz/val');
    expect(isOn()).toBe(true);
    expect(paths()).toEqual(expect.arrayContaining(['/api/link', '/api/key', '/api/snapshot']));
    // The status the renderer sees never carries the secret or a cookie.
    expect(JSON.stringify(svc.status())).not.toMatch(/secret-cookie|uploadSecret/);
  });

  it('disconnect keeps the link when the Worker cannot be reached', async () => {
    const { svc, file, isOn } = await make(A);
    await svc.connect(true);
    await flush();
    answer = () => new Error('ECONNRESET');
    await expect(svc.disconnect()).rejects.toThrow(/wasn’t deleted/);
    expect(svc.status().linked).toBe(true);
    expect(svc.status().lastError).toMatch(/wasn’t deleted/);
    expect(isOn()).toBe(true);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).uploadSecret).toBeTruthy();
  });

  it('disconnect keeps the link on a server error, clears it on 200 or 401', async () => {
    const { svc, isOn } = await make(A);
    await svc.connect(true);
    await flush();
    answer = () => ({ status: 500, json: { error: 'boom' } });
    await expect(svc.disconnect()).rejects.toThrow(/HTTP 500/);
    expect(svc.status().linked).toBe(true);
    answer = () => ({ status: 401, json: { error: 'unauthorized' } }); // nothing of ours left on the Worker
    const st = await svc.disconnect();
    expect(st.linked).toBe(false);
    expect(isOn()).toBe(false);
  });

  it('linking a different account revokes the previous one with its own secret first', async () => {
    const { svc, setActive } = await make(A);
    await svc.connect(true);
    await flush();
    const secretA = calls.find((c) => c.url.endsWith('/api/link'))!.auth;
    calls.length = 0;
    setActive(B);
    await svc.connect(true);
    expect(paths()[0]).toBe('/api/revoke');
    expect(calls[0].body).toEqual({ puuid: 'puuid-a' });
    expect(calls[0].auth).toBe(secretA);
    expect(calls[1].body.puuid).toBe('puuid-b');
    expect(calls[1].auth).not.toBe(secretA);
  });

  it('does not switch accounts when the old one cannot be revoked', async () => {
    const { svc, setActive } = await make(A);
    await svc.connect(true);
    await flush();
    setActive(B);
    answer = (u) => (u.endsWith('/api/revoke') ? new Error('offline') : { status: 200, json: { ok: true } });
    await expect(svc.connect(true)).rejects.toThrow();
    expect(svc.status().puuid).toBe('puuid-a');
  });

  it('ignores stores and account events for other accounts', async () => {
    const { svc } = await make(A);
    await svc.connect(true);
    await flush();
    calls.length = 0;
    svc.onShop(shopFor('puuid-b'), 'puuid-b');
    svc.onAccountActive('puuid-b');
    await flush();
    expect(calls).toHaveLength(0);
  });
});

describe('Sign out all phones', () => {
  it('asks the Worker to sign every phone and widget out, with the upload secret; the link stays', async () => {
    const { svc } = await make(A);
    await svc.connect(true);
    await flush();
    answer = () => ({ status: 200, json: { ok: true, expiresAt: Date.now() + 600_000 } });
    await svc.addDevice('1111');
    calls.length = 0;
    answer = () => ({ status: 200, json: { ok: true, sessionEpoch: 2 } });
    const st = await svc.clearDevices();
    const c = calls.find((x) => x.url.endsWith('/api/devices/clear'))!;
    expect(c.body).toEqual({ puuid: 'puuid-a' });
    expect(c.auth).toMatch(/^Bearer /);
    expect(st).toMatchObject({ linked: true, device: null });
    expect(st.phonesClearedAt).toBeGreaterThan(Date.now() - 5000);
  });

  it('says so when the Worker refuses or can’t be reached, and records nothing', async () => {
    const { svc } = await make(A);
    await svc.connect(true);
    await flush();
    answer = () => ({ status: 401, json: { error: 'unauthorized' } });
    await expect(svc.clearDevices()).rejects.toThrow(/HTTP 401/);
    answer = () => new Error('ECONNREFUSED');
    await expect(svc.clearDevices()).rejects.toThrow(/no phone was signed out/);
    expect(svc.status().phonesClearedAt).toBeNull();
  });

  it('needs the web store on', async () => {
    const { svc } = await make(A);
    await expect(svc.clearDevices()).rejects.toThrow(/Turn on/);
  });
});
