// The Android updater: the feed's rules (shared/androidUpdate.ts), the release workflow's manifest writer
// (scripts/android-release-manifest.mjs) and the updater's states (mobile/live/updater.ts) on a fake native plugin.
import { describe, expect, it, vi } from 'vitest';
import { androidVersionCode, apkUrlAllowed, parseAndroidRelease, updateErrorMessage, updateVerdict } from '../shared/androidUpdate';
import { AndroidUpdater, CHECK_EVERY_MS } from '../mobile/live/updater';
import type { SvUpdateInfo, SvUpdatePlugin } from '../mobile/plugins/svUpdate';
import type { UpdateStatus } from '../shared/types';
// @ts-expect-error: a plain .mjs script without types
import { androidMinSdk, androidVersionName, buildManifest, versionCode } from '../scripts/android-release-manifest.mjs';

const SHA = 'ab'.repeat(32);
const URL_OK = 'https://github.com/yoshik08/sexyval/releases/download/v2.8.0/SexyVal-Android.apk';
const release = (o: Record<string, unknown> = {}) => ({ version: '1.0.1', versionCode: 10001, minSdk: 26, url: URL_OK, size: 5_000_000, sha256: SHA, tag: 'v2.8.0', ...o });

describe('Android update feed', () => {
  it('derives versionCode like build.gradle', () => {
    expect(androidVersionCode('1.0.0')).toBe(10000);
    expect(androidVersionCode('2.13.7')).toBe(21307);
    expect(androidVersionCode('0.3.3')).toBe(303);
    expect(androidVersionCode('1.0')).toBeNull();
    expect(androidVersionCode('1.100.0')).toBeNull();
    expect(androidVersionCode('1.0.0-debug')).toBeNull();
  });

  it("only accepts APKs from this repository's releases", () => {
    expect(apkUrlAllowed(URL_OK)).toBe(true);
    expect(apkUrlAllowed(URL_OK.replace('https:', 'http:'))).toBe(false);
    expect(apkUrlAllowed(URL_OK.replace('yoshik08', 'someone'))).toBe(false);
    expect(apkUrlAllowed(`${URL_OK}?x=1`)).toBe(false);
    expect(apkUrlAllowed('https://github.com/yoshik08/sexyval/releases/download/../../x.apk')).toBe(false);
    expect(apkUrlAllowed('https://github.com/yoshik08/sexyval/releases/download/v1/latest-android.json')).toBe(false);
    expect(apkUrlAllowed('not a url')).toBe(false);
  });

  it('parses a manifest defensively', () => {
    expect(parseAndroidRelease(release())).toEqual(release());
    expect(parseAndroidRelease({ ...release(), minSdk: undefined })?.minSdk).toBe(26);
    expect(parseAndroidRelease(release({ versionCode: 10002 }))).toBeNull(); // must match the name
    expect(parseAndroidRelease(release({ sha256: SHA.toUpperCase() }))).toBeNull();
    expect(parseAndroidRelease(release({ size: 0 }))).toBeNull();
    expect(parseAndroidRelease(release({ size: '5' }))).toBeNull();
    expect(parseAndroidRelease(release({ url: 'https://evil.example/x.apk' }))).toBeNull();
    expect(parseAndroidRelease(release({ tag: 'v1 <b>' }))?.tag).toBeUndefined();
    expect(parseAndroidRelease(null)).toBeNull();
    expect(parseAndroidRelease('{}')).toBeNull();
  });

  it('says when a release is newer, current or too new for the phone', () => {
    const r = parseAndroidRelease(release())!;
    expect(updateVerdict({ versionCode: 10000, sdk: 34 }, r)).toBe('newer');
    expect(updateVerdict({ versionCode: 10001, sdk: 34 }, r)).toBe('current');
    expect(updateVerdict({ versionCode: 10002, sdk: 34 }, r)).toBe('current');
    expect(updateVerdict({ versionCode: 10000, sdk: 25 }, r)).toBe('needs-newer-android');
  });

  it('has plain copy for every native error code', () => {
    for (const c of ['network', 'http', 'checksum', 'signature', 'invalid', 'needs_permission', 'install', 'not_newer']) {
      expect(updateErrorMessage(c)).not.toBe(updateErrorMessage(undefined));
    }
  });
});

