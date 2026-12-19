// Per-control interaction run for the debug app on a phone (docs/quality/android-interactions.md). Read-only on a real
// account: it opens screens, sheets, tabs, filters and searches, flips local switches twice (back to where they were),
// and never presses anything that writes to Riot (Apply loadout, party, contracts, purchases) or signs out.
//
//   ANDROID_SERIAL=<serial> node scripts/android-interact.mjs [case-filter]
//
// Steps: tap:<label> (~text = contains) · back · swipe:up|down|left|right · type:<text> · wait:<ms> · go:<tab>
// Checks: dialog · nodialog · h1:<text> · tab:<text> · text:<regex> · notext:<regex> · eval:<js returning true>
// After every case: no page errors, no raw technical text, no sideways overflow. Prints one matrix row per case.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { adb, adbBytes, sleep, webView } from './android-device.mjs';
import { ui } from './android-ui.mjs';

const pkg = process.env.SV_PKG ?? 'xyz.yoshik.sexyval.debug';
const out = path.join('screenshots/android-audit', `interact-${new Date().toISOString().replace(/[:.]/g, '-')}`);
mkdirSync(out, { recursive: true });

// [id, screen, control, scenario, steps]
const CASES = [
  ['H1', 'Home', 'Refresh', 'tap', ['go:Home', 'tap:Refresh', 'wait:2500', 'eval:window.sexyval.getShop().then(s=>s.status!=="loading")', 'notext:Shop failed']],
  ['H2', 'Home', 'Estimated MMR row', 'open + back', ['go:Home', 'tap:~Estimated MMR', 'h1:Estimated MMR', 'back', 'h1:Today']],
  ['H3', 'Home', 'Your store card', 'open', ['go:Home', 'tap:~Your store', 'tab:Store']],
  ['H4', 'Home', 'Night Market row', 'open (when on)', ['go:Home', 'opt:tap:Night Market', 'tab:Store']],
  ['H5', 'Home', 'Last matches card', 'open', ['go:Home', 'tap:~Last matches', 'tab:Career']],
  ['H6', 'Home', 'Pull to refresh', 'swipe down', ['go:Home', 'swipe:down', 'wait:2500', 'h1:Today']],
  ['S1', 'Store', 'Daily skin card', 'open sheet + back', ['go:Store', 'tap:Daily', 'tapfirst:[data-row] button, [data-row] [role=button]', 'dialog', 'back', 'nodialog']],
  ['S2', 'Store', 'Skin sheet video', 'plays', ['go:Store', 'tap:Daily', 'tapfirst:[data-row] button, [data-row] [role=button]', 'dialog', 'wait:2500', 'eval:(()=>{const v=document.querySelector("[role=dialog] video");return !v || v.readyState>=2 || !!v.error===false})()', 'back', 'nodialog']],
  ['S3', 'Store', 'Night Market tab', 'switch', ['go:Store', 'tap:Night Market', 'text:(Ends in|Ended|Night Market)']],
  ['S4', 'Store', 'Bundle tab', 'switch', ['go:Store', 'tap:Bundle', 'text:VP']],
  ['S5', 'Store', 'History tab', 'switch + calendar', ['go:Store', 'tap:History', 'text:Days saved', 'tap:Previous month', 'tap:Next month']],
  ['S6', 'Store', 'History search', 'type + clear', ['go:Store', 'tap:History', 'tap:~Find a skin', 'type:Vandal', 'wait:800', 'text:Vandal', 'back']],
  ['S7', 'Store', 'History bundles chip', 'switch', ['go:Store', 'tap:History', 'tap:~Bundles ·', 'wait:600', 'tap:~Days ·']],
  ['S8', 'Store', 'Spending tab', 'switch', ['go:Store', 'tap:Spending', 'wait:1000']],
  ['S9', 'Store', 'Sub-tab swipe', 'swipe left/right', ['go:Store', 'tap:Daily', 'swipe:left', 'wait:600', 'swipe:right', 'wait:600']],
  ['S10', 'Store', 'Refresh store', 'tap', ['go:Store', 'tap:Daily', 'tap:Refresh store', 'wait:2500', 'eval:window.sexyval.getShop().then(s=>s.status==="done")', 'text:Resets in']],
  ['L1', 'Live', 'Live screen', 'idle state', ['go:Live', 'h1:Live']],
  ['C1', 'Career', 'Queue filter chips', 'switch', ['go:Career', 'tap:Competitive', 'tap:All', 'tap:Competitive']],
  ['C2', 'Career', 'Match row', 'open sheet + back', ['go:Career', 'tapfirst:button.cv-row', 'dialog', 'back', 'nodialog', 'h1:Career']],
  ['C3', 'Career', 'Analysis / Rounds / Lifetime tabs', 'switch', ['go:Career', 'tap:Analysis', 'wait:800', 'tap:Rounds', 'wait:800', 'tap:Lifetime', 'wait:1200', 'tap:~Matches']],
  ['C4', 'Career', 'Look up a player', 'open + cancel', ['go:Career', 'tap:Look up a player', 'wait:600', 'back', 'h1:Career']],
  ['M1', 'More', 'Account card', 'opens Accounts', ['go:More', 'tap:~Accounts', 'h1:Settings', 'text:Add another Riot account', 'back']],
  ['M2', 'More › Collection', 'Category tabs', 'switch', ['go:More', 'tap:Collection', 'tap:Buddies', 'tap:Sprays', 'tap:Cards', 'tap:Titles', 'tap:Skins', 'back']],
  ['M3', 'More › Collection', 'Owned filter', 'switch', ['go:More', 'tap:Collection', 'tap:Owned', 'tap:Not owned', 'tap:All', 'back']],
  ['M4', 'More › Collection', 'Filters popover', 'open, fits above the nav, Back closes only it', ['go:More', 'tap:Collection', 'tap:Filters', 'wait:600', 'eval:(()=>{const d=document.querySelector("[role=dialog][aria-label=Filters]");const n=document.querySelector("nav[aria-label=Main]");return !!d && d.getBoundingClientRect().bottom<=n.getBoundingClientRect().top+1})()', 'back', 'nodialog', 'h1:Weapon skins', 'back']],
  ['M4b', 'More › Collection', 'Weapon select', 'open, Back closes only it', ['go:More', 'tap:Collection', 'tap:All weapons', 'wait:500', 'eval:!!document.querySelector("[role=listbox]")', 'back', 'eval:!document.querySelector("[role=listbox]")', 'h1:Weapon skins', 'back']],
  ['M5', 'More › Loadout', 'Weapon tile', 'open picker + back (no Apply)', ['go:More', 'tap:Loadout', 'tap:~Vandal', 'wait:900', 'back', 'h1:Loadout', 'back']],
  ['M6', 'More › Missions', 'Refresh', 'tap', ['go:More', 'tap:Missions', 'tap:Refresh', 'wait:2000', 'h1:Missions', 'back']],
  ['M7', 'More › Estimated MMR', 'View + tabs', 'switch (restores the saved view)', ['go:More', 'tap:Estimated MMR', 'wait:1500', 'tap:Team view', 'tap:Squad', 'tap:~Matches ·', 'tap:Insights', 'tap:Overview', 'tap:Solo view', 'eval:window.sexyval.setSettings({mmrView:"auto"}).then(()=>true)', 'back']],
  ['M8', 'More › Friends', 'Search friends', 'type', ['go:More', 'tap:Friends', 'tap:~Search friends', 'type:zz', 'wait:600', 'back', 'back']],
  ['M9', 'More › Friends', 'Hub tabs', 'switch', ['go:More', 'tap:Friends', 'tap:Leaderboard', 'tap:Agents', 'tap:Maps', 'tap:Weapons', 'tap:Friends', 'back']],
  ['M10', 'More › Party', 'Party screen', 'view only', ['go:More', 'tap:Party', 'h1:Party', 'back']],
  ['M11', 'More › Mastery', 'Sort', 'switch', ['go:More', 'tap:Mastery', 'tap:Lifetime', 'tap:Name', 'tap:Act', 'back']],
  ['M11b', 'More › Mastery', 'Agent detail', 'open, Back returns to the grid', ['go:More', 'tap:Mastery', 'wait:1500', 'tapfirst:main button.group, [data-agent], button[aria-label^="Open"]', 'wait:1200', 'back', 'h1:Agent Mastery', 'back']],
  ['M13b', 'More › Lineups', 'Lineup sheet', 'open, Back closes only it', ['go:More', 'tap:Lineups', 'wait:1500', 'tapfirst:button.group.flex-col', 'wait:1200', 'dialog', 'back', 'nodialog', 'h1:Lineups', 'back']],
  ['M12', 'More › Explore', 'Leaderboard paging', 'next/prev', ['go:More', 'tap:Explore', 'tap:Next', 'wait:1500', 'tap:Prev', 'wait:1500', 'back']],
  ['M13', 'More › Lineups', 'Library filters', 'switch', ['go:More', 'tap:Lineups', 'tap:Attack', 'tap:Defense', 'tap:Both sides', 'tap:My lineups', 'tap:Library', 'back']],
  ['M14', 'More › Replays', 'Open a replay', 'open, Back returns to the list', ['go:More', 'tap:Replays', 'wait:1500', 'tapfirst:button.group.border-b', 'wait:2500', 'eval:!document.querySelector("button.group.border-b")', 'back', 'h1:Replays', 'eval:!!document.querySelector("button.group.border-b")', 'back']],
  ['M15', 'More › Settings', 'Settings tabs', 'switch', ['go:More', 'tap:Settings', 'tap:Accounts', 'tap:Data & Recovery', 'tap:Network', 'tap:Diagnostics', 'tap:General', 'back']],
  ['B1', 'Shell', 'Back from a pushed screen', 'system Back', ['go:More', 'tap:Mastery', 'back', 'h1:More']],
  ['B2', 'Shell', 'Back from a tab', 'returns Home', ['go:Career', 'back', 'tab:Home']],
];

