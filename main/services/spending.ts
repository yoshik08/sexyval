import { BrowserWindow } from 'electron';
import { httpRequest } from '../riot/http';
import { ITEM_TYPES, type RiotApi } from '../riot/api';
import { parseOwnedItems } from '../../shared/collection';
import { FALLBACK_FX, mergePurchases, parsePurchases, parseRiotHistory, type FxRates, type VpPurchase } from '../../shared/spending';
import type { SpendingState } from '../../shared/features';
import type { CatalogService } from './catalog';
import { readJson, writeJson } from '../paths';
import { log } from '../log';

/** Riot's own purchase-history article; the "Get my purchase history" button is on it (needs your Riot login). */
export const RIOT_PURCHASE_HISTORY = 'https://support.riotgames.com/en-us/valorant/billing/checking-your-purchase-history';
const SUPPORT_API = 'https://skye-production.sgp.riotgames.com';
const FX_URL = 'https://api.frankfurter.dev/v1/latest?base=USD';
const FX_TTL = 12 * 60 * 60 * 1000;

interface Stored {
  purchases: VpPurchase[];
  /** Last good fetch of Riot's purchase history, per puuid (ms). */
  riotFetchedAt?: Record<string, number>;
  /** User override for the Battle Pass count (the entitlement count is a best guess). */
  battlePassOverride?: number;
}

/** What the in-page fetch hands back (runs inside support.riotgames.com, so Riot's own cookies and CORS apply). */
type PageResult = { ok: true; puuid?: string; body: unknown } | { ok: false; code: 'signin' | 'email' | 'http' | 'timeout'; status?: number };

/**
 * Riot's purchase history, fetched the way its support page does it: wait for Riot's cross-site sign-in
 * (xsso) to settle, swap it for a support token (POST /api/v2/auth/login), then GET the VALORANT history
 * with that token. Plain JS string so it runs in the page, not in Node.
 */
const PAGE_FETCH = `(async () => {
  // Signed in, xsso reaches 'set' within a few seconds; signed out it can stay at 'init', so after 12 s
  // the token exchange is tried anyway and its failure means "sign in".
  const until = Date.now() + 12000;
  while (Date.now() < until) {
    const st = window.xsso && typeof window.xsso.state === 'function' ? window.xsso.state() : null;
    if (st === 'login_required') return { ok: false, code: 'signin' };
    if (st === 'set' || st === 'unchanged' || st === 'limited') break;
    await new Promise((r) => setTimeout(r, 300));
  }
  let auth = null;
  try {
    const login = await fetch('${SUPPORT_API}/api/v2/auth/login', { method: 'POST', credentials: 'include' });
    if (login.status >= 500) return { ok: false, code: 'http', status: login.status };
    if (login.ok) auth = await login.json().catch(() => null);
  } catch (e) {
    return { ok: false, code: 'signin' };
  }
  if (!auth || typeof auth.jwt !== 'string') return { ok: false, code: 'signin' };
  const res = await fetch('${SUPPORT_API}/api/v1/sspd/valorant_purchase_history', { credentials: 'omit', headers: { 'X-Riot-Support-Token': auth.jwt } });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    return { ok: false, code: e && e.errorCode === 'EMAIL_NOT_VERIFIED' ? 'email' : 'http', status: res.status };
  }
  return { ok: true, puuid: auth.user && auth.user.puuid, body: await res.json() };
})()`;

/**
 * Spending tab. Purchases come from Riot's purchase history (real payments, fetched silently with the
 * account's saved sign-in, or through Riot's sign-in window when there is none), from pasted text, or by hand.
 * Exchange rates: ECB reference rates via Frankfurter, cached 12 h, with built-in fallback numbers.
 */
export class SpendingService {
  private fx: FxRates = FALLBACK_FX;
  private fxAt = 0;
  private win: BrowserWindow | null = null;
  private bp: { at: number; puuid: string; count?: number; error?: string } | null = null;

