import { afterEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HistoryService, NameService } from '../main/services/history';
import { HttpError } from '../core/platform';
import { liveName } from '../shared/pregameRoster';
import type { PlayerRow } from '../shared/types';

afterEach(() => { vi.useRealTimers(); });

it('backs off after errors and keeps the rate limit cooldown', async () => {
  vi.useFakeTimers();
  const names = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new HttpError(429, '/name-service', ''))
    .mockResolvedValueOnce({ json: [{ Subject: 'p', GameName: 'Returned' }] });
  const service = new NameService({ names } as never, () => {});
  service.request(['p']);
  await vi.advanceTimersByTimeAsync(2100);
  service.request(['p']);
  await vi.advanceTimersByTimeAsync(9000);
  service.request(['p']);
  await vi.advanceTimersByTimeAsync(22000);
  expect(names).toHaveBeenCalledTimes(2);
  service.request(['p']);
  await vi.advanceTimersByTimeAsync(1);
  expect(service.get('p')?.name).toBe('Returned');
});

it('uses the matching player in saved details without more Riot calls or a guessed current ID', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'live-label-'));
  const matches = path.join(root, 'matches');
  await fs.mkdir(matches);
  const rows = ['m1', 'm2'].map(matchId => ({ matchId, trs: 500 }));
  await fs.writeFile(path.join(root, 'last5-summaries-v1.json'), JSON.stringify({ p: { at: 10, rows } }));
  await fs.writeFile(path.join(matches, 'm1.v2.json'), JSON.stringify({ matchId: 'm1', players: [
    { subject: 'other', gameName: 'Wrong' }, { subject: 'p', gameName: 'Latest' },
  ] }));
  await fs.writeFile(path.join(matches, 'm2.v2.json'), JSON.stringify({ matchId: 'm2', players: [{ subject: 'p', gameName: 'Older' }] }));
  const api = { history: vi.fn().mockRejectedValue(new Error('network unavailable')), matchDetails: vi.fn() };
  const history = new HistoryService(api as never, { agent: () => undefined, mapName: () => '' } as never, matches, () => {});
  try {
    await history.getDetails('m2', { cachedOnly: true }); // Older game already in memory.
    history.ensure('p');
    await vi.waitFor(() => expect(history.get('p').status).toBe('error'));
    await vi.waitFor(() => expect(history.recentName('p')).toBe('Latest'));
    expect(history.recentName('other')).toBeUndefined();
    expect(api.matchDetails).not.toHaveBeenCalled();
    const row: PlayerRow = { puuid: 'p', isMe: false, incognito: true, teamId: 'Red', nameUnavailable: true,
      recentName: history.recentName('p'), last5: history.get('p') };
    expect(liveName(row)).toBe('Latest · Recent');
    expect(row.name).toBeUndefined();
    expect(liveName({ ...row, name: 'Current' })).toBe('Current');
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
