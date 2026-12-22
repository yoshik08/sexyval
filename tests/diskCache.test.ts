// The desktop's cache folder: budgets, what counts as cache, eviction that can fail, and files left by a crash.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import { writeFileAtomic } from '../main/paths';
import { cacheArea, cacheCategory, DiskCache } from '../main/services/diskCache';
import { createViewCache, viewFileName } from '../main/services/desktopCache';
import { viewRules } from '../shared/savedViews';

const MB = 1024 * 1024;
beforeEach(async () => {
  h.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sv-cache-'));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await fs.rm(h.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
});
const put = async (rel: string, bytes: number, ageMin = 0) => {
  const f = path.join(h.dir, rel);
  await fs.mkdir(path.dirname(f), { recursive: true });
  await fs.writeFile(f, new Uint8Array(bytes));
  const t = new Date(Date.now() - ageMin * 60_000);
  await fs.utimes(f, t, t);
};
const has = (rel: string) => fs.access(path.join(h.dir, rel)).then(() => true, () => false);

describe('what counts as cache', () => {
  it('never your data', () => {
    for (const f of ['settings.json', 'accounts.json', 'wishlist.json', 'store-archive.json', 'matches/m.v2.json', 'match-archive/p.json', 'loadout-presets.json', 'vault/x.svault', 'lineups.json', 'spending.json', 'last-account.json', 'catalog/first-seen.json', 'Partitions/riot/Cookies', 'videos/a.mp4.part'])
      expect(cacheArea(f), f).toBeUndefined();
    expect([cacheCategory('videos/a.mp4'), cacheCategory('assets/img/a.png'), cacheCategory('views/Players/x/profile-get/1.json'), cacheCategory('store-cache.json')]).toEqual(['Videos', 'Images', 'Players', 'Store']);
  });
  it('view file names work on Windows, and two spellings of one key never share a file', () => {
    for (const m of Object.keys(viewRules)) {
      const n = viewFileName(m, JSON.stringify(['Näme with spaces#TAG', 'x'.repeat(1500)]));
      expect(`${n.dir}/${n.file}`).toMatch(/^[a-z0-9-]+\/[a-f0-9]{32}\.json$/i);
    }
    expect(viewFileName('profile:get', 'A').file).not.toBe(viewFileName('profile:get', 'a').file);
  });
});

