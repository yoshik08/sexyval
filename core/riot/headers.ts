// The headers every pd/glz/shared request carries, built without Node (desktop builds the same set in
// main/riot/session.ts headersFor(); tests/coreRiot.test.ts keeps the two equal).
import { normalizeShard, pdUrl } from '../../shared/region';

/** Requests are made for the PC account, so they say they come from the PC game (docs/android-port.md B4 step 6). */
const CLIENT_PLATFORM = { platformType: 'PC', platformOS: 'Windows', platformOSVersion: '10.0.19042.1.256.64bit', platformChipset: 'Unknown' };
export const RIOT_CLIENT_PLATFORM = btoa(JSON.stringify(CLIENT_PLATFORM));
export const RIOT_USER_AGENT = 'ShooterGame/13 Windows/10.0.19043.1.256.64bit';

export function riotHeaders(t: { accessToken: string; entitlement: string }, version: string): Record<string, string> {
  return {
    Authorization: `Bearer ${t.accessToken}`,
    'X-Riot-Entitlements-JWT': t.entitlement,
    'X-Riot-ClientVersion': version,
    'X-Riot-ClientPlatform': RIOT_CLIENT_PLATFORM,
    'User-Agent': RIOT_USER_AGENT,
  };
}

/** The pd base for an account's region (latam and br live on na). */
export function pdBase(region: string): string {
  return pdUrl(normalizeShard(region));
}

/** valorant-api.com's copy of the live client version (`riotClientVersion`), which pd requires in a header. */
export function clientVersionFrom(json: any): string | null {
  const v = json?.data?.riotClientVersion;
  return typeof v === 'string' && v ? v : null;
}
