// CI: the home-screen Store widget end to end on an emulator, against the mock Riot server (CLAUDE.md rule 8).
// A debug app signs in to the mock, the app hands the widget its store, skin index and settings, a watchlist skin is
// added, then the app's process is killed and the widget's refresh runs on its own (StoreWorker): cookie re-auth,
// entitlement, storefront, a new store.json, the watchlist notification, and the widget drawn at its three sizes
// (printed to the job log as base64 PNGs between markers). No token may reach the log (rule 4).
// Usage: node scripts/android-widget-e2e.mjs <debug.apk> <package> [outDir]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { adb, adbBytes, alive, crashes, reporter, sleep, tap, startTo, uninstallAll, waitFor, webView } from './android-device.mjs';

const [apk, pkg, outDir = 'smoke/widget'] = process.argv.slice(2);
if (!apk || !pkg) {
  console.error('Usage: node scripts/android-widget-e2e.mjs <debug.apk> <package> [outDir]');
  process.exit(2);
}
const r = reporter(outDir, pkg);
const PORT = 5199;

const mock = spawn(process.execPath, ['dist-electron/mock/standalone.js', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
mock.stdout.on('data', () => undefined);
mock.stderr.on('data', () => undefined);
process.on('exit', () => mock.kill());
for (let i = 0; i < 30; i++) {
  if (await fetch(`http://127.0.0.1:${PORT}/__mock/phase`).then((x) => x.ok).catch(() => false)) break;
  await sleep(500);
}

const file = (name) => {
  try {
    return adb('shell', 'run-as', pkg, 'cat', `files/widget/${name}`);
  } catch {
    return '';
  }
};
const json = (name) => {
  try {
    return JSON.parse(file(name));
  } catch {
    return null;
  }
};
async function until(what, test, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await test();
    if (v) return v;
    await sleep(1500);
  }
  r.fail(what);
}

uninstallAll();
adb('logcat', '-b', 'all', '-c');
adb('install', apk);
adb('shell', 'pm', 'grant', pkg, 'android.permission.POST_NOTIFICATIONS');
if (!(await startTo(pkg, 'Sign in with Riot'))) r.fail('no sign-in screen');

// The debug build talks to the PC's mock server instead of Riot (mobile/install.ts sv:dev:mock).
let page = await webView(pkg);
await page.evaluate(`localStorage.setItem('sv:dev:mock', 'http://10.0.2.2:${PORT}'); location.reload(); true`);
await sleep(4000);
page.close();
const button = await waitFor('Sign in with Riot', 60_000);
if (!button) r.fail('no sign-in screen against the mock');
tap(button);

// Signed in and the Store loaded, as the app itself reports it.
page = await webView(pkg);
let shop = null;
for (let i = 0; i < 60 && !shop; i++) {
  shop = await page.evaluate('window.sexyval.getShop().then((v) => (v && v.daily && v.daily.length ? { n: v.daily.length, puuid: v.puuid } : null))', 15_000).catch(() => null);
  if (!shop) await sleep(1500);
}
if (!shop) {
  const state = await page.evaluate('window.sexyval.getState().then((s) => JSON.stringify(s && s.conn))', 15_000).catch((e) => String(e));
  const text = await page.evaluate('document.body.innerText.slice(0, 400)').catch((e) => String(e));
  r.fail(`the Store never loaded from the mock\nconnection: ${state}\nscreen: ${text}`);
}
r.pass(`signed in to the mock; the app's Store has ${shop.n} daily offers`);
// The widget doesn't need the Store on screen: the light More tab keeps the emulator's graphics out of the way.
const more = await waitFor('More', 15_000);
if (more) tap(more);
const fed = await page.evaluate('JSON.stringify(window.__svWidget || null)').catch(() => 'n/a');
console.log(`(web stand-in, unused on a device: ${fed})`);
page.close();

const fromApp = await until('the app never handed the widget a store', () => {
  const s = json('store.json');
  if (!s) console.log(`widget files: ${(() => { try { return adb('shell', 'run-as', pkg, 'ls', '-la', 'files/widget').replace(/\s+/g, ' '); } catch (e) { return String(e).slice(0, 200); } })()}`);
  return s?.items?.length === 4 ? s : null;
}, 60_000);
r.pass(`the app gave the widget today's four: ${fromApp.items.map((i) => i.name).join(', ')}`);
const cfg = await until('the app never gave the refresh its settings', () => json('config.json'), 60_000);
if (/Bearer|access_token|Entitlements-JWT/.test(file('config.json'))) r.fail('a token reached the widget settings');
r.pass(`refresh settings saved for ${cfg.label}, with no token in them`);
await until('the app never gave the widget its skin index', () => (json('skins.json')?.skins?.length ?? 0) > 100, 90_000);
r.pass('skin index saved');

// A watchlist skin that is in today's store, so the refresh has something to say.
const watched = fromApp.items.find((i) => i.skinId)?.skinId;
if (!watched) r.fail('no skin id in the store');
page = await webView(pkg);
// Exercise the real renderer while the emulator has a populated mock archive.
async function press(label, selector = 'button') {
  await until('missing control: ' + label, () => page.evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((b) =>
      b.offsetWidth && !b.disabled && [b, ...b.querySelectorAll('span')].some((x) => x.textContent.trim() === ${JSON.stringify(label)}));
    if (!el) return false;
    el.click();
    return true;
  })()`), 20_000);
}
async function heading(label) {
  await until('missing heading: ' + label, () => page.evaluate(`[...document.querySelectorAll("h1")].some(h => h.offsetWidth && h.textContent.trim() === ${JSON.stringify(label)})`), 20_000);
}
await press('Store', 'nav button');
await press('History', '[role=tab]');
await until('the active player’s archive did not render', () => page.evaluate(`document.body.innerText.includes('Days saved') && !!document.querySelector('button[aria-pressed=true][aria-label]:not([disabled])')`), 30_000);
r.pass('Store History opened with a captured day selected');
await press('More', 'nav button');
await heading('More');
await press('Explore');
await heading('Explore');
await press('Friends');
await heading('Friends');
await press('Leaderboard');
await heading('Explore');
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
await heading('More');
r.pass('Explore and Friends headings follow the selected tab and Back returns to More');

await page.evaluate(`window.sexyval.rpc('wishlist:toggle', ${JSON.stringify(watched)})`);
page.close();
await until('the watchlist never reached the refresh settings', () => (json('config.json')?.wishlist ?? []).includes(watched), 60_000);
r.pass('watchlist skin added');

// The app goes away; the widget refreshes on its own. (The refresh skips a store fetched less than a minute ago.)
adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
await sleep(2000);
// Like Android reclaiming a backgrounded app (not a force-stop, which would also block its broadcasts). `am kill`
// leaves a process that is running a job, such as the widget's picture download: then the app's own uid ends it.
for (let i = 0; i < 10 && alive(pkg); i++) {
  adb('shell', 'am', 'kill', pkg);
  await sleep(1500);
  if (alive(pkg) && i >= 3) {
    const pid = adb('shell', 'pidof', pkg).trim().split(/\s+/)[0];
    if (pid) adb('shell', 'run-as', pkg, 'kill', '-9', pid);
    await sleep(1500);
  }
}
if (alive(pkg)) r.fail('the app process is still running');
r.pass('the app is closed (its process is gone)');
const wait = 65_000 - (Date.now() - fromApp.fetchedAt);
if (wait > 0) await sleep(wait);
adb('logcat', '-b', 'all', '-c');
adb('shell', 'am', 'broadcast', '-n', `${pkg}/xyz.yoshik.sexyval.StoreWidgetProvider`, '-a', 'xyz.yoshik.sexyval.WIDGET_REFRESH');
const refreshed = await until('the widget never refreshed on its own', () => {
  const s = json('store.json');
  return s?.source === 'refresh' && s.fetchedAt > fromApp.fetchedAt ? s : null;
}, 120_000);
r.pass(`with the app closed, the widget refreshed through the mock: ${refreshed.items.map((i) => i.name).join(', ')}`);
if (refreshed.items.length !== 4 || refreshed.items.some((i) => !i.name)) r.fail('the refreshed store is incomplete');
if (!refreshed.endsAt || refreshed.endsAt < Date.now()) r.fail('the refreshed store has no future reset time');

const notes = await until('no watchlist notification from the refresh', () => {
  const all = adb('shell', 'dumpsys', 'notification', '--noredact');
  return all.split(/\n(?=\s*NotificationRecord\()/).find((n) => n.includes(`pkg=${pkg}`) && n.includes('Wishlist skin in your store')) ?? null;
}, 20_000);
r.pass(`the refresh posted the watchlist notification (${/channel=\w+|mChannelId=\w+/.exec(notes)?.[0] ?? 'channel ?'})`);

// Everything this app wrote to logcat (by its uid, so other apps' lines don't count).
const uid = /(?:userId|appId)=(\d+)/.exec(adb('shell', 'dumpsys', 'package', pkg))?.[1];
const log = uid ? adb('logcat', '-d', '-v', 'brief', `--uid=${uid}`) : '';
console.log(log.split('\n').filter((l) => /SvStore/.test(l)).slice(-8).join('\n'));
if (!uid) r.fail("couldn't read the app's uid");
if (/access_token=|Bearer [A-Za-z0-9]|entitlements_token|ssid=/.test(log)) r.fail('a token or cookie reached logcat');
r.pass('no token or cookie in the app\'s logcat');

// The widget as drawn, three sizes (debug builds write these next to every redraw).
await sleep(2000);
for (const size of ['4x2', '2x2', '4x1']) {
  let png;
  try {
    png = adbBytes('exec-out', 'run-as', pkg, 'cat', `cache/widget-${size}.png`);
  } catch {
    r.fail(`no ${size} drawing`);
  }
  if (!png?.length || png[0] !== 0x89) r.fail(`the ${size} drawing isn't a PNG`);
  writeFileSync(path.join(outDir, `widget-${size}.png`), png);
  console.log(`----- WIDGET ${size} PNG BEGIN -----`);
  const b64 = png.toString('base64');
  for (let i = 0; i < b64.length; i += 4000) console.log(b64.slice(i, i + 4000));
  console.log(`----- WIDGET ${size} PNG END -----`);
}
r.pass('the widget drew itself at 4×2, 2×2 and 4×1');

if (crashes(pkg)) r.fail(`crash buffer:\n${crashes(pkg)}`);
r.pass('no crash');
r.done();
mock.kill();
