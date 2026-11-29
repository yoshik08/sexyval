import { BrowserWindow, session as electronSession } from 'electron';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { AUTHORIZE_URL, normalizeRegion, parseAuthRedirect, type AuthRedirect } from '../../shared/connection';
import type { AccountInfo } from '../../shared/features';
import { httpRequest } from '../riot/http';
import type { SignInProvider } from '../riot/session';
import { readJsonStrict, writeJsonWithBackup } from '../paths';
import { isUploadableCookie, type ValCookie } from '../../shared/valWeb';
import { log } from '../log';
import { classifyReauth, offlineBackoff, onLoginForm, PAGE_PROBE, readStreak, tokensFresh, type Clock, type LoginStreak, type PageKind } from './reauthPolicy';

// The rules (when an account counts as signed out) live in reauthPolicy.ts; re-exported for older callers.
export { classifyReauth, offlineBackoff } from './reauthPolicy';

interface StoredAccount {
  id: string;
  puuid?: string;
  name?: string;
  tag?: string;
  region?: string;
  addedAt: number;
  lastOkAt?: number;
  /** Riot's sign-in form on re-auth since the last success (reauthPolicy.onLoginForm). Survives restarts. */
  loginStreak?: LoginStreak;
}

interface Tokens {
  accessToken: string;
  idToken: string;
  entitlement: string;
  expiresAt: number;
  /** Monotonic time they were minted and their lifetime, so a jumping wall clock can't keep stale tokens. */
  mintedMono: number;
  ttlMs: number;
  boot: string;
}

export interface AuthUrls {
  authorize: string;
  entitlements: string;
  userinfo: string;
  geo: string;
}

export const REAL_AUTH_URLS: AuthUrls = {
  authorize: AUTHORIZE_URL,
  entitlements: 'https://entitlements.auth.riotgames.com/api/token/v1',
  userinfo: 'https://auth.riotgames.com/userinfo',
  geo: 'https://riot-geo.pas.si.riotgames.com/pas/v1/product/valorant',
};

const REAUTH_EVERY = 50 * 60 * 1000;
/** After start, the active account is checked once this soon (instead of waiting the first 50 minutes). */
const STARTUP_CHECK_MS = 15_000;

/**
 * How long a Riot sign-in cookie is kept on disk. Riot sends `ssid` without an expiry unless "Stay signed
 * in" was ticked, and Electron never writes such session cookies to disk: every app restart (an
 * auto-update, a reboot) silently signed those accounts out. Re-saving the sign-in cookies with an expiry
 * keeps them across restarts; each successful re-auth (every ~50 min) refreshes them, so Riot's own
 * server-side session is still what decides whether a sign-in is valid.
 */
const KEEP_SIGNED_IN_S = 30 * 86400;

/** The cookies.set() call that keeps a session-only Riot sign-in cookie on disk, or null if it needs none. */
export function persistentCookie(c: Electron.Cookie, nowMs: number): Electron.CookiesSetDetails | null {
  if (!c.session && c.expirationDate) return null;
  if (!isUploadableCookie({ name: c.name, domain: c.domain ?? '' })) return null;
  return cookieSetDetails(c, nowMs / 1000 + KEEP_SIGNED_IN_S);
}

/** A cookies.set() call that recreates `c` exactly (host-only stays host-only), with the given expiry. */
export function cookieSetDetails(c: Electron.Cookie, expirationDate: number): Electron.CookiesSetDetails {
  const host = (c.domain ?? '').replace(/^\./, '');
  return {
    url: `https://${host}${c.path ?? '/'}`,
    name: c.name,
    value: c.value,
    domain: c.hostOnly ? undefined : c.domain,
    path: c.path ?? '/',
    secure: c.secure ?? true,
    httpOnly: c.httpOnly ?? false,
    sameSite: c.sameSite,
    expirationDate,
  };
}