describe('DiskCache budgets', () => {
  it('each area evicts only its own least recently used files', async () => {
    await put('videos/old.mp4', 20 * MB, 60);
    await put('videos/mid.mp4', 10 * MB, 30);
    await put('videos/new.mp4', 10 * MB, 1);
    await put('assets/img/a.png', MB, 999);
    const c = new DiskCache(h.dir, () => 64); // 32 MB of clips
    await c.scan();
    expect([await has('videos/old.mp4'), await has('videos/mid.mp4'), await has('videos/new.mp4'), await has('assets/img/a.png')]).toEqual([false, true, true, true]);
    c.touch('videos/mid.mp4');
    await put('videos/b.mp4', 20 * MB);
    c.wrote(path.join(h.dir, 'videos/b.mp4'), 20 * MB);
    await c.trim('videos');
    expect([await has('videos/mid.mp4'), await has('videos/new.mp4')]).toEqual([true, false]);
  });

  it('a file that is playing is kept; one Windows refuses to delete stays counted and goes next time', async () => {
    await put('videos/play.mp4', 20 * MB, 60);
    await put('videos/locked.mp4', 20 * MB, 50);
    let locked = true;
    const c = new DiskCache(h.dir, () => 64, async (f) => {
      if (locked && f.endsWith('locked.mp4')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      await fs.rm(f);
    });
    const done = c.hold('videos/play.mp4');
    await c.scan();
    expect(c.count('videos')).toEqual({ files: 2, bytes: 40 * MB });
    locked = false;
    await c.trim('videos');
    expect([await has('videos/play.mp4'), await has('videos/locked.mp4')]).toEqual([true, false]);
    done();
  });

  it('folders are not files in use: clearing everything leaves nothing behind to report', async () => {
    await put('assets/agents.json', 10);
    await put('catalog/skins.json', 10);
    expect(await new DiskCache(h.dir, () => 512).info('all')).toMatchObject({ groups: {}, kept: { files: 0, bytes: 0 } });
  });

  it('clears one category, keeps everything that is yours, and reports what is left', async () => {
    await put('videos/a.mp4', 100);
    await put('views/Players/o/profile-get/1.json', 50);
    await put('views/Missions/o/progress-get/1.json', 40);
    await put('settings.json', 5);
    const c = new DiskCache(h.dir, () => 512);
    expect((await c.info()).groups).toEqual({ Videos: 100, Players: 50, Missions: 40 });
    expect((await c.info('Players')).groups).toEqual({ Videos: 100, Missions: 40 });
    expect((await c.info('all')).groups).toEqual({});
    expect(await has('settings.json')).toBe(true);
  });

  it('the index survives a restart without a folder scan; a damaged one is rebuilt; leftovers of a crash go', async () => {
    await put('videos/a.mp4', 100);
    const c = new DiskCache(h.dir, () => 512);
    c.wrote(path.join(h.dir, 'videos/a.mp4'), 100);
    await c.flush();
    const list = vi.spyOn(fs, 'readdir');
    const next = new DiskCache(h.dir, () => 512);
    await next.load();
    expect(next.count('videos')).toEqual({ files: 1, bytes: 100 });
    expect(list).not.toHaveBeenCalled();
    await fs.writeFile(path.join(h.dir, 'cache-index.json'), '{"videos/a.mp4":[1');
    await put('videos/b.mp4.part', 10, 60);
    const third = new DiskCache(h.dir, () => 512);
    await third.load();
    await third.scan();
    expect(third.count('videos').files).toBe(1);
    expect(await has('videos/b.mp4.part')).toBe(false);
  });
});

describe('saved views on disk', () => {
  const view = { puuid: 'p', loaded: 1, totals: {}, matches: [{ matchId: 'm' }] };
  const open = (index = new DiskCache(h.dir, () => 512)) => {
    const c = createViewCache(index, () => 'eu', 5);
    c.select('riot:me', 'me');
    return c;
  };
  it('one write for a burst, none for an unchanged answer', async () => {
    const c = open();
    const write = vi.spyOn(fs, 'rename');
    for (let i = 0; i < 5; i++) await c.save('lifetime:get', ['p'], { ...view, loaded: i + 1 });
    await c.flush();
    await c.save('lifetime:get', ['p'], { ...view, loaded: 5 });
    await c.flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect((await open().peek('lifetime:get', ['p']))?.data.loaded).toBe(5);
  });
  it('a full disk costs nothing on screen, and the next answer is written', async () => {
    const c = open();
    const full = vi.spyOn(fs, 'writeFile').mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    expect(await c.read('lifetime:get', ['p'], async () => view, () => true)).toEqual(view);
    await c.flush();
    expect((await c.peek('lifetime:get', ['p']))?.data).toEqual(view);
    full.mockRestore();
    await c.save('lifetime:get', ['p'], view);
    await c.flush();
    expect((await open().peek('lifetime:get', ['p']))?.data).toEqual(view);
  });
  it('an entry cut short is dropped and fetched again', async () => {
    const c = open();
    await c.save('lifetime:get', ['p'], view);
    await c.flush();
    const dir = path.join(h.dir, 'views/Players');
    const file = path.join(dir, ...(await fs.readdir(dir, { recursive: true })).filter((f) => String(f).endsWith('.json')).map(String).slice(0, 1));
    await fs.writeFile(file, '{"version":1,"at":17');
    const fetch = vi.fn(async () => view);
    const next = open();
    await next.read('lifetime:get', ['p'], fetch, () => true);
    await next.flush();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('a region change never shows the other region’s leaderboard', async () => {
    let region = 'eu';
    const c = createViewCache(new DiskCache(h.dir, () => 512), () => region, 0);
    c.select('riot:me', 'me');
    await c.save('hub:leaderboard', [], { players: [{ rank: 1 }] });
    region = 'na';
    expect(await c.peek('hub:leaderboard', [])).toBeNull();
  });
});

describe('writeFileAtomic', () => {
  it('a failed save leaves the old file and no temp file', async () => {
    const f = path.join(h.dir, 'x.json');
    await writeFileAtomic(f, 'old');
    vi.spyOn(fs, 'rename').mockRejectedValue(Object.assign(new Error('no'), { code: 'ENOSPC' }));
    await expect(writeFileAtomic(f, 'new')).rejects.toThrow();
    expect(await fs.readFile(f, 'utf8')).toBe('old');
    expect(await fs.readdir(h.dir)).toEqual(['x.json']);
  });
});
