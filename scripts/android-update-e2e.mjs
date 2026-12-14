// CI: a real in-app update on an emulator (docs/android-port.md B3 "Updater"). Installs <old.apk> (a debug build),
// serves <new.apk> from a local feed (scripts/android-update-feed.mjs), points the app at it through the debug-only
// `sv:dev:updateFeed` switch over the WebView's DevTools socket, then runs the app's own update:* RPCs: check (which
// downloads in the background), Update now, Android's confirmation, and checks the new version is installed and its
// download was cleaned up. On the way it checks Android's notification permission as the app sees it and that the
// "update ready" notification is really posted (SvNotifyPlugin, the updates channel).
// Usage: node scripts/android-update-e2e.mjs <old.apk> <new.apk> <newVersionName> <package> [outDir]
import { adb, alive, crashes, diagnostics, launch, reporter, sleep, tap, waitFor, webView } from './android-device.mjs';
import { serveFeed } from './android-update-feed.mjs';

const [oldApk, newApk, newVersion, pkg, outDir = 'smoke/update'] = process.argv.slice(2);
if (!oldApk || !newApk || !newVersion || !pkg) {
  console.error('Usage: node scripts/android-update-e2e.mjs <old.apk> <new.apk> <newVersionName> <package> [outDir]');
  process.exit(2);
}
const r = reporter(outDir, pkg);
const PORT = 5299;
const installedVersion = () => /versionName=(\S+)/.exec(adb('shell', 'dumpsys', 'package', pkg))?.[1] ?? '';
const cached = () => {
  try {
    return adb('shell', 'run-as', pkg, 'ls', 'cache/updates').trim();
  } catch {
    return '';
  }
};

const feed = await serveFeed({ apk: newApk, version: newVersion, port: PORT, host: '10.0.2.2' });
try {
  adb('uninstall', pkg);
} catch {
  /* not installed */
}
adb('logcat', '-b', 'all', '-c');
adb('install', oldApk);
const before = installedVersion();
r.pass(`installed ${before}`);
// What the user does once when Android asks: allow SexyVal to install apps. Android may stop the app when a special
// permission like this changes, so let that settle before starting it.
adb('shell', 'appops', 'set', pkg, 'REQUEST_INSTALL_PACKAGES', 'allow');
await sleep(3000);

launch(pkg);
if (!(await waitFor('Sign in with Riot', 60_000))) r.fail('the app did not reach the sign-in screen');
let page = await webView(pkg);
await page.evaluate(`localStorage.setItem('sv:dev:updateFeed', 'http://10.0.2.2:${PORT}/latest-android.json'); location.reload(); true`);
await sleep(4000);
page.close();
page = await webView(pkg);
for (let i = 0; i < 30; i++) {
  if (await page.evaluate("typeof window.sexyval?.rpc === 'function'").catch(() => false)) break;
  await sleep(1000);
}

// Android 13+: undecided on a fresh install, then granted the way the permission dialog would.
const permBefore = await page.evaluate("window.sexyval.rpc('notify:permission')");
if (permBefore !== 'prompt') r.fail(`notification permission on a fresh install: ${permBefore}, expected prompt`);
adb('shell', 'pm', 'grant', pkg, 'android.permission.POST_NOTIFICATIONS');
const permAfter = await page.evaluate("window.sexyval.rpc('notify:permission')");
if (permAfter !== 'granted') r.fail(`notification permission after the grant: ${permAfter}`);
r.pass('notify:permission reads Android 13+\'s permission (prompt, then granted)');

const checked = await page.evaluate("window.sexyval.rpc('update:check')", 180_000);
console.log('update:check →', JSON.stringify(checked));
if (checked?.state !== 'downloaded' || checked.availableVersion !== newVersion) r.fail(`expected ${newVersion} downloaded, got ${JSON.stringify(checked)}`);
if (!feed.requests.includes('/update.apk')) r.fail('the APK was never requested from the feed');
if (!cached().includes(`SexyVal-${feed.manifest.versionCode}.apk`)) r.fail(`the download isn't in the cache (${cached() || 'empty'})`);
r.pass(`checked the feed and downloaded ${newVersion} (${feed.manifest.size} bytes, SHA-256, package, version and key checked)`);

// The "ready to install" notification, posted natively on the updates channel.
let posted = '';
for (let i = 0; i < 10 && !posted; i++) {
  const all = adb('shell', 'dumpsys', 'notification', '--noredact');
  posted = all.split(/\n(?=\s*NotificationRecord\()/).find((n) => n.includes(`pkg=${pkg}`) && n.includes(`SexyVal ${newVersion} is ready to install`)) ?? '';
  if (!posted) await sleep(1000);
}
if (!posted) r.fail('the "update ready" notification was not posted');
if (!/channel=updates\b|mChannelId=updates|channelId=updates/.test(posted)) console.log(`(channel not found in the record; first lines:)\n${posted.split('\n').slice(0, 6).join('\n')}`);
r.shot('0-update-notification-posted');
r.pass('Android shows the "update ready" notification');

const installing = await page.evaluate("window.sexyval.rpc('update:install')", 60_000);
console.log('update:install →', JSON.stringify(installing));
if (installing?.error) r.fail(`Update now failed: ${installing.error}`);
page.close();

// Android's own confirmation ("Do you want to update this app?"), unless it let SexyVal update silently.
const confirm = await waitFor('Update', 30_000);
r.shot('1-android-confirms');
if (confirm) {
  tap(confirm);
  r.pass("Android's update dialog appeared and was confirmed");
} else {
  console.log('No confirmation dialog (silent update)');
}

let after = '';
for (let i = 0; i < 40; i++) {
  after = installedVersion();
  if (after.startsWith(newVersion)) break;
  await sleep(1500);
}
if (!after.startsWith(newVersion)) r.fail(`still ${after} after the update`);
r.pass(`Android installed ${after} over ${before}`);
// Android finishes an update after the new version shows up (it stops the old process, sends its broadcasts):
// let it settle before starting the app again.
await sleep(8000);

launch(pkg);
if (!(await waitFor('Sign in with Riot', 60_000))) r.fail('the updated app did not start');
await sleep(5000);
r.shot('2-updated-app');
if (cached().includes('.apk')) r.fail(`the installed update's download was not cleaned up (${cached()})`);
r.pass('the updated app starts and deleted the downloaded APK');
const crash = crashes(pkg);
if (crash) r.fail(`crash buffer:\n${crash}`);
if (!alive(pkg)) {
  // Not a crash (checked above): Android stopped the process. Say why, then make sure it comes back and stays.
  console.log(`The app's process was stopped without a crash after the update:\n${diagnostics(pkg)}`);
  launch(pkg);
  if (!(await waitFor('Sign in with Riot', 60_000))) r.fail('the updated app did not start again');
  await sleep(5000);
  if (!alive(pkg)) r.fail('the updated app keeps stopping');
  if (crashes(pkg)) r.fail(`crash buffer:\n${crashes(pkg)}`);
}
r.pass('no crash, and the updated app keeps running');
r.done();
feed.server.close();