/**
 * Cookie lookups ask for what a browser would send to Riot's authorize URL. NOT `{ domain: 'riotgames.com' }`:
 * Electron's domain filter returns that domain and its parents only, never subdomains, so it silently missed
 * `ssid`, which lives on auth.riotgames.com (the web store reported "No Riot session cookie" for everyone).
 */
const RIOT_AUTH_ORIGIN = 'https://auth.riotgames.com/';

/** Riot's login page has its own "Stay signed in" box; the window title points at it. */
const SIGN_IN_TITLE = 'Sign in with Riot · tick “Stay signed in”';
// The window keeps the title we give it, not the page's <title>.
const keepTitle = (win: BrowserWindow) => win.on('page-title-updated', (e) => e.preventDefault());

/** One hidden re-auth try: where it ended and what the page was. */
export interface ReauthAttempt {
  redirect: AuthRedirect | null;
  lastUrl: string;
  loadFailed: boolean;
  finishedLoads: number;
  page?: PageKind;
}

export interface AccountManagerOptions {
  /** A re-auth (or sign-in) worked: fresh cookies are in the partition (the web store uploads them). */
  onSignedIn?: (a: { id: string; puuid: string }) => void;
  /** Tests: the clock, and the hidden-window try. */
  clock?: () => Clock;
  attempt?: (id: string) => Promise<ReauthAttempt>;
  /** Tests: 0 turns the start-up check off. */
  startupCheckMs?: number;
}

const BOOT = crypto.randomBytes(6).toString('hex');
const realClock = (): Clock => ({ wall: Date.now(), mono: performance.now(), boot: BOOT });

/**
 * "Sign in with Riot": Riot's real login page in a BrowserWindow with a persistent partition.
 * We never see or store the password. Cookies stay in the partition ("stay signed in").
 * Tokens are held in memory only.
 *
 * Never signs an account out on its own (reauthPolicy.ts): only Riot's sign-in form, three times in a row
 * and hours apart, turns it into "Sign in again". Everything else is retried with backoff.
 */
export class AccountManager implements SignInProvider {
  private accounts: StoredAccount[] = [];
  private activeId: string | null = null;
  private tokens = new Map<string, Tokens>();
  private status = new Map<string, AccountInfo['status']>();
  private errors = new Map<string, string>();
  private reauthInflight = new Map<string, Promise<boolean>>();
  private timer: NodeJS.Timeout | null = null;
  private startupTimer: NodeJS.Timeout | null = null;
  /** Network/Riot-error backoff per account: attempts so far and when the next try is due. */
  private offline = new Map<string, { attempts: number; next: number; timer?: NodeJS.Timeout }>();
  /** The pending retry after a login form, and when it runs. */
  private loginRetry = new Map<string, { next: number; timer: NodeJS.Timeout }>();
  /** accounts.json was there but unreadable at start: never overwrite it with what we have in memory. */
  private readOnly = false;
  private readonly clock: () => Clock;

  /** accounts.json couldn't be read at start (health panel). */
  get storageReadOnly(): boolean {
    return this.readOnly;
  }

  constructor(
    private readonly file: string,
    private readonly urls: AuthUrls,
    private readonly onChange: () => void,
    private readonly onExpired: (label: string) => void,
    private readonly opts: AccountManagerOptions = {},
  ) {
    this.clock = opts.clock ?? realClock;
  }

