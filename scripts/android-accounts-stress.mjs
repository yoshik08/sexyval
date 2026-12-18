// Multi-account stress for the debug app against the mock server (docs/quality/android-production.md, Phase 3).
// Needs two mock accounts signed in (Vibe#0001 and Vibe#ALT: `/__mock/signin?as=alt`, then More › Accounts › Add
// another Riot account) and `sv:dev:mock` pointing at the mock. Each scenario switches accounts in a pattern, lets the
// app settle, and checks that everything shown and stored belongs to the active account:
//   - the store's puuid, wallet and daily offers equal that account's (the mock gives each account its own),
//   - the app state's puuid and the Home header name the active account,
//   - the mock refused no request with NONSELF_OPERATION (one account's puuid sent with the other's token).
//
//   ANDROID_SERIAL=emulator-5554 SV_MOCK=http://127.0.0.1:5199 node scripts/android-accounts-stress.mjs [scenario]
import { adb, sleep, webView } from './android-device.mjs';

const pkg = process.env.SV_PKG ?? 'xyz.yoshik.sexyval.debug';
const MOCK = process.env.SV_MOCK ?? 'http://127.0.0.1:5199';
const mock = (p) => fetch(`${MOCK}${p}`).then((r) => r.json());
const EXPECT = {
  '0001': { vp: 4350 },
  ALT: { vp: 1111 },
};

let wv = await webView(pkg, 9335);
const ev = (js, ms) => wv.evaluate(js, ms);
const accounts = () => ev(`window.sexyval.rpc('accounts:list')`);
const switchTo = (id) => ev(`window.sexyval.rpc('accounts:switch', ${JSON.stringify(id)}).then(() => true, (e) => 'ERR ' + e.message)`);

/** Waits until the shop has settled for the active account (or times out) and returns what the app shows. */
async function settle(ms = 15_000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    last = await ev(`(async () => {
      const list = await window.sexyval.rpc('accounts:list');
      const a = list.find((x) => x.active);
      const shop = await window.sexyval.getShop();
      const st = await window.sexyval.getState();
      const header = [...document.querySelectorAll('h1 + *, header p, p')].map((e) => e.innerText).find((t) => /#/.test(t)) || '';
      return { tag: a && a.tag, puuid: a && a.puuid, shopPuuid: shop.puuid, status: shop.status, vp: shop.wallet && shop.wallet.vp, daily: shop.daily.map((i) => i.levelId), statePuuid: st.conn && st.conn.puuid, header };
    })()`);
    if (last.status === 'done' && last.shopPuuid === last.puuid && last.statePuuid === last.puuid) return { ...last, ms: Date.now() - t0 };
    await sleep(250);
  }
  return { ...last, ms: Date.now() - t0, timedOut: true };
}

const dailyOf = {};
async function check(label, ms) {
  const s = await settle(ms);
  const errs = [];
  if (s.timedOut) errs.push(`did not settle (status ${s.status})`);
  if (s.shopPuuid !== s.puuid) errs.push('store belongs to another account');
  if (s.statePuuid !== s.puuid) errs.push('state puuid is another account');
  if (EXPECT[s.tag] && s.vp !== EXPECT[s.tag].vp) errs.push(`wallet ${s.vp} ≠ ${EXPECT[s.tag].vp}`);
  const key = s.daily.join(',');
  if (dailyOf[s.tag] && dailyOf[s.tag] !== key && s.status === 'done') errs.push('daily offers differ from this account’s');
  dailyOf[s.tag] ??= key;
  for (const [t, d] of Object.entries(dailyOf)) if (t !== s.tag && d === key) errs.push(`daily offers are ${t}'s`);
  if (s.header && !s.header.includes(s.tag)) errs.push(`header shows "${s.header.slice(0, 20)}"`);
  // The home-screen widget and its background refresh follow the active account (files the app hands them).
  if (!s.timedOut && process.env.SV_WIDGET !== '0') {
    // The widget's settings follow 1.5 s after a change (mobile/live/widget.ts sync debounce), then the native write.
    await sleep(3000);
    for (const f of ['config.json', 'store.json']) {
      let w = null;
      try {
        w = JSON.parse(adb('shell', 'run-as', pkg, 'cat', `files/widget/${f}`));
      } catch {
        /* not written yet */
      }
      if (w && w.puuid !== s.puuid) errs.push(`widget ${f} is for ${w.label ?? 'another account'}`);
      // A settled store is the widget's too (AND-013: a switch used to leave it with none).
      if (!w && s.status === 'done') errs.push(`widget ${f} missing`);
    }
  }
  const ns = (await mock('/__mock/requests')).nonself.length;
  if (ns > baseNonself) errs.push(`${ns - baseNonself} NONSELF_OPERATION refusals`);
  console.log(`${errs.length ? 'FAIL' : 'PASS'} ${label}: #${s.tag} ${s.vp} VP settled in ${s.ms} ms${errs.length ? ' · ' + errs.join('; ') : ''}`);
  if (errs.length) failures++;
  return s;
}

