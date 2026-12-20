import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { TabHold } from '../main/tabHold';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
vi.mock('node:fs', () => ({ default: { existsSync: () => true } }));

it('reads only Tab and ignores output from a stopped watcher across matches', () => {
  const helper = () => Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn() });
  const prev = helper();
  const next = helper();
  spawn.mockReturnValueOnce(prev).mockReturnValueOnce(next);
  const change = vi.fn();
  const tab = new TabHold('stretch.exe', change);
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' } }));
  try {
    tab.start();
    tab.start();
    expect(spawn).toHaveBeenCalledOnce();
    expect(spawn.mock.calls[0][1]).toEqual(['keywatch', '9', 'VALORANT-Win64-Shipping', String(process.pid), '25']);
    prev.stdout.write('1\r');
    expect(change).not.toHaveBeenCalled();
    prev.stdout.write('\n');
    expect(tab.isHeld).toBe(true);
    tab.stop();
    expect(prev.kill).toHaveBeenCalledOnce();
    tab.start();
    prev.stdout.write('1\n');
    expect(tab.isHeld).toBe(false);
    next.stdout.write('1\n');
    prev.emit('exit');
    expect(tab.isHeld).toBe(true);
    next.emit('exit');
    expect(change.mock.calls).toEqual([[true], [false], [true], [false]]);
  } finally {
    tab.stop();
    vi.unstubAllGlobals();
  }
});