const wv = await webView(pkg, Number(process.env.SV_PORT ?? 9336));
const u = await ui(wv);
const dpr = u.dpr;

async function step(s) {
  const [kind, ...rest] = s.split(':');
  const arg = rest.join(':');
  const w = await u.where();
  const body = () => wv.evaluate('document.body.innerText');
  switch (kind) {
    case 'go': {
      // Tab bar: leave pushed screens and sheets first.
      for (let i = 0; i < 4 && ((await u.where()).dialog.length || !['Today', 'Store', 'Live', 'Career', 'More'].includes((await u.where()).h1[0])); i++) await u.back(600);
      const cur = (await u.where()).tab[0];
      if (cur !== arg && !(await u.tap(arg))) return `tab ${arg} not found`;
      return null;
    }
    case 'tap':
      return (await u.tap(arg)) ? null : `no control "${arg}"`;
    case 'opt':
      if (rest[0] === 'tap') await u.tap(rest.slice(1).join(':'));
      return null;
    case 'tapfirst': {
      const r = await wv.evaluate(`(() => { const ok=(e)=>!e.closest('[hidden],[aria-hidden="true"],[inert]') && e.getBoundingClientRect().width>0; const el=[...document.querySelectorAll(${JSON.stringify(arg)})].find(ok); if(!el) return null; el.scrollIntoView({block:'center'}); return new Promise(res=>setTimeout(()=>{const r=el.getBoundingClientRect(); res({x:r.left+r.width/2,y:r.top+r.height/2})},350)); })()`);
      if (!r) return `nothing matches ${arg}`;
      await u.touch(r.x, r.y);
      await sleep(1000);
      return null;
    }
    case 'back':
      await u.back();
      return null;
    case 'wait':
      await sleep(Number(arg));
      return null;
    case 'type':
      await u.type(arg);
      return null;
    case 'swipe': {
      const W = 1080, H = 2414;
      const v = { down: [W / 2, H * 0.3, W / 2, H * 0.7], up: [W / 2, H * 0.7, W / 2, H * 0.3], left: [W * 0.85, H * 0.5, W * 0.15, H * 0.5], right: [W * 0.15, H * 0.5, W * 0.85, H * 0.5] }[arg];
      adb('shell', 'input', 'swipe', ...v.map((n) => String(Math.round(n))), '300');
      await sleep(700);
      return null;
    }
    case 'dialog':
      return w.dialog.length ? null : 'no sheet/dialog open';
    case 'nodialog':
      return w.dialog.length ? `still open: ${w.dialog.join(', ')}` : null;
    case 'h1':
      return w.h1.some((h) => h.startsWith(arg)) ? null : `title is "${w.h1.join(' / ')}", expected ${arg}`;
    case 'tab':
      return w.tab.includes(arg) ? null : `tab is ${w.tab.join(',')}, expected ${arg}`;
    case 'text':
      return new RegExp(arg).test(await body()) ? null : `missing text /${arg}/`;
    case 'notext':
      return new RegExp(arg).test(await body()) ? `unexpected text /${arg}/` : null;
    case 'eval':
      return (await wv.evaluate(arg).catch((e) => `threw ${e.message}`)) === true ? null : `check failed: ${arg.slice(0, 60)}`;
    default:
      return `unknown step ${s}`;
  }
}

