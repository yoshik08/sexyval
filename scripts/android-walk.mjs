// Walks the debug app's screens on a connected phone with real taps (adb input) and audits each one in the WebView:
// interactive elements, horizontal overflow, small touch targets, clipped text, raw technical text and JS errors.
// For the production audit (docs/quality/android-interactions.md); safe on a real account: it only opens screens
// and sub-tabs, never presses a button that writes (party, loadout, contracts, purchases, sign-out).
//
//   ANDROID_SERIAL=<serial> node scripts/android-walk.mjs [route-filter]
//
// Screenshots and a JSON report go to the gitignored screenshots/android-audit/walk-<time>/. Output is redacted.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { adb, adbBytes, sleep, webView } from './android-device.mjs';

const pkg = process.env.SV_PKG ?? 'xyz.yoshik.sexyval.debug';
const out = path.join('screenshots/android-audit', `walk-${new Date().toISOString().replace(/[:.]/g, '-')}`);
mkdirSync(out, { recursive: true });

// A route: taps by visible label (tab bar, tiles, segmented controls), then an audit. `back` presses system Back after.
const ROUTES = [
  { name: 'home', taps: ['Home'] },
  { name: 'store', taps: ['Store'] },
  { name: 'store-night', taps: ['Store', 'Night Market'] },
  { name: 'store-bundle', taps: ['Store', 'Bundle'] },
  { name: 'store-spending', taps: ['Store', 'Spending'] },
  { name: 'store-history', taps: ['Store', 'History'] },
  { name: 'live', taps: ['Live'] },
  { name: 'career', taps: ['Career'] },
  { name: 'more', taps: ['More'] },
  ...['Collection', 'Loadout', 'Missions', 'Estimated MMR', 'Friends', 'Party', 'Mastery', 'Explore', 'Lineups', 'Replays', 'Settings'].map((t) => ({
    name: `more-${t.toLowerCase().replace(/\s+/g, '-')}`,
    taps: ['More', t],
    back: true,
  })),
];

const AUDIT = `(() => {
  const W = innerWidth, H = innerHeight;
  const visible = (el) => {
    if (el.closest('[hidden],[aria-hidden="true"],[inert]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || !el.checkVisibility || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.01;
  };
  const scrollsX = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true; } return false; };
  const label = (el) => (el.getAttribute('aria-label') || el.innerText || el.title || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40);
  const inter = [...document.querySelectorAll('button,a[href],input,select,textarea,[role=button],[role=tab],[role=switch],[role=checkbox],[role=link],[role=slider]')].filter(visible);
  const onScreen = inter.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < H; });
  const small = onScreen.filter((el) => { const r = el.getBoundingClientRect(); return (r.width < 40 || r.height < 40) && !el.closest('nav') && !el.closest('.tap') ; }).map((el) => { const r = el.getBoundingClientRect(); return label(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height); });
  const where = [...document.querySelectorAll('h1')].filter((e) => !e.closest('[hidden],[aria-hidden="true"],[inert]') && e.getBoundingClientRect().width > 0).map((e) => e.innerText.trim()).join('/');
  const unlabeled = inter.filter((el) => !label(el) || /^(BUTTON|A|DIV|SPAN)$/.test(label(el))).length;
  const all = [...document.body.querySelectorAll('*')].filter(visible);
  const overflow = all.filter((el) => { const r = el.getBoundingClientRect(); return r.right > W + 1 && !scrollsX(el); }).slice(0, 8).map((el) => el.tagName + '.' + String(el.className).slice(0, 40) + ' r=' + Math.round(el.getBoundingClientRect().right));
  const clipped = all.filter((el) => el.children.length === 0 && el.textContent.trim() && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'hidden' && getComputedStyle(el).textOverflow !== 'ellipsis').slice(0, 8).map((el) => el.textContent.trim().slice(0, 30));
  const text = document.body.innerText;
  const raw = (text.match(/(HTTP \\d{3}|errorCode|NONSELF|undefined|NaN|\\[object|TypeError|Failed to fetch|WaitingError|Not authenticated|Region not resolved)/g) || []).slice(0, 6);
  return { where, interactive: inter.length, onScreen: onScreen.length, unlabeled, small: small.slice(0, 12), smallCount: small.length, docOverflow: document.scrollingElement.scrollWidth > W + 1, overflow, clipped, raw, errors: (window.__svErr || []).splice(0) };
})()`;

