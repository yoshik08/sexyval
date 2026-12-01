// Sign in with Riot, the portable half (docs/android-port.md B4). Each shell owns Riot's sign-in page and the
// cookie jar (desktop: an Electron partition; Android: the RiotNative plugin and its Keystore-encrypted store);
// what happens with the tokens afterwards is the same everywhere and lives here.
import { normalizeRegion, type AuthRedirect, type AuthUrls } from '../../shared/connection';
import type { Logger, PlatformHttp } from '../platform';

export interface SignedIn {
  puuid: string;
  name?: string;
  tag?: string;
  /** From riot-geo (authoritative); missing when that call fails, as on desktop. */
  region?: string;
  entitlement: string;
}

/** The entitlement token for fresh access tokens (sign-in and every re-auth). */
export async function entitlementFor(http: PlatformHttp, urls: AuthUrls, accessToken: string): Promise<string> {
  const ent = await http.request(urls.entitlements, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: {} });
  const entitlement = ent.json?.entitlements_token;
  if (ent.status !== 200 || typeof entitlement !== 'string') throw new Error(`Entitlement request failed (HTTP ${ent.status})`);
  return entitlement;
}

/**
 * Entitlement, PUUID with Riot ID, then region for tokens Riot's page just handed back: the same calls, order and
 * errors as desktop AccountManager.complete() (main/auth/accounts.ts).
 */
export async function completeSignIn(http: PlatformHttp, urls: AuthUrls, r: AuthRedirect, log: Logger): Promise<SignedIn> {
  const auth = { Authorization: `Bearer ${r.accessToken}` };
  const entitlement = await entitlementFor(http, urls, r.accessToken);
  const info = await http.request(urls.userinfo, { headers: auth });
  if (info.status !== 200 || typeof info.json?.sub !== 'string') throw new Error(`userinfo failed (HTTP ${info.status})`);
  const out: SignedIn = { puuid: info.json.sub, entitlement };
  if (typeof info.json?.acct?.game_name === 'string') out.name = info.json.acct.game_name;
  if (typeof info.json?.acct?.tag_line === 'string') out.tag = info.json.acct.tag_line;
  try {
    const geo = await http.request(urls.geo, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body: { id_token: r.idToken } });
    const live = normalizeRegion(geo.json?.affinities?.live);
    if (live) out.region = live;
  } catch (e) {
    log.warn('riot-geo failed; region falls back to the saved one', e);
  }
  return out;
}

/**
 * What a browser sends to Riot's authorize page. Never `application/json`: Riot answers that with 406 and no
 * redirect, whatever the session (found and fixed in the yoshik.xyz/val Worker on 2026-11-30).
 */
export const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

export type AuthorizeVerdict =
  | { kind: 'ok'; accessToken: string; idToken?: string; expiresIn: number }
  /** Riot's login page: the saved sign-in no longer works. The only answer that may count towards "Sign in again". */
  | { kind: 'session'; detail: string }
  /** Riot was unreachable or failed (5xx): keep everything, retry with backoff. */
  | { kind: 'network'; detail: string }
  /** Riot answered with something unusable (a 4xx, a challenge, an odd redirect): keep everything, retry later. */
  | { kind: 'refused'; detail: string };

/** Where a redirect went, without its query or fragment (those carry tokens): safe to log. */
export function redirectTarget(location: string | null | undefined): string {
  if (!location) return 'no redirect';
  try {
    const u = new URL(location, 'https://auth.riotgames.com');
    return `${u.hostname}${u.pathname}`;
  } catch {
    return 'unreadable redirect';
  }
}

/**
 * A cookie-only re-auth answer (GET authorize with the saved cookies, redirects not followed). The rules the
 * yoshik.xyz/val Worker runs in production (val-worker src/riot.ts classifyAuthorize), so the phone, the Worker
 * and desktop agree on when a sign-in is really gone.
 */
export function classifyAuthorize(status: number, location: string | null | undefined): AuthorizeVerdict {
  const where = redirectTarget(location);
  if (!location) return status >= 500 ? { kind: 'network', detail: `authorize HTTP ${status}` } : { kind: 'refused', detail: `authorize HTTP ${status}, ${where}` };
  let u: URL;
  try {
    u = new URL(location, 'https://auth.riotgames.com');
  } catch {
    return { kind: 'refused', detail: `authorize ${status}, unreadable redirect` };
  }
  const hash = new URLSearchParams(u.hash.replace(/^#/, ''));
  const token = hash.get('access_token');
  if (/(^|\.)playvalorant\.com$/i.test(u.hostname) && u.pathname.startsWith('/opt_in') && token) {
    return { kind: 'ok', accessToken: token, idToken: hash.get('id_token') ?? undefined, expiresIn: Number(hash.get('expires_in')) || 3600 };
  }
  const login = /(^|\.)(authenticate|auth)\.riotgames\.com$/i.test(u.hostname) && /\/(login|signin)/i.test(u.pathname);
  const loginRequired = /login_required|interaction_required/i.test(hash.get('error') ?? u.searchParams.get('error') ?? '');
  if (login || loginRequired) return { kind: 'session', detail: `authorize ${status} → ${where}` };
  return { kind: 'refused', detail: `authorize ${status} → ${where}${hash.get('error') ? ` (${hash.get('error')})` : ''}` };
}
