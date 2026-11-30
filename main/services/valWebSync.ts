// yoshik.xyz/val web store sync — the desktop side of the hand-off.
//
// When the user turns this on (consent-gated, Settings > Network), SexyVal:
//   1. mints a per-link upload secret and registers it with the Worker; phones are then added with
//      "Add device": the user picks a 4-digit PIN here and types it on the phone with their Riot ID
//      (the Worker checks both, for 10 minutes, 5 wrong PINs max, one phone per Add device);
//   2. on every app open, every silent re-auth of the linked account and at least once a day while running
//      (tray too), uploads a FRESH Riot SSO cookie set, and the current parsed store, to the Worker over
//      direct HTTPS, so the page is fresh and the Worker can refresh the store itself on days the PC is
//      closed. Uploads never block the UI; transient failures are retried with backoff and stay quiet.
//      The Worker keeps whichever cookie set is fresher (its own cron refreshes it too).
//
// What never happens here: no Riot password, no lockfile password, no cookie, and no upload secret is
// ever written to accounts.json, the Vault, or a log. The only thing persisted locally is val-web.json,
// which holds the puuid, region, label and the upload secret (a bearer credential for THIS puuid's own
// store only — not a Riot credential). The SSO cookies are read from the partition, posted, and dropped.

import { httpRequest } from '../riot/http';
import { readJson, writeJson } from '../paths';
import { log } from '../log';
import {
  cookieHeader as _ch, // referenced only to keep the shared module the single source of the name set
  isValidPin,
  normalizeRiotId,
  type DeviceAddBody,
  type DeviceWindowStatus,
  type KeyUploadBody,
  type LinkCreateBody,
  type ValDevice,
  type SnapshotUploadBody,
  type ValCookie,
  type ValSnapshot,
  type ValWebStatus,
} from '../../shared/valWeb';
import { shopDateKey } from '../../shared/storeArchive';
import type { ShopItem, ShopView } from '../../shared/types';
import { pickRealArt, type ArtBytes } from '../artGuard';
import crypto from 'node:crypto';

void _ch; // (kept imported so a rename in shared/valWeb.ts surfaces here too)

/**
 * Where SexyVal talks to the Worker. Direct to the Worker's own URL (robust, no proxy dependency for the
 * desktop → Worker channel). The public *page* lives at this URL too, and at yoshik.xyz/val once the proxy
 * route is deployed. Overridable for tests / a future custom domain.
 */
const BASE = process.env.SEXYVAL_VAL_BASE || 'https://sexyval-val.weirdaxf.workers.dev';
/** What the user opens on their phone (the proxy route in front of the same Worker). */
const PAGE = process.env.SEXYVAL_VAL_PAGE || 'https://yoshik.xyz/val';
/** How often the open Add device window is checked for "phone added". */
const DEVICE_POLL_MS = 2500;
/** Don't re-upload the key more than this often on repeated account-switch events. */
const KEY_MIN_INTERVAL_MS = 5 * 60_000;
/** The first upload after the app opens, once the start-up re-auth has had its chance (accounts.ts). */
export const OPEN_DELAY_MS = 45_000;
/** While running (tray included), check hourly and upload when the last good upload is this old. */
export const DAILY_CHECK_MS = 60 * 60_000;
export const DAILY_EVERY_MS = 20 * 3600_000;
/** After a transient failure: 1, 5, 15 min, 1 h, then every 3 h until an upload works. */
export const KEY_RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 3600_000] as const;
/** Transient trouble stays quiet; only after this long without a good upload does Settings say so. */
export const QUIET_FOR_MS = 24 * 3600_000;

export type PushReason = 'open' | 'reauth' | 'daily' | 'account' | 'manual' | 'connect' | 'retry';

/**
 * What a failed key upload means. No answer, a 5xx, a 429/408 or a 404 (the Worker mid-deploy) are
 * transient: retried quietly. A 401 (the Worker forgot this link) or a 400 are things only the user can fix.
 */
export function keyFailure(res: { status: number; json: any } | null): { transient: true } | { transient: false; message: string } {
  if (!res || res.status >= 500 || res.status === 429 || res.status === 408 || res.status === 404) return { transient: true };
  if (res.status === 401) return { transient: false, message: 'The web store no longer knows this PC’s link. Turn the web store off and on again.' };
  if (res.json?.error === 'no session cookie') return { transient: false, message: 'Your saved Riot sign-in has no session right now. Settings → Accounts → Sign in again, then Sync now.' };
  return { transient: false, message: httpMsg('Key upload failed', res) };
}

