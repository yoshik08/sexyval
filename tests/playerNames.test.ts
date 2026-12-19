import { expect, it, vi } from 'vitest';
import { NameService } from '../core/services/history';

it('shares live lookups, backs off omitted names and recovers on the next batch', async () => {
  vi.useFakeTimers();
  try {
    const names = vi.fn().mockResolvedValueOnce({ json: [{ Subject: 'a', GameName: 'MiXeD', TagLine: '0042' }] })
      .mockResolvedValueOnce({ json: [{ Subject: 'b', GameName: 'Second', TagLine: 'ALT' }] });
    const service = new NameService({ names } as any, () => undefined);
    service.request(['a', 'b']);
    vi.advanceTimersByTime(120);
    service.request(['a', 'b']);
    await vi.advanceTimersByTimeAsync(500);
    expect(service.get('a')).toEqual({ name: 'MiXeD', tag: '0042' });
    expect(service.unavailable('b')).toBe(true);
    service.request(['b']);
    await vi.advanceTimersByTimeAsync(30000);
    expect(names).toHaveBeenCalledTimes(1);
    service.request(['a', 'b']);
    await vi.advanceTimersByTimeAsync(150);
    expect(names).toHaveBeenLastCalledWith(['b']);
    expect(service.get('b')?.name).toBe('Second');
    expect(service.unavailable('b')).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('matches saved names to the active account and rejects a late userinfo response after switching', async () => {
  let generation = 1;
  const session = { puuid: 'first', get generation() { return generation; }, isCurrent: (g: number) => generation === g };
  const api = { session, names: async () => ({ json: [] }) };
  const names = new NameService(api as never, () => undefined, {
    saved: (id) => id === 'second' ? { name: 'Other', tag: '002' } : undefined,
    userinfo: async () => ({ sub: 'first', acct: { game_name: 'First', tag_line: '001' } }),
  });
  names.request(['first']);
  session.puuid = 'second';
  generation++;
  await Promise.resolve();
  expect(names.get('first')).toBeUndefined();
  expect(names.get('second')).toEqual({ name: 'Other', tag: '002' });
  session.puuid = 'first';
  generation++;
  expect(names.get('first')).toBeUndefined();
  await names.waitFor(['first']);
  expect(names.get('first')).toEqual({ name: 'First', tag: '001' });
  expect(names.get('second')).toBeUndefined();
});

it('ignores userinfo for a different subject even in the same session', async () => {
  const session = { puuid: 'self', generation: 1, isCurrent: () => true };
  const names = new NameService({ session, names: async () => ({ json: [] }) } as never, () => undefined, {
    saved: () => undefined,
    userinfo: async () => ({ sub: 'other', acct: { game_name: 'Wrong', tag_line: '000' } }),
  });
  await names.waitFor(['self']);
  expect(names.get('self')).toBeUndefined();
});