describe('scripts/android-release-manifest.mjs', () => {
  it('writes a manifest the app accepts', () => {
    const apk = new Uint8Array([1, 2, 3, 4]);
    const m = buildManifest({ apk, version: '1.2.3', tag: 'v2.8.0', minSdk: 26 });
    expect(m).toEqual({
      version: '1.2.3',
      versionCode: 10203,
      minSdk: 26,
      url: 'https://github.com/yoshik08/sexyval/releases/download/v2.8.0/SexyVal-Android.apk',
      size: 4,
      sha256: '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
      tag: 'v2.8.0',
    });
    expect(parseAndroidRelease(m)).toEqual(m);
    expect(() => buildManifest({ apk, version: '1.2.3', tag: 'v1 x', minSdk: 26 })).toThrow();
    // The signing certificate rides along for the next release's key check; the app ignores it.
    const signed = buildManifest({ apk, version: '1.2.3', tag: 'v2.8.0', minSdk: 26, signer: 'cd'.repeat(32) });
    expect(signed.signerSha256).toBe('cd'.repeat(32));
    expect(parseAndroidRelease(signed)).toEqual(m);
    expect(() => buildManifest({ apk, version: '1.2.3', tag: 'v2.8.0', minSdk: 26, signer: 'CN=x' })).toThrow();
  });

  it('reads the version files the Gradle build reads', () => {
    expect(versionCode(androidVersionName())).toBe(androidVersionCode(androidVersionName()));
    expect(androidMinSdk()).toBe(26);
    expect(() => androidVersionName('versionName=1.0')).toThrow();
  });
});

function fakePlugin(o: { info?: Partial<SvUpdateInfo>; manifest?: () => Promise<{ status: number; body?: string }>; download?: () => Promise<unknown>; install?: () => Promise<unknown> } = {}) {
  const calls: string[] = [];
  const plugin = {
    info: async () => ({ versionName: '1.0.0', versionCode: 10000, debug: false, sdk: 34, canInstall: true, ...o.info }),
    manifest: o.manifest ?? (async () => ({ status: 200, body: JSON.stringify(release()) })),
    download: async (a: { versionCode: number }) => {
      calls.push(`download ${a.versionCode}`);
      return o.download ? o.download() : { versionCode: a.versionCode, cached: false };
    },
    install: async (a: { versionCode: number }) => {
      calls.push(`install ${a.versionCode}`);
      return o.install ? o.install() : { started: true };
    },
    addListener: async () => ({ remove: async () => undefined }),
  } as unknown as SvUpdatePlugin;
  return { plugin, calls };
}

const quietLog = { info() {}, warn() {}, error() {}, debug() {} };
const nativeError = (code: string) => Object.assign(new Error(code), { code });

function updater(p: ReturnType<typeof fakePlugin>, auto = true, now = () => 1_000_000) {
  const statuses: UpdateStatus[] = [];
  const ready: string[] = [];
  const u = new AndroidUpdater({ plugin: p.plugin, autoDownload: () => auto, onStatus: (s) => statuses.push(s), onReady: (v) => ready.push(v), log: quietLog, now }, '1.0.0');
  return { u, statuses, ready };
}