interface LocalState {
  linked: boolean;
  puuid: string;
  region: string;
  label: string;
  /** Bearer secret for this puuid's own key/snapshot/revoke posts. Not a Riot credential. */
  uploadSecret: string;
  lastKeyAt?: number;
  lastSnapshotAt?: number;
  /** Latest value the Worker reported for when the stored cookies expire (date only). */
  keyValidUntil?: string;
  lastError?: string;
  /** First failed upload since the last good one (transient failures stay quiet for a day). */
  failingSince?: number;
  /** The Worker's own last refresh of this account, as it reported it on the last upload. */
  serverRefresh?: ValWebStatus['serverRefresh'];
  /** When "Sign out all phones" last went through. */
  phonesClearedAt?: number;
}

export interface ValWebDeps {
  file: string;
  /** Flip the persisted setting (so it survives restarts and the health panel can read it). */
  setEnabled: (on: boolean) => void;
  isEnabled: () => boolean;
  /** The active signed-in account, or null when the active account isn't a saved sign-in. */
  activeSignIn: () => { id: string; puuid: string; region: string; label: string } | null;
  /** A signed-in account by puuid (to re-read its cookies on later opens). */
  signInByPuuid: (puuid: string) => { id: string; puuid: string; region: string; label: string; status?: string } | null;
  /** Read the uploadable SSO cookies for an account id. */
  ssoCookies: (id: string) => Promise<ValCookie[]>;
  /** The store currently on screen (any account); uploaded at once when it belongs to the linked account. */
  currentShop: () => ShopView | null;
  onChange: () => void;
  /**
   * Reads a picture's bytes (disk cache first, then the network), so every picture in an uploaded snapshot is
   * checked: Riot's placeholder art is replaced by the skin's next picture and never reaches the page or widgets.
   */
  artBytes?: ArtBytes;
}

