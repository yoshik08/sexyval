// Riot accounts on Android (docs/android-port.md B4). Riot's page runs in the RiotNative plugin, which also keeps
// each account's SSO cookies, encrypted, out of JS. Tokens live in memory only (CLAUDE.md rule 4): every app start
// mints fresh ones with a cookie-only re-auth, like desktop's silent re-auth and the yoshik.xyz/val Worker.
// An account is never signed out on its own (rule 6): Riot's login page counts only as desktop counts it
// (shared/reauthPolicy.ts): three answers in a row, hours apart, before "Sign in again". Even then the account, its
// store and its data stay.
import { parseAuthRedirect, REAL_AUTH_URLS, type AuthUrls } from '../../shared/connection';
import type { AccountInfo } from '../../shared/features';
import { BROWSER_HEADERS, classifyAuthorize, completeSignIn, entitlementFor, redirectTarget } from '../../core/auth/signIn';
import { pdBase } from '../../core/riot/headers';
import type { Platform } from '../../core/platform';
import type { AccountsProvider, SignedInRef } from '../../core/auth/provider';
import type { ValCookie } from '../../shared/valWeb';
import { nativeCode, RiotNative } from '../plugins/riotNative';
import { onLoginForm, readStreak, type Clock, type LoginStreak } from '../../shared/reauthPolicy';

interface StoredAccount {
  id: string;
  puuid: string;
  name?: string;
  tag?: string;
  region: string;
  addedAt: number;
  lastOkAt?: number;
  /** Riot's login page answers in a row (shared/reauthPolicy.ts), so a restart or an update continues the count. */
  streak?: LoginStreak;
}

export interface Tokens {
  accessToken: string;
  entitlement: string;
  expiresAt: number;
}

/** Where sign-in and data requests go: Riot, or the PC's mock server in a debug build (`npm run mock:server`). */
export interface RiotTargets {
  auth: AuthUrls;
  /** The origin Riot's sign-in cookies belong to. */
  cookieUrl: string;
  pd(region: string): string;
  mock: string | null;
}

export function riotTargets(mock: string | null): RiotTargets {
  if (!mock) return { auth: REAL_AUTH_URLS, cookieUrl: 'https://auth.riotgames.com/', pd: pdBase, mock: null };
  const base = mock.replace(/\/+$/, '');
  return {
    auth: { authorize: `${base}/__auth/authorize`, entitlements: `${base}/__auth/entitlements`, userinfo: `${base}/__auth/userinfo`, geo: `${base}/__auth/geo` },
    cookieUrl: `${base}/`,
    pd: () => `${base}/pd`,
    mock: base,
  };
}

/** Riot's tokens last an hour; a new set is minted this long before they run out. */
const REFRESH_BEFORE_MS = 10 * 60_000;
const FILE = 'accounts.json';

export const COPY = {
  session: 'Riot asked for a new sign-in. Your account and its data are kept.',
  network: 'Riot could not be reached. SexyVal tries again when you refresh.',
  refused: 'Riot did not refresh the sign-in this time. SexyVal tries again when you refresh.',
  retrying: 'Riot did not take the saved sign-in this time. Your account is kept and SexyVal tries again shortly.',
};

/** Test seams: the clock the strike rule reads, the retry timer, and who hears "Riot wants a new sign-in". */
export interface AccountsOptions {
  clock?: () => Clock;
  later?: (fn: () => void, ms: number) => void;
  /** Called once when an account turns into "Sign in again" (the Account notification, design spec C8). */
  onSignInNeeded?: (label: string) => void;
}

/** One id per run of the app: monotonic times only compare within one run (shared/reauthPolicy.ts elapsedMs). */
const BOOT = randomId();
const systemClock = (): Clock => ({ wall: Date.now(), mono: performance.now(), boot: BOOT });

