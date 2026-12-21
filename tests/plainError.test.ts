import { describe, expect, it } from 'vitest';
import { plainError } from '../shared/plainError';

describe('plainError (AND-006)', () => {
  const id = 'a1b2c3d4-5e6f-4a1b-8c2d-0000000000aa';
  it('turns Riot HTTP errors into plain copy without paths or ids', () => {
    const t = plainError(new Error(`HTTP 503 on /pd/store/v3/storefront/${id}`));
    expect(t).toBe('Riot is having trouble (error 503). Try again in a minute.');
    expect(plainError(`HTTP 429 on /pd/mmr/v1/players/${id}`)).toMatch(/limiting requests/);
    expect(plainError(`HTTP 403 on /pd/contracts/v1/contracts/${id}`)).toMatch(/sign-in/);
  });
  it('names network failures as such', () => {
    for (const m of ['fetch failed', 'TypeError: Failed to fetch', 'connect ETIMEDOUT 1.2.3.4:443', 'The operation was aborted', 'Request timed out']) {
      expect(plainError(new Error(m))).toBe('Riot couldn’t be reached. Check your connection and try again.');
    }
  });
  it('names Android native network failures as such (seen on the Nord 4 in airplane mode)', () => {
    for (const m of ['UnknownHostException', 'java.net.UnknownHostException: Unable to resolve host "pd.ap.a.pvp.net"', 'SocketTimeoutException', 'javax.net.ssl.SSLHandshakeException: connection closed', 'ConnectException: Connection refused']) {
      expect(plainError(new Error(m))).toBe('Riot couldn’t be reached. Check your connection and try again.');
    }
  });
  it('keeps plain copy and hides ids anywhere', () => {
    expect(plainError('Party is full.')).toBe('Party is full.');
    expect(plainError(`Player ${id} not found`)).toBe('Player … not found');
    expect(plainError(undefined)).toBe('Something went wrong. Try again.');
    expect(plainError('HTTP undefined on /pd/store/v3/storefront/x. {"errorCode":"X"}')).toMatch(/didn’t expect/);
  });
});
