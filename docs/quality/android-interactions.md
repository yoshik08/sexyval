# Android audit: interaction inventory and coverage

## Inventory (from the source, 2026-12-18)

Phone-reachable UI: `renderer/src/shell/MobileShell.tsx`, `renderer/src/mobile/*`, `renderer/src/components/mobile/*`,
`renderer/src/screens/mobile/*`, the desktop screens the phone shell routes to (Live, Collection, Loadout, Progress,
Party, Mmr, Hub, Lineups, Replays, Mastery, Settings, Profiles, Spending, StoreArchive) and the shared components they
render. A static scan for interaction handlers (`onClick`, `onChange`, `onPointerDown`, `onTouchStart`, `onSubmit`,
`onInput`, `onKeyDown`, …) finds **383 handler sites in 42 files**. Sites inside `.map()` render one control per row
(skins, matches, friends, lineups), so the runtime count is higher and data-dependent. Native surfaces outside the
WebView: Store and Night Market widgets (tap zones, refresh), notifications (store, friends, updates, account, match
found, agent select; tap → `nav`), app shortcuts (Store, Night Market, Live, Career), the Riot sign-in screen, the
update dialog, the share sheet, Live watch's Stop action.

**Screens and destinations (20):** Home · Store (Daily, Night Market, Bundle(s), History, Spending) · Live · Career
(Matches, Analysis, Rounds, Lifetime, player lookup, match sheet) · More (account card, 10 tiles, Settings) ·
Collection · Loadout · Missions · Estimated MMR · Friends/Explore (Hub: Friends, Leaderboard, Agents, Maps, Weapons) ·
Party · Mastery · Lineups · Replays · Settings (General, Accounts, Data & Recovery, Network, Diagnostics).

## What was exercised

