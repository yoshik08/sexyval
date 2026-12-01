// The portable sign-in and request pieces Android uses (core/auth/signIn.ts, core/riot/headers.ts), checked
// against desktop's own code and the yoshik.xyz/val Worker's rules. No Electron.
import os from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { BROWSER_HEADERS, classifyAuthorize, completeSignIn, entitlementFor, redirectTarget } from '../core/auth/signIn';
import { clientVersionFrom, pdBase, riotHeaders, RIOT_CLIENT_PLATFORM } from '../core/riot/headers';
import { REAL_AUTH_URLS } from '../shared/connection';
import { memoryPlatform, result } from './platform/memory';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0' } }));

const urls = { authorize: 'https://auth.test/authorize', entitlements: 'https://ent.test/token', userinfo: 'https://auth.test/userinfo', geo: 'https://geo.test/pas' };
const tokens = { accessToken: 'acc', idToken: 'idt', expiresIn: 3600 };

describe('riotHeaders', () => {
  it('matches the desktop session byte for byte', async () => {
    const { RiotSession } = await import('../main/riot/session');
    const s = new RiotSession({ loadCache: async () => ({}) } as any);
    (s as any).version = 'release-09.10-shipping-1-1';
    const desktop = s.headersFor({ accessToken: 'a', entitlement: 'e' });
    expect(riotHeaders({ accessToken: 'a', entitlement: 'e' }, 'release-09.10-shipping-1-1')).toEqual(desktop);
    expect(RIOT_CLIENT_PLATFORM).toBe(desktop['X-Riot-ClientPlatform']);
  });

  it('builds pd bases like desktop (latam and br on na)', () => {
    expect(pdBase('eu')).toBe('https://pd.eu.a.pvp.net');
    expect(pdBase('br')).toBe('https://pd.na.a.pvp.net');
    expect(pdBase('latam')).toBe('https://pd.na.a.pvp.net');
  });

  it('reads the client version defensively', () => {
    expect(clientVersionFrom({ data: { riotClientVersion: 'release-1' } })).toBe('release-1');
    expect(clientVersionFrom({ data: {} })).toBeNull();
    expect(clientVersionFrom(null)).toBeNull();
  });
});

describe('completeSignIn', () => {
  it('runs entitlement, userinfo and geo like desktop complete()', async () => {
    const p = memoryPlatform({
      'https://ent.test/token': () => result(200, { entitlements_token: 'ent' }),
      'https://auth.test/userinfo': () => result(200, { sub: 'puuid-1', acct: { game_name: 'Vibe', tag_line: '0001' } }),
      'https://geo.test/pas': () => result(200, { affinities: { live: 'eu' } }),
    });
    const r = await completeSignIn(p.http, urls, tokens, p.log);
    expect(r).toEqual({ puuid: 'puuid-1', name: 'Vibe', tag: '0001', region: 'eu', entitlement: 'ent' });
    const [ent, info, geo] = p.calls;
    expect(ent).toMatchObject({ url: 'https://ent.test/token', opts: { method: 'POST', headers: { Authorization: 'Bearer acc' }, body: {} } });
    expect(info.opts?.headers).toEqual({ Authorization: 'Bearer acc' });
    expect(geo.opts).toMatchObject({ method: 'PUT', body: { id_token: 'idt' } });
  });

  it('fails with desktop’s messages and keeps going without a region', async () => {
    const bad = memoryPlatform({ 'https://ent.test/token': () => result(401, {}) });
    await expect(entitlementFor(bad.http, urls, 'x')).rejects.toThrow('Entitlement request failed (HTTP 401)');
    const noUser = memoryPlatform({ 'https://ent.test/token': () => result(200, { entitlements_token: 'e' }), 'https://auth.test/userinfo': () => result(500, null) });
    await expect(completeSignIn(noUser.http, urls, tokens, noUser.log)).rejects.toThrow('userinfo failed (HTTP 500)');
    const noGeo = memoryPlatform({
      'https://ent.test/token': () => result(200, { entitlements_token: 'e' }),
      'https://auth.test/userinfo': () => result(200, { sub: 'p' }),
      'https://geo.test/pas': () => {
        throw new Error('offline');
      },
    });
    expect(await completeSignIn(noGeo.http, urls, tokens, noGeo.log)).toEqual({ puuid: 'p', entitlement: 'e' });
  });

  it('uses the real endpoints by default', () => {
    expect(REAL_AUTH_URLS.authorize).toContain('client_id=play-valorant-web-prod');
    expect(REAL_AUTH_URLS.entitlements).toBe('https://entitlements.auth.riotgames.com/api/token/v1');
  });
});

describe('classifyAuthorize (the val Worker rules)', () => {
  it('takes tokens from the opt_in redirect', () => {
    const v = classifyAuthorize(303, 'https://playvalorant.com/opt_in#access_token=AT&id_token=IT&expires_in=3600');
    expect(v).toEqual({ kind: 'ok', accessToken: 'AT', idToken: 'IT', expiresIn: 3600 });
  });
  it('only Riot’s login page means the session is gone', () => {
    expect(classifyAuthorize(303, 'https://authenticate.riotgames.com/login?client_id=x').kind).toBe('session');
    expect(classifyAuthorize(302, 'https://playvalorant.com/opt_in#error=login_required').kind).toBe('session');
  });
  it('keeps the account on 5xx, 4xx, challenges and odd redirects', () => {
    expect(classifyAuthorize(503, null).kind).toBe('network');
    expect(classifyAuthorize(406, null).kind).toBe('refused');
    expect(classifyAuthorize(302, 'https://example.com/elsewhere').kind).toBe('refused');
    expect(classifyAuthorize(302, 'https://playvalorant.com/opt_in#error=access_denied').kind).toBe('refused');
  });
  it('never logs tokens', () => {
    expect(redirectTarget('https://playvalorant.com/opt_in#access_token=SECRET')).toBe('playvalorant.com/opt_in');
    expect(BROWSER_HEADERS.Accept).not.toContain('application/json');
  });
});
