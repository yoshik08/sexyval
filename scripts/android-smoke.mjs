// Emulator smoke test for an APK (docs/android-port.md B9; run by .github/workflows/android.yml). Checks what R8 or
// a packaging mistake would break first: the app starts, the web app renders the sign-in screen (so the bridge and
// the plugins loaded), "Sign in with Riot" opens Riot's page in the native sign-in screen (a plugin call through
// the minified bridge), Back closes it, and nothing crashed. Nothing is typed into Riot's page.
// Usage: node scripts/android-smoke.mjs <apk> <package> [outDir]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [apk, pkg, outDir = 'smoke'] = process.argv.slice(2);
if (!apk || !pkg) {
  console.error('Usage: node scripts/android-smoke.mjs <apk> <package> [outDir]');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const adbBytes = (...args) => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const pass = (what) => {
  results.push(`PASS ${what}`);
  console.log(`PASS ${what}`);
};
function fail(what) {
  console.error(`FAIL ${what}`);
  shot('failure');
  try {
    writeFileSync(path.join(outDir, 'ui-failure.xml'), dump());
  } catch {
    /* best effort */
  }
  saveLogcat();
  process.exit(1);
}

function shot(name) {
  try {
    writeFileSync(path.join(outDir, `${name}.png`), adbBytes('exec-out', 'screencap', '-p'));
  } catch {
    /* best effort */
  }
}

function saveLogcat() {
  try {
    writeFileSync(path.join(outDir, 'logcat.txt'), adb('logcat', '-d', '-v', 'time'));
  } catch {
    /* best effort */
  }
}

/** The screen as uiautomator sees it (WebView content included, through accessibility). */
function dump() {
  for (let i = 0; i < 3; i++) {
    try {
      adb('shell', 'uiautomator', 'dump', '/sdcard/sv-ui.xml');
      return adb('exec-out', 'cat', '/sdcard/sv-ui.xml');
    } catch {
      /* "could not get idle state" while something animates: try again */
    }
  }
  return '';
}

/** Nodes whose text or content-desc is `label`, with their centre. */
function find(xml, label) {
  const out = [];
  for (const m of xml.matchAll(/<node\b[^>]*>/g)) {
    const n = m[0];
    const attr = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(n)?.[1] ?? '';
    if (attr('text').trim() !== label && attr('content-desc').trim() !== label) continue;
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attr('bounds'));
    if (!b) continue;
    out.push({ clickable: attr('clickable') === 'true', cls: attr('class'), x: (Number(b[1]) + Number(b[3])) >> 1, y: (Number(b[2]) + Number(b[4])) >> 1 });
  }
  return out;
}

async function waitFor(label, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hits = find(dump(), label);
    if (hits.length) return hits;
    await sleep(1500);
  }
  return null;
}

function alive() {
  try {
    return adb('shell', 'pidof', pkg).trim().length > 0;
  } catch {
    return false;
  }
}

/** This app's entries in Android's crash buffer (other apps' crashes on the emulator don't count). */
function crashes() {
  const log = adb('logcat', '-d', '-v', 'brief', '-b', 'crash');
  return log
    .split('\n')
    .filter((l) => l.includes(`Process: ${pkg},`) || l.includes(`Process: ${pkg} `))
    .join('\n');
}

adb('logcat', '-b', 'all', '-c');
adb('install', '-r', apk);
pass(`installed ${path.basename(apk)}`);

const start = adb('shell', 'am', 'start', '-W', '-n', `${pkg}/xyz.yoshik.sexyval.MainActivity`);
const total = /TotalTime:\s*(\d+)/.exec(start)?.[1];
pass(`started (am start TotalTime ${total ?? '?'} ms)`);

const front = await waitFor('Sign in with Riot', 60_000);
if (!front) fail('the sign-in screen never showed "Sign in with Riot"');
shot('1-front-door');
pass('the web app rendered the sign-in screen');

const button = front.find((n) => n.clickable || /Button/.test(n.cls)) ?? front[front.length - 1];
adb('shell', 'input', 'tap', String(button.x), String(button.y));
const riot = await waitFor('Riot sign-in', 30_000);
if (!riot) fail('"Sign in with Riot" did not open the native Riot sign-in screen');
await sleep(4000);
shot('2-riot-sign-in');
pass("Sign in with Riot opened Riot's page in the native screen (RiotNative plugin call)");

adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
if (!(await waitFor('Sign in with Riot', 20_000))) fail('Back did not return to the sign-in screen');
shot('3-back');
pass('Back closed the Riot screen');

if (!alive()) fail('the app process is gone');
const crash = crashes();
if (crash) fail(`crash buffer:\n${crash}`);
pass('no crash');

saveLogcat();
writeFileSync(path.join(outDir, 'results.txt'), `${results.join('\n')}\n`);
console.log(`Smoke test passed for ${pkg}`);
