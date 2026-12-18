// The RiotNative Capacitor plugin (android/.../RiotNativePlugin.kt): Riot's sign-in page, Riot HTTP without
// CORS, and the encrypted per-account SSO cookie store. Cookie values never cross into JS.
import { registerPlugin } from '@capacitor/core';

export interface NativeHttpRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  /** Already encoded (JSON text for Riot). */
  body?: string;
  /** 'manual' hands a 3xx back as is (the cookie re-auth reads its Location). */
  redirect?: 'follow' | 'manual';
  timeoutMs?: number;
  /** Attach this account's saved Riot cookies and merge Riot's Set-Cookie back (auth.riotgames.com only). */
  cookiesFrom?: string;
  /** 'base64': the body comes back base64-encoded (images and other bytes). */
  as?: 'text' | 'base64';
}

export interface NativeHttpResponse {
  status: number;
  url: string;
  /** Lower-case names. Set-Cookie is never included. */
  headers: Record<string, string>;
  body: string;
  /** How many saved cookies went with a `cookiesFrom` request (0: the account has no saved sign-in). */
  sentCookies: number;
}

export interface RiotNativePlugin {
  /** Opens Riot's page. Rejects with code 'cancelled' when the user closes it. */
  signIn(o: { url: string; cookieUrl: string; account: string; replacement?: boolean; userAgent?: 'default' | 'chrome' }): Promise<{ redirect: string; cookies: number }>;
  /** Keep replacement cookies native until Riot confirms the selected player. */
  finishSignIn(o: { account: string; commit: boolean }): Promise<void>;
  http(o: NativeHttpRequest): Promise<NativeHttpResponse>;
  forget(o: { account: string }): Promise<void>;
  /** Only for the consent-gated yoshik.xyz/val upload (CLAUDE.md rule 4). */
  ssoCookies(o: { account: string }): Promise<{ cookies: { name: string; value: string }[] }>;
}

export const RiotNative = registerPlugin<RiotNativePlugin>('RiotNative', { web: () => import('./riotNative.web').then((m) => new m.RiotNativeWeb()) });

/** The plugin rejects with `code` set: 'cancelled', 'network', 'bad_request', 'storage', 'error'. */
export function nativeCode(e: unknown): string | undefined {
  const c = (e as { code?: unknown })?.code;
  return typeof c === 'string' ? c : undefined;
}
