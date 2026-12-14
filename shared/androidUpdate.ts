// The Android app's updates (docs/android-port.md B3 "Updater"). Each GitHub release carries SexyVal-Android.apk
// and latest-android.json, written by the release workflow (scripts/android-release-manifest.mjs). The app reads
// the latest release's manifest, compares versionCodes and, when newer, downloads and installs the APK natively
// (android/.../SvUpdatePlugin.kt, whose UpdateRules.kt has the same feed URL and hosts: tests/androidParity.test.ts).

export const ANDROID_FEED_URL = 'https://github.com/yoshik08/sexyval/releases/latest/download/latest-android.json';
export const ANDROID_RELEASES_URL = 'https://github.com/yoshik08/sexyval/releases/latest';
/** Where GitHub serves release files from after its redirect. */
export const ANDROID_ASSET_HOSTS = ['objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'github-releases.githubusercontent.com'];
/** The APK file name on every release (the README links to it). */
export const ANDROID_APK_NAME = 'SexyVal-Android.apk';
export const ANDROID_MANIFEST_NAME = 'latest-android.json';
/** Android 8.0 (android/variables.gradle minSdkVersion). */
export const ANDROID_MIN_SDK = 26;
const MAX_APK_BYTES = 200 * 1024 * 1024;

export interface AndroidRelease {
  /** versionName, "1.2.3". */
  version: string;
  versionCode: number;
  minSdk: number;
  /** https://github.com/yoshik08/sexyval/releases/download/<tag>/SexyVal-Android.apk */
  url: string;
  size: number;
  /** Lower-case hex SHA-256 of the APK. */
  sha256: string;
  /** The GitHub release it belongs to (the desktop tag, e.g. v2.8.0). */
  tag?: string;
}

/** android/app/build.gradle: major*10000 + minor*100 + patch, each part 0–99. Null for anything else. */
export function androidVersionCode(versionName: string): number | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,2})$/.exec(versionName);
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : null;
}

/** A file of one of this repository's releases on github.com (UpdateRules.apkUrlAllowed). */
export function apkUrlAllowed(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  // URL normalises "..": check the raw text too, like the Kotlin side (java.net.URI keeps it).
  return (
    u.protocol === 'https:' &&
    u.hostname === 'github.com' &&
    u.port === '' &&
    !url.includes('..') &&
    u.search === '' &&
    u.pathname.startsWith('/yoshik08/sexyval/releases/download/') &&
    u.pathname.endsWith('.apk')
  );
}

/**
 * Debug builds only: an update feed on the PC (scripts/android-update-feed.mjs), the Android twin of desktop's
 * SEXYVAL_UPDATE_FEED_URL. Plain HTTP to the emulator's host alias or a USB phone's `adb reverse` port; the release
 * build's native side refuses it (UpdateRules.localTestUrl + the debuggable flag).
 */
export function localTestUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && ['10.0.2.2', '127.0.0.1', 'localhost'].includes(u.hostname) && u.port !== '';
  } catch {
    return false;
  }
}

/** The manifest, checked field by field; anything off and there is no update (rule 9: parse defensively). */
export function parseAndroidRelease(raw: unknown, allowUrl: (url: string) => boolean = apkUrlAllowed): AndroidRelease | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const version = typeof o.version === 'string' ? o.version.trim() : '';
  const code = androidVersionCode(version);
  if (code == null || o.versionCode !== code) return null;
  const url = typeof o.url === 'string' ? o.url : '';
  if (!allowUrl(url)) return null;
  const size = o.size;
  if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || size > MAX_APK_BYTES) return null;
  const sha256 = typeof o.sha256 === 'string' ? o.sha256 : '';
  if (!/^[0-9a-f]{64}$/.test(sha256)) return null;
  const minSdk = o.minSdk == null ? ANDROID_MIN_SDK : o.minSdk;
  if (typeof minSdk !== 'number' || !Number.isInteger(minSdk) || minSdk < 1 || minSdk > 1000) return null;
  const tag = typeof o.tag === 'string' && /^[\w.-]{1,40}$/.test(o.tag) ? o.tag : undefined;
  return { version, versionCode: code, minSdk, url, size, sha256, ...(tag ? { tag } : {}) };
}

export type UpdateVerdict = 'newer' | 'current' | 'needs-newer-android';

export function updateVerdict(installed: { versionCode: number; sdk: number }, r: AndroidRelease): UpdateVerdict {
  if (r.versionCode <= installed.versionCode) return 'current';
  return installed.sdk < r.minSdk ? 'needs-newer-android' : 'newer';
}

/** Plain copy for the native updater's error codes (SvUpdatePlugin). */
export function updateErrorMessage(code: string | undefined, fallback = "The update didn't work. Try again later."): string {
  switch (code) {
    case 'network':
      return "Couldn't reach GitHub. Check your connection; SexyVal tries again later.";
    case 'http':
      return 'GitHub had a problem. SexyVal tries again later.';
    case 'checksum':
      return "The download didn't match the release, so it was deleted. Try again.";
    case 'signature':
      return "This update isn't signed with SexyVal's key, so it wasn't installed.";
    case 'invalid':
      return "The download isn't a valid SexyVal update, so it wasn't installed.";
    case 'needs_permission':
      return 'Allow SexyVal to install apps (Android asks once), then tap Update now again.';
    case 'install':
      return "Android couldn't install the update. Try again, or get it from the releases page.";
    case 'not_newer':
      return 'This version is already installed.';
    default:
      return fallback;
  }
}