let failures = 0;
const baseNonself = (await mock('/__mock/requests')).nonself.length;
const list = await accounts();
if (list.length < 2) throw new Error('needs two signed-in mock accounts');
const [A, B] = [list.find((a) => a.tag === '0001'), list.find((a) => a.tag === 'ALT')];
const other = async () => ((await accounts()).find((a) => a.active).id === A.id ? B : A);

const SCENARIOS = {
  async basic() {
    for (const x of [A, B, A]) {
      await switchTo(x.id);
      await check(`switch to #${x.tag}`);
    }
  },
  async rapid() {
    // 20 switches with no wait, then 10 with 50–300 ms between them: only the last account may show.
    for (let i = 0; i < 20; i++) await switchTo((i % 2 ? A : B).id);
    await check('20 instant switches');
    for (let i = 0; i < 10; i++) {
      await switchTo((await other()).id);
      await sleep(50 + Math.random() * 250);
    }
    await check('10 switches 50–300 ms apart');
  },
  async slowStore() {
    // Every Riot answer takes 1.5 s: switch while the store, wallet and the rest are in flight.
    await mock('/__mock/latency?ms=1500');
    try {
      for (let i = 0; i < 4; i++) {
        await switchTo((await other()).id);
        await sleep(700);
      }
      await check('switches during slow loading');
      await ev(`window.sexyval.refreshShop().then(() => 1)`).catch(() => 0);
      await switchTo((await other()).id);
      await check('switch during a manual refresh');
    } finally {
      await mock('/__mock/latency?ms=0');
    }
  },
  async airplane() {
    // Real connectivity loss (emulator only: it flips the device's airplane mode and turns it back off).
    if (!String(process.env.ANDROID_SERIAL).startsWith('emulator-')) return console.log('skip airplane: emulator only');
    adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable');
    try {
      await sleep(2000);
      await switchTo((await other()).id);
      await sleep(3000);
      await ev(`window.sexyval.refreshShop().then(() => 1, () => 0)`);
    } finally {
      adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable');
    }
    const t0 = Date.now();
    await check('airplane mode off: store back without a tap');
    console.log(`     recovered ${Date.now() - t0} ms after connectivity returned`);
  },
  async offline() {
    // Every Riot request resets: switching must keep each account's saved store, never the other's.
    await mock('/__mock/fault?clear=1&match=/&kind=reset&times=100000');
    try {
      await switchTo((await other()).id);
      await sleep(4000);
      const s = await ev(`window.sexyval.getShop().then((s) => ({ puuid: s.puuid, status: s.status, cached: s.cached }))`);
      const a = (await accounts()).find((x) => x.active);
      const ok = !s.puuid || s.puuid === a.puuid;
      console.log(`${ok ? 'PASS' : 'FAIL'} offline switch: store ${s.puuid === a.puuid ? 'is the active account’s' : s.puuid ? 'is ANOTHER account’s' : 'empty'} (${s.status}${s.cached ? ', saved' : ''})`);
      if (!ok) failures++;
    } finally {
      await mock('/__mock/fault?clear=1');
    }
    // The phone stayed online (Riot alone was unreachable), so no 'online' event: the store's own one-minute retry
    // brings it back.
    await check('Riot reachable again (device stayed online): back on the 60 s retry', 75_000);
  },
  async restart() {
    // Switch, then kill the process right away: the next start opens on the account chosen last.
    const target = await other();
    await switchTo(target.id);
    await sleep(150);
    adb('shell', 'am', 'force-stop', pkg);
    adb('shell', 'am', 'start', '-n', `${pkg}/xyz.yoshik.sexyval.MainActivity`);
    wv.close();
    await sleep(4000);
    wv = await webView(pkg, 9335);
    const s = await check('process death right after a switch');
    if (s.tag !== target.tag) {
      console.log(`FAIL restart opened on #${s.tag}, expected #${target.tag}`);
      failures++;
    }
  },
  async background() {
    // Switch, send the app to the background at once, bring it back.
    await switchTo((await other()).id);
    adb('shell', 'input', 'keyevent', '3');
    await sleep(3000);
    adb('shell', 'am', 'start', '-n', `${pkg}/xyz.yoshik.sexyval.MainActivity`);
    await sleep(1500);
    await check('switch, background, resume');
  },
};

for (const [name, run] of Object.entries(SCENARIOS)) {
  if (process.argv[2] && name !== process.argv[2]) continue;
  console.log(`-- ${name}`);
  await run();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
wv.close();
process.exit(failures ? 1 : 0);