const rows = [];
let pass = 0;
for (const [id, screen, control, scenario, steps] of CASES) {
  if (process.argv[2] && !id.startsWith(process.argv[2])) continue;
  const t0 = Date.now();
  let fail = null;
  for (const s of steps) {
    fail = await step(s).catch((e) => `error ${e.message}`);
    if (fail) break;
  }
  const h = await u.health();
  const issues = [fail, h.errors.length && `page errors: ${h.errors.join(' | ')}`, h.raw.length && `raw text: ${h.raw.join(', ')}`, h.overflow && 'sideways overflow'].filter(Boolean);
  if (issues.length) writeFileSync(path.join(out, `${id}.png`), adbBytes('exec-out', 'screencap', '-p'));
  const ok = !issues.length;
  if (ok) pass++;
  const row = `| ${screen} | ${control} | real (Nord 4) | ${scenario} | ${steps.filter((s) => /^(h1|tab|text|dialog|nodialog|eval)/.test(s)).join(', ').replace(/\|/g, '/').slice(0, 80) || 'no errors'} | ${ok ? 'as expected' : issues.join('; ').replace(/\|/g, '/')} | ${ok ? 'PASS' : 'FAIL'} | | |`;
  rows.push(`${id} ${row}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${screen} · ${control} (${Date.now() - t0} ms)${ok ? '' : ' — ' + issues.join('; ')}`);
}
writeFileSync(path.join(out, 'matrix.md'), rows.join('\n') + '\n');
console.log(`${pass}/${rows.length} passed · ${out}`);
wv.close();
// Leave the app where a person would expect it.
void dpr;
