/* global document, getComputedStyle, HTMLInputElement, requestAnimationFrame */
// Paired desktop measurements: the same steps against two built trees (a baseline checkout and this one), alternating,
// each run in its own profile and temp folder, against the built-in mock Riot server.
//
//   node scripts/desktop-perf.mjs --cdn <dir with clip.mp4 c.pem k.pem> --runs 5 baseline=<tree> candidate=<tree> [--out file]
//
// Skin clips come from a local HTTPS server standing in for Riot's CDN (Chromium's --host-resolver-rules, so neither
// build needs a code change), which also counts the requests. Game art comes from valorant-api.com as usual, unless
// the profile already has it. The catalog is copied from --seed so a slow catalog download never counts as app time.
// Numbers describe the machine this ran on: only Windows numbers say anything about Windows.
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright');

const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const trees = argv.filter((a) => /^\w+=/.test(a)).map((a) => [a.slice(0, a.indexOf('=')), path.resolve(a.slice(a.indexOf('=') + 1))]);
const runs = Number(opt('runs', 5));
const cdnDir = path.resolve(opt('cdn', 'cdn'));
const seed = opt('seed');
const latency = Number(opt('latency', 120));
const work = path.resolve(opt('work', os.tmpdir()));
const only = opt('only');

// ---- the CDN stand-in: clip.mp4 padded to a realistic size, 25 MB/s, Range supported ----
const clip = readFileSync(path.join(cdnDir, 'clip.mp4'));
const PAD = 12 * 1024 * 1024;
const free = Buffer.alloc(PAD);
free.writeUInt32BE(PAD, 0);
free.write('free', 4);
const media = Buffer.concat([clip, free]);
let cdnHits = [];
const cdn = https.createServer({ key: readFileSync(path.join(cdnDir, 'k.pem')), cert: readFileSync(path.join(cdnDir, 'c.pem')) }, (req, res) => {
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const start = m ? Number(m[1]) : 0;
  const end = m && m[2] ? Math.min(Number(m[2]), media.length - 1) : media.length - 1;
  const hit = { at: Date.now(), path: req.url, range: req.headers.range, sent: 0 };
  cdnHits.push(hit);
  res.writeHead(m ? 206 : 200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(m ? { 'Content-Range': `bytes ${start}-${end}/${media.length}` } : {}) });
  let at = start;
  const step = () => {
    if (res.destroyed) return;
    if (at > end) return res.end();
    const chunk = media.subarray(at, Math.min(end + 1, at + 256 * 1024));
    at += chunk.length;
    hit.sent += chunk.length;
    res.write(chunk, () => setTimeout(step, 10));
  };
  setTimeout(step, 40);
});
await new Promise((r) => cdn.listen(0, '127.0.0.1', r));
const cdnPort = cdn.address().port;

const median = (a) => { const s = a.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const pct = (a, p) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const du = (d) => { let n = 0; if (!existsSync(d)) return 0; for (const e of readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); try { n += e.isDirectory() ? du(f) : statSync(f).size; } catch { /* gone */ } } return n; };