| Run | Where | Scope | Result |
| --- | --- | --- | --- |
| `scripts/android-walk.mjs` | Nord 4, real account | all 20 routes: interactive count, overflow, touch targets, clipped/raw text, page errors | 20/20 reached; no page errors, overflow or raw text |
| `scripts/android-walk.mjs` at 130 % font | emulator + mock | same 20 routes, Live caught in a match | 20/20 clean |
| `scripts/android-interact.mjs` | Nord 4, real account | 41 cases: 69 distinct labelled controls, 6 row controls (skin card, match row, replay, agent, lineup, video), 3 swipes, 2 text inputs, Back on every pushed layer | **41/41** (after AND-010, AND-011 fixes) |
| `scripts/android-accounts-stress.mjs` | emulator + mock, 2 accounts | 13 multi-account scenarios incl. widget files | 13/13 (after AND-008, AND-013 fixes) |
| `scripts/android-widget-e2e.mjs` | emulator + mock | widget refresh with the app closed, watchlist notification, 3 sizes, no token in logcat | 11/11 |
| `scripts/android-smoke.mjs` | emulator, R8 release APK | launch, sign-in screen, native Riot screen, Back | 6/6 |
| `scripts/android-update-e2e.mjs` | emulator | feed, download + checks, notification, install dialog, new version runs | 9/9 (first run's install timed out on the emulator; rerun passed) |

**Coverage, honestly:** of the 383 static handler sites, the runs above drove the ones behind the 20 routes, the 69
labelled controls and 6 row types listed in the matrix; writes to Riot (Apply loadout, party/queue actions, contract
activation, friend requests), purchases and sign-out were deliberately not pressed on the real account. Not exercised
on a device: account removal, Sign in again on the real account, vault export/import, spending import from Riot's
page, the update path from GitHub (only the local feed), Live agent select/in-match on a real game (mock only), the
Night Market and Store widgets placed on the Nord 4's launcher, notification taps from a real notification.

## Coverage matrix (Nord 4, real account, `android-interact.mjs`, 2026-12-18 build 910162b)

| ID | Screen | Control | Account | Scenario | Expected | Actual | Status | Fix | Retest |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Home | Refresh | real (Nord 4) | tap | eval:window.sexyval.getShop().then(s=>s.status!=="loading") | as expected | PASS | AND-006 | PASS after fix |
| H2 | Home | Estimated MMR row | real (Nord 4) | open + back | h1:Estimated MMR, h1:Today | as expected | PASS | | |
| H3 | Home | Your store card | real (Nord 4) | open | tab:Store | as expected | PASS | | |
| H4 | Home | Night Market row | real (Nord 4) | open (when on) | tab:Store | as expected | PASS | | |
| H5 | Home | Last matches card | real (Nord 4) | open | tab:Career | as expected | PASS | | |
| H6 | Home | Pull to refresh | real (Nord 4) | swipe down | h1:Today | as expected | PASS | | |
| S1 | Store | Daily skin card | real (Nord 4) | open sheet + back | dialog, nodialog | as expected | PASS | | |
| S2 | Store | Skin sheet video | real (Nord 4) | plays | dialog, eval:(()=>{const v=document.querySelector("[role=dialog] video");return  | as expected | PASS | | |
| S3 | Store | Night Market tab | real (Nord 4) | switch | text:(Ends in/Ended/Night Market) | as expected | PASS | | |
| S4 | Store | Bundle tab | real (Nord 4) | switch | text:VP | as expected | PASS | | |
| S5 | Store | History tab | real (Nord 4) | switch + calendar | text:Days saved | as expected | PASS | | |
| S6 | Store | History search | real (Nord 4) | type + clear | text:Vandal | as expected | PASS | | |
| S7 | Store | History bundles chip | real (Nord 4) | switch | no errors | as expected | PASS | | |
| S8 | Store | Spending tab | real (Nord 4) | switch | no errors | as expected | PASS | | |
| S9 | Store | Sub-tab swipe | real (Nord 4) | swipe left/right | no errors | as expected | PASS | | |
| S10 | Store | Refresh store | real (Nord 4) | tap | eval:window.sexyval.getShop().then(s=>s.status==="done"), text:Resets in | as expected | PASS | AND-007 | PASS after fix |
| L1 | Live | Live screen | real (Nord 4) | idle state | h1:Live | as expected | PASS | | |
| C1 | Career | Queue filter chips | real (Nord 4) | switch | no errors | as expected | PASS | | |
| C2 | Career | Match row | real (Nord 4) | open sheet + back | dialog, nodialog, h1:Career | as expected | PASS | | |
| C3 | Career | Analysis / Rounds / Lifetime tabs | real (Nord 4) | switch | no errors | as expected | PASS | | |
| C4 | Career | Look up a player | real (Nord 4) | open + cancel | h1:Career | as expected | PASS | | |
| M1 | More | Account card | real (Nord 4) | opens Accounts | h1:Settings, text:Add another Riot account | as expected | PASS | | |
| M2 | More › Collection | Category tabs | real (Nord 4) | switch | no errors | as expected | PASS | | |
| M3 | More › Collection | Owned filter | real (Nord 4) | switch | no errors | as expected | PASS | | |
| M4 | More › Collection | Filters popover | real (Nord 4) | open, fits above the nav, Back closes only it | eval:(()=>{const d=document.querySelector("[role=dialog][aria-label=Filters]");c | as expected | PASS | AND-010 | PASS after fix |
| M4b | More › Collection | Weapon select | real (Nord 4) | open, Back closes only it | eval:!!document.querySelector("[role=listbox]"), eval:!document.querySelector("[ | as expected | PASS | AND-010 | PASS after fix |
| M5 | More › Loadout | Weapon tile | real (Nord 4) | open picker + back (no Apply) | h1:Loadout | as expected | PASS | | |
| M6 | More › Missions | Refresh | real (Nord 4) | tap | h1:Missions | as expected | PASS | | |
| M7 | More › Estimated MMR | View + tabs | real (Nord 4) | switch (restores the saved view) | eval:window.sexyval.setSettings({mmrView:"auto"}).then(()=>true) | as expected | PASS | | |
| M8 | More › Friends | Search friends | real (Nord 4) | type | no errors | as expected | PASS | | |
| M9 | More › Friends | Hub tabs | real (Nord 4) | switch | no errors | as expected | PASS | | |
| M10 | More › Party | Party screen | real (Nord 4) | view only | h1:Party | as expected | PASS | | |
| M11 | More › Mastery | Sort | real (Nord 4) | switch | no errors | as expected | PASS | | |
| M11b | More › Mastery | Agent detail | real (Nord 4) | open, Back returns to the grid | h1:Agent Mastery | as expected | PASS | AND-011 | PASS after fix |
| M13b | More › Lineups | Lineup sheet | real (Nord 4) | open, Back closes only it | dialog, nodialog, h1:Lineups | as expected | PASS | AND-011 | PASS after fix |
| M12 | More › Explore | Leaderboard paging | real (Nord 4) | next/prev | no errors | as expected | PASS | | |
| M13 | More › Lineups | Library filters | real (Nord 4) | switch | no errors | as expected | PASS | | |
| M14 | More › Replays | Open a replay | real (Nord 4) | open, Back returns to the list | eval:!document.querySelector("button.group.border-b"), h1:Replays, eval:!!docume | as expected | PASS | AND-011 | PASS after fix |
| M15 | More › Settings | Settings tabs | real (Nord 4) | switch | no errors | as expected | PASS | | |
| B1 | Shell | Back from a pushed screen | real (Nord 4) | system Back | h1:More | as expected | PASS | | |
| B2 | Shell | Back from a tab | real (Nord 4) | returns Home | tab:Home | as expected | PASS | | |

## Multi-account matrix (emulator + mock, `android-accounts-stress.mjs`)

| Scenario | Checks | Status |
| --- | --- | --- |
| A → B → A | store puuid, wallet, daily offers, state puuid, header, NONSELF count, widget config + store | PASS |
| 20 instant switches | same | PASS |
| 10 switches 50–300 ms apart | same | PASS |
| Switches while every Riot answer takes 1.5 s | same | PASS |
| Switch during a manual refresh | same | PASS |
| Airplane mode on, switch + refresh, airplane mode off | store back without a tap (1.6–4.8 s) | PASS (AND-008) |
| Riot unreachable (connection resets), switch | store stays the active account's saved copy | PASS |
| Riot reachable again, device stayed online | back on the 60 s retry (57 s) | PASS |
| Process death 150 ms after a switch | reopens on the chosen account | PASS |
| Switch, background, resume | same | PASS |
| Widget after every switch | config.json and store.json name the active account; store present | PASS (AND-013) |
