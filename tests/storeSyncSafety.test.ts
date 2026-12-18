import { expect, it, vi } from 'vitest';
import { StoreSync, type StoreSyncDeps } from '../core/services/storeSync';
import { result } from './platform/memory';

vi.mock('../core/io', () => ({ log: { info: vi.fn(), warn: vi.fn() } }));

function setup() {
  const saved = [{ id: 'slot', puuid: 'A', region: 'ap', label: 'A', status: 'ok' }];
  const storefrontFor = vi.fn(async () => result(200, {}));
  const record = vi.fn();
  const sync = new StoreSync({
    accounts: { signedIn: () => saved, tokensFor: async () => ({ accessToken: 'test', entitlement: 'test' }) },
    activePuuid: () => 'B',
    api: { session: { version: 'test' }, storefrontFor },
    archive: { knownEnds: () => [], ingest: () => ({ newBundles: [] }), bundles: () => [] },
    assets: {}, prices: { record }, onChange: () => undefined,
  } as unknown as StoreSyncDeps);
  return { sync, saved, storefrontFor, record };
}

it('skips a saved player removed while waiting for tokens', async () => {
  const { sync, saved, storefrontFor } = setup();
  try {
    const pending = sync.syncOthers('tokens');
    saved.length = 0;
    await pending;
    expect(storefrontFor).not.toHaveBeenCalled();
    expect(sync.accountStatus.size).toBe(0);
  } finally { sync.stop(); }
});

it('discards a response after removal without touching prices or status', async () => {
  const { sync, saved, storefrontFor, record } = setup();
  storefrontFor.mockImplementation(async () => {
    saved.length = 0;
    return result(200, {});
  });
  try {
    await sync.syncOthers('tokens');
    expect(record).not.toHaveBeenCalled();
    expect(sync.accountStatus.size).toBe(0);
  } finally { sync.stop(); }
});