export class ValWebSync {
  private state: LocalState | null = null;
  private pushing = false;
  /** A push asked for while one was running: run it right after (newer cookies must not be dropped). */
  private again: PushReason | null = null;
  private uploadedThisRun = false;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private dailyTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  /** The open Add device window. Memory only: the PIN is never written to disk or logged. */
  private device: ValDevice | null = null;
  private devicePoll: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly d: ValWebDeps) {}

  async load(): Promise<void> {
    this.state = await readJson<LocalState | null>(this.d.file, null);
    // Setting on but no local state (reinstall / cleared data): treat as off, don't claim to be linked.
    if (this.d.isEnabled() && !this.state?.linked) this.d.setEnabled(false);
  }

  private async save(): Promise<void> {
    if (this.state) await writeJson(this.d.file, this.state);
  }

  /** Background uploads: once shortly after the app opens, then an hourly check for the daily one. */
  start(): void {
    this.stopTimers();
    this.openTimer = setTimeout(() => void this.pushKey('open').catch((e) => log.warn('val: key push failed', e)), OPEN_DELAY_MS);
    this.dailyTimer = setInterval(() => void this.pushKey('daily').catch((e) => log.warn('val: key push failed', e)), DAILY_CHECK_MS);
    this.openTimer.unref?.();
    this.dailyTimer.unref?.();
  }

  stop(): void {
    this.stopTimers();
    this.stopDevicePoll();
  }

  private stopTimers(): void {
    if (this.openTimer) clearTimeout(this.openTimer);
    if (this.dailyTimer) clearInterval(this.dailyTimer);
    this.openTimer = this.dailyTimer = null;
    this.clearRetry();
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retries = 0;
  }

  private scheduleRetry(): number {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const wait = KEY_RETRY_MS[Math.min(this.retries, KEY_RETRY_MS.length - 1)];
    this.retries++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.pushKey('retry').catch((e) => log.warn('val: key push failed', e));
    }, wait);
    this.retryTimer.unref?.();
    return wait;
  }

  status(): ValWebStatus {
    const s = this.state;
    return {
      enabled: this.d.isEnabled(),
      linked: !!s?.linked,
      label: s?.label ?? null,
      puuid: s?.puuid ?? null,
      device: this.device,
      lastKeyAt: s?.lastKeyAt ?? null,
      lastSnapshotAt: s?.lastSnapshotAt ?? null,
      keyValidUntil: s?.keyValidUntil ?? null,
      lastError: s?.lastError ?? null,
      serverRefresh: s?.serverRefresh ?? null,
      phonesClearedAt: s?.phonesClearedAt ?? null,
      url: publicUrl(),
    };
  }

  /**
   * Consent-gated connect: `consented` must be true (the UI only sends it from the consent screen).
   * Links the active signed-in account (registers its upload secret with the Worker) and does the first
   * key + snapshot upload. Phones are added afterwards with addDevice(). Throws a user-facing error.
   */
  async connect(consented: boolean): Promise<ValWebStatus> {
    if (!consented) throw new Error('Consent is required to turn on /val sync.');
    const acct = this.d.activeSignIn();
    if (!acct) {
      throw new Error('Sign in with Riot first (Settings > Accounts). /val needs a saved Riot sign-in, not the Riot Client token.');
    }
    // Re-linking to another account: delete the old account's key on the Worker first, or it would stay
    // there (and keep being refreshed by the cron) with no local secret left to revoke it.
    if (this.state?.linked && this.state.puuid !== acct.puuid) await this.revokeRemote(this.state);
    const uploadSecret = this.state?.puuid === acct.puuid && this.state.uploadSecret ? this.state.uploadSecret : crypto.randomBytes(32).toString('base64url');
    const body: LinkCreateBody = { puuid: acct.puuid, region: acct.region, label: acct.label, uploadSecret };
    // Bearer lets us re-link an account we already own (the Worker protects an active binding from takeover).
    const res = await this.post('/api/link', body, uploadSecret);
    if (res.status !== 200) throw new Error(httpMsg('Couldn’t reach the /val service', res));
    this.state = {
      linked: true,
      puuid: acct.puuid,
      region: acct.region,
      label: acct.label,
      uploadSecret,
      lastKeyAt: this.state?.puuid === acct.puuid ? this.state.lastKeyAt : undefined,
      lastSnapshotAt: this.state?.puuid === acct.puuid ? this.state.lastSnapshotAt : undefined,
      keyValidUntil: undefined,
      lastError: undefined,
    };
    this.d.setEnabled(true);
    await this.save();
    this.d.onChange();
    // First hand-off right away so the page works the moment it's claimed.
    void this.pushKey('connect').catch((e) => log.warn('val: first key push failed', e));
    this.pushCurrentShop();
    return this.status();
  }

  /**
   * "Add device": the user picked a 4-digit PIN; open a 10-minute window in which one phone gets in with
   * this account's Riot ID + that PIN. The Riot ID is the one SexyVal got from Riot for the linked account.
   * Polls the Worker until a phone gets in, the window expires, or it's cancelled (5 wrong PINs).
   */
  async addDevice(pin: string): Promise<ValWebStatus> {
    const s = this.state;
    if (!s?.linked) throw new Error('Turn on the web store first.');
    if (!isValidPin(pin)) throw new Error('The PIN must be 4 digits.');
    const riotId = this.d.signInByPuuid(s.puuid)?.label ?? s.label;
    if (!normalizeRiotId(riotId) || riotId.includes('?')) {
      throw new Error('SexyVal doesn’t know this account’s Riot ID yet. Settings → Accounts → Sign in again, then try Add device.');
    }
    const body: DeviceAddBody = { puuid: s.puuid, riotId, pin };
    const res = await this.post('/api/device', body, s.uploadSecret);
    if (res.status !== 200) throw new Error(httpMsg('Couldn’t start Add device', res));
    const expiresAt = typeof res.json?.expiresAt === 'number' ? res.json.expiresAt : Date.now() + 10 * 60_000;
    this.device = { riotId, pin, expiresAt, claimedAt: null, ended: null };
    if (s.label !== riotId) {
      s.label = riotId;
      await this.save();
    }
    this.startDevicePoll();
    this.d.onChange();
    return this.status();
  }

  /**
   * "Sign out all phones": every phone's yoshik.xyz/val sign-in, the Android widget and every iPhone widget key
   * stop working at once (the Worker bumps the account's session generation). The link to this PC stays; phones
   * get back in with Add device. Throws a user-facing error when the Worker didn't confirm it.
   */
  async clearDevices(): Promise<ValWebStatus> {
    const s = this.state;
    if (!s?.linked) throw new Error('Turn on the web store first.');
    const res = await this.post('/api/devices/clear', { puuid: s.puuid }, s.uploadSecret).catch(() => null);
    if (!res) throw new Error('Couldn’t reach the web store, so no phone was signed out. Check your connection and try again.');
    if (res.status !== 200) throw new Error(httpMsg('The web store didn’t sign the phones out', res));
    this.stopDevicePoll();
    this.device = null;
    s.phonesClearedAt = Date.now();
    await this.save();
    this.d.onChange();
    log.info('val: all phones signed out');
    return this.status();
  }

  /** Close the Add device window (Cancel / Done). Best effort on the server; always clears it here. */
  async cancelDevice(): Promise<ValWebStatus> {
    const s = this.state;
    const dev = this.device;
    const open = dev && !dev.claimedAt && !dev.ended;
    this.stopDevicePoll();
    this.device = null;
    if (open && s?.linked) await this.post('/api/device/cancel', { puuid: s.puuid, riotId: dev.riotId }, s.uploadSecret).catch((e) => log.warn('val: device cancel failed', e));
    this.d.onChange();
    return this.status();
  }

  private startDevicePoll(): void {
    this.stopDevicePoll();
    this.devicePoll = setInterval(() => void this.checkDevice(), DEVICE_POLL_MS);
  }

  private stopDevicePoll(): void {
    if (this.devicePoll) clearInterval(this.devicePoll);
    this.devicePoll = null;
  }

  /** One poll of the Add device window. */
  private async checkDevice(): Promise<void> {
    const s = this.state;
    const dev = this.device;
    if (!s?.linked || !dev || dev.claimedAt || dev.ended) return this.stopDevicePoll();
    if (Date.now() > dev.expiresAt) {
      dev.ended = 'The 10 minutes ran out before a phone got in.';
      this.stopDevicePoll();
      return this.d.onChange();
    }
    const q = `puuid=${encodeURIComponent(s.puuid)}&riotId=${encodeURIComponent(dev.riotId)}`;
    const res = await httpRequest(`${BASE}/api/device?${q}`, { headers: { Authorization: `Bearer ${s.uploadSecret}` }, timeoutMs: 8000 }).catch(() => null);
    if (!res || res.status !== 200 || this.device !== dev) return; // network hiccup: try again next tick
    const w = res.json as DeviceWindowStatus;
    if (w.claimedAt) {
      dev.claimedAt = w.claimedAt;
      log.info('val: a phone was added');
    } else if (!w.pending) {
      dev.ended = 'It was cancelled after 5 wrong PINs.';
    } else return;
    this.stopDevicePoll();
    this.d.onChange();
  }

  /**
   * Disconnect: the Worker deletes the key + store, then local state is wiped. If the Worker can't be
   * reached, nothing local is forgotten (the upload secret is the only way to revoke the server copy, and
   * the cron would otherwise keep that key alive): it throws so the user can try again.
   */
  async disconnect(): Promise<ValWebStatus> {
    const s = this.state;
    if (s?.linked) {
      try {
        await this.revokeRemote(s);
      } catch (e) {
        s.lastError = (e as Error).message;
        await this.save();
        this.d.onChange();
        throw e;
      }
    }
    this.state = null;
    this.stopDevicePoll();
    this.clearRetry();
    this.device = null;
    this.d.setEnabled(false);
    await writeJson(this.d.file, null);
    this.d.onChange();
    return this.status();
  }

  /** The active account changed: push a fresh key if it's the linked one. */
  onAccountActive(puuid: string | null): void {
    if (!this.d.isEnabled() || !this.state?.linked) return;
    if (!puuid || puuid !== this.state.puuid) return;
    void this.pushKey('account').catch((e) => log.warn('val: key push failed', e));
  }

  /** A silent re-auth (or sign-in) of an account worked: its cookies were just refreshed, send them. */
  onReauth(puuid: string): void {
    if (!this.d.isEnabled() || !this.state?.linked || puuid !== this.state.puuid) return;
    void this.pushKey('reauth').catch((e) => log.warn('val: key push failed', e));
  }

  /** The active store refreshed: upload its snapshot if it belongs to the linked account. */
  onShop(view: ShopView, puuid: string): void {
    if (!this.d.isEnabled() || !this.state?.linked || puuid !== this.state.puuid) return;
    if (view.status !== 'done') return;
    void this.pushSnapshot(view).catch((e) => log.warn('val: snapshot push failed', e));
  }

  /** Manual "Sync now" from Settings. */
  async pushNow(): Promise<ValWebStatus> {
    await this.pushKey('manual');
    this.pushCurrentShop();
    return this.status();
  }

  /** Revoke one account's server copy. 200 = deleted; 401 = the Worker holds nothing under this secret. */
  private async revokeRemote(s: LocalState): Promise<void> {
    const res = await this.post('/api/revoke', { puuid: s.puuid }, s.uploadSecret).catch((e) => {
      log.warn('val: revoke request failed', e);
      return null;
    });
    if (res && (res.status === 200 || res.status === 401)) return;
    throw new Error(res ? httpMsg('The /val service didn’t confirm the delete', res) + '. Nothing was removed; try again.' : 'Couldn’t reach the /val service, so your key wasn’t deleted from it yet. Check your connection and try again.');
  }

  private pushCurrentShop(): void {
    const v = this.d.currentShop();
    if (v?.puuid) this.onShop(v, v.puuid);
  }

  /**
   * Upload the linked account's current Riot SSO cookies. Never throws for a transient failure (it retries
   * on its own, quietly); records what only the user can fix in lastError. Returns whether it uploaded.
   */
  private async pushKey(reason: PushReason): Promise<boolean> {
    const s = this.state;
    if (!s?.linked || !this.d.isEnabled()) return false;
    if (this.pushing) {
      this.again = reason;
      return false;
    }
    const now = Date.now();
    if (reason === 'account' && s.lastKeyAt && now - s.lastKeyAt < KEY_MIN_INTERVAL_MS) return false;
    if (reason === 'daily' && s.lastKeyAt && now - s.lastKeyAt < DAILY_EVERY_MS) return false;
    if (reason === 'open' && this.uploadedThisRun) return false;
    const acct = this.d.signInByPuuid(s.puuid);
    if (!acct) {
      s.lastError = 'The linked account is no longer signed in.';
      await this.save();
      this.d.onChange();
      return false;
    }
    if (acct.status === 'expired') {
      // Riot turned this sign-in down three times, hours apart: those cookies can't help the server's copy.
      s.lastError = 'SexyVal’s Riot sign-in for this account needs a new login (Settings → Accounts → Sign in again). Until then the web store uses its own copy.';
      await this.save();
      this.d.onChange();
      return false;
    }
    this.pushing = true;
    try {
      const cookies = await this.d.ssoCookies(acct.id);
      if (!cookies.some((c) => c.name.toLowerCase() === 'ssid')) {
        s.lastError = 'Your saved Riot sign-in has no session right now. Settings → Accounts → Sign in again (it stays signed in from now on), then Sync now.';
        return false;
      }
      const body: KeyUploadBody = { puuid: s.puuid, region: acct.region, label: acct.label, cookies };
      const res = await this.post('/api/key', body, s.uploadSecret).catch(() => null);
      if (res?.status === 200) {
        s.lastKeyAt = Date.now();
        s.lastError = undefined;
        s.failingSince = undefined;
        const until = res.json?.keyValidUntil;
        if (typeof until === 'string') s.keyValidUntil = until;
        if (res.json?.server && typeof res.json.server.outcome === 'string') s.serverRefresh = res.json.server;
        this.uploadedThisRun = true;
        this.clearRetry();
        log.info(`val: session key uploaded (${reason}${res.json?.kept === 'server' ? '; the server’s copy was fresher and was kept' : ''})`);
        return true;
      }
      const f = keyFailure(res);
      if (!f.transient) {
        s.lastError = f.message;
        this.clearRetry();
        log.warn(`val: key upload refused (HTTP ${res?.status})`);
        return false;
      }
      s.failingSince ??= Date.now();
      if (reason === 'manual') s.lastError = 'Couldn’t reach the web store just now. SexyVal keeps trying by itself.';
      else if (Date.now() - s.failingSince >= QUIET_FOR_MS) s.lastError = `Couldn’t reach the web store since ${new Date(s.failingSince).toLocaleString()}. Still trying by itself.`;
      const wait = this.scheduleRetry();
      log.warn(`val: key upload failed (${res ? `HTTP ${res.status}` : 'no answer'}), retry in ${Math.round(wait / 60_000)} min`);
      return false;
    } finally {
      this.pushing = false;
      await this.save();
      this.d.onChange();
      const next = this.again;
      this.again = null;
      if (next) void this.pushKey(next).catch((e) => log.warn('val: key push failed', e));
    }
  }

  private async pushSnapshot(view: ShopView): Promise<void> {
    const s = this.state;
    if (!s?.linked) return;
    const snapshot = this.d.artBytes ? await toVerifiedSnapshot(view, s.puuid, this.d.artBytes) : toSnapshot(view, s.puuid);
    if (!snapshot) return;
    const body: SnapshotUploadBody = { puuid: s.puuid, snapshot };
    const res = await this.post('/api/snapshot', body, s.uploadSecret);
    if (res.status === 200) {
      s.lastSnapshotAt = Date.now();
      await this.save();
      this.d.onChange();
    } else {
      log.warn(`val: snapshot upload HTTP ${res.status}`);
    }
  }

  /** Direct HTTPS to the Worker. Never routed through the store proxy / WARP; never logs the body. */
  private post(path: string, body: unknown, bearer?: string) {
    return httpRequest(`${BASE}${path}`, {
      method: 'POST',
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
      body,
      timeoutMs: 12000,
    });
  }
}

