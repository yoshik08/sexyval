# Android audit: issues and regression tests

Severity: P0 account crossover / data loss / security / startup crash · P1 broken core feature, auth, store sync ·
P2 incorrect behaviour, lifecycle, major visual or performance · P3 minor UX · P4 polish.

| ID | Sev | Title | Status | Test |
| --- | --- | --- | --- | --- |
| AND-001 | P1 | Self-only pd reads queued across an account switch go out with the other account's token (403 NONSELF_OPERATION) | Fixed | `tests/nonselfQueued.test.ts` |
| AND-002 | P3 | Friend-row Watch star is a 26×26 touch target; `Btn` pills are 32–36 px tall | Fixed (`tap` hit area) | walker audit |
| AND-003 | P4 | Hub screen titled "Hub" while More's tiles say Friends / Explore | Phone headings and navigation follow the selected tab. Desktop keeps Hub | — |
| AND-004 | P4 | `renderer/src/components/kit.tsx` held a literal NUL byte, so git and grep treat it as binary (diffs hidden) | Fixed (`\u0000`) | — |
| AND-005 | P2 | A store saved before the reset reads "Resets in 0:00" (Home and Store) and an ended Night Market stays offered | Fixed | `tests/storeClock.test.ts` |
| AND-006 | P2 | Failed store refresh toasts Riot's raw answer with the player's PUUID and JSON, overflowing the phone screen, every minute | Fixed | `tests/storeErrors.test.ts`, `tests/plainError.test.ts`, `coreShop` |
| AND-008 | P3 | After connectivity returns (airplane mode off, Wi-Fi ↔ data), a failed store waits for its 60 s retry | Fixed | `foreground.test.ts` "back online"; `android-accounts-stress.mjs airplane` |
| AND-009 | P3 | Settings › Diagnostics log is always empty on Android (logger had no `tail`) | Fixed | `tests/androidLog.test.ts` |
| AND-010 | P2 | Collection › Filters popover (and every Select dropdown) ran under the bottom navigation and off screen; system Back closed the whole screen instead of the popover | Fixed | `tests/popover.test.ts`; interact M4, M4b |
| AND-011 | P2 | System Back skipped in-screen layers: Replays viewer, Mastery agent detail, Lineups sheet (full screen on phone), Spending import preview | Fixed | interact M14, M11b, M13b |
| AND-012 | P3 | Store › History scrolls with ~8 % janky frames at 120 Hz (other lists 1–4 %) | Pending device retest after memoizing the day grid and deferring offscreen bundle rendering. Original cause not isolated (not blur, images, shadows or gradients; main thread idle) | gfxinfo A/B in android-performance.md |
| AND-013 | P1 | Switching accounts left the home-screen widget with no store (native `configure` deleted the new account's store the app had just sent; the app never re-sent it) | Fixed | `androidWidget.test.ts`, `WidgetRulesTest`, stress widget checks |
| AND-014 | P2 | Home and Career showed different Estimated MMR for the same player (solo answer kept on one, team on the other) | Fixed | emulator: Home follows the team estimate |
| AND-015 | P3 | Replays' icon-only Refresh button had no accessible name (TalkBack: "button") | Fixed (`title`) | source scan: no other icon-only button without a name |
| AND-016 | P3 | "Turn on notifications?" card kept asking after the permission was granted in Android's settings | Fixed (re-check on resume) | emulator: revoke → card, grant in settings → card gone |
| AND-007 | P3 | Each Refresh tap about a second apart sends a storefront + wallet call (15 taps → 14 Riot requests) | Fixed (10 s floor for the button) | `coreShop` "refresh button" |

## AND-001 · NONSELF_OPERATION after a switch, outside the store

- **Repro (vitest against the mock, which now binds tokens to accounts like Riot):** account A active; the pd limiter
  busy (Career page, Live roster); owned items, loadout, contracts, account XP and daily ticket called for A; switch to
  B; the limiter releases. Before the fix all five went out as `…/<A's puuid>…` with B's bearer token: Riot's
  403 NONSELF_OPERATION. The loadout PUT takes the same path, so an Apply pressed for A just before a switch was sent
  with B's token.
- **Root cause:** `RiotApi` builds the URL with `this.me()` when called but reads `session.headers()` when the limiter
  sends. 5ed9025 (2.9.9) re-checked the owner only for storefront and wallet (`storeOwner`).
- **Fix:** `core/riot/api.ts` takes the owner from any self-only pd path (`SELF_ONLY`: store storefront/wallet/
  entitlements, personalization, contracts, daily ticket, account XP) and checks it before every send and resend; a
  changed owner ends the request with `WaitingError('Account changed')` instead of sending it. NONSELF_OPERATION on
  those paths gets the same single shared refresh the store had.
- **Evidence:** test fails before (5 requests for A on B's token), passes after; `storeIdentity`, `storeResume`,
  `coreShop`, `storeSyncSafety` unchanged and green; full `npm run check` green. Desktop: same code path, the Riot Client
  token source switches the same way, so desktop gets the fix too.

## AND-005 · outdated store labelled as a live countdown

- **Repro (emulator + mock):** saved store with `dailyEndsAt` 1 h in the past and the Night Market ended; storefront
  failing (`/__mock/fault?match=storefront&status=503&times=999`); cold start. Home: "Resets in 0:00" and
  "Night Market 0:00"; Store: "Resets in 0:00" (only the Store tab said "Saved store").
- **Fix:** `shared/storeClock.ts` `resetState` → "Updating…" while the refresh runs, "Out of date" after a failure;
  an ended Night Market is no longer offered on Home; Store's Night Market line reads "Ended".
- **Evidence (emulator, mock):** Home "Updating…" → "Out of date"; Store "Saved store, fetched 10 h ago" + "Out of
  date"; fault cleared, one Refresh → "Resets in 7h 49m", label gone.

## AND-006 · raw technical error in a toast

- **Repro:** same as AND-005. Toast: "Shop failed: HTTP 503 on /pd/store/v3/storefront/<puuid>. {"httpStatus"…}",
  cut off at the right edge, repeated by the 60 s retry.
- **Cause:** `ShopService` built the message from `HttpError`; `Toasts` had no wrapping; RPC errors everywhere
  (`useRpc`, `act`) showed `HttpError.message` ("HTTP n on /pd/…/<puuid>") as is.
- **Fix:** plain copy (`shared/storeErrors.ts` for the store, `shared/plainError.ts` for every error note and error
  toast: Riot status → sentence, network jargon → "couldn't be reached", ids replaced by "…"); the technical detail is
  logged; one toast per kind of failure until a success; toast text wraps (`overflow-wrap:anywhere`).
- **Evidence (emulator, mock):** "Riot's store is having trouble (error 503). SexyVal tries again in a minute.", two
  lines, Dismiss visible. Desktop: same copy (shared code).

## AND-007 · refresh taps each hit Riot

- **Repro (emulator, mock request log):** 5 Refresh taps ~1 s apart + 10 instant clicks → 14 storefront/wallet
  requests. Instant clicks already coalesced (2 refreshes); spaced taps did not.
- **Fix:** `shop:refresh` (the button, both apps) passes `minAgeMs: 10_000`: a store fetched for this account under
  10 s ago is the answer. Automatic refreshes, account switches and saved/failed stores are unaffected.

## AND-008 · no retry when the network comes back

- **Repro (emulator, mock, `scripts/android-accounts-stress.mjs airplane`):** airplane mode on, switch account and
  refresh (fails), airplane mode off: the store stays "error" for the rest of its 60 s retry (15 s check failed).
- **Cause:** nothing listened for connectivity. The Web Worker that runs the backend doesn't receive `online`
  events on Android WebView (the page does: `navigator.onLine` flips).
- **Fix:** `Host.onOnline` (mobile/host.ts): the UI thread's `online` event is forwarded to the worker
  (`workerBridge` → `worker.ts`); `shared/foreground.ts` `onOnline` decides: a failed or saved store is fetched at
  once, Live polls once.
- **Evidence (emulator, mock):** store back 1.6 s after airplane mode off, log "network back, fetching the store".
  When only Riot was unreachable (device online) the 60 s retry still recovers it (57 s measured).

## AND-009 · empty Diagnostics log on Android

- **Cause:** `core/services/debug.ts` returns `log.tail(300)`; the Android logger never implemented `tail`.
- **Fix:** `mobile/platform/logBuffer.ts` (the logger moved out of the IndexedDB module) with `tail`.
- **Evidence (emulator):** `getDebug().logs` now has the app's lines (re-auth, store failures, network back).

## AND-010 · popovers under the navigation, deaf to Back

- **Repro (Nord 4, real account):** More › Collection › Filters: the popover is placed under its button with
  `max-height: min(560px, 80vh)`, so it runs under the 64 px navigation and past the screen edge (with a filter set,
  "Reset filters" is unreachable). System Back closes Collection and leaves the popover's state behind.
- **Fix:** `shared/popover.ts` `placePopover` (below if it fits above the navigation, else above, height capped to
  the room on that side) used by Filters and `Select` (`renderer/src/lib/popover.ts` reads the navigation's top);
  `useBackWhile` registers the open popover with `shell/back.ts`.
- **Evidence (Nord 4):** popover bottom ≤ navigation top; Back closes only the popover (M4) and the weapon select (M4b).

## AND-011 · Back skips in-screen detail views

- **Repro (Nord 4):** More › Replays › a match › system Back → More (the viewer and the Replays screen both gone).
  Same for Mastery › an agent and Lineups › a lineup (a full-screen dialog on the phone).
- **Cause:** those views are component state with Escape handlers (desktop); only `Sheet` registered with Back.
- **Fix:** `useBackWhile` in ReplaysScreen, Mastery (agent detail), LineupSheet, Spending PreviewSheet, StoreArchive
  DaySheet.
- **Evidence (Nord 4):** M14, M11b, M13b: Back returns to the list, a second Back to More.

## AND-013 · widget empty after an account switch

- **Repro (emulator, mock, two accounts):** switch ALT → 0001. Within 0.3 s the app sends 0001's store
  (`setStore`), 1.5 s later its settings (`configure`). `configure` saw a new account and deleted `store.json`, which
  was already 0001's. `WidgetFeed` had sent that store and never sent it again: the widget stayed empty until the next
  store change, and a background refresh in that window ran with the previous account's settings.
- **Fix:** `WidgetRules.dropStoreOnConfigure` deletes the saved store only if it belongs to another account
  (JUnit); `WidgetFeed.flush` hands over the active account's store again after the widget's account changes.
- **Evidence (emulator):** config and store name the new account 1–10 s after a switch; stress suite with widget
  checks 13/13.

## AND-014 · two Estimated MMR values at once

- **Repro (emulator, mock, 130 % font walk):** Home "Estimated MMR ≈ Ascendant 3", Career "≈ Immortal 1", same
  account, same minute. `mmr:chip` answers the solo estimate until the team estimate is computed, then the team one;
  each screen asked once, so the one that loaded first kept the solo number.
- **Fix:** `renderer/src/lib/mmrChip.ts` `useMmrChip` asks again when `mmr-team` arrives for that player (Home and
  Career).
- **Evidence (emulator):** cold start: chip Ascendant 3 at 2 s, then Immortal 1 on Home and from the RPC at 10 s and
  25 s. Desktop doesn't use these screens.

## Second audit pass (review of this branch's own changes)

`/code-review high origin/main...audit/android-production` found three regressions in the fixes above, all fixed
with tests:

- **AND-006 follow-up:** `storeErrorText` turned every non-HTTP failure into "check your connection", hiding
  desktop's "Riot Client not running" and the "start Valorant once" region hint. Plain reasons now pass through;
  only network failures get the connection advice; raw paths/JSON never do (`storeErrors.test.ts`, `plainError.test.ts`).
- **AND-006 follow-up:** after one failure toast, a press of Refresh or another account's failure showed nothing.
  The toast memory now resets on a button press and on an account change (`coreShop` "failure toasts").
- **AND-005 follow-up:** the Store tab still offered an ended Night Market ("0:00 left"); it now uses `stillOn`
  like Home.

## Android follow-up on 2026-12-19

- AND-017 · Store History used the first archive entry by default, even when another player was active. Open History on the active player and reset the calendar and search on player changes. Keep other archives available through explicit selection.
- AND-003 · Check the main heading and collapsed bar when switching between Friends and Explore. The widget emulator test also visits History, Explore and Friends before resuming its watchlist checks.
- AND-012 · Repeat the 120 Hz History scroll measurements on the Nord 4 before closing this issue. The emulator cannot establish a hardware performance improvement.
- AND-018 · A slow initial store read could replace a newer account event. Subscribe before fetching and discard obsolete reads. Home and Store filter views by player while the connection and shop events catch up.

## Device QA pass on 2026-12-21 (Nord 4, real account, 2.9.13 code / debug 2.3.6)

Evidence: the debug app built from `main` 927802c (2.9.13) on the Nord 4 with the owner's real account; offline =
Android airplane mode. The production app (2.3.6) was not touched.

| ID | Sev | Found | Cause | Fix | Verified |
| --- | --- | --- | --- | --- | --- |
| AND-019 | P2 | Career refresh offline replaced the profile with "Unranked · Level – · Matches 0" | `ProfileService.profile` caught every Riot failure and returned an empty "ready" view | throws when neither rank nor history answered, or the deadline passed with neither (`tests/profileDeadline.test.ts`) | Nord 4 offline: rank + 95 matches kept |
| AND-020 | P2 | Home showed "Unranked" after an activity restart (font-scale change) while online, and stayed that way | a late/empty `profile:get` won over the header that had the rank; nothing re-asked | Home keeps the header's rank and retries a late or failed profile 3 times (8/16/24 s) | Nord 4 (cold start + config change) |
| AND-021 | P2 | Loadout and the leaderboard went blank offline after a Reload | services answer `{ status: 'error' }` and `useRpc` replaced the good answer with it | `useRpc` keeps the last good answer and shows the error beside it | Nord 4 offline |
| AND-022 | P3 | Raw `UnknownHostException` in the store toast, Loadout and Explore | `plainError` knew only Node/browser names; `ErrorNote` didn't use it | Java network exceptions map to the plain network copy; `ErrorNote` runs strings through `plainError` | vitest + Nord 4 offline |
| AND-023 | P4 | "No ranked y…" cut off in the Today tile | 70 px text in a 58 px tile | "No games" | Nord 4 |
| AND-024 | P4 | Missions "Account level" floated right; Mastery "Synced 1m ago" wrapped in two | desktop header layout on the phone | `m:` layout tweaks | Nord 4 |
| AND-025 | P4 | 29 unlabeled friend-row tap targets | `div role=button` without a name | `aria-label` "Open Name#tag" | Nord 4 walk: 0 unlabeled |

**AND-026, fixed in shared code on 2026-12-22 (desktop 3.0.0, Android with its next release):** the label now comes from
the same rounded estimate as the tier and chips always use the solo estimate (`tests/mmr.test.ts`; mock only). As found: the Estimated MMR chip can read "≈ Silver 2 · Below rank" for a Silver 1 player. The
label comes from the RR win/loss split while the tier blends in the lobby signal (desktop does the same), and the chip
switches between the solo (Silver 2) and team (Silver 1) estimate depending on which is ready. Changing it changes the
tuned model's output, so it was left as is.

Measured on the Nord 4 (no change needed): cold start 590–700 ms to activity, first contentful paint 528 ms; scroll jank
Home 3.1 %, Store › History 3.9 % (was ~8 %, AND-012), Career 4.4 % with no long tasks, Collection 1.0 %, Friends 2.2 %,
Mastery 2.1 %, Lineups 1.6 %; memory 160–197 MB PSS flat over two full walks; logcat: no crash, ANR or JS error (OEM
noise only). Process death in the background restores the tab; Back gestures close sheets, pop screens, then go Home,
then leave. 130 % font: no sideways overflow. Checks: `npm run check` 90 files / 716 passed / 1 skip, Kotlin unit
tests green, `android-walk.mjs` 20/20 clean, `android-interact.mjs` 41/41 (before and after the fixes).
