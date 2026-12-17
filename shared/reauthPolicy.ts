// When a saved Riot sign-in counts as signed out. Pure (no Electron, no Android), shared by desktop (main/auth) and
// Android (mobile/live/accounts.ts), so tests/signInPolicy.test.ts covers every path for both. The rule: SexyVal never
// signs an account out on its own. Only Riot's own sign-in form, three
// times in a row and hours apart, may turn an account into "Sign in again". No answer, a 5xx, a captcha or
// bot check, a wrong system clock, an update or a restart keep the account and retry with backoff.

/** What the hidden re-auth window was showing when it gave up (a DOM probe of the page Riot served). */
export type PageKind = 'login-form' | 'challenge' | 'other';
export type ReauthOutcome = 'ok' | 'login-required' | 'challenge' | 'network';

/**
 * What a silent re-login attempt means. Only Riot's sign-in form counts as "Riot says the session is
 * invalid". A check page (hCaptcha, Cloudflare) is Riot being cautious, a blank or half-loaded page is the
 * network. Without a probe result (the page never got far enough), the URL decides, as before.
 */
export function classifyReauth(o: { redirect: boolean; lastUrl?: string; loadFailed: boolean; finishedLoads: number; page?: PageKind }): ReauthOutcome {
  if (o.redirect) return 'ok';
  if (o.page === 'login-form') return 'login-required';
  if (o.page === 'challenge') return 'challenge';
  if (o.loadFailed || o.finishedLoads === 0) return 'network';
  if (o.page === 'other') return 'network'; // e.g. Riot's page still spinning when the 20 s ran out
  try {
    const u = new URL(o.lastUrl ?? '');
    if (/(^|\.)(authenticate|auth)\.riotgames\.com$/i.test(u.hostname) && !/\/authorize/i.test(u.pathname)) return 'login-required';
    if (/login|signin/i.test(u.pathname)) return 'login-required';
  } catch {
    // no URL
  }
  return 'network';
}

/**
 * Runs inside the page the hidden window ended on and names it. The sign-in form wins over a captcha
 * widget (Riot's login page embeds hCaptcha); a page with only a check is a challenge.
 */
export const PAGE_PROBE = `(() => {
  const q = (s) => document.querySelector(s);
  if (q('input[type="password"]') || q('input[name="username"]') || q('[data-testid="input-username"]')) return 'login-form';
  if (q('iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], #challenge-form, #cf-challenge-running, .cf-turnstile') || /just a moment|verify you are human|attention required/i.test(document.title)) return 'challenge';
  return 'other';
})()`;

/** A login-form answer counts again only this long after the last one that counted. */
export const STRIKE_GAP_MS = 2 * 3600_000;
/** Strikes, hours apart and with no success in between, before "Sign in again". */
export const STRIKES_TO_EXPIRE = 3;
/** Retries after a login form: quick ones first (Riot's re-auth flakes ~7–9% of the time), then every 2 h. */
export const LOGIN_RETRY_MS = [2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000, 2 * 3600_000] as const;
/** Once it says "Sign in again", still check quietly now and then: if Riot takes the session back, so do we. */
export const EXPIRED_RECHECK_MS = 6 * 3600_000;

/** Wall clock + a monotonic clock + an id for this run of the app (monotonic times only compare within one). */
export interface Clock {
  wall: number;
  mono: number;
  boot: string;
}

/** Saved on the account (accounts.json), so a restart or an update continues the count instead of resetting it. */
export interface LoginStreak {
  /** Login-form answers that counted (hours apart). */
  strikes: number;
  /** Login-form answers in a row, counted or not. */
  attempts: number;
  firstAt: number;
  lastStrikeAt: number;
  lastStrikeMono: number;
  boot: string;
}

/**
 * Time since `then`, never more than both clocks agree on: a wall clock that jumped forward (a wrong time
 * fixed by NTP, a manual change) can't make minutes look like hours. Across a restart only the wall clock
 * exists; a wall clock that went backwards counts as no time at all.
 */
export function elapsedMs(then: { wall: number; mono: number; boot: string }, now: Clock): number {
  const wall = Math.max(0, now.wall - then.wall);
  if (then.boot !== now.boot) return wall;
  return Math.min(wall, Math.max(0, now.mono - then.mono));
}

/** One more login-form answer: does it count, is the account now signed out, and when to try again. */
export function onLoginForm(prev: LoginStreak | undefined, now: Clock): { streak: LoginStreak; counted: boolean; expire: boolean; retryInMs: number } {
  const attempts = (prev?.attempts ?? 0) + 1;
  const counted = !prev || prev.strikes === 0 || elapsedMs({ wall: prev.lastStrikeAt, mono: prev.lastStrikeMono, boot: prev.boot }, now) >= STRIKE_GAP_MS;
  const strikes = (prev?.strikes ?? 0) + (counted ? 1 : 0);
  const streak: LoginStreak = counted
    ? { strikes, attempts, firstAt: prev?.firstAt ?? now.wall, lastStrikeAt: now.wall, lastStrikeMono: now.mono, boot: now.boot }
    : { ...prev!, attempts };
  const expire = strikes >= STRIKES_TO_EXPIRE;
  const retryInMs = expire ? EXPIRED_RECHECK_MS : LOGIN_RETRY_MS[Math.min(attempts - 1, LOGIN_RETRY_MS.length - 1)];
  return { streak, counted, expire, retryInMs };
}

/** A streak read back from accounts.json, or undefined if it isn't one. */
export function readStreak(v: unknown): LoginStreak | undefined {
  const s = v as Partial<LoginStreak> | null | undefined;
  if (!s || typeof s !== 'object') return undefined;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  if (n(s.strikes) === null || n(s.attempts) === null || n(s.firstAt) === null || n(s.lastStrikeAt) === null) return undefined;
  return { strikes: s.strikes!, attempts: s.attempts!, firstAt: s.firstAt!, lastStrikeAt: s.lastStrikeAt!, lastStrikeMono: n(s.lastStrikeMono) ?? 0, boot: typeof s.boot === 'string' ? s.boot : '' };
}

/** Offline retries: 30 s, 1, 2, 4, 8, 15 min, then every 15 min. Nothing ever deletes the account. */
export function offlineBackoff(attempt: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, attempt));
}

/**
 * Are these tokens still good for 2 more minutes? Both clocks must say yes, so a clock that jumped either way
 * refreshes early instead of sending an expired token.
 */
export function tokensFresh(t: { expiresAt: number; mintedMono: number; ttlMs: number; boot: string }, now: Clock, marginMs = 2 * 60_000): boolean {
  if (t.expiresAt - now.wall < marginMs) return false;
  if (t.boot !== now.boot) return false;
  return t.mintedMono + t.ttlMs - now.mono >= marginMs;
}