describe('AndroidUpdater', () => {
  it('downloads a newer version in the background and announces it once', async () => {
    const p = fakePlugin();
    const { u, ready } = updater(p);
    const s = await u.checkNow();
    expect(s.state).toBe('downloaded');
    expect(s.availableVersion).toBe('1.0.1');
    expect(p.calls).toEqual(['download 10001']);
    await u.checkNow();
    expect(p.calls).toEqual(['download 10001']); // already downloaded: not again
    expect(ready).toEqual(['1.0.1']);
    // Nothing installs until Update now.
    expect((await u.installNow()).state).toBe('downloaded');
    expect(p.calls).toEqual(['download 10001', 'install 10001']);
  });

  it('waits for Update now when background downloads are off', async () => {
    const p = fakePlugin();
    const { u, ready } = updater(p, false);
    expect((await u.checkNow()).state).toBe('available');
    expect(p.calls).toEqual([]);
    await u.installNow();
    expect(p.calls).toEqual(['download 10001', 'install 10001']);
    expect(ready).toEqual(['1.0.1']);
  });

  it('is up to date when the release is not newer or has no Android build', async () => {
    const same = fakePlugin({ manifest: async () => ({ status: 200, body: JSON.stringify(release({ version: '1.0.0', versionCode: 10000 })) }) });
    expect((await updater(same).u.checkNow()).state).toBe('up-to-date');
    const none = fakePlugin({ manifest: async () => ({ status: 404 }) });
    expect((await updater(none).u.checkNow()).state).toBe('up-to-date');
    expect(same.calls).toEqual([]);
  });

  it('keeps going after failures, with plain messages', async () => {
    const offline = fakePlugin({ manifest: () => Promise.reject(nativeError('network')) });
    const s = await updater(offline).u.checkNow();
    expect(s.state).toBe('error');
    expect(s.error).toBe(updateErrorMessage('network'));

    const garbage = fakePlugin({ manifest: async () => ({ status: 200, body: '<html>' }) });
    expect((await updater(garbage).u.checkNow()).state).toBe('error');

    const bad = fakePlugin({ download: () => Promise.reject(nativeError('checksum')) });
    const b = updater(bad);
    expect((await b.u.checkNow()).error).toBe(updateErrorMessage('checksum'));
    expect(b.ready).toEqual([]);

    const perm = fakePlugin({ install: () => Promise.reject(nativeError('needs_permission')) });
    const q = updater(perm);
    await q.u.checkNow();
    const after = await q.u.installNow();
    expect(after.state).toBe('downloaded');
    expect(after.error).toBe(updateErrorMessage('needs_permission'));
  });

  it('never updates a debug build', async () => {
    const p = fakePlugin({ info: { debug: true, versionName: '1.0.0-debug' } });
    const { u } = updater(p);
    const s = await u.checkNow();
    expect(s.portable).toBe(true);
    expect(s.currentVersion).toBe('1.0.0');
    expect(s.state).toBe('idle');
    expect(p.calls).toEqual([]);
  });

  it('lets a debug build update only from a local test feed (sv:dev:updateFeed)', async () => {
    const local = { ...release(), url: 'http://10.0.2.2:5299/update.apk' };
    const feeds: unknown[] = [];
    const p = fakePlugin({ info: { debug: true, versionName: '1.0.0-debug' } });
    (p.plugin as { manifest: unknown }).manifest = async (o: unknown) => {
      feeds.push(o);
      return { status: 200, body: JSON.stringify(local) };
    };
    const statuses: UpdateStatus[] = [];
    const u = new AndroidUpdater({ plugin: p.plugin, autoDownload: () => true, onStatus: (s) => statuses.push(s), onReady: () => undefined, log: quietLog, testFeed: 'http://10.0.2.2:5299/latest-android.json' }, '1.0.0');
    const s = await u.checkNow();
    expect(s.portable).toBe(false);
    expect(s.state).toBe('downloaded');
    expect(feeds).toEqual([{ feedUrl: 'http://10.0.2.2:5299/latest-android.json' }]);

    // A feed that isn't on the PC is ignored: the debug build stays put.
    const q = fakePlugin({ info: { debug: true } });
    const v = new AndroidUpdater({ plugin: q.plugin, autoDownload: () => true, onStatus: () => undefined, onReady: () => undefined, log: quietLog, testFeed: 'https://evil.example/latest-android.json' }, '1.0.0');
    expect((await v.checkNow()).portable).toBe(true);
    expect(q.calls).toEqual([]);

    // And a release build never takes a local APK from GitHub's feed.
    const g = fakePlugin({ manifest: async () => ({ status: 200, body: JSON.stringify(local) }) });
    expect((await updater(g).u.checkNow()).state).toBe('error');
  });

  it('checks again only when 6 hours have passed', async () => {
    vi.useFakeTimers();
    try {
      let t = 1_000_000;
      const manifest = vi.fn(async () => ({ status: 404 }));
      const { u } = updater(fakePlugin({ manifest }), true, () => t);
      await u.start(1000);
      await vi.advanceTimersByTimeAsync(1000);
      expect(manifest).toHaveBeenCalledTimes(1);
      t += CHECK_EVERY_MS - 1;
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(manifest).toHaveBeenCalledTimes(1);
      t += 1;
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(manifest).toHaveBeenCalledTimes(2);
      u.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