export function publicUrl(): string {
  return PAGE;
}

function httpMsg(prefix: string, res: { status: number; json: any }): string {
  const detail = typeof res.json?.error === 'string' ? `: ${res.json.error}` : '';
  return `${prefix} (HTTP ${res.status}${detail})`;
}

/**
 * The app's art URLs are svasset://img/<base64url> (main's disk-cached image protocol), which only exists
 * inside SexyVal. The web page needs the real https URL, and its CSP only allows media.valorant-api.com.
 */
export function webArtUrl(u: string | undefined): string | undefined {
  if (!u) return undefined;
  let url = u;
  if (u.startsWith('svasset://img/')) {
    try {
      url = Buffer.from(u.slice('svasset://img/'.length), 'base64url').toString('utf8');
    } catch {
      return undefined;
    }
  }
  try {
    const p = new URL(url);
    return p.protocol === 'https:' && p.hostname === 'media.valorant-api.com' ? p.href : undefined;
  } catch {
    return undefined;
  }
}

/** An item as the page gets it: https art only, and no fallback list (iconAlts never leave the PC). */
const webItem = ({ iconAlts: _alts, ...i }: ShopItem): ShopItem => ({ ...i, icon: webArtUrl(i.icon), tier: i.tier ? { ...i.tier, icon: webArtUrl(i.tier.icon) } : undefined });