  async load(): Promise<void> {
    type F = { accounts?: StoredAccount[]; activeId?: string | null };
    let r = await readJsonStrict<F>(this.file);
    if (r.state === 'unreadable') {
      log.error(`accounts.json unreadable (${r.error}); trying the backup`);
      const b = await readJsonStrict<F>(`${this.file}.bak`);
      if (b.state === 'ok') r = b;
      // Nothing readable: keep the file untouched so a later run can still read it.
      else this.readOnly = true;
    }
    const d: F = r.state === 'ok' ? r.data : {};
    this.accounts = Array.isArray(d.accounts) ? d.accounts : [];
    this.activeId = d.activeId && this.accounts.some((a) => a.id === d.activeId) ? d.activeId : (this.accounts[0]?.id ?? null);
    for (const a of this.accounts) {
      a.loginStreak = readStreak(a.loginStreak);
      // A restart continues the count; it never resets it to "signed out" or to "fine".
      if (a.loginStreak && a.loginStreak.strikes >= 3) {
        this.status.set(a.id, 'expired');
        this.errors.set(a.id, 'Riot asked to log in again. Your account and its data are kept.');
      } else this.status.set(a.id, 'pending');
    }
    await this.checkSessionsOnDisk();
    this.timer = setInterval(() => {
      if (this.activeId) void this.silentReauth(this.activeId);
    }, REAUTH_EVERY);
    this.timer.unref?.();
    // Find out where the active account stands soon after start (an update or restart), instead of in 50 min.
    const startup = this.opts.startupCheckMs ?? STARTUP_CHECK_MS;
    if (startup > 0 && this.activeId) {
      this.startupTimer = setTimeout(() => {
        const id = this.activeId;
        if (id && !this.tokens.has(id)) void this.silentReauth(id);
      }, startup);
      this.startupTimer.unref?.();
    }
  }

  /**
   * An account whose partition has no `ssid` probably can't sign in silently, but that is Riot's call, not
   * ours: it stays as it is and the next re-auth asks Riot (which counts toward "Sign in again" like any
   * other login form). Also keeps any session-only sign-in cookie that is still in memory.
   */
  private async checkSessionsOnDisk(): Promise<void> {
    if (!this.realRiot) return; // the mock's sign-in cookies live on 127.0.0.1, not riotgames.com
    for (const a of this.accounts) {
      const sso = await this.ssoSnapshot(a.id);
      if (!sso.some((c) => c.name === 'ssid')) log.warn(`account ${a.name ?? a.id}: no Riot session cookie on disk; Riot decides at the next re-auth`);
    }
  }

  private cookieJar(id: string) {
    return electronSession.fromPartition(this.partition(id)).cookies;
  }

  /** The Riot sign-in cookies in an account's partition (ssid and the few re-auth sends with it). */
  private async ssoSnapshot(id: string): Promise<Electron.Cookie[]> {
    try {
      const all = await this.cookieJar(id).get({ url: RIOT_AUTH_ORIGIN });
      return all.filter((c) => isUploadableCookie({ name: c.name, domain: c.domain ?? '' }));
    } catch {
      return [];
    }
  }

  /** Signing in against Riot itself (not the mock server). */
  private get realRiot(): boolean {
    try {
      return new URL(this.urls.authorize).hostname.endsWith('riotgames.com');
    } catch {
      return false;
    }
  }

  /** Re-saves session-only Riot sign-in cookies with an expiry so they survive a restart (see KEEP_SIGNED_IN_S). */
  private async keepSignedIn(id: string): Promise<void> {
    if (!this.realRiot) return;
    const jar = this.cookieJar(id);
    const now = Date.now();
    let n = 0;
    for (const c of await this.ssoSnapshot(id)) {
      const d = persistentCookie(c, now);
      if (!d) continue;
      await jar.set(d).then(() => n++, (e) => log.warn(`keeping ${c.name} failed`, e));
    }
    if (n) {
      await jar.flushStore().catch(() => undefined);
      log.info(`kept ${n} session-only Riot sign-in cookie(s) across restarts`);
    }
  }

  /** Puts back the sign-in cookies a failed re-auth's login page may have replaced or cleared. */
  private async restoreSso(id: string, snap: Electron.Cookie[]): Promise<void> {
    const jar = this.cookieJar(id);
    const keepUntil = Date.now() / 1000 + KEEP_SIGNED_IN_S;
    for (const c of snap) await jar.set(cookieSetDetails(c, c.expirationDate ?? keepUntil)).catch(() => undefined);
    await jar.flushStore().catch(() => undefined);
  }

