// HTTP 403 NONSELF_OPERATION after an account switch (Android audit, AND-001). The store's own calls were fixed in
// 5ed9025 (they re-check their owner before each send), but every other self-only pd read builds its URL with the
// active puuid when it is called and reads the headers only when the pd limiter lets it go. A switch in between sent
// account A's puuid with account B's token: Riot answers 403 NONSELF_OPERATION, the screen shows an error, and the
// forced token refresh it triggered blocked the next real 401 refresh for 30 s.
// Runs against the mock server, which now binds each sign-in token to its account like Riot.
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMockServer, type MockHandle } from '../mock/server';
import { ME } from '../mock/data';
import { ALT, SIGNIN_ACCOUNTS } from '../mock/extra';
import { RiotSession } from '../main/riot/session';
import { ITEM_TYPES, RiotApi } from '../main/riot/api';

const ENT = 'eyJhbGciOiJSUzI1NiJ9.eyJtb2NrIjp0cnVlfQ.bW9ja3NpZw';

function phone(mock: MockHandle) {
  let active = SIGNIN_ACCOUNTS.me;
  const session = new RiotSession({
    lockfilePath: path.join(os.tmpdir(), 'no-such-lockfile'),
    overridePd: `${mock.base}/pd`,
    overrideGlz: `${mock.base}/glz`,
    overrideShared: `${mock.base}/shared`,
    loadCache: async () => ({ version: 'release-09.10-shipping-1-1' }),
    signin: {
      hasAccount: () => true,
      reauth: async () => true,
      getTokens: async () => ({ accessToken: active.token, entitlement: ENT, subject: active.puuid, region: 'eu', label: `${active.name}#${active.tag}` }),
    },
  });
  return { session, use: (k: 'me' | 'alt') => (active = SIGNIN_ACCOUNTS[k]) };
}

describe('self-only pd reads queued across an account switch (mock server)', () => {
  let mock: MockHandle;
  beforeAll(async () => {
    mock = await startMockServer({ quiet: true, lockDir: path.join(os.tmpdir(), `sexyval-test-nonself-${process.pid}`) });
    mock.setPhase('idle');
  });
  afterAll(() => mock.close());

  it('the mock refuses another player’s store with NONSELF_OPERATION, like Riot', async () => {
    const { session, use } = phone(mock);
    use('alt');
    await session.ensure();
    const res = await fetch(`${mock.base}/pd/store/v1/wallet/${ME}`, { headers: session.headers() });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { errorCode?: string }).errorCode).toBe('NONSELF_OPERATION');
  });

  it('never sends a queued read for account A with account B’s token', async () => {
    const { session, use } = phone(mock);
    await session.ensure();
    const api = new RiotApi(session, () => undefined);
    // The pd limiter is busy (a Career page, a Live roster), so these wait in line.
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const busy = Array.from({ length: 4 }, () => api.pdLimiter.schedule(() => gate));
    const before = mock.requests.length;
    const queued = Promise.allSettled([api.ownedItems(ITEM_TYPES.skins), api.loadout(), api.contracts(), api.accountXp(), api.dailyTicket()]);
    // The player switches to account B while they wait.
    use('alt');
    await session.ensure();
    expect(session.puuid).toBe(ALT);
    open();
    await Promise.all(busy);
    const results = await queued;
    const sent = mock.requests.slice(before);
    // Nothing for A went out on B's token: each request either waited for nothing (A is gone) or ran for B.
    expect(sent.filter((r) => r.includes(ME))).toEqual([]);
    for (const r of results) {
      if (r.status === 'fulfilled') expect(r.value.status).not.toBe(403);
    }
  });
});
