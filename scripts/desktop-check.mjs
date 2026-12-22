/* global document, window, innerWidth, getComputedStyle */
// The real Electron app against the mock Riot server, checked step by step: the defects fixed in 3.0 that only show in
// a running window (clips, Career faults, account switch, offline restart, focus, resizing). Synthetic accounts only.
//
//   npm run build && node scripts/desktop-check.mjs --cdn <dir with clip.mp4 c.pem k.pem> --work <empty dir> [--only skins,career,account,ui]
//
// Skin clips come from a local HTTPS server standing in for Riot's CDN (see scripts/desktop-perf.mjs).
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright');
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const cdnDir = path.resolve(opt('cdn', 'cdn'));
const work = path.resolve(opt('work', 'desktop-check'));
const only = opt('only')?.split(',');
mkdirSync(work, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = readFileSync(path.join(cdnDir, 'clip.mp4'));
const cdn = { hits: [], fail: null, cutAt: 0 };
const server = https.createServer({ key: readFileSync(path.join(cdnDir, 'k.pem')), cert: readFileSync(path.join(cdnDir, 'c.pem')) }, (req, res) => {
  cdn.hits.push(req.url);
  if (cdn.fail?.(req.url)) return void res.writeHead(404).end();
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const from = m ? Number(m[1]) : 0;
  const to = m?.[2] ? Math.min(Number(m[2]), clip.length - 1) : clip.length - 1;
  res.writeHead(m ? 206 : 200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, ...(m ? { 'Content-Range': `bytes ${from}-${to}/${clip.length}` } : {}) });
  if (cdn.cutAt && to > cdn.cutAt) return void res.write(clip.subarray(from, cdn.cutAt), () => res.destroy());
  res.end(clip.subarray(from, to + 1));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

let failed = 0;
let passed = 0;
const check = (name, ok, detail) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` · ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};

async function open(profile, env = {}) {
  const tmp = mkdtempSync(path.join(work, 'tmp-'));
  const app = await _electron.launch({
    executablePath: require('electron'),
    env: { ...process.env, MOCK: '1', MOCK_PHASE: 'noval', SEXYVAL_USER_DATA: path.join(work, profile), TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...(process.getuid?.() === 0 ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}), ...env },
    args: ['.', `--host-resolver-rules=MAP valorant.dyn.riotcdn.net 127.0.0.1:${server.address().port}`, '--ignore-certificate-errors', '--no-proxy-server'],
  });
  let page;
  while (!(page = app.windows().find((w) => w.url().startsWith('app://sexyval/index.html')))) await sleep(20);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.waitForSelector('[data-nav="live"]');
  const main = (fn, arg) => app.evaluate(fn, arg);
  await main(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'SexyVal').focus());
  const base = async () => `http://127.0.0.1:${readFileSync(path.join(tmp, 'sexyval-mock', 'lockfile'), 'utf8').split(':')[2]}`;
  const until = async (fn, ms = 15_000, arg) => {
    for (const t = Date.now(); Date.now() - t < ms; await sleep(60)) {
      const v = await page.evaluate(fn, arg);
      if (v) return { v, ms: Date.now() - t };
    }
    return null;
  };
  return {
    page, errors, until,
    mock: async (q) => (await fetch(`${await base()}/__mock/${q}`)).json(),
    rpc: (...a) => page.evaluate((x) => window.sexyval.rpc(...x), a),
    nav: (v) => main(({ BrowserWindow }, x) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'SexyVal').webContents.send('nav', x), v),
    size: (w, h) => main(({ BrowserWindow }, s) => BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'SexyVal').setContentSize(...s), [w, h]),
    close: () => app.close().catch(() => undefined),
  };
}

const ROWS = () => document.querySelectorAll('main [data-focus]').length;
const clipOf = (page, sel) =>
  page.evaluate((s) => {
    const v = document.querySelector(s);
    if (!v || !v.src.includes(':')) return null;
    return { path: new window.URL(atob(new window.URL(v.src).pathname.slice(1).replace(/-/g, '+').replace(/_/g, '/'))).pathname, t: v.currentTime };
  }, sel);
const playing = async (page, sel, ms = 5000) => {
  for (const t = Date.now(); Date.now() - t < ms; await sleep(40)) {
    const c = await clipOf(page, sel);
    if (c && c.t > 0) return c.path;
  }
  return null;
};
const pathOf = (u) => u && new URL(u).pathname;
const HOVER = 'video[data-preview]';
const DETAIL = '[role=dialog] video';