function randomId(): string {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export class RiotAccounts implements AccountsProvider {
  private accounts: StoredAccount[] = [];
  private signingIn = false;
  private activeId: string | null = null;
  private tokens = new Map<string, Tokens>();
  private status = new Map<string, AccountInfo['status']>();
  private minting = new Map<string, Promise<Tokens | null>>();
  /** Why the active account has no tokens right now (plain copy for the UI), or null. */
  problem: string | null = null;
  /** Bumped on every account change, so work started for one account never lands on another (rule 7). */
  generation = 0;

  /** `signInUa` is the S1 fallback knob (B10): 'chrome' drops the WebView marker from the sign-in page's UA. */
  constructor(
    private readonly platform: Platform,
    readonly targets: RiotTargets,
    private readonly onChange: () => void,
    private readonly signInUa: 'default' | 'chrome' = 'default',
    private readonly opts: AccountsOptions = {},
  ) {}

  // Failed renewal emits an account update, which wakes the loop. Only automatic polls wait.
  private readonly retryAfter = new WeakMap<StoredAccount, number>();

  async load(): Promise<void> {
    const s = await this.platform.json.readJson<{ accounts?: StoredAccount[]; activeId?: string | null }>(FILE, {});
    this.accounts = Array.isArray(s.accounts) ? s.accounts.filter((a) => a && typeof a.id === 'string' && typeof a.puuid === 'string' && typeof a.region === 'string') : [];
    this.activeId = this.accounts.some((a) => a.id === s.activeId) ? s.activeId! : (this.accounts[0]?.id ?? null);
  }

  private save(): void {
    void this.platform.json.writeJson(FILE, { accounts: this.accounts, activeId: this.activeId });
  }

  active(): StoredAccount | null {
    return this.accounts.find((a) => a.id === this.activeId) ?? null;
  }

  label(a: StoredAccount | null = this.active()): string | undefined {
    return a?.name ? `${a.name}#${a.tag ?? ''}` : undefined;
  }

  private ref(a: StoredAccount): SignedInRef {
    return { id: a.id, puuid: a.puuid, region: a.region, label: this.label(a) ?? 'Riot account' };
  }

  // ---- SignInProvider (core/riot/session.ts): the session's only token source on a phone ----

  async getTokens() {
    const a = this.active();
    if (!a) return null;
    if ((this.retryAfter.get(a) ?? 0) > performance.now()) return null;
    const t = await this.tokensFor(a.id);
    if (this.active() !== a) return null;
    return t ? { accessToken: t.accessToken, entitlement: t.entitlement, subject: a.puuid, region: a.region, label: this.label(a) ?? 'Riot account' } : null;
  }

  /** Riot rejected the active tokens (a 400/401): mint new ones now. */
  async reauth(): Promise<boolean> {
    const a = this.active();
    if (!a) return false;
    this.tokens.delete(a.id);
    return (await this.tokensFor(a.id)) != null;
  }

  hasAccount(): boolean {
    return this.accounts.length > 0;
  }

  // ---- the rest of AccountsProvider (core/auth/provider.ts) ----

  signedIn() {
    return this.accounts.map((a) => ({ ...this.ref(a), status: this.status.get(a.id) ?? 'pending' }));
  }

  activeSignIn(): SignedInRef | null {
    const a = this.active();
    return a ? this.ref(a) : null;
  }

  signInByPuuid(puuid: string) {
    const a = this.accounts.find((x) => x.puuid === puuid);
    return a ? { ...this.ref(a), status: this.status.get(a.id) ?? ('pending' as const) } : null;
  }

  async signInAgain(id: string): Promise<boolean> {
    return (await this.add(id)) != null;
  }

  /** Try the saved sign-in again now (after "Riot could not be reached" or "Riot asked for a new sign-in"). */
  async retry(id: string): Promise<boolean> {
    this.tokens.delete(id);
    return (await this.tokensFor(id)) != null;
  }

  /** Only for the consent-gated yoshik.xyz/val upload (CLAUDE.md rule 4). */
  async ssoCookies(id: string): Promise<ValCookie[]> {
    const { cookies } = await RiotNative.ssoCookies({ account: id });
    // Riot's auth host, as desktop reads them from the account's partition (shared/valWeb.ts isUploadableCookie).
    return cookies.map((c) => ({ name: c.name, value: c.value, domain: 'auth.riotgames.com', path: '/', secure: true, httpOnly: true }));
  }

  /** Riot's purchase-history page (the RiotPage plugin) keys an account's saved sign-in by its id. */
  jarFor(id: string): string {
    return id;
  }

  stop(): void {
    /* nothing runs on a timer: tokens are minted on demand */
  }

  list(): AccountInfo[] {
    return this.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      tag: a.tag,
      puuid: a.puuid,
      region: a.region,
      status: this.status.get(a.id) ?? 'pending',
      active: a.id === this.activeId,
      lastOkAt: a.lastOkAt,
    }));
  }

  /**
   * Opens Riot's page; resolves with the account, or null when the user closed the page. `replace` signs an existing
   * account in again under the same id (its saved data stays).
   */
  async add(replace?: string): Promise<AccountInfo | null> {
    if (this.signingIn) throw new Error('A Riot sign-in is already open.');
    this.signingIn = true;
    try {
      return await this.interactiveSignIn(replace);
    } finally {
      this.signingIn = false;
    }
  }

  private async interactiveSignIn(replace?: string): Promise<AccountInfo | null> {
    const previous = this.accounts.find((a) => a.id === replace);
    if (replace !== undefined && !previous) return null;
    const id = replace ?? randomId();
    let redirect: string;
    try {
      ({ redirect } = await RiotNative.signIn({ url: this.targets.auth.authorize, cookieUrl: this.targets.cookieUrl, account: id, replacement: !!previous, userAgent: this.signInUa }));
    } catch (e) {
      if (nativeCode(e) === 'cancelled') return null;
      throw e;
    }
    let acct: StoredAccount;
    let tokens: Tokens;
    try {
      const r = parseAuthRedirect(redirect);
      if (!r) throw new Error('Riot did not finish the sign-in. Try again.');
      const done = await completeSignIn(this.platform.http, this.targets.auth, r, this.platform.log);
      if (previous && previous.puuid !== done.puuid) throw new Error('You signed in with a different Riot account. Use Add account instead.');
      const region = done.region ?? previous?.region;
      if (!region) throw new Error('Riot did not say which region the account plays on. Try again in a minute.');
      if (previous) {
        if (!this.accounts.includes(previous)) throw new Error('That account is no longer saved.');
        await RiotNative.finishSignIn({ account: id, commit: true });
        if (!this.accounts.includes(previous)) return null;
      }
      acct = { id, puuid: done.puuid, name: done.name, tag: done.tag, region, addedAt: previous?.addedAt ?? Date.now(), lastOkAt: Date.now() };
      tokens = { accessToken: r.accessToken, entitlement: done.entitlement, expiresAt: Date.now() + r.expiresIn * 1000 };
    } catch (e) {
      if (previous) await RiotNative.finishSignIn({ account: id, commit: false }).catch(() => undefined);
      else await RiotNative.forget({ account: id }).catch(() => undefined);
      throw e;
    }
    // The same Riot account signed in twice keeps only the newest sign-in (desktop does the same).
    for (const dupe of this.accounts.filter((a) => a.puuid === acct.puuid && a.id !== id)) await this.remove(dupe.id, false);
    this.accounts = [...this.accounts.filter((a) => a.id !== id), acct];
    this.activeId = id;
    this.minting.delete(id);
    this.tokens.set(id, tokens);
    this.status.set(id, 'ok');
    this.problem = null;
    this.generation++;
    this.save();
    this.platform.log.info(`signed in as ${this.label(acct) ?? '?'} (${acct.region})`);
    this.onChange();
    return this.list().find((a) => a.id === id) ?? null;
  }

  async remove(id: string, notify = true): Promise<void> {
    await RiotNative.forget({ account: id }).catch(() => undefined);
    this.accounts = this.accounts.filter((a) => a.id !== id);
    this.tokens.delete(id);
    this.minting.delete(id);
    this.status.delete(id);
    if (this.activeId === id) {
      this.activeId = this.accounts[0]?.id ?? null;
      this.problem = null;
      this.generation++;
    }
    this.save();
    if (notify) this.onChange();
  }

  switchTo(id: string): void {
    if (id === this.activeId || !this.accounts.some((a) => a.id === id)) return;
    this.activeId = id;
    this.problem = null;
    this.generation++;
    this.save();
    this.onChange();
  }

  /** Forget the active tokens (Riot answered 400/401 with them); the next call mints new ones. */
  dropTokens(id: string): void {
    this.tokens.delete(id);
  }

  /** Tokens for an account: the memory copy while it's young, else one cookie re-auth (shared by concurrent callers). */
  tokensFor(id: string): Promise<Tokens | null> {
    const t = this.tokens.get(id);
    if (t && t.expiresAt - REFRESH_BEFORE_MS > Date.now()) return Promise.resolve(t);
    let p = this.minting.get(id);
    if (!p) {
      p = this.renew(id).finally(() => {
        if (this.minting.get(id) === p) this.minting.delete(id);
      });
      this.minting.set(id, p);
    }
    return p;
  }

  private async renew(id: string): Promise<Tokens | null> {
    // Sign in again reuses the id but replaces the account object. Never publish an older renewal.
    const account = this.accounts.find((x) => x.id === id);
    if (!account) return null;
    const current = () => this.accounts.includes(account);
    const fail = (status: AccountInfo['status'], why: string): null => {
      if (!current()) return null;
      if ((this.retryAfter.get(account) ?? 0) <= performance.now()) {
        this.retryAfter.set(account, performance.now() + 15_000);
      }
      this.status.set(id, status);
      if (id === this.activeId) this.problem = why;
      this.onChange();
      return null;
    };
    this.status.set(id, 'recovering');
    let res;
    try {
      res = await RiotNative.http({ url: this.targets.auth.authorize, headers: BROWSER_HEADERS, redirect: 'manual', cookiesFrom: id, timeoutMs: 15_000 });
    } catch (e) {
      this.platform.log.warn('re-auth: Riot unreachable', e);
      return fail('offline', COPY.network);
    }
    if (!current()) return null;
    const v = classifyAuthorize(res.status, res.headers.location);
    this.platform.log.info(`re-auth ${v.kind}: ${v.kind === 'ok' ? redirectTarget(res.headers.location) : v.detail} (${res.sentCookies} cookies sent)`);
    if (v.kind === 'session') return this.loginPage(id, fail);
    if (v.kind === 'network') return fail('offline', COPY.network);
    if (v.kind === 'refused') return fail('error', COPY.refused);
    let entitlement: string;
    try {
      // A cookie jar can outlive a failed interactive sign-in. Verify the player before caching tokens.
      const info = await this.platform.http.request(this.targets.auth.userinfo, { headers: { Authorization: `Bearer ${v.accessToken}` } });
      if (!current()) return null;
      if (info.status !== 200 || !info.json?.sub) return fail('error', COPY.refused);
      if (info.json.sub !== account.puuid) return fail('error', 'Saved sign-in belongs to another Riot account. Sign in again with the selected account.');
      entitlement = await entitlementFor(this.platform.http, this.targets.auth, v.accessToken);
    } catch (e) {
      this.platform.log.warn('re-auth: identity or entitlement failed', e);
      return fail('offline', COPY.network);
    }
    if (!current()) return null;
    const t: Tokens = { accessToken: v.accessToken, entitlement, expiresAt: Date.now() + v.expiresIn * 1000 };
    this.tokens.set(id, t);
    this.status.set(id, 'ok');
    this.retryAfter.delete(account);
    account.lastOkAt = Date.now();
    delete account.streak; // a success ends the streak (shared/reauthPolicy.ts)
    if (id === this.activeId) this.problem = null;
    this.save();
    this.onChange();
    return t;
  }

  /**
   * Riot answered the cookie re-auth with its login page. Desktop's rule (Hard rule 6): it counts at most once every
   * 2 hours, and only the third counted answer in a row makes the account "Sign in again". Until then the account
   * reads as "can't reach Riot" and tries again on desktop's schedule (2, 10, 30, 60 min, then every 2 h).
   */
  private loginPage(id: string, fail: (status: AccountInfo['status'], why: string) => null): null {
    const a = this.accounts.find((x) => x.id === id);
    if (!a) return fail('error', COPY.session);
    const wasExpired = (a.streak?.strikes ?? 0) >= 3;
    const r = onLoginForm(readStreak(a.streak), (this.opts.clock ?? systemClock)());
    a.streak = r.streak;
    this.save();
    this.platform.log.info(`re-auth: login page (${r.streak.strikes} of 3 strikes, ${r.streak.attempts} in a row${r.counted ? '' : ', within 2 h of the last'})`);
    this.retryLater(a, r.retryInMs);
    if (!r.expire) return fail('offline', COPY.retrying);
    if (!wasExpired) this.opts.onSignInNeeded?.(this.label(a) ?? 'Your Riot account');
    return fail('expired', COPY.session);
  }

  /** One pending quiet retry per account; it only runs if nothing minted tokens in the meantime. */
  private retryLater(account: StoredAccount, ms: number): void {
    const deadline = performance.now() + ms;
    this.retryAfter.set(account, deadline);
    (this.opts.later ?? ((fn, t) => void setTimeout(fn, t)))(() => {
      if (!this.accounts.includes(account) || this.retryAfter.get(account) !== deadline) return;
      this.retryAfter.delete(account);
      void this.tokensFor(account.id);
    }, ms);
  }
}
