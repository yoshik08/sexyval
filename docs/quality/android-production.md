# Android production audit: tracker

Branch `audit/android-production` from `origin/main` d40cae6 (desktop 2.9.9, Android 2.3.3). Companion files:
[interactions](android-interactions.md) (inventory + coverage matrix), [performance](android-performance.md),
[regressions](android-regressions.md) (every issue: ID, severity, repro, cause, fix, evidence).

Evidence labels used everywhere: **Nord 4** (OnePlus CPH2661, Android 16, OxygenOS, WebView 159, 360×804 dp, 120 Hz,
gesture nav), **Nord 4 + mock** (the debug app on the phone against `npm run mock:server` through `adb reverse`),
**emulator**, **vitest** (unit/integration against the mock server), **code** (inspection only, unverified).

## State (update before every commit)

| Item | State |
| --- | --- |
| Phase 0 baseline | ✅ `npm ci`; `npm run check` green after `node node_modules/electron/install.js` (77 files, 647 passed, 1 live-only skip); debug APK built and installed over 2.0.2-debug on the Nord 4 (data kept: 1 real account, AP, `ok`) |
| Real accounts available | 1 (the owner's, on the debug app). A second real account needs the owner to sign it in; multi-account runs use the mock's two bound accounts (`me`, `alt`) |
| Production app on the phone | `xyz.yoshik.sexyval` 2.3.2 (owner's). Not touched: no force-stop (it cancels its WorkManager jobs), no install |
| Phase 1 inventory | 383 handler sites in 42 phone-reachable files (source); 20 routes walked on the Nord 4 (`scripts/android-walk.mjs`) |
| Phase 3 multi-account | AND-001 fixed (vitest). Emulator + mock, two accounts signed in through the real sign-in screen: `scripts/android-accounts-stress.mjs` all 13 checks pass (A→B→A, 20 instant switches, 10 random-interval switches, switches under 1.5 s latency, switch during a manual refresh, airplane mode, Riot unreachable, process death right after a switch, switch + background + resume); 0 NONSELF refusals at the mock. Real second account on the Nord 4: needs the owner |

| Phase 2 interactions | Nord 4, real account: `android-interact.mjs` 41/41 (69 labelled controls, 6 row types), `android-walk.mjs` 21/20 routes. Matrix in android-interactions.md |
| Phase 4 store/sync | Emulator + mock faults: 503 storefront (plain error, saved store, "Out of date", recovery on one tap), rapid taps (floor), airplane mode, Riot unreachable, latency 1.5 s. Real account: refresh button, pull to refresh, resume (no rotation today) |
| Phase 6 lifecycle | Process death after a switch, background/resume, airplane mode, 130 % font (emulator); upgrade 2.0.2-debug → 2.3.3-debug with data kept (Nord 4); upgrade over an older build in-app (update e2e, emulator) |
| Phase 7 widget | widget e2e 11/11 (emulator); widget follows account switches (AND-013); not placed on the Nord 4 launcher |
| Phase 9 performance | android-performance.md: cold start, scroll jank per screen, memory flat over 3 walks; History jank open (AND-012) |
| Phase 10 security | Manifest (no backup, exported surface = launcher + 2 widget receivers, nav extras validated), cleartext debug-only to loopback, native HTTP host allow-list, Keystore-sealed SSO store (code), logcat on the Nord 4: no token/cookie/bearer strings |
| Phase 13 builds | `npm run check` green; debug APK; R8 release APK built and signed with a throwaway key: not debuggable, v2 signature, smoke 6/6 on the emulator; Kotlin unit tests green |

## Next action

Second audit pass over this branch's own changes (regressions), desktop mock screenshots against main, GitHub
Actions on the branch, then the PR.

## Tools added for this audit

- `scripts/android-eval.mjs`: evaluate JS in the debug app's WebView over CDP, screenshots (to the gitignored
  `screenshots/android-audit/`), output redacted.
- Mock server: two sign-in accounts with bound tokens (`/__mock/signin?as=me|alt`, the SSO cookie names its account);
  Riot's 403 NONSELF_OPERATION for another player's self-only data; per-account storefront and wallet;
  `/__mock/fault?match=&status=&kind=json|malformed|empty|reset|hang&times=&delayMs=`, `/__mock/latency?ms=`,
  `/__mock/requests?since=` (request counts).
