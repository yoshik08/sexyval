// adb helpers for the emulator checks in CI (scripts/android-smoke.mjs, scripts/android-update-e2e.mjs): screens as
// uiautomator sees them (WebView content included, through accessibility), taps, screenshots, logs, and the WebView's
// DevTools socket (debug builds only) for driving the web app.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Every call has a deadline: a stuck `uiautomator dump` once hung a CI job for 45 minutes.
export function adb(...args) {
  const timeout = args.includes('uiautomator') ? 20_000 : 90_000;
  return execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout });
}

export function adbBytes(...args) {
  return execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
}

/** A run's results, screenshots and logs in `outDir`; `fail` saves what's on screen and exits non-zero. */
export function reporter(outDir, pkg) {
  mkdirSync(outDir, { recursive: true });
  const results = [];
  const r = {
    pass(what) {
      results.push(`PASS ${what}`);
      console.log(`PASS ${what}`);
    },
    fail(what) {
      console.error(`FAIL ${what}`);
      // CI artifacts can't always be fetched, so the evidence goes into the job log too.
      console.error(diagnostics(pkg));
      r.shot('failure');
      try {
        writeFileSync(path.join(outDir, 'ui-failure.xml'), dump());
      } catch {
        /* best effort */
      }
      r.done(false);
      process.exit(1);
    },
    shot(name) {
      try {
        writeFileSync(path.join(outDir, `${name}.png`), adbBytes('exec-out', 'screencap', '-p'));
      } catch {
        /* best effort */
      }
    },
    done(ok = true) {
      try {
        writeFileSync(path.join(outDir, 'logcat.txt'), adb('logcat', '-d', '-v', 'time'));
      } catch {
        /* best effort */
      }
      writeFileSync(path.join(outDir, 'results.txt'), `${results.join('\n')}\n`);
      if (ok) console.log(`All checks passed for ${pkg}`);
    },
  };
  return r;
}

/** What Android said about the app: crashes, its own log lines, what's in front, and the text on screen. */
export function diagnostics(pkg) {
  const part = (title, fn) => {
    try {
      return `--- ${title} ---\n${fn()}`;
    } catch (e) {
      return `--- ${title} --- (unavailable: ${e})`;
    }
  };
  return [
    part('crash buffer', () => adb('logcat', '-d', '-v', 'time', '-b', 'crash').split('\n').slice(-60).join('\n')),
    part(`lines about ${pkg}`, () =>
      adb('logcat', '-d', '-v', 'time', '-b', 'main,system')
        .split('\n')
        .filter((l) => (l.includes(pkg) || /SvStore|SvMedia|Capacitor|WorkManager|WM-/.test(l)) && !/uiautomator/.test(l))
        .slice(-60)
        .join('\n'),
    ),
    part('in front', () => adb('shell', 'dumpsys', 'activity', 'activities').split('\n').filter((l) => /ResumedActivity|mFocusedApp/.test(l)).join('\n')),
    part('on screen', () => [...dump().matchAll(/(?:text|content-desc)="([^"]+)"/g)].map((m) => m[1]).slice(0, 40).join(' | ')),
    '--- end ---',
  ].join('\n');
}

/** The screen as uiautomator sees it. */
export function dump() {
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

/** Nodes whose text or content-desc is `label` (case-insensitive), with their centre. */
export function find(xml, label) {
  const want = label.toLowerCase();
  const out = [];
  for (const m of xml.matchAll(/<node\b[^>]*>/g)) {
    const n = m[0];
    const attr = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(n)?.[1] ?? '';
    if (attr('text').trim().toLowerCase() !== want && attr('content-desc').trim().toLowerCase() !== want) continue;
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attr('bounds'));
    if (!b) continue;
    out.push({ clickable: attr('clickable') === 'true', enabled: attr('enabled') !== 'false', cls: attr('class'), x: (Number(b[1]) + Number(b[3])) >> 1, y: (Number(b[2]) + Number(b[4])) >> 1 });
  }
  return out;
}

export async function waitFor(label, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hits = find(dump(), label);
    if (hits.length) return hits;
    await sleep(1500);
  }
  return null;
}

/** Taps the clickable match (a button) rather than a heading with the same words. */
export function tap(hits) {
  const n = hits.find((h) => h.clickable && h.enabled) ?? hits.find((h) => /Button/.test(h.cls)) ?? hits[hits.length - 1];
  adb('shell', 'input', 'tap', String(n.x), String(n.y));
}

export function alive(pkg) {
  try {
    return adb('shell', 'pidof', pkg).trim().length > 0;
  } catch {
    return false;
  }
}

