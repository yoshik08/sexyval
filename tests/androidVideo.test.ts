import { afterEach, expect, it, vi } from 'vitest';
import { installPlatform } from '../core/io';
import type { AppPlatform } from '../core/platform';
import { loadSettings } from '../core/settings';

// The Node test project has no DOM types. Load only the media URL helpers at runtime.
const { setMediaBase, video, warmVideo } = await vi.importActual<{
  setMediaBase(base: typeof phone): void;
  video(src: string, options?: { settings?: typeof settings; preview?: boolean }): string;
  warmVideo(src: string, options: { dataSaver: boolean } | null): void;
}>('../renderer/src/lib/media');

const src = 'https://valorant.dyn.riotcdn.net/test.mp4';
const settings = { cacheVideos: true, videoCacheMaxMb: 512, dataSaver: false };
const phone = { img: '/_sv/img/', video: '/_sv/video/' };

afterEach(() => {
  vi.unstubAllGlobals();
  setMediaBase({ img: 'svasset://img/', video: 'svvideo://v/' });
});

it('keeps desktop URLs intact and passes the cap for watched and held phone videos', () => {
  expect(video(src, { settings })).toBe(video(src));
  expect(video(src, { preview: true })).toMatch(/^svvideo:.*\?p=1$/);
  setMediaBase(phone);
  expect(video(src, { settings })).toBe(video(src) + '/512');
  // A hold is deliberate (2026-12-21): it may fill the cache like the sheet. Without settings a preview never does.
  expect(video(src, { settings, preview: true })).toBe(video(src) + '/512?p=1');
  expect(video(src, { preview: true })).toBe(video(src) + '?p=1');
  expect(video(src, { settings: { ...settings, dataSaver: true }, preview: true })).toBe(video(src) + '/0?p=1');
  for (const patch of [{ dataSaver: true }, { cacheVideos: false }]) {
    expect(video(src, { settings: { ...settings, ...patch } })).toBe(video(src) + '/0');
  }
});

it('warms a bounded range only on a phone with Data saver known to be off', () => {
  const request = vi.fn().mockResolvedValue({ body: null });
  vi.stubGlobal('fetch', request);
  warmVideo(src, settings);
  setMediaBase(phone);
  warmVideo(src, null);
  warmVideo(src, { dataSaver: true });
  expect(request).not.toHaveBeenCalled();
  warmVideo(src, settings);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(video(src) + '/warm', { headers: { Range: 'bytes=0-65535' } });
});

it('defaults only Android to a 1 GiB cache, on for phones updated from an older build', async () => {
  const read = async (kind: AppPlatform['kind'], saved = {}) => {
    installPlatform({ kind, files: { dataDir: () => '', readJson: async () => saved, writeJson: async () => {} } } as unknown as AppPlatform);
    return loadSettings(null);
  };
  // Desktop 3.0: on for a new profile (512 MB in all, half for videos); an existing file keeps its choice and size.
  expect(await read('desktop')).toMatchObject({ cacheVideos: true, cacheLimitMb: 512, videoCacheMaxMb: 256 });
  expect(await read('desktop', { cacheVideos: false, videoCacheMaxMb: 2048 })).toMatchObject({ cacheVideos: false, cacheLimitMb: 4096, videoCacheMaxMb: 2048 });
  expect(await read('android')).toMatchObject({ cacheVideos: true, videoCacheMaxMb: 1024 });
  // The phone has no cache switch: an old build's saved cacheVideos: false was the default, so 2.3 turns it on and
  // keeps a size limit that isn't the old default.
  expect(await read('android', { cacheVideos: false, videoCacheMaxMb: 256 })).toMatchObject({ cacheVideos: true, videoCacheMaxMb: 256 });
  expect(await read('android', { cacheVideos: false, videoCacheMaxMb: 2048 })).toMatchObject({ cacheVideos: true, videoCacheMaxMb: 1024 });
});