/**
 * toSnapshot, with every picture checked first: an item's art is the first of its pictures (icon, then iconAlts)
 * that is a real image, never Riot's placeholder; a tier or bundle picture that is a placeholder is dropped.
 * Pictures that can't be checked (offline) are kept, so a network blink never strips the art.
 */
export async function toVerifiedSnapshot(view: ShopView, puuid: string, bytes: ArtBytes): Promise<ValSnapshot | null> {
  const checked = new Map<string, Promise<string | undefined>>();
  const pick = (candidates: (string | undefined)[]): Promise<string | undefined> => {
    const web = candidates.map(webArtUrl).filter((u): u is string => !!u);
    const key = web.join('\n');
    let p = checked.get(key);
    if (!p) checked.set(key, (p = pickRealArt(web, bytes)));
    return p;
  };
  const item = async (i: ShopItem): Promise<ShopItem> => {
    const [icon, tierIcon] = await Promise.all([pick([i.icon, ...(i.iconAlts ?? [])]), i.tier?.icon ? pick([i.tier.icon]) : undefined]);
    return { ...i, icon, iconAlts: undefined, tier: i.tier ? { ...i.tier, icon: tierIcon } : undefined };
  };
  const items = (list: ShopItem[]) => Promise.all(list.map(item));
  const [daily, night, bundles] = await Promise.all([
    items(view.daily),
    view.night ? items(view.night.items) : undefined,
    view.bundles ? Promise.all(view.bundles.map(async (b) => ({ ...b, icon: b.icon ? await pick([b.icon]) : undefined, items: await items(b.items) }))) : undefined,
  ]);
  return toSnapshot({ ...view, daily, night: view.night && night ? { ...view.night, items: night } : view.night, bundles }, puuid);
}

/** ShopView → the snapshot the page shows. Returns null when there's nothing worth sending yet. */
export function toSnapshot(view: ShopView, puuid: string): ValSnapshot | null {
  if (!view.daily.length) return null;
  const endsAt = view.dailyEndsAt ?? Date.now();
  return {
    v: 1,
    puuid,
    shopDate: shopDateKey(endsAt),
    daily: view.daily.map(webItem),
    dailyEndsAt: view.dailyEndsAt,
    night: view.night ? { ...view.night, items: view.night.items.map(webItem) } : undefined,
    bundles: view.bundles?.map((b) => ({ ...b, icon: webArtUrl(b.icon), items: b.items.map(webItem) })),
    wallet: view.wallet,
    fetchedAt: view.fetchedAt ?? Date.now(),
    source: view.source,
  };
}
