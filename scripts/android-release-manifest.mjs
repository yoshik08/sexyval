// Writes latest-android.json, the in-app updater's feed (shared/androidUpdate.ts parses it), for a release APK.
// Usage: node scripts/android-release-manifest.mjs <apk> <tag> <out.json> [signer-sha256]
// The release workflow attaches it next to SexyVal-Android.apk; the app reads the latest release's copy. The signing
// certificate's SHA-256 is recorded so the next release can refuse a different key (installed apps couldn't update).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO = 'yoshik08/sexyval';
const APK_NAME = 'SexyVal-Android.apk';

/** android/version.properties' versionName ("1.2.3"). */
export function androidVersionName(text = readFileSync(path.join(root, 'android/version.properties'), 'utf8')) {
  const m = /^versionName=(\d{1,2}\.\d{1,2}\.\d{1,2})\s*$/m.exec(text);
  if (!m) throw new Error('android/version.properties has no valid versionName');
  return m[1];
}

/** android/variables.gradle's minSdkVersion. */
export function androidMinSdk(text = readFileSync(path.join(root, 'android/variables.gradle'), 'utf8')) {
  const m = /minSdkVersion\s*=\s*(\d+)/.exec(text);
  if (!m) throw new Error('android/variables.gradle has no minSdkVersion');
  return Number(m[1]);
}

/** Same rule as android/app/build.gradle and shared/androidUpdate.ts androidVersionCode. */
export function versionCode(name) {
  const [a, b, c] = name.split('.').map(Number);
  return a * 10000 + b * 100 + c;
}

export function buildManifest({ apk, version, tag, minSdk, signer }) {
  if (!/^[\w.-]{1,40}$/.test(tag)) throw new Error(`bad tag: ${tag}`);
  if (signer != null && !/^[0-9a-f]{64}$/.test(signer)) throw new Error('signer must be a lower-case SHA-256');
  return {
    version,
    versionCode: versionCode(version),
    minSdk,
    url: `https://github.com/${REPO}/releases/download/${tag}/${APK_NAME}`,
    size: apk.length,
    sha256: createHash('sha256').update(apk).digest('hex'),
    tag,
    ...(signer ? { signerSha256: signer } : {}),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [apkPath, tag, out, signer] = process.argv.slice(2);
  if (!apkPath || !tag || !out) {
    console.error('Usage: node scripts/android-release-manifest.mjs <apk> <tag> <out.json> [signer-sha256]');
    process.exit(2);
  }
  const manifest = buildManifest({ apk: readFileSync(apkPath), version: androidVersionName(), tag, minSdk: androidMinSdk(), signer: signer?.toLowerCase() });
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`latest-android.json: ${manifest.version} (${manifest.versionCode}), ${manifest.size} bytes, sha256 ${manifest.sha256}`);
}
