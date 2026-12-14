// The Android shell repeats two desktop rules in Kotlin: Riot's placeholder fingerprint (shared/skinArt.ts, CLAUDE.md
// rule 10) and the media host allow-lists (main/protocol.ts). This keeps the copies equal.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLACEHOLDER_ART } from '../shared/skinArt';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const kotlin = read('../android/app/src/main/java/xyz/yoshik/sexyval/SvMedia.kt');
const protocol = read('../main/protocol.ts');

/** Quoted host names in the one line that matches `pick` (endsWith('.x') entries keep their leading dot). */
function hostsOn(source: string, pick: RegExp): string[] {
  const line = source.split('\n').find((l) => pick.test(l));
  if (!line) throw new Error(`no line matches ${pick}`);
  return [...line.matchAll(/['"](\.?[a-z0-9-]+(?:\.[a-z0-9-]+)+)['"]/g)].map((m) => m[1]).sort();
}

describe('Android media rules match desktop', () => {
  it('refuses the same placeholder images', () => {
    const pairs = [...kotlin.matchAll(/(\d+) to "([0-9a-f]{64})"/g)].map((m) => ({ bytes: Number(m[1]), sha256: m[2] }));
    expect(pairs).toEqual(PLACEHOLDER_ART.map(({ bytes, sha256 }) => ({ bytes, sha256 })));
  });

  it('allows the same image and video hosts', () => {
    const img = hostsOn(protocol, /remote\.hostname === 'valorant-api\.com'/);
    const video = hostsOn(protocol, /const videoHostOk/);
    expect(img).toEqual(['.valorant-api.com', 'blitz-cdn.blitz.gg', 'valorant-api.com']);
    expect(video.length).toBe(4);
    expect(hostsOn(kotlin, /fun imgHostOk/)).toEqual(img);
    expect(hostsOn(kotlin, /fun videoHostOk/)).toEqual(video);
  });
});

describe('Android sign-in rules match desktop', () => {
  const riotWeb = read('../android/app/src/main/java/xyz/yoshik/sexyval/RiotWeb.kt');

  it('keeps the same Riot SSO cookies (shared/valWeb.ts)', async () => {
    const { RIOT_SSO_COOKIE_NAMES } = await import('../shared/valWeb');
    const line = riotWeb.split('\n').find((l) => l.includes('SSO_COOKIE_NAMES = listOf('));
    expect([...(line ?? '').matchAll(/"([a-z]+)"/g)].map((m) => m[1])).toEqual([...RIOT_SSO_COOKIE_NAMES]);
  });

  it('catches the same redirect host and path as parseAuthRedirect', () => {
    expect(riotWeb).toContain('u.host.equals("playvalorant.com", true)');
    expect(riotWeb).toContain('startsWith("/opt_in")');
  });
});

describe('Android updater and notifications match the TypeScript side', () => {
  const rules = read('../android/app/src/main/java/xyz/yoshik/sexyval/UpdateRules.kt');
  const notify = read('../android/app/src/main/java/xyz/yoshik/sexyval/Notify.kt');

  it('reads the same feed from the same hosts (shared/androidUpdate.ts)', async () => {
    const { ANDROID_FEED_URL, ANDROID_ASSET_HOSTS } = await import('../shared/androidUpdate');
    expect(/FEED_URL = "([^"]+)"/.exec(rules)?.[1]).toBe(ANDROID_FEED_URL);
    expect(hostsOn(rules, /val ASSET_HOSTS = setOf\(/)).toEqual([...ANDROID_ASSET_HOSTS].sort());
  });

  it('has the channels the shared app sends to (core/app.ts NOTIFY_CHANNELS)', async () => {
    const { NOTIFY_CHANNELS } = await import('../core/app');
    const ids = [...notify.matchAll(/Channel\("([a-z]+)", "/g)].map((m) => m[1]);
    expect(ids).toEqual([...NOTIFY_CHANNELS]);
  });

  it('pins the release signing certificate (android/release-signer.sha256, checked by the Release workflow)', () => {
    expect(read('../android/release-signer.sha256').trim()).toMatch(/^[0-9a-f]{64}$/);
  });

  it('derives versionCode from versionName the same way everywhere', async () => {
    const { androidVersionCode } = await import('../shared/androidUpdate');
    const gradle = read('../android/app/build.gradle');
    expect(gradle).toContain("versionParts[0].toInteger() * 10000 + versionParts[1].toInteger() * 100 + versionParts[2].toInteger()");
    const props = read('../android/version.properties');
    const name = /^versionName=(\S+)$/m.exec(props)?.[1] ?? '';
    expect(androidVersionCode(name)).not.toBeNull();
    // The first release APKs (0.x, debug-signed) were versionCode 8 or lower: every release build is above them.
    expect(androidVersionCode(name)!).toBeGreaterThan(8);
  });
});