  constructor(
    private readonly api: RiotApi,
    private readonly catalog: CatalogService,
    private readonly file: string,
    private readonly fxFile: string,
    private readonly onChange: () => void,
    /** The saved sign-in partition for a puuid (has Riot's SSO cookies), if SexyVal has one. */
    private readonly partitionFor: (puuid: string) => string | null = () => null,
    /** Mock mode: Riot's answer, so nothing goes to Riot. */
    private readonly mockHistory?: () => Promise<unknown>,
  ) {}

  private fetching: Promise<SpendingState> | null = null;
  private riotError: { puuid: string; code: string; message: string } | null = null;

  private load(): Promise<Stored> {
    return readJson<Stored>(this.file, { purchases: [] });
  }

  private async rates(): Promise<FxRates> {
    if (Date.now() - this.fxAt < FX_TTL) return this.fx;
    const disk = await readJson<{ at: number; fx: FxRates } | null>(this.fxFile, null);
    if (disk && Date.now() - disk.at < FX_TTL) {
      this.fx = disk.fx;
      this.fxAt = disk.at;
      return this.fx;
    }
    try {
      const r = await httpRequest(FX_URL, { timeoutMs: 10000 });
      const rates = r.json?.rates;
      if (r.status === 200 && rates && typeof rates.INR === 'number') {
        this.fx = { date: String(r.json.date ?? ''), rates: { USD: 1, ...rates } };
        this.fxAt = Date.now();
        await writeJson(this.fxFile, { at: this.fxAt, fx: this.fx }).catch(() => undefined);
      } else throw new Error(`rates answered ${r.status}`);
    } catch (e) {
      log.warn('fx rates failed', e);
      if (disk) this.fx = disk.fx;
      this.fxAt = Date.now() - FX_TTL + 10 * 60 * 1000; // retry in 10 min
    }
    return this.fx;
  }

  /** Premium Battle Passes on the account: owned contract entitlements that are season (Battle Pass) contracts. */
  private async battlePasses(): Promise<{ count?: number; error?: string }> {
    const puuid = this.api.session.puuid;
    if (!puuid) return { error: 'Needs the Riot Client or a sign-in' };
    if (this.bp && this.bp.puuid === puuid && Date.now() - this.bp.at < 10 * 60 * 1000) return this.bp;
    try {
      const res = await this.api.ownedItems(ITEM_TYPES.contracts);
      const ids = new Set(parseOwnedItems(res.json, ITEM_TYPES.contracts).items.map((i) => i.itemId));
      const count = this.catalog.browse.contracts.filter((c: any) => c.relationType === 'Season' && ids.has(c.id)).length;
      this.bp = { at: Date.now(), puuid, count };
    } catch (e) {
      this.bp = { at: Date.now(), puuid, error: (e as Error).message };
    }
    return this.bp;
  }

  async state(): Promise<SpendingState> {
    const [s, fx, bp] = await Promise.all([this.load(), this.rates(), this.battlePasses()]);
    const puuid = this.api.session.puuid ?? '';
    const err = this.riotError && this.riotError.puuid === puuid ? this.riotError : null;
    return {
      // Riot rows belong to one account; hand-added and pasted ones show everywhere.
      purchases: s.purchases.filter((p) => !p.puuid || p.puuid === puuid),
      riotFetchedAt: puuid ? s.riotFetchedAt?.[puuid] : undefined,
      riotFetching: !!this.fetching,
      riotError: err?.message,
      riotNeedsSignIn: err?.code === 'signin',
      fx,
      battlePasses: s.battlePassOverride ?? bp.count,
      battlePassesDetected: bp.count,
      battlePassOverride: s.battlePassOverride,
      battlePassError: bp.error,
      region: this.api.session.region ?? undefined,
      riotWindowOpen: !!this.win && !this.win.isDestroyed(),
    };
  }

  private async save(s: Stored): Promise<SpendingState> {
    await writeJson(this.file, s);
    this.onChange();
    return this.state();
  }