async function open(tree, profile, tmp) {
  const env = { ...process.env, MOCK: '1', MOCK_PHASE: 'noval', SEXYVAL_USER_DATA: profile, TMPDIR: tmp, TEMP: tmp, TMP: tmp, ELECTRON_DISABLE_SANDBOX: process.getuid?.() === 0 ? '1' : '' };
  delete env.ELECTRON_RUN_AS_NODE;
  if (!env.ELECTRON_DISABLE_SANDBOX) delete env.ELECTRON_DISABLE_SANDBOX;
  const t0 = Date.now();
  const app = await _electron.launch({ cwd: tree, executablePath: require('electron'), env, args: ['.', `--host-resolver-rules=MAP valorant.dyn.riotcdn.net 127.0.0.1:${cdnPort}`, '--ignore-certificate-errors', '--no-proxy-server', '--autoplay-policy=no-user-gesture-required'] });
  let win;
  for (;;) {
    win = app.windows().find((w) => w.url().startsWith('app://sexyval/index.html'));
    if (win) break;
    await sleep(5);
  }
  const lock = path.join(tmp, 'sexyval-mock', 'lockfile');
  let base;
  for (let i = 0; i < 400 && !base; i++) {
    try { const p = readFileSync(lock, 'utf8').split(':'); base = `http://127.0.0.1:${p[2]}`; } catch { await sleep(10); }
  }
  if (base) await fetch(`${base}/__mock/latency?ms=${latency}`).catch(() => undefined);
  return { app, win, t0, base };
}
const requests = async (base) => (await (await fetch(`${base}/__mock/requests`)).json()).recent.filter((r) => !r.includes('/__mock/'));
/** Runs `js` (a function source returning truthy) every frame in the page; resolves with ms since `from` (page clock). */
const until = (win, js, timeout = 45_000) => win.evaluate(([src, t]) => new Promise((ok) => { const f = new Function(`return (${src})()`); const t0 = performance.now(); const go = () => { let v; try { v = f(); } catch { v = null; } if (v) ok(performance.now() - t0); else if (performance.now() - t0 > t) ok(null); else requestAnimationFrame(go); }; go(); }), [js, timeout]);
const ROWS = `() => [...document.querySelectorAll('main button, main [role=button]')].filter((b) => /\\d+\\s*\\/\\s*\\d+\\s*\\/\\s*\\d+/.test(b.textContent)).length > 0`;
const nav = (win, id) => win.evaluate((v) => document.querySelector(`[data-nav="${v}"]`).click(), id);
const FRAME = `() => { const v = [...document.querySelectorAll('video')].find((x) => x.readyState >= 2 && x.currentTime > 0); return !!v; }`;
const scroll = (win, sel) => win.evaluate((s) => new Promise((ok) => {
  const el = [...document.querySelectorAll(s)].filter((e) => e.scrollHeight > e.clientHeight + 200 && getComputedStyle(e).overflowY !== 'hidden').sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0];
  if (!el) return ok(null);
  const d = []; let last = performance.now(); let n = 0;
  const step = (t) => { d.push(t - last); last = t; el.scrollTop += 60; if (++n < 120) requestAnimationFrame(step); else ok(d.slice(2)); };
  requestAnimationFrame(step);
}), sel);

async function session(tree, profile, tmp, kind) {
  const m = {};
  const { app, win, t0, base } = await open(tree, profile, tmp);
  try {
    await win.waitForSelector('[data-nav="live"]', { timeout: 30_000 });
    const paint = await win.evaluate(async () => { for (let i = 0; i < 200; i++) { const e = performance.getEntriesByName('first-contentful-paint')[0]; if (e) return performance.timeOrigin + e.startTime; await new Promise((r) => setTimeout(r, 10)); } return null; });
    m.launch = (await win.evaluate(() => performance.timeOrigin)) - t0;
    m.firstPaint = paint ? paint - t0 : null;
    await until(win, `() => document.querySelector('main')?.innerText.length > 20`);
    m.usable = Date.now() - t0;
    const c0 = Date.now();
    await nav(win, 'profiles');
    m.careerRows = (await until(win, ROWS)) == null ? null : Date.now() - c0;
    await sleep(Math.max(0, 6000 - (Date.now() - t0)));
    m.requests6s = (await requests(base)).length;
    m.careerScroll = await scroll(win, 'main div');
    await nav(win, 'live');
    await sleep(400);
    let before = (await requests(base)).length;
    const r0 = Date.now();
    await nav(win, 'profiles');
    m.reopenRows = (await until(win, ROWS)) == null ? null : Date.now() - r0;
    await sleep(1500);
    m.reopenRequests = (await requests(base)).length - before;
    // Collection: every visible tile's art decoded.
    const a0 = Date.now();
    await nav(win, 'collection');
    await until(win, `() => document.querySelectorAll('[data-skin-card]').length > 3`, 60_000);
    m.collectionTiles = Date.now() - a0;
    const ok = await until(win, `() => { const v = [...document.querySelectorAll('[data-skin-card] img')].filter((i) => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }); return v.length > 3 && v.every((i) => i.complete && i.naturalWidth > 0); }`, 60_000);
    m.artwork = ok == null ? null : Date.now() - a0;
    // Hover the first tile with a clip.
    cdnHits = [];
    await win.evaluate(() => { const s = [...document.querySelectorAll('main input')].find((i) => /search/i.test(i.placeholder)); if (!s) return; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, 'Kuronami'); s.dispatchEvent(new Event('input', { bubbles: true })); });
    await until(win, `() => { const c = [...document.querySelectorAll('[data-skin-card]')]; return c.length > 0 && c.length < 12 && c.every((x) => /kuronami/i.test(x.textContent)); }`, 8000);
    const tile = win.locator('[data-skin-card]').first();
    const box = await tile.boundingBox();
    const h0 = Date.now();
    await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    m.hoverFrame = (await until(win, FRAME, 6_000)) == null ? null : Date.now() - h0;
    await sleep(700);
    const d0 = Date.now();
    await tile.click();
    await until(win, `() => !!document.querySelector('[role=dialog] video')`, 5000);
    const DF = FRAME.replace("'video'", "'[role=dialog] video'");
    m.detailFrame = (await until(win, DF, 6_000)) == null ? null : Date.now() - d0;
    await sleep(2500);
    await win.keyboard.press('Escape');
    await win.mouse.move(2, 400);
    await sleep(900);
    const hitsBefore = cdnHits.length;
    const p0 = Date.now();
    await win.evaluate(() => document.querySelector('[data-skin-card]').click());
    await until(win, `() => !!document.querySelector('[role=dialog] video')`, 5000);
    m.detailReplay = (await until(win, DF, 6_000)) == null ? null : Date.now() - p0;
    await sleep(500);
    m.replayCdnRequests = cdnHits.length - hitsBefore;
    m.cdnRequests = cdnHits.length;
    m.cdnMB = Math.round(cdnHits.reduce((n, h) => n + h.sent, 0) / 1048576);
    await win.keyboard.press('Escape');
    await sleep(400);
    await win.evaluate(() => { const s = [...document.querySelectorAll('main input')].find((i) => /search/i.test(i.placeholder)); if (!s) return; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, ''); s.dispatchEvent(new Event('input', { bubbles: true })); });
    await sleep(800);
    m.collectionScroll = await scroll(win, 'main div');
    m.memoryMB = await app.evaluate(({ app: a }) => Math.round(a.getAppMetrics().reduce((n, p) => n + p.memory.workingSetSize, 0) / 1024));
    await sleep(600);
  } catch (e) {
    m.error = String(e).slice(0, 300);
  } finally {
    await Promise.race([app.close(), sleep(12_000)]).catch(() => undefined);
    try { app.process().kill('SIGKILL'); } catch { /* already gone */ }
  }
  m.diskMB = Math.round(du(profile) / 1048576);
  m.kind = kind;
  return m;
}

