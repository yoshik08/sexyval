// Riot's placeholder art (the grey X) must never be shown or uploaded, whichever field it turns up in.
// The real X is Riot's file, so it isn't committed: these tests add a stand-in placeholder to the table and
// run every path with it (svasset:// protocol, picking a skin's picture, the web store snapshot, the upload).
// SEXYVAL_LIVE=1 also checks the real file on valorant-api.com against the shipped fingerprint.
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopItem, ShopView } from '../shared/types';

const T = await vi.hoisted(async () => {
  const { createHash } = await import('node:crypto');
  const FAKE_X = Buffer.from('stand-in for Riot’s grey X placeholder art: 512x512, never a gun');
  return { FAKE_X, FAKE_SHA: createHash('sha256').update(FAKE_X).digest('hex') };
});

vi.mock('../shared/skinArt', async (importOriginal) => {
  const real = await importOriginal<typeof import('../shared/skinArt')>();
  const table = [...real.PLACEHOLDER_ART, { bytes: T.FAKE_X.length, sha256: T.FAKE_SHA, what: 'test stand-in' }];
  return { ...real, PLACEHOLDER_ART: table, mayBePlaceholderArt: (n: number) => table.some((p) => p.bytes === n) };
});

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0' },
  protocol: { handle: vi.fn(), registerSchemesAsPrivileged: vi.fn() },
  net: { fetch: vi.fn() },
}));

// The network: valorant-api.com JSON (httpRequest), images (httpBinary), Worker posts recorded.
const images = new Map<string, Buffer | number | Error>();
const binaryCalls: string[] = [];
const posts: { url: string; body: any }[] = [];
let apiJson: (pathname: string) => unknown = () => [];
vi.mock('../main/riot/http', () => ({
  httpBinary: async (url: string) => {
    binaryCalls.push(url);
    await new Promise((r) => setTimeout(r, 40)); // a download takes a while: concurrent asks must share it
    const v = images.get(url);
    if (v instanceof Error) throw v;
    if (typeof v === 'number' || v === undefined) return { status: typeof v === 'number' ? v : 404, type: 'text/plain', data: Buffer.from('nope') };
    return { status: 200, type: 'image/png', data: v };
  },
  httpRequest: async (url: string, opts: { body?: unknown } = {}) => {
    const u = new URL(url);
    if (u.hostname === 'valorant-api.com') return { status: 200, json: { data: apiJson(u.pathname) }, text: '', headers: new Headers(), url };
    posts.push({ url, body: opts.body });
    return { status: 200, json: { ok: true, keyValidUntil: '2026-12-30' }, text: '', headers: new Headers(), url };
  },
}));

const { isPlaceholderArt, pickRealArt, artVerdict, artBytesFrom, assetCacheFile } = await import('../main/artGuard');
const { serveAsset } = await import('../main/protocol');
const { toSnapshot, toVerifiedSnapshot, ValWebSync } = await import('../main/services/valWebSync');
const { AssetService, assetUrl } = await import('../main/services/assets');
const { parseStorefront, VP } = await import('../main/services/shop');
const { PLACEHOLDER_ART } = await import('../shared/skinArt');

const M = 'https://media.valorant-api.com';
const X_URL = `${M}/weaponskins/4af88517-4949-9caa-9dda-1980f07202a4/displayicon.png`; // Luxe Knife's own icon
const KNIFE = `${M}/weaponskinlevels/e57317ac-4a93-50a9-30e9-93a098513fa9/displayicon.png`;
const RENDER = `${M}/weaponskinchromas/6226d393-49d1-4a15-cb52-c8bce5fc135a/fullrender.png`;
const png = (tag: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`real gun render: ${tag}`)]);
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'artguard-'));
const sv = (u: string) => assetUrl(u)!;
const req = (u: string) => new Request(sv(u));

beforeEach(() => {
  images.clear();
  binaryCalls.length = 0;
  posts.length = 0;
});

