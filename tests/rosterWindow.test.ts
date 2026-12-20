import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState, Settings } from '../shared/types';
import { LOADING_FALLBACK_MS } from '../shared/rosterOverlay';
import { RosterOverlay } from '../main/rosterOverlay';

const mock = vi.hoisted(() => ({
  load: vi.fn(async () => {}),
  show: vi.fn(),
  render: vi.fn(async (_script: string) => {}),
}));

vi.mock('electron', () => ({
  screen: { getAllDisplays: () => [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }] },
  BrowserWindow: class {
    webContents = { executeJavaScript: mock.render, setWindowOpenHandler() {}, on() {} };
    loadURL = mock.load;
    showInactive = mock.show;
    isDestroyed() { return false; }
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    setBounds() {}
    moveTop() {}
    hide() {}
    destroy() {}
    on() {}
  },
}));

const game = (patch = {}) => ({
  phase: 'ingame', conn: { status: 'connected' },
  coregame: { matchId: 'M1', myTeam: [], enemyTeam: [{ puuid: 'p', incognito: true, name: 'Mint' }], ...patch },
} as unknown as AppState);

function setup() {
  vi.useFakeTimers();
  const watch = vi.fn();
  const overlay = new RosterOverlay(() => ({ overlayDisplay: 1, overlayTab: true, overlayRanks: true } as Settings), watch);
  return { overlay, watch };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('roster window', () => {
  it('cancels a pending first render if Tab is released before the page loads', async () => {
    const { overlay } = setup();
    let ready!: () => void;
    mock.load.mockImplementationOnce(() => new Promise<void>((resolve) => { ready = resolve; }));
    overlay.update(game({ roundsPlayed: 1 }));
    overlay.setTab(true);
    overlay.setTab(false);
    ready();
    await vi.advanceTimersByTimeAsync(1);
    expect(mock.show).not.toHaveBeenCalled();
    expect(overlay.webContents).toBeNull();
    overlay.destroy();
  });

  it('preserves the loading deadline across temporary errors and lets Tab work after expiry', async () => {
    const { overlay, watch } = setup();
    overlay.update(game());
    await vi.advanceTimersByTimeAsync(LOADING_FALLBACK_MS - 1);
    expect(mock.render.mock.calls.at(-1)?.[0]).toContain('"name":"Mint"');
    const error = game();
    error.conn.status = 'error';
    overlay.update(error);
    expect(watch).toHaveBeenLastCalledWith(false);
    await vi.advanceTimersByTimeAsync(10);
    overlay.update(game());
    await vi.advanceTimersByTimeAsync(1);
    expect(overlay.webContents).toBeNull();
    overlay.setTab(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(mock.render.mock.calls.at(-1)?.[0]).toContain('"panel":"scoreboard"');
    overlay.setTab(false);
    expect(overlay.webContents).toBeNull();
    overlay.destroy();
  });

  it('keeps a finished panel closed until the match changes and skips deathmatch', async () => {
    const { overlay, watch } = setup();
    overlay.update(game({ roundsPlayed: 1 }));
    overlay.update(game({ loading: true }));
    await vi.advanceTimersByTimeAsync(1);
    expect(mock.show).not.toHaveBeenCalled();
    overlay.update(game({ matchId: 'M2' }));
    await vi.advanceTimersByTimeAsync(1);
    expect(mock.show).toHaveBeenCalledOnce();
    overlay.update(game({ matchId: 'M3', ffa: true }));
    expect(watch).toHaveBeenLastCalledWith(false);
    expect(overlay.webContents).toBeNull();
    overlay.destroy();
  });
});
