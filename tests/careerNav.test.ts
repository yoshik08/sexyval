import { beforeAll, describe, expect, it, vi } from 'vitest';

// The helpers live in CareerScreen.tsx. tsconfig.test.json has no JSX, so the module is typed here; vitest compiles
// the .tsx itself. Its api module reads window.sexyval on import.
interface Career {
  playerOpen: (query: string, at: { inPlace: boolean; mine: (string | undefined)[] }) => 'none' | 'push' | 'here';
  canRestorePushed: (p: { view?: string; query?: string } | null | undefined) => boolean;
}
let playerOpen: Career['playerOpen'];
let canRestorePushed: Career['canRestorePushed'];
beforeAll(async () => {
  vi.stubGlobal('window', { sexyval: {} });
  // @ts-expect-error TS6142: a .tsx module without --jsx in the test tsconfig.
  const m = (await import('../renderer/src/mobile/CareerScreen')) as Career;
  ({ playerOpen, canRestorePushed } = m);
}, 60_000); // compiling the whole screen is slow while other suites run

const tab = { inPlace: false, mine: ['me-puuid', 'Yoshik#0808'] };
const pushed = { inPlace: true, mine: ['me-puuid', undefined] };

describe('Career player routing (2.3.1)', () => {
  it('opens anyone else from the Career tab as a pushed screen', () => {
    expect(playerOpen('Someone#EUW', tab)).toBe('push');
    expect(playerOpen('  stranger-puuid ', tab)).toBe('push');
  });
  it('keeps the tab on you when you open yourself or nothing', () => {
    expect(playerOpen('me-puuid', tab)).toBe('none');
    expect(playerOpen('yoshik#0808', tab)).toBe('none');
    expect(playerOpen('   ', tab)).toBe('none');
  });
  it('swaps the player in place inside a pushed player screen', () => {
    expect(playerOpen('Other#NA1', pushed)).toBe('here');
    expect(playerOpen('me-puuid', pushed)).toBe('here');
    expect(playerOpen('', pushed)).toBe('none');
  });
  it('opens a hidden player (by puuid) the same way as a named one', () => {
    expect(playerOpen('hidden-puuid', tab)).toBe('push');
  });
});

describe('process-death restore of pushed screens', () => {
  it('restores a player screen only with its player', () => {
    expect(canRestorePushed({ view: 'profiles', query: 'Someone#EUW' })).toBe(true);
    expect(canRestorePushed({ view: 'profiles' })).toBe(false);
    expect(canRestorePushed({ view: 'profiles', query: ' ' })).toBe(false);
  });
  it('restores other pushed screens as before', () => {
    expect(canRestorePushed({ view: 'collection' })).toBe(true);
    expect(canRestorePushed(null)).toBe(false);
    expect(canRestorePushed({})).toBe(false);
  });
});
