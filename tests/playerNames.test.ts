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

it('retries just the four missing Deathmatch names and accepts only matching subjects', async () => {
  vi.useFakeTimers();
  try {
    const ids = Array.from({ length: 12 }, (_, i) => 'player-' + (i + 1));
    const missed = [ids[5], ids[7], ids[9], ids[11]];
    const names = vi.fn()
      .mockResolvedValueOnce({ json: [
        ...ids.filter(id => !missed.includes(id)).map(Subject => ({ Subject, GameName: 'First' })),
        { Subject: missed[0], GameName: '  ' }, { Subject: 'other', GameName: 'Outside' },
      ] })
      .mockResolvedValueOnce({ json: missed.map(subject => ({ subject, gameName: 'Recovered', tagLine: '123' })) });
    const service = new NameService({ names } as never, () => {});
    service.request(ids);
    await vi.advanceTimersByTimeAsync(1);
    expect(ids.filter(id => service.unavailable(id))).toEqual(missed);
    expect(service.get('other')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    service.request(ids);
    await vi.advanceTimersByTimeAsync(1000);
    expect(names).toHaveBeenCalledTimes(1);
    service.request(ids);
    service.request(ids);
    await vi.advanceTimersByTimeAsync(1);
    expect(names).toHaveBeenCalledTimes(2);
    expect(names).toHaveBeenLastCalledWith(missed);
    expect(ids.filter(id => service.unavailable(id))).toEqual([]);
    expect(service.get(missed[0])).toEqual({ name: 'Recovered', tag: '123' });
    expect(service.get(ids[0])?.name).toBe('First');
  } finally {
    vi.useRealTimers();
  }
});

it('drops late name results and cooldowns after changing accounts', async () => {
  vi.useFakeTimers();
  try {
    const session = { generation: 1 };
    let finish!: (value: unknown) => void;
    const names = vi.fn().mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ json: [{ Subject: 'a', GameName: 'Current' }] });
    const service = new NameService({ session, names } as never, () => {});
    service.request(['a']);
    await vi.advanceTimersByTimeAsync(1);
    session.generation++;
    service.request(['a']);
    await vi.advanceTimersByTimeAsync(1);
    finish({ json: [{ Subject: 'a', GameName: 'Stale' }] });
    await vi.advanceTimersByTimeAsync(1);
    expect(service.get('a')?.name).toBe('Current');
    session.generation++;
    expect(service.get('a')).toBeUndefined();
    expect(service.entries()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});
