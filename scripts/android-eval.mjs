// Drives the debug app on a connected phone or emulator through its WebView DevTools socket, for the manual
// production audit (docs/quality/android-production.md). Debug builds only: release builds don't expose the socket.
//
//   node scripts/android-eval.mjs "<js expression>" [...more]   evaluate in the page (promises awaited), print JSON
//   node scripts/android-eval.mjs @shot:name                     save a screenshot to $SV_SHOTS (default ./screenshots/android-audit)
//   node scripts/android-eval.mjs @sleep:ms
//   node scripts/android-eval.mjs @tap:Label     scroll the first visible control with that label into view, real tap
//   node scripts/android-eval.mjs @back          system Back;  @where  print the visible title, tab and pushed screen
//
// Set ANDROID_SERIAL to pick the device and SV_PKG for the package (default xyz.yoshik.sexyval.debug).
// Results are printed after redact(): nothing that looks like a token, cookie or Riot ID leaves the script.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { adb, adbBytes, sleep, webView } from './android-device.mjs';

const pkg = process.env.SV_PKG ?? 'xyz.yoshik.sexyval.debug';
const shots = process.env.SV_SHOTS ?? 'screenshots/android-audit';

/** Long opaque strings (tokens, cookies, entitlements) are cut so they can't end up in a log or a commit. */
export function redact(s) {
  return String(s).replace(/[A-Za-z0-9_\-.]{60,}/g, (m) => `${m.slice(0, 6)}…[${m.length}]`);
}

const wv = await webView(pkg, Number(process.env.SV_PORT ?? 9333));
const dpr = await wv.evaluate('devicePixelRatio');
// Real taps through Android's input (SV_TAP unset) need the WebView to fill the screen, as on the Nord 4. Older
// WebViews (the emulator's 133) draw below the status bar, so SV_TAP=cdp sends the touch through DevTools instead.
async function touch(x, y) {
  if (process.env.SV_TAP !== 'cdp') return void adb('shell', 'input', 'tap', String(Math.round(x * dpr)), String(Math.round(y * dpr)));
  const pt = [{ x, y }];
  await wv.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt }, 5000);
  await wv.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, 5000);
}

const FIND = (label) => `(() => {
  // "~text": the first control whose whole text contains it (cards whose first line is something else).
  const contains = ${JSON.stringify(label.startsWith('~'))};
  const want = ${JSON.stringify(label.replace(/^~/, '').toLowerCase())};
  const els = [...document.querySelectorAll('nav button, [role=tab], button, a, [role=button], [role=link], input, select')];
  const ok = (el) => { if (el.closest('[hidden],[aria-hidden="true"],[inert]')) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const name = (el) => (el.getAttribute('aria-label') || el.innerText || el.placeholder || '').trim().split('\\n')[0].trim().toLowerCase();
  const full = (el) => (el.getAttribute('aria-label') || el.innerText || el.placeholder || '').toLowerCase();
  const el = contains ? els.find((e) => ok(e) && full(e).includes(want)) : els.find((e) => ok(e) && name(e) === want) || els.find((e) => ok(e) && name(e).startsWith(want));
  if (!el) return null;
  const r0 = el.getBoundingClientRect();
  if (r0.top < 60 || r0.bottom > innerHeight - 90) el.scrollIntoView({ block: 'center' });
  return new Promise((res) => setTimeout(() => { const r = el.getBoundingClientRect(); res({ x: r.left + r.width / 2, y: r.top + r.height / 2, name: name(el) }); }, 350));
})()`;
const WHERE = `(() => {
  const vis = (e) => !e.closest('[hidden],[aria-hidden="true"],[inert]') && e.getBoundingClientRect().width > 0;
  const h = [...document.querySelectorAll('h1')].filter(vis).map((e) => e.innerText.trim()).slice(0, 2);
  const tab = [...document.querySelectorAll('nav [aria-current], nav [aria-selected="true"]')].filter(vis).map((e) => e.innerText.trim());
  return { h1: h, tab, y: Math.round(scrollY) };
})()`;

try {
  for (const step of process.argv.slice(2)) {
    if (step.startsWith('@tap:')) {
      const r = await wv.evaluate(FIND(step.slice(5)));
      if (!r) console.log(`tap: no visible control "${step.slice(5)}"`);
      else {
        await touch(r.x, r.y);
        console.log(`tap "${r.name}"`);
        await sleep(900);
      }
    } else if (step === '@back') {
      adb('shell', 'input', 'keyevent', '4');
      await sleep(900);
    } else if (step === '@where') {
      console.log('where', JSON.stringify(await wv.evaluate(WHERE)));
    } else if (step.startsWith('@shot:')) {
      mkdirSync(shots, { recursive: true });
      const file = path.join(shots, `${step.slice(6)}.png`);
      writeFileSync(file, adbBytes('exec-out', 'screencap', '-p'));
      console.log(`shot ${file}`);
    } else if (step.startsWith('@sleep:')) {
      await sleep(Number(step.slice(7)));
    } else {
      const t = performance.now();
      try {
        const v = await wv.evaluate(step, 120_000);
        console.log(redact(JSON.stringify(v, null, 1)), `(${Math.round(performance.now() - t)} ms)`);
      } catch (e) {
        console.log(`ERROR ${redact(e.message)}`);
      }
    }
  }
} finally {
  wv.close();
}