/** This app's entries in Android's crash buffer (other apps' crashes on the emulator don't count). */
export function crashes(pkg) {
  return adb('logcat', '-d', '-v', 'brief', '-b', 'crash')
    .split('\n')
    .filter((l) => l.includes(`Process: ${pkg},`) || l.includes(`Process: ${pkg} `))
    .join('\n');
}

/** The package whose activity is in front, if any. */
export function foreground() {
  try {
    const out = adb('shell', 'dumpsys', 'activity', 'activities');
    return /(?:topResumedActivity|mResumedActivity)[^\n]*?\s([\w.]+)\/[\w.$]+/.exec(out)?.[1] ?? '';
  } catch {
    return '';
  }
}

/**
 * A clean slate for an end-to-end check: both SexyVal apps (release and debug) uninstalled, so neither's screen can
 * stand in for the other's.
 */
export function uninstallAll() {
  // It deletes the apps and their data, including the release app and its signed-in accounts: never on a phone.
  if (!process.env.CI && !/^emulator-/.test(process.env.ANDROID_SERIAL ?? '')) {
    throw new Error('uninstallAll only runs in CI or with ANDROID_SERIAL=emulator-…: it would wipe the apps on a real phone');
  }
  for (const p of ['xyz.yoshik.sexyval', 'xyz.yoshik.sexyval.debug']) {
    try {
      adb('uninstall', p);
    } catch {
      /* not installed */
    }
  }
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
}

/** Starts the app and waits until it is the one in front (once more if Android stopped it meanwhile). */
export async function start(pkg) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const total = launch(pkg);
    for (let i = 0; i < 20; i++) {
      if (foreground() === pkg && alive(pkg)) return total;
      await sleep(1000);
    }
    console.log(`${pkg} isn't in front after starting it (front: ${foreground() || 'nothing'}); starting it again.`);
  }
  throw new Error(`${pkg} never came to the front\n${diagnostics(pkg)}`);
}

/**
 * Starts the app and waits for its first screen. Once more if Android killed it on the way (a Play services restart
 * on the emulator takes bound apps down with it); the log says so.
 */
export async function startTo(pkg, label, ms = 45_000) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await start(pkg);
    const hits = await waitFor(label, ms);
    if (hits && foreground() === pkg) return hits;
    console.log(`"${label}" didn't show (in front: ${foreground() || 'nothing'}, running: ${alive(pkg)}); starting again.\n${diagnostics(pkg)}`);
  }
  return null;
}

export function launch(pkg) {
  const out = adb('shell', 'am', 'start', '-W', '-n', `${pkg}/xyz.yoshik.sexyval.MainActivity`);
  const total = /TotalTime:\s*(\d+)/.exec(out)?.[1];
  if (!total) console.log(`am start said:\n${out.trim()}`);
  return total ?? '?';
}

/**
 * The app's WebView over the DevTools protocol (debug builds enable WebView debugging). `evaluate` runs an
 * expression in the page and awaits its promise.
 */
export async function webView(pkg, port = 9333) {
  let pid = '';
  for (let i = 0; i < 15 && !pid; i++) {
    try {
      pid = adb('shell', 'pidof', pkg).trim().split(/\s+/)[0];
    } catch {
      await sleep(1000);
    }
  }
  if (!pid) throw new Error(`${pkg} isn't running\n${diagnostics(pkg)}`);
  adb('forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`);
  let target = null;
  for (let i = 0; i < 30 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(5000) })).json();
      target = list.find((t) => t.type === 'page' && String(t.url).startsWith('https://localhost'));
    } catch {
      /* the socket isn't up yet */
    }
    if (!target) await sleep(1000);
  }
  if (!target) throw new Error('no WebView DevTools target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    setTimeout(() => reject(new Error('DevTools socket timed out')), 15_000);
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  };
  const send = (method, params, timeoutMs) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      const t = setTimeout(() => {
        pending.delete(n);
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      pending.set(n, (m) => {
        clearTimeout(t);
        resolve(m);
      });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  return {
    /** A raw DevTools call (e.g. Input.dispatchTouchEvent where screen taps can't be mapped). */
    send,
    async evaluate(expression, timeoutMs = 60_000) {
      const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
      if (m.error) throw new Error(m.error.message);
      if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description ?? m.result.exceptionDetails.text);
      return m.result?.result?.value;
    },
    close() {
      ws.close();
      try {
        adb('forward', '--remove', `tcp:${port}`);
      } catch {
        /* gone already */
      }
    },
  };
}