  async add(p: Partial<VpPurchase>): Promise<SpendingState> {
    const vp = Math.round(Number(p.vp));
    const at = Number(p.at);
    if (!(vp > 0 && vp < 1_000_000) || !Number.isFinite(at)) throw new Error('Needs a date and a VP amount');
    const amount = p.amount != null && p.amount !== ('' as any) ? Number(p.amount) : undefined;
    if (amount != null && !(amount >= 0 && amount < 10_000_000)) throw new Error('Bad amount');
    const cur = typeof p.currency === 'string' && /^[A-Z]{3}$/.test(p.currency) ? p.currency : undefined;
    const s = await this.load();
    s.purchases = [{ id: `manual-${Date.now().toString(36)}`, at, vp, amount, currency: amount != null ? cur : undefined, note: typeof p.note === 'string' ? p.note.slice(0, 80) : undefined, source: 'manual' as const }, ...s.purchases].sort((a, b) => b.at - a.at);
    return this.save(s);
  }

  async remove(id: string): Promise<SpendingState> {
    const s = await this.load();
    s.purchases = s.purchases.filter((p) => p.id !== id);
    return this.save(s);
  }

  async setRefunded(id: string, refunded: boolean): Promise<SpendingState> {
    const s = await this.load();
    s.purchases = s.purchases.map((p) => (p.id === id ? { ...p, refunded: refunded || undefined } : p));
    return this.save(s);
  }

  async clear(): Promise<SpendingState> {
    const s = await this.load();
    s.purchases = [];
    return this.save(s);
  }

  async setBattlePasses(n: number | null): Promise<SpendingState> {
    const s = await this.load();
    s.battlePassOverride = n == null ? undefined : Math.max(0, Math.min(200, Math.round(n)));
    return this.save(s);
  }

  /** Parse only (preview); `commit` merges what was parsed. */
  preview(text: string, dayFirst: boolean, source: VpPurchase['source'] = 'paste'): VpPurchase[] {
    return parsePurchases(text.slice(0, 500_000), source, dayFirst);
  }

  async commit(rows: VpPurchase[]): Promise<{ state: SpendingState; added: number }> {
    const clean = (Array.isArray(rows) ? rows : [])
      .slice(0, 2000)
      .filter((r) => r && Number.isFinite(r.at) && r.vp > 0)
      .map((r) => ({ id: String(r.id).slice(0, 80), at: Number(r.at), vp: Math.round(Number(r.vp)), amount: r.amount != null ? Number(r.amount) : undefined, currency: typeof r.currency === 'string' ? r.currency.slice(0, 3) : undefined, source: r.source === 'riot' ? 'riot' : 'paste', refunded: r.refunded ? true : undefined }) as VpPurchase);
    const s = await this.load();
    const { list, added } = mergePurchases(s.purchases, clean);
    s.purchases = list;
    return { state: await this.save(s), added };
  }

