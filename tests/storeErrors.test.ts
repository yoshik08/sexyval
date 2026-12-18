import { describe, expect, it } from 'vitest';
import { storeErrorText } from '../shared/storeErrors';

describe('store error copy (AND-006)', () => {
  const puuid = 'a1b2c3d4-5e6f-4a1b-8c2d-0000000000aa';
  it('never shows Riot’s path, the player id or raw JSON', () => {
    for (const s of [400, 401, 403, 404, 408, 429, 500, 502, 503, 504, undefined]) {
      const t = storeErrorText(s, `HTTP ${s} on /pd/store/v3/storefront/${puuid}. {"errorCode":"X"}`);
      expect(t).not.toContain(puuid);
      expect(t).not.toMatch(/\/pd\/|errorCode|\{|HTTP/);
      expect(t.length).toBeLessThan(110);
    }
  });
  it('says what happened and what comes next', () => {
    expect(storeErrorText(503)).toMatch(/having trouble \(error 503\)\. SexyVal tries again/);
    expect(storeErrorText(429)).toMatch(/limiting requests/);
    expect(storeErrorText(401)).toMatch(/sign-in/);
    expect(storeErrorText(undefined, 'fetch failed')).toMatch(/couldn’t be reached/);
    expect(storeErrorText(undefined, 'Not signed in: start the Riot Client')).toBe('Sign in with Riot to see your store.');
  });
  it('keeps plain reasons that say what to do (review of AND-006)', () => {
    expect(storeErrorText(undefined, 'Riot Client not running')).toBe('Riot Client not running');
    expect(storeErrorText(undefined, 'Could not determine region (start Valorant once so it can be detected)')).toMatch(/start Valorant once/);
    expect(storeErrorText(undefined, 'SOCKS5 proxy refused the connection')).toMatch(/SOCKS5 proxy/);
    expect(storeErrorText(undefined, 'connect ECONNREFUSED 1.2.3.4:443')).toMatch(/couldn’t be reached/);
    expect(storeErrorText(undefined, '')).toMatch(/couldn’t be reached/);
  });
});
