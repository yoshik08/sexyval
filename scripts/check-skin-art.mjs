// Dev check against the live game data: every skin on valorant-api.com, through SexyVal's own compiled rule
// (dist-electron/shared/skinArt.js), must end up with a real picture, never Riot's placeholder art.
//
//   npm run build:main
//   node scripts/check-skin-art.mjs            # all skins (store skins must pass; Standard ones are reported)
//   node scripts/check-skin-art.mjs --json out.json
//
// For each skin it downloads the candidate pictures in SexyVal's order and checks the bytes (PNG signature,
// size, SHA-256 against PLACEHOLDER_ART), exactly as svasset:// and the web store snapshot do. It fails (exit 1)
// when a store skin has no real picture, when the picture SexyVal shows first for a store skin is a placeholder
// (the yoshik.xyz/val Worker uses that static rule), or when a download fails.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { fetch, EnvHttpProxyAgent } from 'undici';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { skinArtCandidates, PLACEHOLDER_ART } = require(path.join(root, 'dist-electron', 'shared', 'skinArt.js'));
const dispatcher = process.env.HTTPS_PROXY || process.env.https_proxy ? new EnvHttpProxyAgent() : undefined;
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;

async function get(url, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { dispatcher, signal: AbortSignal.timeout(30_000) });
      const data = Buffer.from(await r.arrayBuffer());
      if (r.status === 200) return { status: 200, data };
      if (r.status === 404) return { status: 404, data };
      last = new Error(`HTTP ${r.status}`);
    } catch (e) {
      last = e;
    }
    await new Promise((res) => setTimeout(res, 500 * (i + 1) ** 2));
  }
  return { status: 0, error: String(last?.message ?? last) };
}

const isPlaceholder = (data) => {
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  return PLACEHOLDER_ART.some((p) => p.bytes === data.length && p.sha256 === sha);
};
const pngSize = (data) => (data.length >= 24 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? [data.readUInt32BE(16), data.readUInt32BE(20)] : null);

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

const index = await get('https://valorant-api.com/v1/weapons/skins');
if (index.status !== 200) throw new Error(`valorant-api.com/v1/weapons/skins: ${index.status || index.error}`);
const skins = JSON.parse(index.data.toString('utf8')).data;
const started = Date.now();
let done = 0;

const results = await pool(skins, 12, async (s) => {
  const store = !!s.contentTierUuid;
  const candidates = skinArtCandidates(s);
  const tried = [];
  let chosen = null;
  for (const url of candidates) {
    const r = await get(url);
    const t = { url, status: r.status, bytes: r.data?.length, error: r.error };
    if (r.status === 200) {
      t.placeholder = isPlaceholder(r.data);
      t.png = pngSize(r.data);
    }
    tried.push(t);
    if (r.status === 200 && !t.placeholder && t.png) {
      chosen = t;
      break;
    }
  }
  if (++done % 200 === 0) process.stderr.write(`  ${done}/${skins.length}\n`);
  return { name: s.displayName, uuid: s.uuid, store, candidates: candidates.length, chosenIndex: chosen ? tried.indexOf(chosen) : -1, chosen, tried };
});

const store = results.filter((r) => r.store);
const standard = results.filter((r) => !r.store);
const noReal = store.filter((r) => r.chosenIndex < 0);
const firstIsPlaceholder = store.filter((r) => r.tried[0]?.placeholder);
const failedDownloads = results.flatMap((r) => r.tried.filter((t) => t.status !== 200 && t.status !== 404).map((t) => ({ name: r.name, ...t })));
const notPng = results.flatMap((r) => r.tried.filter((t) => t.status === 200 && !t.png).map((t) => ({ name: r.name, url: t.url })));
const placeholdersSkipped = results.flatMap((r) => r.tried.filter((t) => t.placeholder).map((t) => `${r.name}: ${t.url}`));
const usedFallback = results.filter((r) => r.chosenIndex > 0);

console.log(`Checked ${results.length} skins (${store.length} store, ${standard.length} Standard / placeholder entries) in ${Math.round((Date.now() - started) / 1000)} s`);
console.log(`  store skins with a real picture:            ${store.length - noReal.length}/${store.length}`);
console.log(`  store skins whose first pick is Riot's X:   ${firstIsPlaceholder.length}`);
console.log(`  skins that needed a fallback picture:       ${usedFallback.length}${usedFallback.length ? ` (${usedFallback.map((r) => r.name).join(', ')})` : ''}`);
console.log(`  Standard skins without any real picture:    ${standard.filter((r) => r.chosenIndex < 0).map((r) => r.name).join(', ') || 'none'}`);
console.log(`  placeholder downloads refused:              ${placeholdersSkipped.length}`);
console.log(`  downloads that failed (not 200/404):        ${failedDownloads.length}`);
console.log(`  200 answers that were not a PNG:            ${notPng.length}`);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 1));

const problems = [
  ...noReal.map((r) => `NO REAL PICTURE: ${r.name} (${r.uuid})`),
  ...firstIsPlaceholder.map((r) => `FIRST PICK IS A PLACEHOLDER: ${r.name}: ${r.tried[0].url}`),
  ...failedDownloads.map((f) => `DOWNLOAD FAILED: ${f.name}: ${f.url} (${f.status || f.error})`),
  ...notPng.map((f) => `NOT A PNG: ${f.name}: ${f.url}`),
];
for (const p of problems) console.log(p);
console.log(problems.length ? `FAIL: ${problems.length} problem(s)` : 'PASS: every store skin shows a real picture first, and no placeholder is ever picked');
process.exit(problems.length ? 1 : 0);