async function skins() {
  let a = await open('skins');
  let { page } = a;
  const catalog = await a.until(() => window.sexyval.rpc('catalog:get').then((c) => (c.skins ?? c.data?.skins)?.length && (c.skins ?? c.data.skins)), 60_000);
  const all = catalog.v;
  const find = async (name) => {
    await page.locator('input[aria-label="Search"]').fill(name);
    await sleep(350);
    await page.mouse.move(5, 5);
    return page.locator('[data-skin-card]', { hasText: name }).first();
  };
  const close = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[role=dialog]', { state: 'detached' }).catch(() => undefined); };
  await a.nav('collection');
  await page.waitForSelector('[data-skin-card]', { timeout: 60_000 });
  const best = (s) => { for (let i = s.levels.length - 1; i >= 0; i--) if (s.levels[i].video) return i; return -1; };
  const wanted = [[/^ORA.*Vandal$/i, 5], [/^Kuronami Phantom$/, 4], [/^Kuronami no Yaiba$/, 2]];
  for (const [re, level] of wanted) {
    const s = all.find((x) => re.test(x.name));
    if (!s) { check(`${re} is in the catalog`, false); continue; }
    cdn.hits.length = 0;
    const tile = await find(s.name);
    await tile.hover();
    const h = await playing(page, HOVER);
    await tile.click();
    const d = await playing(page, DETAIL);
    check(`${s.name}: hover and detail play level ${level}`, best(s) + 1 === level && h === pathOf(s.levels[level - 1].video) && d === h);
    await sleep(500);
    check(`${s.name}: hover and detail share one download`, new Set(cdn.hits).size === 1 && cdn.hits.length === 1, cdn.hits.length);
    await close();
  }
  const v = all.find((x) => x.name === 'Kuronami Vandal');
  const top = best(v);
  cdn.fail = (u) => u === pathOf(v.levels[top].video);
  const t = await find(v.name);
  await t.hover();
  const fell = await playing(page, HOVER);
  check('hover falls to the next valid clip when the best one is missing', fell === pathOf(v.levels[top - 1].video), fell);
  await t.click();
  check('the detail view falls to the next lower level too', (await playing(page, DETAIL)) === pathOf(v.levels[top - 1].video));
  await close();
  cdn.fail = () => true;
  const g = await find('Kuronami Ghost');
  await g.hover();
  await sleep(1500);
  check('with no clip left the artwork stays', !(await clipOf(page, HOVER)) && (await g.evaluate((e) => [...e.querySelectorAll('img')].some((i) => i.naturalWidth > 0))));
  cdn.fail = null;
  // An interrupted download is never kept as the clip.
  cdn.cutAt = Math.floor(clip.length / 2);
  const sheriff = await find('Kuronami Sheriff');
  const kept = () => (existsSync(path.join(work, 'skins', 'videos')) ? readdirSync(path.join(work, 'skins', 'videos')).filter((f) => /\.mp4$/.test(f)).length : 0);
  const before = kept();
  await sheriff.hover();
  await sleep(2000);
  await page.mouse.move(5, 5);
  await sleep(500);
  check('a cut download is not promoted to a saved clip', kept() === before, { before, after: kept() });
  cdn.cutAt = 0;
  await page.locator('input[aria-label="Search"]').fill('');
  await sleep(500);
  const boxes = await page.$$eval('[data-skin-card]', (e) => e.slice(0, 12).map((x) => { const r = x.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
  cdn.hits.length = 0;
  for (const [x, y] of boxes) { await page.mouse.move(x, y, { steps: 2 }); await sleep(60); }
  await page.mouse.move(5, 5);
  await sleep(500);
  // Pointing at a tile plays at once, so the first one is asked for; the ones merely crossed are not.
  check('sweeping twelve tiles does not fetch every clip', cdn.hits.length <= 6 && !(await page.locator('video').count()), cdn.hits.length);
  let most = 0;
  for (const [x, y] of boxes.slice(0, 5)) { await page.mouse.move(x, y); await sleep(330); most = Math.max(most, await page.locator('video').count()); }
  check('never more than one preview at a time', most === 1, most);
  await a.nav('mastery');
  await sleep(300);
  check('navigation stops the preview', (await page.locator('video').count()) === 0);
  check('no page errors', !a.errors.length, a.errors.slice(0, 2));
  await sleep(1500);
  await a.close();

  // Restarted with Riot unreachable and the CDN dead.
  cdn.fail = () => true;
  cdn.hits.length = 0;
  a = await open('skins', { MOCK_PHASE: 'offline' });
  page = a.page;
  await a.nav('collection');
  await page.waitForSelector('[data-skin-card]');
  const o = await find('Kuronami Phantom');
  await o.hover();
  const oh = await playing(page, HOVER);
  await o.click();
  const od = await playing(page, DETAIL);
  await page.evaluate((s) => { document.querySelector(s).currentTime = 2; }, DETAIL);
  await sleep(400);
  const seek = await clipOf(page, DETAIL);
  check('offline after a restart: hover, detail and seeking play the saved clip with no CDN request', !!oh && od === oh && seek.t >= 2 && cdn.hits.length === 0, { hits: cdn.hits.length, seek: seek?.t });
  cdn.fail = null;
  await a.close();
}

async function career() {
  const a = await open('career', { MOCK_SQUAD: '1' });
  const text = () => a.page.evaluate(() => document.querySelector('main').textContent);
  await a.nav('profiles');
  const cold = await a.until(ROWS);
  check('cold Career shows match rows', !!cold, cold?.ms);
  const match = await a.page.evaluate(() => document.querySelector('main [data-focus]').dataset.focus);
  const me = await a.page.evaluate(() => window.sexyval.rpc('accounts:overview').then((o) => o.shownPuuid));
  const others = (await a.rpc('profile:match', match)).rows.map((r) => r.puuid).filter((p) => p !== me);
  const own = await a.page.evaluate(() => document.querySelector('main [data-focus]').textContent);
  let i = 0;
  for (const kind of ['reset', 'json&status=500', 'json&status=429', 'json&status=401', 'malformed']) {
    const who = others[(i += 1)];
    await a.nav('mastery');
    await a.mock(`fault?match=match-history&kind=${kind}&times=40`);
    await a.nav(`profiles:${who}`);
    await sleep(2200);
    const rows = await a.page.evaluate(ROWS);
    const says = await text();
    const honest = rows > 0 || /Trying again|Try again|Loading|loading/.test(says) || (await a.page.evaluate(() => !!document.querySelector('main .skeleton, main [class*="skeleton"]')));
    await a.mock('fault?clear=1');
    const back = rows > 0 ? { ms: 0 } : await a.until(ROWS, 15_000);
    check(`history ${kind}: says so, never "no matches", and recovers by itself`, honest && !/No matches/.test(says) && !!back, back?.ms);
  }
  await a.mock('fault?match=/mmr/v1/players/[^/]*$&kind=json&status=503&times=40');
  await a.nav('mastery');
  await a.nav('profiles');
  await sleep(1500);
  check('own Career keeps its rank and rows while the rank call fails', (await a.page.evaluate(ROWS)) > 3 && !/Unranked/.test(await text()));
  await a.mock('fault?clear=1');
  // Back from a match lands where you were.
  await a.page.evaluate(() => { const m = [...document.querySelectorAll('main, main *')].find((e) => e.scrollHeight > e.clientHeight + 100 && getComputedStyle(e).overflowY !== 'visible'); m.scrollTop = 300; });
  await sleep(200);
  const at = () => a.page.evaluate(() => { const m = [...document.querySelectorAll('main, main *')].find((e) => e.scrollHeight > e.clientHeight + 100 && getComputedStyle(e).overflowY !== 'visible'); return m?.scrollTop; });
  const y = await at();
  const row = a.page.locator('main [data-focus]').nth(6);
  const id = await row.getAttribute('data-focus');
  await row.click();
  await a.page.waitForSelector('[role=dialog]');
  await a.page.keyboard.press('Escape');
  await a.page.waitForSelector('[role=dialog]', { state: 'detached' });
  await sleep(300);
  check('Escape from match details returns to the same row and scroll position', Math.abs((await at()) - y) < 60 && (await a.page.evaluate((x) => document.activeElement?.dataset.focus === x, id)));

  // Second account through the sign-in flow: the first account's rows must be gone before the new name shows.
  await a.mock('latency?ms=300');
  await a.mock('signin?as=alt');
  const added = await a.rpc('accounts:add');
  void a.rpc('accounts:use', added.id).catch(() => undefined);
  let mixed = false;
  let switched = false;
  for (const t0 = Date.now(); Date.now() - t0 < 9000; await sleep(40)) {
    const s = await a.page.evaluate(() => ({ alt: /#ALT/.test(document.querySelector('main').textContent), first: document.querySelector('main [data-focus]')?.textContent }));
    if (s.alt) switched = true;
    if (s.alt && s.first === own) mixed = true;
  }
  check('account switch: the other account never shows the first one’s matches', switched && !mixed);
  await a.mock('latency?ms=0');
  await a.rpc('accounts:use', 'client');
  const home = await a.until((o) => document.querySelector('main [data-focus]')?.textContent === o, 10_000, own);
  check('and switching back shows the first account again', !!home, home?.ms);
  for (const v of ['progress', 'loadout', 'mmr', 'hub', 'mastery', 'profiles']) { await a.nav(v); await sleep(900); }
  await sleep(1500);
  check('no page errors', !a.errors.length, a.errors.slice(0, 2));
  await a.close();

  const b = await open('career', { MOCK_PHASE: 'offline' });
  await b.nav('profiles');
  const saved = await b.until(ROWS, 5000);
  check('offline start shows the saved Career', !!saved, saved?.ms);
  await b.nav('hub');
  await sleep(900);
  const hub = await b.page.evaluate(() => document.querySelector('main').textContent);
  check('offline friends: names, but no online count', /#\d{4}/.test(hub) && !/\d+ online/.test(hub));
  await b.close();
}

async function ui() {
  const a = await open('ui');
  const { page } = a;
  await a.nav('collection');
  await page.waitForSelector('[data-skin-card]', { timeout: 60_000 });
  await page.locator('main button', { hasText: /^Not owned$/ }).click();
  await sleep(300);
  const top = (set) => page.evaluate((v) => { const m = [...document.querySelectorAll('main *')].find((e) => e.scrollHeight > e.clientHeight + 500 && getComputedStyle(e).overflowY === 'auto'); if (v) m.scrollTop = v; return m.scrollTop; }, set);
  await top(1500);
  await sleep(300);
  await a.nav('shop');
  await sleep(500);
  await a.nav('collection');
  await sleep(700);
  check('Collection keeps its filter and place', Math.abs((await top()) - 1500) < 5, await top());
  const views = ['live', 'shop', 'shop:night', 'shop:bundles', 'shop:history', 'collection', 'loadout', 'progress', 'mastery', 'profiles', 'mmr', 'party', 'hub', 'lineups', 'replays', 'settings', 'settings:overlays', 'settings:accounts', 'settings:data', 'settings:network', 'settings:performance', 'settings:boost'];
  const wide = [];
  for (const [w, h] of [[1100, 680], [1366, 768], [1920, 1040]]) {
    await a.size(w, h);
    for (const v of views) {
      await a.nav(v);
      await sleep(180);
      const o = await page.evaluate(() => ({ x: document.documentElement.scrollWidth - innerWidth, nav: (() => { const n = document.querySelector('nav > div.overflow-y-auto'); return n ? n.scrollHeight - n.clientHeight : 0; })() }));
      if (o.x > 0 || o.nav > 0) wide.push(`${v} ${w}x${h} ${JSON.stringify(o)}`);
    }
  }
  check('no screen overflows sideways and the sidebar fits at 1100x680, 1366x768 and 1920x1040', !wide.length, wide.slice(0, 4));
  for (let i = 0; i < 24; i++) await a.size(1100 + (i % 6) * 130, 680 + (i % 4) * 90);
  for (let i = 0; i < 40; i++) await a.nav(views[i % views.length]);
  await sleep(800);
  check('rapid resizing and navigation leave a working page', !!(await page.evaluate(() => document.querySelector('main')?.innerText.length > 20)) && !a.errors.length, a.errors.slice(0, 2));
  await page.keyboard.press('Control+k');
  await page.keyboard.type('night');
  check('typing right after Ctrl+K lands in the search', (await page.locator('[role=dialog] input').inputValue()) === 'night');
  const palette = await page.waitForSelector('[role=dialog]', { timeout: 2000 }).catch(() => null);
  await page.keyboard.press('Escape');
  await sleep(400);
  const left = await page.locator('[role=dialog]').count();
  check('Ctrl+K opens the search and Escape closes it', !!palette && !left, { opened: !!palette, left, dialog: left ? await page.locator('[role=dialog]').first().innerText() : '' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await a.nav('hub');
  await sleep(100);
  check('reduced motion: rows are fully visible at once', await page.evaluate(() => [...document.querySelectorAll('main [data-row]')].every((e) => getComputedStyle(e).opacity === '1')));
  await a.close();
}

for (const [name, run] of Object.entries({ skins, career, ui })) {
  if (only && !only.includes(name)) continue;
  console.log(`\n# ${name}`);
  await run().catch((e) => check(`${name} ran to the end`, false, String(e).slice(0, 300)));
}
server.close();
console.log(`\n${passed} passed, ${failed} failed (mock server, ${process.platform})`);
process.exit(failed ? 1 : 0);
