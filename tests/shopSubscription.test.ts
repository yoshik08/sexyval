import { describe, expect, it, vi } from 'vitest';
import { playerShop, subscribeShop } from '../shared/shopSubscription';
import type { ShopView } from '../shared/types';

const a: ShopView = { status: 'done', puuid: 'a', daily: [], wallet: { vp: 111, rad: 0, kc: 0 } };
const b: ShopView = { ...a, puuid: 'b', wallet: { vp: 222, rad: 0, kc: 0 } };

describe('mobile store subscription', () => {
  it('keeps the newer push even if the first read returns later', async () => {
    let push!: (view: ShopView) => void;
    const receive = vi.fn();
    const stop = subscribeShop({
      getShop: async () => a,
      onShop(cb) { push = cb; return () => undefined; },
    }, receive);
    push(b);
    await Promise.resolve();
    expect(receive.mock.calls).toEqual([[b]]);
    stop();
  });

  it('ignores the pending snapshot after leaving and unsubscribes', async () => {
    const receive = vi.fn();
    const off = vi.fn();
    subscribeShop({ getShop: async () => a, onShop: () => off }, receive)();
    await Promise.resolve();
    expect(off).toHaveBeenCalledOnce();
    expect(receive).not.toHaveBeenCalled();
  });

  it('shows a recoverable error when the first read fails', async () => {
    const receive = vi.fn();
    const stop = subscribeShop({ getShop: async () => { throw new Error('private'); }, onShop: () => () => undefined }, receive);
    await Promise.resolve();
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({ status: 'error', error: expect.stringContaining('Refresh') }));
    stop();
  });

  it('does not display a previous or unowned wallet under a new player name', () => {
    expect(playerShop(a, 'a')).toBe(a);
    expect(playerShop(a, 'b')).toBeNull();
    expect(playerShop(b, undefined)).toBeNull();
    expect(playerShop({ ...a, puuid: undefined, status: 'loading' }, 'b')).toBeNull();
    const empty: ShopView = { status: 'loading', daily: [], wallet: null };
    expect(playerShop(empty, 'b')).toBe(empty);
  });
});