const wv = await webView(pkg, Number(process.env.SV_PORT ?? 9334));
const dpr = await wv.evaluate('devicePixelRatio');
// Real taps through Android's input (SV_TAP unset) need the WebView to fill the screen, as on the Nord 4. Older
// WebViews (the emulator's 133) draw below the status bar, so SV_TAP=cdp sends the touch through DevTools instead.
async function touch(x, y) {
  if (process.env.SV_TAP !== 'cdp') return void adb('shell', 'input', 'tap', String(Math.round(x * dpr)), String(Math.round(y * dpr)));
  const pt = [{ x, y }];
  await wv.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt }, 5000);
  await wv.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, 5000);
}
await wv.evaluate(`window.__svErr || (window.__svErr = [], addEventListener('error', (e) => __svErr.push(String(e.message))), addEventListener('unhandledrejection', (e) => __svErr.push('rejection: ' + String(e.reason && e.reason.message || e.reason))), true)`);

/** Real tap on the first visible element whose label is `text` (nav/tab bars first, then the rest of the page). */
async function tapLabel(text) {
  const r = await wv.evaluate(`(() => {
    const want = ${JSON.stringify(text)}.toLowerCase();
    const els = [...document.querySelectorAll('nav button, [role=tab], button, a, [role=button], [role=link]')];
    const ok = (el) => { if (el.closest('[hidden],[aria-hidden="true"],[inert]')) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
    const name = (el) => (el.getAttribute('aria-label') || el.innerText || '').trim().split('\\n')[0].trim().toLowerCase();
    const all = (e) => !e.closest('[hidden],[aria-hidden="true"],[inert]') && e.getBoundingClientRect().width > 0;
    const el = els.find((e) => ok(e) && name(e) === want) || els.find((e) => all(e) && name(e) === want) || els.find((e) => all(e) && name(e).startsWith(want));
    if (!el) return null;
    // Already the selected tab: a second tap on More is the account switch (shared/doubleTap.ts), so don't.
    if (el.closest('nav') && (el.getAttribute('aria-current') || el.getAttribute('aria-selected') === 'true')) return { skip: true };
    const r0 = el.getBoundingClientRect();
    if (r0.top < 60 || r0.bottom > innerHeight - 90) el.scrollIntoView({ block: 'center' });
    return new Promise((res) => setTimeout(() => { const r = el.getBoundingClientRect(); res({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); }, 350));
  })()`);
  if (r?.skip) return true;
  if (!r) return false;
  await touch(r.x, r.y);
  return true;
}

const filter = process.argv[2];
const report = [];
for (const route of ROUTES.filter((r) => !filter || r.name.includes(filter))) {
  const missing = [];
  for (const t of route.taps) {
    if (!(await tapLabel(t))) missing.push(t);
    await sleep(900);
  }
  await sleep(1500);
  const audit = await wv.evaluate(AUDIT).catch((e) => ({ error: e.message }));
  writeFileSync(path.join(out, `${route.name}.png`), adbBytes('exec-out', 'screencap', '-p'));
  const row = { route: route.name, missing, ...audit };
  report.push(row);
  console.log(JSON.stringify(row).replace(/[A-Za-z0-9_\-.]{60,}/g, '…'));
  if (route.back) {
    adb('shell', 'input', 'keyevent', '4');
    await sleep(800);
  }
}
writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
console.log(`report ${out}`);
wv.close();