describe('isPlaceholderArt', () => {
  it('recognises a placeholder by its exact bytes', () => {
    expect(isPlaceholderArt(T.FAKE_X)).toBe(true);
    expect(isPlaceholderArt(new Uint8Array(T.FAKE_X))).toBe(true);
  });
  it('a real image is never one: not a byte less, not a byte more, not one byte changed', () => {
    expect(isPlaceholderArt(png('knife'))).toBe(false);
    expect(isPlaceholderArt(T.FAKE_X.subarray(1))).toBe(false);
    expect(isPlaceholderArt(Buffer.concat([T.FAKE_X, Buffer.from([0])]))).toBe(false);
    const flipped = Buffer.from(T.FAKE_X);
    flipped[10] ^= 1;
    expect(isPlaceholderArt(flipped)).toBe(false);
    expect(isPlaceholderArt(Buffer.alloc(0))).toBe(false);
  });
  it('the shipped entry for Riot’s X: right size, but only the right bytes match', () => {
    const real = PLACEHOLDER_ART.find((p) => p.bytes === 14515)!;
    expect(real.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(isPlaceholderArt(Buffer.alloc(14515, 7))).toBe(false);
    expect(isPlaceholderArt(crypto.randomBytes(14515))).toBe(false);
  });
  it.runIf(process.env.SEXYVAL_LIVE === '1')('LIVE: Riot’s X on valorant-api.com today is the shipped fingerprint (Luxe Knife, Standard Vandal)', async () => {
    const { fetch: undiciFetch, EnvHttpProxyAgent } = await import('undici');
    const dispatcher = process.env.HTTPS_PROXY ? new EnvHttpProxyAgent() : undefined;
    const fetch = (u: string) => undiciFetch(u, { dispatcher });
    for (const u of [X_URL, `${M}/weaponskinlevels/1ab72e66-4da3-33a0-164f-908113e075a4/displayicon.png`]) {
      const data = Buffer.from(await (await fetch(u)).arrayBuffer());
      const sha = crypto.createHash('sha256').update(data).digest('hex');
      expect(PLACEHOLDER_ART.some((p) => p.bytes === data.length && p.sha256 === sha)).toBe(true);
    }
    const knife = Buffer.from(await (await fetch(KNIFE)).arrayBuffer());
    expect(isPlaceholderArt(knife)).toBe(false);
  });
});

describe('svasset:// never serves the placeholder', () => {
  it('a placeholder from the network: 404, no image, never cached', async () => {
    const dir = await tmp();
    images.set(X_URL, T.FAKE_X);
    const res = await serveAsset(req(X_URL), dir);
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toBe('text/plain');
    expect(await res.text()).toBe('placeholder art');
    await expect(fs.access(assetCacheFile(dir, new URL(X_URL)))).rejects.toThrow();
    // Asked again: still refused (and fetched again, since nothing was cached), never served.
    expect((await serveAsset(req(X_URL), dir)).status).toBe(404);
  });
  it('a placeholder cached by 2.4.1: 404, and the file is deleted without touching the network', async () => {
    const dir = await tmp();
    const file = assetCacheFile(dir, new URL(X_URL));
    await fs.writeFile(file, T.FAKE_X);
    const res = await serveAsset(req(X_URL), dir);
    expect(res.status).toBe(404);
    await expect(fs.access(file)).rejects.toThrow();
    expect(binaryCalls).toEqual([]);
  });
  it('a real image: served, cached, then served from disk with no download', async () => {
    const dir = await tmp();
    images.set(KNIFE, png('knife'));
    const first = await serveAsset(req(KNIFE), dir);
    expect(first.status).toBe(200);
    expect(Buffer.from(await first.arrayBuffer()).equals(png('knife'))).toBe(true);
    // Saved behind the answer, so a slow or full disk never delays the picture.
    await vi.waitFor(async () => expect((await fs.readFile(assetCacheFile(dir, new URL(KNIFE)))).equals(png('knife'))).toBe(true));
    images.delete(KNIFE);
    const again = await serveAsset(req(KNIFE), dir);
    expect(again.status).toBe(200);
    expect(Buffer.from(await again.arrayBuffer()).equals(png('knife'))).toBe(true);
    expect(binaryCalls).toEqual([KNIFE]);
  });
  it('twenty tiles asking for the same placeholder at once: one download, twenty refusals', async () => {
    const dir = await tmp();
    images.set(X_URL, T.FAKE_X);
    const all = await Promise.all(Array.from({ length: 20 }, () => serveAsset(req(X_URL), dir)));
    expect(all.map((r) => r.status)).toEqual(Array(20).fill(404));
    expect(binaryCalls).toEqual([X_URL]);
  });
  it('keeps the old answers: missing upstream 502, foreign host 403, garbage 400', async () => {
    const dir = await tmp();
    expect((await serveAsset(req(`${M}/missing.png`), dir)).status).toBe(502);
    expect((await serveAsset(req('https://evil.example/x.png'), dir)).status).toBe(403);
    expect((await serveAsset(new Request('svasset://img/%%%'), dir)).status).toBe(400);
  });
});

describe('pickRealArt', () => {
  const bytesOf = (u: string) => {
    const v = images.get(u);
    if (v instanceof Error) return Promise.reject(v);
    return Promise.resolve(Buffer.isBuffer(v) ? v : null);
  };
  it('skips the placeholder and takes the next real picture', async () => {
    images.set(X_URL, T.FAKE_X).set(KNIFE, png('knife'));
    expect(await pickRealArt([X_URL, KNIFE], bytesOf)).toBe(KNIFE);
    expect(await artVerdict(X_URL, bytesOf)).toBe('placeholder');
    expect(await artVerdict(KNIFE, bytesOf)).toBe('real');
  });
  it('only placeholders: nothing, never the X', async () => {
    images.set(X_URL, T.FAKE_X).set(RENDER, T.FAKE_X);
    expect(await pickRealArt([X_URL, RENDER], bytesOf)).toBeUndefined();
  });
  it('a picture that can’t be checked is passed over for one that proves real', async () => {
    images.set(KNIFE, new Error('ECONNRESET')).set(RENDER, png('render'));
    expect(await pickRealArt([KNIFE, RENDER], bytesOf)).toBe(RENDER);
  });
  it('offline (nothing can be checked): keeps the first picture, never strips the art', async () => {
    expect(await pickRealArt([KNIFE, RENDER], bytesOf)).toBe(KNIFE);
    images.set(X_URL, T.FAKE_X);
    expect(await pickRealArt([X_URL, KNIFE, RENDER], bytesOf)).toBe(KNIFE);
  });
  it('ignores empty and repeated candidates', async () => {
    images.set(KNIFE, png('knife'));
    const seen: string[] = [];
    const counting = (u: string) => (seen.push(u), bytesOf(u));
    expect(await pickRealArt([undefined, '', KNIFE, KNIFE], counting)).toBe(KNIFE);
    expect(seen).toEqual([KNIFE]);
    expect(await pickRealArt([], counting)).toBeUndefined();
  });
});

describe('artBytesFrom', () => {
  it('reads what svasset:// cached, else downloads; a 404 or an error is unknown', async () => {
    const dir = await tmp();
    await fs.writeFile(assetCacheFile(dir, new URL(KNIFE)), png('cached knife'));
    images.set(RENDER, png('render')).set(X_URL, 404);
    const bytes = artBytesFrom(dir);
    expect(Buffer.from((await bytes(KNIFE))!).equals(png('cached knife'))).toBe(true);
    expect(Buffer.from((await bytes(RENDER))!).equals(png('render'))).toBe(true);
    expect(await bytes(X_URL)).toBeNull();
    images.set(X_URL, new Error('timeout'));
    expect(await bytes(X_URL)).toBeNull();
    expect(await bytes('not a url')).toBeNull();
    expect(binaryCalls).toEqual([RENDER, X_URL, X_URL]);
  });
});

describe('web store snapshot: what the page and the widgets get', () => {
  const item = (over: Partial<ShopItem> = {}): ShopItem => ({ offerId: 'o1', skinId: 's1', levelId: 'l1', name: 'Luxe Knife', cost: 1750, icon: sv(X_URL), iconAlts: [sv(KNIFE), sv(RENDER)], ...over });
  const view = (over: Partial<ShopView> = {}): ShopView => ({ status: 'done', daily: [item()], dailyEndsAt: Date.UTC(2026, 10, 30, 23, 59), wallet: { vp: 394, rad: 200, kc: 4001 }, fetchedAt: 1, puuid: 'p', ...over });
  const bytes = artBytesFrom('/nonexistent-cache-dir');

  it('the first real picture replaces the placeholder; the fallback list never leaves the PC', async () => {
    images.set(X_URL, T.FAKE_X).set(KNIFE, png('knife')).set(RENDER, png('render'));
    const snap = (await toVerifiedSnapshot(view(), 'p', bytes))!;
    expect(snap.daily[0].icon).toBe(KNIFE);
    const json = JSON.stringify(snap);
    expect(json).not.toContain('iconAlts');
    expect(json).not.toContain(X_URL);
    expect(json).not.toContain('svasset:');
  });
  it('even unverified, the fallback list is stripped', () => {
    const json = JSON.stringify(toSnapshot(view(), 'p'));
    expect(json).not.toContain('iconAlts');
  });
  it('every picture is checked: daily, Night Market, bundles, tier badges, bundle art', async () => {
    const TIER = `${M}/contenttiers/e046854e-406c-37f4-6607-19a9ba8426fc/displayicon.png`;
    const BUNDLE = `${M}/bundles/b/displayicon2.png`;
    images.set(X_URL, T.FAKE_X).set(KNIFE, png('knife')).set(TIER, T.FAKE_X).set(BUNDLE, T.FAKE_X);
    const it2 = item({ tier: { name: 'Exclusive', color: '#f5955b', icon: sv(TIER) } });
    const snap = (await toVerifiedSnapshot(view({ daily: [it2], night: { items: [it2], endsAt: 5 }, bundles: [{ id: 'b', name: 'Luxe', icon: sv(BUNDLE), items: [it2] }] }), 'p', bytes))!;
    for (const i of [snap.daily[0], snap.night!.items[0], snap.bundles![0].items[0]]) {
      expect(i.icon).toBe(KNIFE);
      expect(i.tier).toEqual({ name: 'Exclusive', color: '#f5955b', icon: undefined });
    }
    expect(snap.bundles![0].icon).toBeUndefined();
    expect(snap.night!.endsAt).toBe(5);
    // Each picture downloaded once, however often it appears.
    expect([...new Set(binaryCalls)].length).toBe(binaryCalls.length);
  });
  it('only placeholders: no picture rather than the X', async () => {
    images.set(X_URL, T.FAKE_X).set(KNIFE, T.FAKE_X).set(RENDER, T.FAKE_X);
    const snap = (await toVerifiedSnapshot(view(), 'p', bytes))!;
    expect(snap.daily[0].icon).toBeUndefined();
  });
  it('offline: the art is kept as it was (never stripped, never the known X)', async () => {
    const snap = (await toVerifiedSnapshot(view({ daily: [item({ icon: sv(KNIFE), iconAlts: [sv(RENDER)] })] }), 'p', bytes))!;
    expect(snap.daily[0].icon).toBe(KNIFE);
  });
  it('a picture on a host the page may not load is never uploaded', async () => {
    images.set(KNIFE, png('knife'));
    const snap = (await toVerifiedSnapshot(view({ daily: [item({ icon: sv('https://blitz-cdn.blitz.gg/x.png'), iconAlts: [sv(KNIFE)] })] }), 'p', bytes))!;
    expect(snap.daily[0].icon).toBe(KNIFE);
  });
  it('nothing to send stays nothing', async () => {
    expect(await toVerifiedSnapshot(view({ daily: [] }), 'p', bytes)).toBeNull();
  });
});

describe('the upload SexyVal makes (end to end, mocked Worker)', () => {
  it('POST /api/snapshot carries the real picture, not the placeholder', async () => {
    const file = path.join(await tmp(), 'val-web.json');
    let enabled = false;
    const acct = { id: 'a1', puuid: 'puuid-a', region: 'ap', label: 'yoshik#767' };
    const shop: ShopView = { status: 'done', puuid: acct.puuid, daily: [{ offerId: 'o', skinId: 's', levelId: 'l', name: 'Luxe Knife', cost: 1750, icon: sv(X_URL), iconAlts: [sv(KNIFE)] }], dailyEndsAt: Date.now() + 3600e3, wallet: null, fetchedAt: Date.now() };
    images.set(X_URL, T.FAKE_X).set(KNIFE, png('knife'));
    const svc = new ValWebSync({
      file,
      setEnabled: (on) => (enabled = on),
      isEnabled: () => enabled,
      activeSignIn: () => acct,
      signInByPuuid: () => acct,
      ssoCookies: async () => [{ name: 'ssid', value: 'x', domain: 'auth.riotgames.com', path: '/', secure: true, httpOnly: true }],
      currentShop: () => shop,
      onChange: () => undefined,
      artBytes: artBytesFrom(await tmp()),
    });
    await svc.load();
    await svc.connect(true);
    await vi.waitFor(() => expect(posts.some((p) => p.url.endsWith('/api/snapshot'))).toBe(true), { timeout: 5000 });
    const body = posts.find((p) => p.url.endsWith('/api/snapshot'))!.body;
    expect(body.snapshot.daily[0].icon).toBe(KNIFE);
    expect(JSON.stringify(body)).not.toContain(X_URL);
    expect(JSON.stringify(body)).not.toContain('iconAlts');
    svc.stop();
  });
});

describe('Standard Vandal: Riot’s X is its base level icon too', () => {
  // valorant-api.com, 30 Nov 2026: displayIcon, levels[0].displayIcon and chromas[0].displayIcon are all the X.
  const STANDARD_VANDAL = {
    uuid: '27f21d97-4c4b-bd1c-1f08-31830ab0be84',
    displayName: 'Standard Vandal',
    contentTierUuid: null,
    displayIcon: `${M}/weaponskins/27f21d97-4c4b-bd1c-1f08-31830ab0be84/displayicon.png`,
    levels: [{ uuid: '1ab72e66-4da3-33a0-164f-908113e075a4', displayName: 'Vandal', displayIcon: `${M}/weaponskinlevels/1ab72e66-4da3-33a0-164f-908113e075a4/displayicon.png` }],
    chromas: [{ uuid: '19629ae1-4996-ae98-7742-24a240d41f99', displayName: 'Vandal', displayIcon: `${M}/weaponskinchromas/19629ae1-4996-ae98-7742-24a240d41f99/displayicon.png`, fullRender: `${M}/weaponskinchromas/19629ae1-4996-ae98-7742-24a240d41f99/fullrender.png` }],
  };
  it('the store keeps the render as a fallback, and the snapshot ends up with the render', async () => {
    apiJson = (p) => (p === '/v1/weapons/skins' ? [STANDARD_VANDAL] : []);
    const assets = new AssetService(await tmp());
    await assets.load();
    const level = STANDARD_VANDAL.levels[0].uuid;
    const parsed = parseStorefront({ SkinsPanelLayout: { SingleItemOffers: [level], SingleItemStoreOffers: [{ OfferID: level, Cost: { [VP]: 0 }, Rewards: [{ ItemID: level }] }] } }, assets);
    expect(parsed.daily[0].icon).toBe(sv(STANDARD_VANDAL.levels[0].displayIcon));
    expect(parsed.daily[0].iconAlts).toEqual([sv(STANDARD_VANDAL.chromas[0].fullRender), sv(STANDARD_VANDAL.displayIcon)]);
    for (const u of [STANDARD_VANDAL.displayIcon, STANDARD_VANDAL.levels[0].displayIcon]) images.set(u, T.FAKE_X);
    images.set(STANDARD_VANDAL.chromas[0].fullRender, png('vandal'));
    const snap = (await toVerifiedSnapshot({ status: 'done', ...parsed, wallet: null, fetchedAt: 1 }, 'p', artBytesFrom(await tmp())))!;
    expect(snap.daily[0].icon).toBe(STANDARD_VANDAL.chromas[0].fullRender);
    // And on screen: svasset:// refuses the X, so <Img> moves on to the render.
    expect((await serveAsset(new Request(parsed.daily[0].icon!), await tmp())).status).toBe(404);
    expect((await serveAsset(new Request(parsed.daily[0].iconAlts![0]), await tmp())).status).toBe(200);
  });
});
