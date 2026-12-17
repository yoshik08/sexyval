// Career's endless list (Android 2.3) against the mock Riot server: your 130 matches page through profile:more's
// service in 20s, through the real RiotApi (pd limiter; the mock answers every 17th match detail with a 429) and
// HistoryService, to the end of history.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { startMockServer, type MockHandle } from '../mock/server';
import { career, ME_OLDER_MATCHES } from '../mock/career';
import { ME } from '../mock/data';
import { RiotSession } from '../main/riot/session';
import { RiotApi } from '../main/riot/api';
import { HistoryService, NameService } from '../main/services/history';
import { ProfileService } from '../main/services/profiles';
import { HISTORY_FIRST_PAGE } from '../shared/last5';

process.env.SEXYVAL_QUIET = '1';

const assets = { agent: (id?: string) => (id ? { id, name: `agent-${id.slice(0, 4)}` } : undefined), mapName: (m?: string) => m?.split('/').pop(), rank: (t: unknown) => ({ tier: Number(t), name: `tier ${t}` }) } as any;
const catalog = { browse: { seasons: [] as any[] }, catalog: { cards: [], titles: [] } } as any;

describe('Career paging against the mock', { timeout: 60_000 }, () => {
  let mock: MockHandle;
  let api: RiotApi;
  let dir: string;
  let profiles: ProfileService;

  beforeAll(async () => {
    mock = await startMockServer({ quiet: true, lockDir: path.join(os.tmpdir(), `sexyval-test-cp-${process.pid}`) });
    // Valorant running: region and version come from its session (no valorant-api.com needed).
    mock.setPhase('idle');
    const session = new RiotSession({ lockfilePath: mock.lockfilePath, shooterLogPath: path.join(os.tmpdir(), 'sexyval-no-log'), overrideGlz: `${mock.base}/glz`, overridePd: `${mock.base}/pd`, overrideShared: `${mock.base}/shared`, loadCache: async () => ({}) });
    api = new RiotApi(session, () => undefined);
    await session.ensure();
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sexyval-cp-'));
    const history = new HistoryService(api, assets, path.join(dir, 'matches'), () => undefined);
    profiles = new ProfileService(api, assets, catalog, history, new NameService(api, () => undefined));
  });
  afterAll(async () => {
    await mock.close();
    await new Promise((r) => setTimeout(r, 300));
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('the mock persona has 120+ matches, the newest 52 unchanged', () => {
    const acts: [string, string] = ['a0', 'a1'];
    const list = career(ME, acts, 1_000_000_000_000, 'normal', 'off');
    expect(list.length).toBe(52 + ME_OLDER_MATCHES);
    expect(list.length).toBeGreaterThanOrEqual(120);
    for (let i = 1; i < list.length; i++) expect(list[i].start).toBeLessThan(list[i - 1].start);
    expect(new Set(list.map((m) => m.id)).size).toBe(list.length);
  });

  it('pages every match to the end, one history request per page, no duplicates', async () => {
    const before = mock.requests.length;
    const first = await profiles.profile(ME, { count: HISTORY_FIRST_PAGE });
    const seen = new Set(first.matches.map((m) => m.matchId));
    let next = HISTORY_FIRST_PAGE;
    let pages = 0;
    let done = false;
    while (!done && pages < 20) {
      const p = await profiles.more(ME, { startIndex: next, queue: '' });
      for (const m of p.matches) {
        expect(seen.has(m.matchId)).toBe(false);
        if (m.queueId === 'competitive') expect(m.rrChange, `RR for ${m.matchId}`).toBeTypeOf('number');
        seen.add(m.matchId);
      }
      next = p.nextIndex;
      done = p.done;
      pages++;
    }
    const total = 52 + ME_OLDER_MATCHES;
    expect(done).toBe(true);
    expect(next).toBe(total);
    expect(seen.size).toBe(total);
    expect(pages).toBe(Math.ceil((total - HISTORY_FIRST_PAGE) / 20));
    const historyCalls = mock.requests.slice(before).filter((r) => r.includes('/match-history/'));
    expect(historyCalls).toHaveLength(1 + pages);

    // Scrolling back over the same pages: details come from the cache, only the history list is asked again.
    const again = mock.requests.length;
    await profiles.more(ME, { startIndex: HISTORY_FIRST_PAGE, queue: '' });
    expect(mock.requests.slice(again).filter((r) => r.includes('/match-details/'))).toHaveLength(0);
  });

  it('older competitive rows carry RR; the competitive queue pages too', async () => {
    const p = await profiles.more(ME, { startIndex: 60, queue: 'competitive' });
    expect(p.matches.length).toBeGreaterThan(0);
    expect(p.matches.every((m) => m.queueId === 'competitive')).toBe(true);
    expect(p.matches.filter((m) => m.rrChange != null).length).toBeGreaterThan(0);
    const five = await profiles.more(ME, { startIndex: 0, queue: 'competitive', count: 5 });
    expect(five.matches).toHaveLength(5);
    expect(five.done).toBe(false);
  });
});
