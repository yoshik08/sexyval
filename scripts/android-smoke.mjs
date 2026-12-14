// Emulator smoke test for an APK (docs/android-port.md B9; run by .github/workflows/android.yml). Checks what R8 or
// a packaging mistake would break first: the app starts, the web app renders the sign-in screen (so the bridge and
// the plugins loaded), "Sign in with Riot" opens Riot's page in the native sign-in screen (a plugin call through
// the minified bridge), Back closes it, and nothing crashed. Nothing is typed into Riot's page.
// Usage: node scripts/android-smoke.mjs <apk> <package> [outDir]
import path from 'node:path';
import { adb, alive, crashes, diagnostics, launch, reporter, sleep, tap, waitFor } from './android-device.mjs';

const [apk, pkg, outDir = 'smoke'] = process.argv.slice(2);
if (!apk || !pkg) {
  console.error('Usage: node scripts/android-smoke.mjs <apk> <package> [outDir]');
  process.exit(2);
}
const r = reporter(outDir, pkg);

adb('logcat', '-b', 'all', '-c');
adb('install', '-r', apk);
r.pass(`installed ${path.basename(apk)}`);

r.pass(`started (am start TotalTime ${launch(pkg)} ms)`);

let front = await waitFor('Sign in with Riot', 60_000);
if (!front) {
  // A freshly booted emulator can still be busy (Play services restarting): one more start before calling it a bug.
  console.log(`No sign-in screen after 60 s; starting the app once more.\n${diagnostics(pkg)}`);
  r.pass(`started again (am start TotalTime ${launch(pkg)} ms)`);
  front = await waitFor('Sign in with Riot', 60_000);
}
if (!front) r.fail('the sign-in screen never showed "Sign in with Riot"');
r.shot('1-front-door');
r.pass('the web app rendered the sign-in screen');

tap(front);
if (!(await waitFor('Riot sign-in', 30_000))) r.fail('"Sign in with Riot" did not open the native Riot sign-in screen');
await sleep(4000);
r.shot('2-riot-sign-in');
r.pass("Sign in with Riot opened Riot's page in the native screen (a RiotNative plugin call)");

adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
if (!(await waitFor('Sign in with Riot', 20_000))) r.fail('Back did not return to the sign-in screen');
r.shot('3-back');
r.pass('Back closed the Riot screen');

if (!alive(pkg)) r.fail('the app process is gone');
const crash = crashes(pkg);
if (crash) r.fail(`crash buffer:\n${crash}`);
r.pass('no crash');
r.done();
