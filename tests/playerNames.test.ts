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
