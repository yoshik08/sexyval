// A local update feed for a debug build: the Android twin of scripts/mock-update-server.mjs. Serves
// latest-android.json and the APK it names. In the debug app, set `localStorage['sv:dev:updateFeed']` (Chrome's
// remote DevTools) to http://10.0.2.2:<port>/latest-android.json on the emulator, or to
// http://127.0.0.1:<port>/latest-android.json on a USB phone after `adb reverse tcp:<port> tcp:<port>`, then use
// Settings › General › Updates. Release builds refuse such feeds (SvUpdatePlugin.kt).
// Usage: node scripts/android-update-feed.mjs <apk> <versionName> [port] [host-the-phone-uses]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { versionCode } from './android-release-manifest.mjs';

export function serveFeed({ apk, version, port = 5299, host = '10.0.2.2' }) {
  const bytes = readFileSync(apk);
  const manifest = {
    version,
    versionCode: versionCode(version),
    minSdk: 26,
    url: `http://${host}:${port}/update.apk`,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    tag: 'local-test',
  };
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/latest-android.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(manifest));
    }
    if (req.url === '/update.apk') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': bytes.length });
      return res.end(bytes);
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => server.listen(port, '0.0.0.0', () => resolve({ server, manifest, requests })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [apk, version, port = '5299', host = '10.0.2.2'] = process.argv.slice(2);
  if (!apk || !/^\d{1,2}\.\d{1,2}\.\d{1,2}$/.test(version ?? '')) {
    console.error('Usage: node scripts/android-update-feed.mjs <apk> <versionName> [port] [host-the-phone-uses]');
    process.exit(2);
  }
  const { manifest } = await serveFeed({ apk, version, port: Number(port), host });
  console.log(`Update feed on :${port}: ${manifest.version} (${manifest.versionCode}), ${manifest.size} bytes`);
  console.log(`In the debug app: localStorage['sv:dev:updateFeed'] = 'http://${host}:${port}/latest-android.json'`);
}
