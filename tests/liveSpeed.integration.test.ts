import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { startMockServer, type MockHandle } from '../mock/server';
import { PERSONA } from '../mock/career';
import { ME, uuid } from '../mock/data';
import { RiotSession } from '../main/riot/session';
import { RiotApi } from '../main/riot/api';
import { HistoryService } from '../main/services/history';
import { MmrService } from '../main/services/mmr';

process.env.SEXYVAL_QUIET = '1';

const assets = { agent: (id?: string) => (id ? { id, name: `agent-${id.slice(0, 4)}` } : undefined), mapName: (m?: string) => m?.split('/').pop(), rank: (t: unknown) => ({ tier: Number(t), name: `tier ${t}` }) } as any;
const catalog = { browse: { seasons: [] as any[] }, catalog: { cards: [], titles: [] } } as any;

/** A 10-player roster against the mock, the way Live loads it at Match Found. */
describe('Live roster loading against the mock', { timeout: 30_000 }, () => {
  let mock: MockHandle;
  let dir: string;
  const roster = [ME, PERSONA.at, PERSONA.below, PERSONA.excluded, PERSONA.trackerPrivate, ...Array.from({ length: 5 }, (_, i) => uuid(`speed-${i}`))];

  const rig = async () => {
    const session = new RiotSession({ lockfilePath: mock.lockfilePath, shooterLogPath: path.join(os.tmpdir(), 'sexyval-no-log'), overrideGlz: `${mock.base}/glz`, overridePd: `${mock.base}/pd`, overrideShared: `${mock.base}/shared`, loadCache: async () => ({}) });
    const api = new RiotApi(session, () => undefined);
    await session.ensure();
    const history = new HistoryService(api, assets, path.join(dir, 'matches'), () => undefined);
    const mmr = new MmrService(api, assets, catalog, () => undefined, path.join(dir, 'rank-cache.json'));
    return { api, history, mmr };
  };

  beforeAll(async () => {
    mock = await startMockServer({ quiet: true, lockDir: path.join(os.tmpdir(), `sexyval-test-speed-${process.pid}`) });
    mock.setPhase('noval');
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sexyval-speed-'));
  });
  afterAll(async () => {
    await mock.close();
    // The rank / last-5 disk caches write 2 s after a lookup; let that land before deleting the folder.
    await new Promise((r) => setTimeout(r, 2500));
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('ranks of players who arrive later jump ahead of match details already queued', async () => {
    const r = await rig();
    const before = mock.requests.length;
    // Agent select: your team's history is loading (lists answered, 25 match details queued)...
    const allies = roster.slice(0, 5);
    const enemies = roster.slice(5);
    for (const p of allies) r.history.ensure(p);
    const queued = Date.now() + 10_000;
    while (Date.now() < queued && r.api.pdLimiter.pending < 15) await new Promise((x) => setTimeout(x, 5));
    expect(r.api.pdLimiter.pending).toBeGreaterThanOrEqual(15);
    // ...when the match loads and the other five ids arrive.
    const mark = mock.requests.length;
    for (const p of enemies) r.mmr.ensure(p);
    const end = Date.now() + 20_000;
    while (Date.now() < end && (enemies.some((p) => r.mmr.get(p)?.status !== 'done') || allies.some((p) => r.history.get(p).status !== 'done'))) await new Promise((x) => setTimeout(x, 50));
    const calls = mock.requests.slice(mark).map((c) => c.split(' ')[1]);
    const lastRank = Math.max(...enemies.map((p) => calls.findIndex((c) => c.startsWith(`/pd/mmr/v1/players/${p}`))));
    expect(lastRank).toBeGreaterThanOrEqual(0);
    // Only details already holding one of the 4 limiter slots can go out before the last new rank read.
    expect(calls.slice(0, lastRank).filter((c) => c.startsWith('/pd/match-details/')).length).toBeLessThanOrEqual(4);
    expect(mock.requests.slice(before).filter((c) => c.includes('/pd/match-details/')).length).toBeGreaterThanOrEqual(20);
  });

  it('a new session shows cached ranks and last five before the network answers', async () => {
    await new Promise((x) => setTimeout(x, 2300)); // the disk caches write after 2 s
    const r = await rig();
    mock.setPhase('noval');
    const ally = PERSONA.at; // last five loaded in the first test
    const enemy = roster[7]; // rank loaded in the first test
    // Stall pd so nothing fresh can arrive while we look.
    r.api.pdLimiter.pause(3000);
    r.mmr.ensure(enemy);
    r.history.ensure(ally);
    const end = Date.now() + 2000;
    while (Date.now() < end && !(r.history.get(ally).matches.length && r.mmr.get(enemy)?.status === 'done')) await new Promise((x) => setTimeout(x, 20));
    expect(r.mmr.get(enemy)).toMatchObject({ status: 'done' });
    expect(r.history.get(ally).status).toBe('loading');
    expect(r.history.get(ally).matches.length).toBe(5);
  });
});