  private clearLoginRetry(id: string): void {
    const f = this.loginRetry.get(id);
    if (f) clearTimeout(f.timer);
    this.loginRetry.delete(id);
  }

  /** A sign-in worked: forget any login-form streak (and save that, so a restart doesn't bring it back). */
  private signedInOk(acct: StoredAccount): void {
    this.clearOffline(acct.id);
    this.clearLoginRetry(acct.id);
    acct.loginStreak = undefined;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.startupTimer) clearTimeout(this.startupTimer);
    for (const id of [...this.offline.keys()]) this.clearOffline(id);
    for (const id of [...this.loginRetry.keys()]) this.clearLoginRetry(id);
  }

  private save(): void {
    if (this.readOnly) {
      log.warn('accounts.json was unreadable at start: not overwriting it');
      return;
    }
    void writeJsonWithBackup(this.file, { accounts: this.accounts, activeId: this.activeId }).catch((e) => log.warn('saving accounts failed', e));
  }

  private partition(id: string): string {
    return `persist:riot-${id}`;
  }

  list(): AccountInfo[] {
    return this.accounts.map((a) => {
      const status = this.status.get(a.id) ?? 'pending';
      const retryAt = this.offline.get(a.id)?.next ?? this.loginRetry.get(a.id)?.next;
      return {
        id: a.id,
        name: a.name,
        tag: a.tag,
        puuid: a.puuid,
        region: a.region,
        status,
        retryAt: status !== 'ok' && status !== 'pending' ? retryAt : undefined,
        active: a.id === this.activeId,
        lastOkAt: a.lastOkAt,
        error: this.errors.get(a.id),
        suggestSignIn: status !== 'ok' && !!a.loginStreak,
      };
    });
  }

  hasAccount(): boolean {
    return !!this.activeId;
  }

  /**
   * Waits for the window to hit the playvalorant.com/opt_in redirect. Blocks that navigation. On timeout,
   * `beforeTimeout` runs first (at most 1.5 s), so the page can still be probed before the window goes.
   */
  private capture(win: BrowserWindow, timeoutMs: number | null, beforeTimeout?: () => Promise<void>): Promise<AuthRedirect | null> {
    return new Promise((resolve) => {
      let done = false;
      const finish = (r: AuthRedirect | null) => {
        if (done) return;
        done = true;
        if (t) clearTimeout(t);
        resolve(r);
        if (!win.isDestroyed()) win.destroy();
      };
      const check = (e: { preventDefault(): void } | null, url: string) => {
        const r = parseAuthRedirect(url);
        if (r) {
          e?.preventDefault();
          finish(r);
        }
      };
      const wc = win.webContents;
      wc.on('will-redirect', (e, url) => check(e, url));
      wc.on('will-navigate', (e, url) => check(e, url));
      wc.on('did-redirect-navigation', (_e, url) => check(null, url));
      wc.on('did-navigate', (_e, url) => check(null, url));
      wc.on('did-navigate-in-page', (_e, url) => check(null, url));
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.on('closed', () => finish(null));
      const t = timeoutMs
        ? setTimeout(() => {
            const last = beforeTimeout ? Promise.race([beforeTimeout(), new Promise((r) => setTimeout(r, 1500))]) : Promise.resolve();
            void last.catch(() => undefined).finally(() => finish(null));
          }, timeoutMs)
        : null;
    });
  }

  /** Opens the visible login window. Resolves with the new account or null if cancelled. */
  async add(): Promise<AccountInfo | null> {
    const id = crypto.randomBytes(6).toString('hex');
    const win = new BrowserWindow({
      width: 480,
      height: 760,
      title: SIGN_IN_TITLE,
      autoHideMenuBar: true,
      backgroundColor: '#0b0e13',
      // Capture runs must never take focus (the game may be running); the mock login needs no window.
      show: !(process.env.SEXYVAL_SCREENSHOTS || process.env.SEXYVAL_LIVE_SHOTS),
      webPreferences: { partition: this.partition(id), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    keepTitle(win);
    const pending = this.capture(win, null);
    void win.loadURL(this.urls.authorize).catch(() => undefined);
    const r = await pending;
    if (!r) {
      await electronSession.fromPartition(this.partition(id)).clearStorageData().catch(() => undefined);
      return null;
    }
    const acct: StoredAccount = { id, addedAt: Date.now() };
    try {
      await this.complete(acct, r);
      await this.keepSignedIn(id);
    } catch (e) {
      log.warn('sign-in completion failed', e);
      await electronSession.fromPartition(this.partition(id)).clearStorageData().catch(() => undefined);
      throw e;
    }
    // Same Riot account added twice: keep the newest partition.
    const dupe = this.accounts.find((a) => a.puuid && a.puuid === acct.puuid);
    if (dupe) await this.remove(dupe.id);
    this.accounts.push(acct);
    this.activeId = id;
    this.save();
    this.onChange();
    if (acct.puuid) this.opts.onSignedIn?.({ id, puuid: acct.puuid });
    return this.list().find((a) => a.id === id) ?? null;
  }

  /** Entitlement + userinfo + region for freshly captured tokens. */
  private async complete(acct: StoredAccount, r: AuthRedirect): Promise<void> {
    const auth = { Authorization: `Bearer ${r.accessToken}` };
    const ent = await httpRequest(this.urls.entitlements, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: {} });
    const entitlement = ent.json?.entitlements_token;
    if (ent.status !== 200 || typeof entitlement !== 'string') throw new Error(`Entitlement request failed (HTTP ${ent.status})`);
    const info = await httpRequest(this.urls.userinfo, { headers: auth });
    if (info.status !== 200 || typeof info.json?.sub !== 'string') throw new Error(`userinfo failed (HTTP ${info.status})`);
    acct.puuid = info.json.sub;
    acct.name = info.json?.acct?.game_name ?? acct.name;
    acct.tag = info.json?.acct?.tag_line ?? acct.tag;
    try {
      const geo = await httpRequest(this.urls.geo, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body: { id_token: r.idToken } });
      const live = normalizeRegion(geo.json?.affinities?.live);
      if (live) acct.region = live;
    } catch (e) {
      log.warn('riot-geo failed; region falls back to cache/log', e);
    }
    acct.lastOkAt = Date.now();
    const c = this.clock();
    const ttlMs = r.expiresIn * 1000;
    this.tokens.set(acct.id, { accessToken: r.accessToken, idToken: r.idToken, entitlement, expiresAt: c.wall + ttlMs, mintedMono: c.mono, ttlMs, boot: c.boot });
    this.status.set(acct.id, 'ok');
    this.errors.delete(acct.id);
    log.info(`signed in as ${acct.name ?? '?'}#${acct.tag ?? '?'} (${acct.region ?? 'region unknown'})`);
  }

  /** The hidden re-auth window: the same partition, so Riot's cookies make it redirect straight back. */
  private async windowAttempt(id: string): Promise<ReauthAttempt> {
    const win = new BrowserWindow({ show: false, webPreferences: { partition: this.partition(id), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const seen: ReauthAttempt = { redirect: null, lastUrl: '', loadFailed: false, finishedLoads: 0 };
    win.webContents.on('did-finish-load', () => {
      seen.finishedLoads++;
      seen.lastUrl = win.isDestroyed() ? seen.lastUrl : win.webContents.getURL();
    });
    // -3 is ERR_ABORTED: our own preventDefault on the redirect, not a failure.
    win.webContents.on('did-fail-load', (_e, code, _d, url, mainFrame) => {
      if (mainFrame && code !== -3) {
        seen.loadFailed = true;
        seen.lastUrl = url;
      }
    });
    // What the page is (Riot's sign-in form, a check page, or neither). Two sign-in-form readings in a row
    // end the wait early; otherwise the last reading before the 20 s timeout decides.
    const probe = async () => {
      if (win.isDestroyed() || !seen.finishedLoads) return;
      const kind = await win.webContents.executeJavaScript(PAGE_PROBE, false).catch(() => undefined);
      if (kind === 'login-form' || kind === 'challenge' || kind === 'other') seen.page = kind;
    };
    let forms = 0;
    const tick = setInterval(() => {
      void probe().then(() => {
        forms = seen.page === 'login-form' ? forms + 1 : 0;
        if (forms >= 2 && !win.isDestroyed()) win.destroy();
      });
    }, 2000);
    const pending = this.capture(win, 20_000, probe);
    void win.loadURL(this.urls.authorize).catch(() => undefined);
    seen.redirect = await pending;
    clearInterval(tick);
    return seen;
  }

  /** Hidden window on the same partition; cookies make Riot redirect straight back. */
  silentReauth(id: string): Promise<boolean> {
    const existing = this.reauthInflight.get(id);
    if (existing) return existing;
    const p = (async () => {
      const acct = this.accounts.find((a) => a.id === id);
      if (!acct) return false;
      const prevStatus = this.status.get(id);
      if (prevStatus !== 'ok' && prevStatus !== 'expired') {
        this.status.set(id, 'recovering');
        this.onChange();
      }
      // What the sign-in cookies were before this try: a login-page answer can replace or clear them.
      const before = await this.ssoSnapshot(id);
      const a = await (this.opts.attempt ?? ((x: string) => this.windowAttempt(x)))(id);
      const outcome = classifyReauth({ ...a, redirect: !!a.redirect });
      if (outcome === 'login-required') {
        await this.onLoginForm(acct, before);
        return false;
      }
      if (outcome === 'challenge') {
        this.markOffline(id, 'Riot showed a “verify you’re human” check instead of signing in. Kept; retrying automatically.', 'error');
        return false;
      }
      if (outcome === 'network') {
        this.markOffline(id, 'Riot can’t be reached right now (network). Kept; retrying automatically.');
        return false;
      }
      try {
        await this.complete(acct, a.redirect!);
      } catch (e) {
        const msg = (e as Error).message;
        // complete() talks to Riot too. Its session just worked, so an HTTP error (a 5xx, a 429) is Riot
        // having a moment and no answer is the network: both are retried, neither signs anything out.
        if (/HTTP \d/.test(msg)) this.markOffline(id, `Riot returned an error (${msg.replace(/^.*\((HTTP \d+)\).*$/, '$1')}). Kept; retrying automatically.`, 'error');
        else this.markOffline(id, `Riot can’t be reached right now (${msg}). Kept; retrying automatically.`);
        return false;
      }
      this.signedInOk(acct);
      await this.keepSignedIn(id);
      this.save();
      this.onChange();
      if (acct.puuid) this.opts.onSignedIn?.({ id, puuid: acct.puuid });
      return true;
    })().finally(() => this.reauthInflight.delete(id));
    this.reauthInflight.set(id, p);
    return p;
  }

  /** Riot answered with its sign-in form. Count it (hours apart), keep everything, try again later. */
  private async onLoginForm(acct: StoredAccount, before: Electron.Cookie[]): Promise<void> {
    const id = acct.id;
    this.clearOffline(id);
    this.tokens.delete(id);
    if (before.some((c) => c.name === 'ssid')) await this.restoreSso(id, before);
    const wasExpired = this.status.get(id) === 'expired';
    const r = onLoginForm(acct.loginStreak, this.clock());
    acct.loginStreak = r.streak;
    this.save();
    this.clearLoginRetry(id);
    const timer = setTimeout(() => void this.silentReauth(id), r.retryInMs);
    timer.unref?.();
    this.loginRetry.set(id, { next: Date.now() + r.retryInMs, timer });
    const label = `${acct.name ?? 'Account'}#${acct.tag ?? ''}`;
    if (r.expire) {
      this.status.set(id, 'expired');
      this.errors.set(id, 'Riot asked to log in again. Your account and its data are kept.');
      log.info(`account ${acct.name ?? '?'}: Riot's sign-in form ${r.streak.strikes} times, hours apart: needs a new sign-in`);
      if (!wasExpired) this.onExpired(label);
    } else {
      this.status.set(id, 'recovering');
      this.errors.set(id, 'Riot didn’t take the saved sign-in just now (it does that sometimes). Kept; trying again automatically, or sign in again now.');
      log.info(`account ${acct.name ?? '?'}: sign-in form on re-auth (${r.streak.attempts} in a row, strike ${r.streak.strikes}/3${r.counted ? '' : ' unchanged'}); retrying in ${Math.round(r.retryInMs / 60_000)} min`);
    }
    this.onChange();
  }

  private markOffline(id: string, msg: string, status: 'offline' | 'error' = 'offline'): void {
    const o = this.offline.get(id) ?? { attempts: 0, next: 0 };
    if (o.timer) clearTimeout(o.timer);
    const wait = offlineBackoff(o.attempts);
    o.attempts++;
    o.next = Date.now() + wait;
    o.timer = setTimeout(() => void this.silentReauth(id), wait);
    o.timer.unref?.();
    this.offline.set(id, o);
    // A login-form streak that is already "Sign in again" stays that way through a network blip.
    if (this.status.get(id) !== 'expired') this.status.set(id, status);
    this.errors.set(id, msg);
    log.warn(`account ${id}: ${status}, retry ${o.attempts} in ${Math.round(wait / 1000)} s`);
    this.onChange();
  }

  private clearOffline(id: string): void {
    const o = this.offline.get(id);
    if (o?.timer) clearTimeout(o.timer);
    this.offline.delete(id);
  }

  /** Manual "Retry now" (Settings > Accounts, connection panel): skips the backoff wait. */
  retry(id: string): Promise<boolean> {
    this.clearOffline(id);
    this.clearLoginRetry(id);
    return this.silentReauth(id);
  }

  /** Waiting out a backoff or a login-form retry: don't open another hidden window on every token request. */
  private waiting(id: string): boolean {
    if (this.loginRetry.has(id)) return true;
    const o = this.offline.get(id);
    return !!o && Date.now() < o.next;
  }

  private fresh(id: string): Tokens | null {
    const t = this.tokens.get(id);
    return t && tokensFresh(t, this.clock()) ? t : null;
  }

  async getTokens() {
    const id = this.activeId;
    if (!id) return null;
    let t = this.fresh(id);
    if (!t) {
      if (this.status.get(id) === 'expired' || this.waiting(id)) return null;
      const ok = await this.silentReauth(id);
      if (!ok) return null;
      t = this.tokens.get(id) ?? null;
    }
    const acct = this.accounts.find((a) => a.id === id);
    if (!t || !acct?.puuid) return null;
    return { accessToken: t.accessToken, entitlement: t.entitlement, subject: acct.puuid, region: acct.region ?? null, label: `${acct.name ?? '?'}#${acct.tag ?? '?'}` };
  }

  /** Signed-in accounts with what store sync needs (no tokens). */
  signedIn(): { id: string; puuid: string; region: string; label: string; status: AccountInfo['status'] }[] {
    return this.accounts
      .filter((a) => a.puuid && a.region)
      .map((a) => ({ id: a.id, puuid: a.puuid!, region: a.region!, label: `${a.name ?? '?'}#${a.tag ?? '?'}`, status: this.status.get(a.id) ?? 'pending' }));
  }

  /**
   * The Riot SSO cookies in an account's partition, filtered to the uploadable set (ssid and the few
   * around it). Used only by the /val web-sync hand-off, which the user turns on explicitly. These
   * cookies are the login session itself, so this is the one place SexyVal ever reads them out of the
   * partition; nothing else copies them, and they are never written to disk here.
   */
  async ssoCookies(id: string): Promise<ValCookie[]> {
    const all = await electronSession
      .fromPartition(this.partition(id))
      .cookies.get({ url: RIOT_AUTH_ORIGIN })
      .catch(() => [] as Electron.Cookie[]);
    return all
      .filter((c) => isUploadableCookie({ name: c.name, domain: c.domain ?? '' }))
      .map((c) => ({ name: c.name, value: c.value, domain: c.domain ?? '', path: c.path ?? '/', secure: c.secure ?? true, httpOnly: c.httpOnly ?? false, expirationDate: c.expirationDate }));
  }

  /** The active account as a /val link target, but only when it is a saved sign-in (has a partition with SSO cookies). */
  activeSignIn(): { id: string; puuid: string; region: string; label: string } | null {
    const id = this.activeId;
    if (!id) return null;
    const a = this.accounts.find((x) => x.id === id);
    if (!a?.puuid || !a.region) return null;
    return { id, puuid: a.puuid, region: a.region, label: `${a.name ?? '?'}#${a.tag ?? '?'}` };
  }

  /** A signed-in account by puuid (so the service can re-read cookies for the linked account on every open). */
  signInByPuuid(puuid: string): { id: string; puuid: string; region: string; label: string; status: AccountInfo['status'] } | null {
    const a = this.accounts.find((x) => x.puuid === puuid);
    if (!a?.puuid || !a.region) return null;
    return { id: a.id, puuid: a.puuid, region: a.region, label: `${a.name ?? '?'}#${a.tag ?? '?'}`, status: this.status.get(a.id) ?? 'pending' };
  }

  /** Tokens for a specific account (store sync), re-authenticating silently when needed. Null if expired. */
  async tokensFor(id: string): Promise<{ accessToken: string; entitlement: string } | null> {
    let t = this.fresh(id);
    if (!t) {
      if (this.status.get(id) === 'expired' || this.waiting(id)) return null;
      if (!(await this.silentReauth(id))) return null;
      t = this.tokens.get(id) ?? null;
    }
    return t ? { accessToken: t.accessToken, entitlement: t.entitlement } : null;
  }

  reauth(): Promise<boolean> {
    return this.activeId ? this.silentReauth(this.activeId) : Promise.resolve(false);
  }

  switchTo(id: string): void {
    if (!this.accounts.some((a) => a.id === id)) return;
    this.activeId = id;
    this.save();
    this.onChange();
  }

  async remove(id: string): Promise<void> {
    this.clearOffline(id);
    this.clearLoginRetry(id);
    this.accounts = this.accounts.filter((a) => a.id !== id);
    this.tokens.delete(id);
    this.status.delete(id);
    this.errors.delete(id);
    await electronSession.fromPartition(this.partition(id)).clearStorageData().catch(() => undefined);
    if (this.activeId === id) this.activeId = this.accounts[0]?.id ?? null;
    this.save();
    this.onChange();
  }

  /** "Sign in again" (for an expired account, or any time Riot turned the saved sign-in down): visible window on the same partition. */
  async signInAgain(id: string): Promise<boolean> {
    const acct = this.accounts.find((a) => a.id === id);
    if (!acct) return false;
    const win = new BrowserWindow({ width: 480, height: 760, title: SIGN_IN_TITLE, autoHideMenuBar: true, webPreferences: { partition: this.partition(id), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    keepTitle(win);
    const pending = this.capture(win, null);
    void win.loadURL(this.urls.authorize).catch(() => undefined);
    const r = await pending;
    if (!r) return false;
    await this.complete(acct, r);
    await this.keepSignedIn(id);
    this.signedInOk(acct);
    this.save();
    this.onChange();
    if (acct.puuid) this.opts.onSignedIn?.({ id, puuid: acct.puuid });
    return true;
  }
}