  /** Riot's purchase history in its own window (persistent partition: the sign-in is remembered). */
  openRiot(parent: BrowserWindow | null): void {
    if (this.win && !this.win.isDestroyed()) {
      this.win.focus();
      return;
    }
    this.win = new BrowserWindow({
      width: 1100,
      height: 820,
      parent: parent ?? undefined,
      title: 'Riot purchase history',
      autoHideMenuBar: true,
      backgroundColor: '#000000',
      webPreferences: { partition: 'persist:riot-support', contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    this.win.webContents.setWindowOpenHandler(({ url }) => {
      // Keep Riot's own pages (login, support) in this window; nothing else opens.
      if (/^https:\/\/([a-z0-9-]+\.)*riotgames\.com\//i.test(url)) void this.win?.loadURL(url);
      return { action: 'deny' };
    });
    this.win.on('closed', () => {
      this.win = null;
      this.onChange();
    });
    // Signed in there: fetch as soon as Riot's page has settled (the fetch closes the window when it works).
    this.win.webContents.on('did-finish-load', () => {
      const url = this.win?.webContents.getURL() ?? '';
      if (url.startsWith('https://support.riotgames.com/') && this.riotError?.code === 'signin') void this.fetchRiot().catch(() => undefined);
    });
    void this.win.loadURL(RIOT_PURCHASE_HISTORY).catch(() => undefined);
    this.onChange();
  }

  /**
   * Riot's real purchase history for the account in the Riot Client. Uses the open sign-in window when there
   * is one, else a hidden window on the account's saved sign-in (or the sign-in window's own cookie jar).
   * Riot rows for this account are replaced by what Riot returns; a refunded mark the user set is kept.
   */
  fetchRiot(): Promise<SpendingState> {
    this.fetching ??= this.doFetch().finally(() => {
      this.fetching = null;
      this.onChange();
    });
    this.onChange();
    return this.fetching;
  }

  private async doFetch(): Promise<SpendingState> {
    const puuid = this.api.session.puuid;
    if (!puuid) throw new Error('Needs the Riot Client or a sign-in');
    let r: PageResult;
    try {
      if (this.mockHistory) {
        await new Promise((res) => setTimeout(res, 1200));
        r = { ok: true, puuid, body: await this.mockHistory() };
      } else r = this.win && !this.win.isDestroyed() ? await this.runIn(this.win) : await this.hidden(this.partitionFor(puuid) ?? 'persist:riot-support');
      // A saved sign-in that Riot no longer accepts: the sign-in window's jar may still be signed in.
      if (!r.ok && r.code === 'signin' && !(this.win && !this.win.isDestroyed()) && this.partitionFor(puuid)) r = await this.hidden('persist:riot-support');
    } catch (e) {
      log.warn('riot purchase history failed', e);
      r = { ok: false, code: 'http' };
    }
    if (r.ok && r.puuid && r.puuid !== puuid) r = { ok: false, code: 'signin' }; // signed in as someone else there
    if (!r.ok) {
      const message =
        r.code === 'signin' ? 'Riot wants you to sign in on its purchase-history page first'
        : r.code === 'email' ? 'Riot only shows purchase history once your account email is verified'
        : r.code === 'timeout' ? 'Riot’s sign-in didn’t answer. Try again in a minute'
        : `Riot’s purchase history didn’t load${r.status ? ` (${r.status})` : ''}. Try again in a few minutes`;
      this.riotError = { puuid, code: r.code, message };
      log.warn('riot purchase history', r.code, r.status ?? '');
      throw new Error(message);
    }
    const parsed = parseRiotHistory(r.body, puuid);
    this.riotError = null;
    const s = await this.load();
    const refunded = new Set(s.purchases.filter((p) => p.refunded).map((p) => p.id));
    s.purchases = [
      ...s.purchases.filter((p) => !(p.source === 'riot' && (p.puuid === puuid || !p.puuid))),
      ...parsed.purchases.map((p) => (refunded.has(p.id) ? { ...p, refunded: true } : p)),
    ].sort((a, b) => b.at - a.at);
    s.riotFetchedAt = { ...s.riotFetchedAt, [puuid]: Date.now() };
    log.info(`riot purchase history: ${parsed.payments} payments, ${parsed.unmatchedCredits} unmatched VP credits`);
    if (this.win && !this.win.isDestroyed()) this.win.close();
    return this.save(s);
  }

  /** In the sign-in window, a page that isn't Riot support yet means the user is mid sign-in: leave it alone. */
  private async runIn(w: BrowserWindow): Promise<PageResult> {
    if (!w.webContents.getURL().startsWith('https://support.riotgames.com/')) return { ok: false, code: 'signin' };
    return (await w.webContents.executeJavaScript(PAGE_FETCH, true)) as PageResult;
  }

  /** A never-shown window on `partition` that loads the support page, runs the fetch and closes. */
  private async hidden(partition: string): Promise<PageResult> {
    const w = new BrowserWindow({ show: false, width: 1000, height: 800, webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.setAudioMuted(true);
    const kill = setTimeout(() => !w.isDestroyed() && w.destroy(), 60_000);
    try {
      await w.loadURL(RIOT_PURCHASE_HISTORY);
      return await Promise.race([this.runIn(w), new Promise<PageResult>((res) => setTimeout(() => res({ ok: false, code: 'timeout' }), 45_000))]);
    } finally {
      clearTimeout(kill);
      if (!w.isDestroyed()) w.destroy();
    }
  }
}
