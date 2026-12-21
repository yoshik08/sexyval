import { describe, expect, it } from 'vitest';
import { fitCanvas, LOADING_FALLBACK_MS, LOADING_MAX_MS, overlayRow, presenceLoading, showLoadingPanel } from '../shared/rosterOverlay';
import type { PlayerRow } from '../shared/types';

const base: PlayerRow = { puuid: 'p1', incognito: false, isMe: false, teamId: 'Red', last5: { status: 'idle', matches: [] } };
const gold = { tier: 13, name: 'Gold 2', icon: 'svasset://g2' };
const asc = { tier: 22, name: 'Ascendant 2', icon: 'svasset://a2' };

describe('fitCanvas', () => {
  it('fills a 16:9 display', () => {
    expect(fitCanvas({ width: 1920, height: 1080 })).toEqual({ x: 0, y: 0, scale: 1 });
    expect(fitCanvas({ width: 2560, height: 1440 })).toEqual({ x: 0, y: 0, scale: 2560 / 1920 });
  });
  it('centres the canvas on wider and taller displays', () => {
    const wide = fitCanvas({ width: 3440, height: 1440 });
    expect(wide.scale).toBeCloseTo(1440 / 1080);
    expect(wide.x).toBe(Math.round((3440 - 1920 * wide.scale) / 2));
    expect(wide.y).toBe(0);
    const tall = fitCanvas({ width: 1920, height: 1200 });
    expect(tall).toEqual({ x: 0, y: 60, scale: 1 });
  });
});

describe('overlayRow', () => {
  it('shows rank, RR and peak once Riot answered', () => {
    const r = overlayRow({ ...base, name: 'DR MINT', tag: 'x', accountLevel: 212, mmr: { status: 'done', current: { rank: gold, rr: 47 }, peak: { rank: asc, act: 'E9A2' } }, partyGroup: { id: 'x', size: 2, index: 1 } });
    expect(r).toMatchObject({ name: 'DR MINT', rank: { name: 'Gold 2', tier: 13 }, rr: 47, peak: { name: 'Ascendant 2', act: 'E9A2' }, loading: false, unrated: false, level: 212, party: 'B' });
  });
  it('keeps the lobby rank while the lookup is on its way', () => {
    const r = overlayRow({ ...base, name: 'fool4you', rank: gold, mmr: { status: 'loading' } });
    expect(r.loading).toBe(true);
    expect(r.rank?.name).toBe('Gold 2');
    expect(r.rr).toBeUndefined();
  });
  it('says unrated when Riot has no rank this act', () => {
    const r = overlayRow({ ...base, name: 'WindScar', mmr: { status: 'done', peak: {} } });
    expect(r).toMatchObject({ unrated: true, loading: false });
    expect(r.rank).toBeUndefined();
    expect(r.peak).toBeUndefined();
  });
  it('keeps every supplied field when the incognito flag changes', () => {
    const player = { ...base, name: 'Mint', mmr: { status: 'done' as const, current: { rank: gold, rr: 0 }, peak: { rank: asc } } };
    const row = overlayRow({ ...player, incognito: true });
    expect(row).toEqual(overlayRow(player));
    expect(row).toMatchObject({ name: 'Mint', rank: { tier: 13 }, rr: 0, peak: { tier: 22 } });
  });
  it('uses a display label without losing rank when Riot omits a name', () => {
    const r = overlayRow({ ...base, incognito: true, nameUnavailable: true, mmr: { status: 'done', current: { rank: gold, rr: 3 } } });
    expect(r.name).toBe('Player');
    const p = { ...base, nameUnavailable: true, rosterNumber: 6 };
    expect(overlayRow(p).name).toBe('Player 6');
    const withAgent = { ...p, agent: { id: 'agent', name: 'Waylay' } };
    expect(overlayRow(withAgent).name).toBe('Waylay');
    expect(overlayRow({ ...withAgent, recentName: 'Old' }).name).toBe('Old · Recent');
    expect(overlayRow({ ...withAgent, recentName: 'Old', name: 'Now' }).name).toBe('Now');
    expect(r.rank?.name).toBe('Gold 2');
  });
});

describe('loading screen', () => {
  it('reads the presence field in both layouts', () => {
    expect(presenceLoading({ partyPresenceData: { partyOwnerMatchCurrentTeam: '' } })).toBe(true);
    expect(presenceLoading({ partyOwnerMatchCurrentTeam: 'Blue' })).toBe(false);
    expect(presenceLoading({ matchPresenceData: {} })).toBeUndefined();
    expect(presenceLoading(null)).toBeUndefined();
  });
  it('shows while loading, falls back to a timer, and never after round one', () => {
    expect(showLoadingPanel({ sinceMatchMs: 50_000, loading: true })).toBe(true);
    expect(showLoadingPanel({ sinceMatchMs: 1000, loading: false })).toBe(false);
    expect(showLoadingPanel({ sinceMatchMs: LOADING_FALLBACK_MS - 1 })).toBe(true);
    expect(showLoadingPanel({ sinceMatchMs: LOADING_FALLBACK_MS + 1 })).toBe(false);
    expect(showLoadingPanel({ sinceMatchMs: LOADING_MAX_MS + 1, loading: true })).toBe(false);
    expect(showLoadingPanel({ sinceMatchMs: 2000, loading: true, roundsPlayed: 1 })).toBe(false);
  });
});
