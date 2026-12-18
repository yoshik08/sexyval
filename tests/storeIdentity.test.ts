import { expect, it, vi } from 'vitest';
import { RiotApi } from '../core/riot/api';
import type { RiotSession } from '../core/riot/session';
import { result } from './platform/memory';

const http = vi.hoisted(() => vi.fn());
vi.mock('../core/io', () => ({ httpRequest: http, log: { warn: vi.fn() }, safePath: (url: string) => url }));

function setup() {
  http.mockReset();
  const session = {
    puuid: 'A',
    base: () => 'https://mock',
    headers: () => ({ Authorization: session.puuid }),
    invalidateAuth: vi.fn(),
    refreshAuth: vi.fn(async () => undefined),
  };
  return { session, api: new RiotApi(session as unknown as RiotSession, () => undefined) };
}

it('never sends a queued storefront or wallet with the next account’s headers', async () => {
  const { session, api } = setup();
  const busy = Array.from({ length: 4 }, () => api.pdLimiter.schedule(async () => undefined));
  http.mockResolvedValue(result(200, {}));
  const pending = Promise.allSettled([api.storefront('A'), api.wallet('A')]);
  session.puuid = 'B';
  await Promise.all(busy);
  expect((await pending).map((r) => r.status)).toEqual(['rejected', 'rejected']);
  expect(http).not.toHaveBeenCalled();
  await api.storefront('B');
  expect(http).toHaveBeenCalledTimes(1);
});

it('refreshes once on a self-only rejection and retries v3 with the new credentials', async () => {
  const { session, api } = setup();
  session.refreshAuth.mockImplementation(async () => { session.headers = () => ({ Authorization: 'renewed' }); });
  http.mockResolvedValueOnce(result(403, { errorCode: 'NONSELF_OPERATION' })).mockResolvedValue(result(200, {}));
  expect((await api.storefront('A')).source).toBe('v3 POST');
  expect(session.refreshAuth).toHaveBeenCalledTimes(1);
  expect(http.mock.calls[1][1].headers.Authorization).toBe('renewed');
});

it('leaves unrelated 403 responses on the existing fallback path', async () => {
  const { session, api } = setup();
  http.mockResolvedValueOnce(result(403, { errorCode: 'OTHER' })).mockResolvedValue(result(200, {}));
  expect((await api.storefront('A')).source).toContain('v2 GET');
  expect(session.refreshAuth).not.toHaveBeenCalled();
});

it('shares one refresh across simultaneous store and wallet rejections', async () => {
  const { session, api } = setup();
  const rejected = result(403, { errorCode: 'NONSELF_OPERATION' });
  http.mockResolvedValueOnce(rejected).mockResolvedValueOnce(rejected).mockResolvedValue(result(200, {}));
  const [shop, wallet] = await Promise.all([api.storefront('A'), api.wallet('A')]);
  expect(shop.source).toBe('v3 POST');
  expect(wallet.status).toBe(200);
  expect(session.refreshAuth).toHaveBeenCalledTimes(1);
  expect(http).toHaveBeenCalledTimes(4);
});
