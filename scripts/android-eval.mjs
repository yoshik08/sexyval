// Drives the debug app on a connected phone or emulator through its WebView DevTools socket, for the manual
// production audit (docs/quality/android-production.md). Debug builds only: release builds don't expose the socket.
//
//   node scripts/android-eval.mjs "<js expression>" [...more]   evaluate in the page (promises awaited), print JSON
//   node scripts/android-eval.mjs @shot:name                     save a screenshot to $SV_SHOTS (default ./screenshots/android-audit)
//   node scripts/android-eval.mjs @sleep:ms
//
// Set ANDROID_SERIAL to pick the device and SV_PKG for the package (default xyz.yoshik.sexyval.debug).
// Results are printed after redact(): nothing that looks like a token, cookie or Riot ID leaves the script.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { adbBytes, sleep, webView } from './android-device.mjs';

const pkg = process.env.SV_PKG ?? 'xyz.yoshik.sexyval.debug';
const shots = process.env.SV_SHOTS ?? 'screenshots/android-audit';

/** Long opaque strings (tokens, cookies, entitlements) are cut so they can't end up in a log or a commit. */
export function redact(s) {
  return String(s).replace(/[A-Za-z0-9_\-.]{60,}/g, (m) => `${m.slice(0, 6)}…[${m.length}]`);
}

const wv = await webView(pkg, Number(process.env.SV_PORT ?? 9333));
try {
  for (const step of process.argv.slice(2)) {
    if (step.startsWith('@shot:')) {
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
