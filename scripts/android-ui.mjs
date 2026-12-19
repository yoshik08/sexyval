// Shared helpers for driving the debug app's UI over its WebView DevTools socket (android-eval, android-interact).
import { adb, sleep } from './android-device.mjs';

/** Finds a visible control by its label ("~text": whole text contains), scrolls it into view, returns its centre. */
export const FIND = (label) => `(() => {
  const contains = ${JSON.stringify(label.startsWith('~'))};
  const want = ${JSON.stringify(label.replace(/^~/, '').toLowerCase())};
  const els = [...document.querySelectorAll('nav button, [role=tab], button, a, [role=button], [role=link], input, select, textarea, [role=switch], [role=checkbox]')];
  const ok = (el) => { if (el.closest('[hidden],[aria-hidden="true"],[inert]')) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const top = [...document.querySelectorAll('[role=dialog]')].filter(ok).pop();
  const pool = top ? els.filter((e) => top.contains(e)) : els;
  const name = (el) => (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title || '').trim().split('\\n')[0].trim().toLowerCase();
  const full = (el) => (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title || '').toLowerCase();
  const el = contains ? pool.find((e) => ok(e) && full(e).includes(want)) : pool.find((e) => ok(e) && name(e) === want) || pool.find((e) => ok(e) && name(e).startsWith(want));
  if (!el) return null;
  const r0 = el.getBoundingClientRect();
  if (r0.top < 60 || r0.bottom > innerHeight - 90) el.scrollIntoView({ block: 'center' });
  return new Promise((res) => setTimeout(() => { const r = el.getBoundingClientRect(); res({ x: r.left + r.width / 2, y: r.top + r.height / 2, name: name(el) }); }, 350));
})()`;

export const WHERE = `(() => {
  const vis = (e) => !e.closest('[hidden],[aria-hidden="true"],[inert]') && e.getBoundingClientRect().width > 0;
  const h = [...document.querySelectorAll('h1')].filter(vis).map((e) => e.innerText.trim()).slice(0, 2);
  const tab = [...document.querySelectorAll('nav [aria-current], nav [aria-selected="true"]')].filter(vis).map((e) => e.innerText.trim());
  const dialog = [...document.querySelectorAll('[role=dialog]')].filter(vis).map((e) => e.getAttribute('aria-label') || 'dialog');
  return { h1: h, tab, dialog, y: Math.round(scrollY) };
})()`;

/** Page health after an action: uncaught errors since the last call, raw technical text, horizontal overflow. */
export const HEALTH = `(() => {
  const text = document.body.innerText;
  const raw = (text.match(/(HTTP \\d{3} on|errorCode|NONSELF|\\bundefined\\b|\\bNaN\\b|\\[object|TypeError|Failed to fetch|WaitingError|Not authenticated|Region not resolved|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g) || []).slice(0, 4);
  return { errors: (window.__svErr || []).splice(0), raw, overflow: document.scrollingElement.scrollWidth > innerWidth + 1 };
})()`;

export const ERRHOOK = `window.__svErr || (window.__svErr = [], addEventListener('error', (e) => __svErr.push(String(e.message))), addEventListener('unhandledrejection', (e) => __svErr.push('rejection: ' + String(e.reason && e.reason.message || e.reason))), true)`;

export async function ui(wv) {
  const dpr = await wv.evaluate('devicePixelRatio');
  await wv.evaluate(ERRHOOK);
  // Real taps through Android's input (SV_TAP unset) need the WebView to fill the screen, as on the Nord 4. Older
  // WebViews (the emulator's 133) draw below the status bar, so SV_TAP=cdp sends the touch through DevTools instead.
  const touch = async (x, y) => {
    if (process.env.SV_TAP !== 'cdp') return void adb('shell', 'input', 'tap', String(Math.round(x * dpr)), String(Math.round(y * dpr)));
    await wv.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }, 5000);
    await wv.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, 5000);
  };
  return {
    dpr,
    touch,
    async tap(label, wait = 900) {
      const r = await wv.evaluate(FIND(label));
      if (!r) return false;
      await touch(r.x, r.y);
      await sleep(wait);
      return true;
    },
    async back(wait = 900) {
      adb('shell', 'input', 'keyevent', '4');
      await sleep(wait);
    },
    where: () => wv.evaluate(WHERE),
    health: () => wv.evaluate(HEALTH),
    async type(text) {
      adb('shell', 'input', 'text', text.replace(/ /g, '%s'));
      await sleep(600);
    },
  };
}
