import { describe, expect, it } from 'vitest';
import {
  classifyReauth,
  elapsedMs,
  EXPIRED_RECHECK_MS,
  LOGIN_RETRY_MS,
  onLoginForm,
  readStreak,
  STRIKE_GAP_MS,
  tokensFresh,
  type Clock,
  type LoginStreak,
} from '../main/auth/reauthPolicy';

const H = 3600_000;
const T0 = Date.UTC(2026, 10, 30, 12, 0);
const at = (wallH: number, monoH = wallH, boot = 'run1'): Clock => ({ wall: T0 + wallH * H, mono: monoH * H, boot });

describe('what a hidden re-auth window ended on', () => {
  const page = { redirect: false, loadFailed: false, finishedLoads: 1, lastUrl: 'https://authenticate.riotgames.com/?client_id=play-valorant-web-prod' };

  it('Riot’s sign-in form is the only "Riot says the session is invalid"', () => {
    expect(classifyReauth({ ...page, page: 'login-form' })).toBe('login-required');
  });

  it('a captcha / bot check is not a sign-out', () => {
    expect(classifyReauth({ ...page, page: 'challenge' })).toBe('challenge');
  });

  it('a Riot page still loading when time ran out is the network, not a sign-out', () => {
    expect(classifyReauth({ ...page, page: 'other' })).toBe('network');
  });

  it('a redirect with tokens is ok whatever else happened', () => {
    expect(classifyReauth({ ...page, redirect: true, page: 'login-form' })).toBe('ok');
  });

  it('no answer, a failed load or a block page is the network', () => {
    expect(classifyReauth({ redirect: false, loadFailed: true, finishedLoads: 0 })).toBe('network');
    expect(classifyReauth({ redirect: false, loadFailed: false, finishedLoads: 0 })).toBe('network');
    expect(classifyReauth({ redirect: false, loadFailed: false, finishedLoads: 1, lastUrl: 'http://10.0.0.1/blocked' })).toBe('network');
    expect(classifyReauth({ redirect: false, loadFailed: true, finishedLoads: 1, lastUrl: 'https://auth.riotgames.com/authorize?x', page: 'other' })).toBe('network');
  });
});

describe('Riot’s sign-in form: three times in a row, hours apart, before "Sign in again"', () => {
  it('quick retries first, then every 2 hours', () => {
    let s: LoginStreak | undefined;
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const r = onLoginForm(s, at(i * 0.01));
      s = r.streak;
      waits.push(r.retryInMs);
    }
    expect(waits).toEqual([...LOGIN_RETRY_MS, LOGIN_RETRY_MS[4], LOGIN_RETRY_MS[4]]);
    expect(LOGIN_RETRY_MS).toEqual([2 * 60_000, 10 * 60_000, 30 * 60_000, H, 2 * H]);
  });

  it('answers minutes apart are one strike: never signed out', () => {
    let s: LoginStreak | undefined;
    for (let i = 0; i < 10; i++) {
      const r = onLoginForm(s, at(i * 0.1)); // every 6 minutes for an hour
      expect(r.expire).toBe(false);
      s = r.streak;
    }
    expect(s!.strikes).toBe(1);
    expect(s!.attempts).toBe(10);
  });

  it('three strikes 2 h apart sign out; the earliest is 4 h after the first', () => {
    const a = onLoginForm(undefined, at(0));
    expect(a).toMatchObject({ counted: true, expire: false });
    const b = onLoginForm(a.streak, at(1.99));
    expect(b.counted).toBe(false);
    const c = onLoginForm(b.streak, at(2));
    expect(c).toMatchObject({ counted: true, expire: false });
    expect(c.streak.strikes).toBe(2);
    const d = onLoginForm(c.streak, at(4));
    expect(d).toMatchObject({ counted: true, expire: true });
    // Signed out, it still checks quietly every 6 h in case Riot takes the session back.
    expect(d.retryInMs).toBe(EXPIRED_RECHECK_MS);
    expect(d.streak.firstAt).toBe(T0);
  });

  it('a wall clock that jumped forward can’t turn minutes into hours', () => {
    const a = onLoginForm(undefined, at(0, 0));
    const b = onLoginForm(a.streak, at(3, 0.02)); // wall says +3 h, the monotonic clock says +1 min
    expect(b.counted).toBe(false);
    const c = onLoginForm(b.streak, at(9, 0.05));
    expect(c.streak.strikes).toBe(1);
    expect(c.expire).toBe(false);
  });

  it('a wall clock that went backwards adds nothing', () => {
    const a = onLoginForm(undefined, at(5, 5));
    expect(onLoginForm(a.streak, at(1, 7)).counted).toBe(false);
  });

  it('across a restart (an update) the wall clock carries the count on', () => {
    const a = onLoginForm(undefined, at(0, 0, 'run1'));
    const b = onLoginForm(a.streak, at(2, 0, 'run2')); // new process: monotonic restarts at 0
    expect(b.counted).toBe(true);
    expect(elapsedMs({ wall: T0, mono: 999 * H, boot: 'run1' }, at(2, 0, 'run2'))).toBe(2 * H);
    expect(elapsedMs({ wall: T0, mono: 0, boot: 'run1' }, at(2, 1, 'run1'))).toBe(H);
    expect(STRIKE_GAP_MS).toBe(2 * H);
  });

  it('a streak read back from accounts.json is checked, never trusted blindly', () => {
    expect(readStreak(null)).toBeUndefined();
    expect(readStreak({ strikes: 'x' })).toBeUndefined();
    expect(readStreak({ strikes: 2, attempts: 3, firstAt: 1, lastStrikeAt: 2 })).toEqual({ strikes: 2, attempts: 3, firstAt: 1, lastStrikeAt: 2, lastStrikeMono: 0, boot: '' });
  });
});

describe('tokens and a wrong system clock', () => {
  const minted = { expiresAt: T0 + H, mintedMono: 0, ttlMs: H, boot: 'run1' };
  it('fresh while both clocks agree', () => expect(tokensFresh(minted, at(0.5))).toBe(true));
  it('near expiry by the wall clock', () => expect(tokensFresh(minted, at(0.98))).toBe(false));
  it('a wall clock set back can’t keep expired tokens alive', () => expect(tokensFresh(minted, at(-5, 1.5))).toBe(false));
  it('a new run of the app never reuses them', () => expect(tokensFresh(minted, at(0.1, 0.1, 'run2'))).toBe(false));
});