const results = Object.fromEntries(trees.map(([n]) => [n, { cold: [], warm: [] }]));
for (let i = 0; i < runs; i++) {
  // Alternate the order so drift (thermal, page cache) never favours one side.
  for (const [name, tree] of i % 2 ? [...trees].reverse() : trees) {
    if (only && only !== name) continue;
    const dir = mkdtempSync(path.join(work, `sv-${name}-`));
    const profile = path.join(dir, 'profile');
    const tmp = path.join(dir, 'tmp');
    mkdirSync(tmp, { recursive: true });
    mkdirSync(profile, { recursive: true });
    if (seed) cpSync(seed, profile, { recursive: true });
    for (const kind of ['cold', 'warm']) {
      const m = await session(tree, profile, tmp, kind);
      results[name][kind].push(m);
      const brief = { ...m, careerScroll: undefined, collectionScroll: undefined };
      console.error(`${name} ${kind} #${i + 1} ${JSON.stringify(brief)}`);
    }
    rmSync(dir, { recursive: true, force: true }); // this run's own temp profile
  }
}
const keys = ['launch', 'firstPaint', 'usable', 'careerRows', 'reopenRows', 'reopenRequests', 'requests6s', 'collectionTiles', 'artwork', 'hoverFrame', 'detailFrame', 'detailReplay', 'replayCdnRequests', 'cdnRequests', 'cdnMB', 'memoryMB', 'diskMB'];
const summary = {};
for (const [name, r] of Object.entries(results)) {
  summary[name] = {};
  for (const kind of ['cold', 'warm']) {
    const o = (summary[name][kind] = { n: r[kind].length, errors: r[kind].filter((x) => x.error).map((x) => x.error) });
    for (const k of keys) o[k] = median(r[kind].map((x) => x[k])) == null ? null : Math.round(median(r[kind].map((x) => x[k])));
    for (const k of ['careerScroll', 'collectionScroll']) {
      const all = r[kind].flatMap((x) => x[k] ?? []);
      o[k] = all.length ? { frames: all.length, p50: +pct(all, 0.5).toFixed(1), p95: +pct(all, 0.95).toFixed(1), over50: all.filter((x) => x > 50).length } : null;
    }
  }
}
const report = { at: new Date().toISOString(), platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model, cores: os.cpus().length, runs, latency, summary, results };
if (opt('out')) writeFileSync(opt('out'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(summary, null, 1));
cdn.close();
process.exit(0);
