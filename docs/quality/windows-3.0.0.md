# SexyVal 3.0.0 for Windows: QA record · 2026-12-22

Branch `desktop/3.0.0` from `91fc73a` (main). Compared with 2.9.13 code at that same commit, and with
`v2.9.13..android-v3.0.0` (7 commits ending at `cf1bba1`).

**Everything here ran on Linux, in the real Electron app, against the built-in mock Riot server.** Nothing ran on Windows
or with a live account. Skin clips came from a local stand-in for Riot's CDN, which this environment can't reach.

## Android fixes on desktop

| Fix | Before this branch | Now |
| --- | --- | --- |
| `77f3a53` keep saved data offline, plain network errors | shared (`profiles.ts`, `useRpc`, `plainError`), phone layout and Home | checked on desktop; the AND rows below |
| `26181d9` live names marked Recent, retry after 2, 8 and 30 s | shared (`core/services/history.ts`, `shared/pregameRoster.ts`) | used by Live and the overlays |
| `26181d9` saved views, cache size and controls | Android worker (`mobile/app.ts`, `mobile/viewCache.ts`, `mobile/cacheStorage.ts`) and phone settings | `core/savedApp.ts`, `core/services/viewCache.ts`, `shared/cacheStorage.ts` for both; `main/services/diskCache.ts` on Windows |
| `25f10fc` friend presence kept for one minute at most | shared renderer | same rule on desktop, dropped after a minute offline too |
| `cd61e4b` best level first, matches past Riot's history, store history counts | shared rules | used by desktop tiles, detail, Career and Store |
| `cd61e4b` clips kept | Android's `SvMedia.kt` | `main/videoStore.ts` |
| AND-019 empty profile offline | shared | shown on desktop, saved rank kept |
| AND-020 Home rank recovery | phone Home only | a failed rank call no longer reads as Unranked (shared `profiles.ts`); desktop has no Home |
| AND-021, AND-022 last good answer, plain errors | shared `useRpc`, `plainError` | screens also open while disconnected |
| AND-023, AND-024 phone text and layout | phone only | not applicable |
| AND-025 friend row names | shared | same rows on desktop |
| AND-026 MMR label | open on both | fixed in `shared/mmr.ts` for both |

## Checks

| Check | Result |
| --- | --- |
| `npm run check` as a normal user | lint, typecheck and 796 tests pass, 6 skipped (5 need the Windows helper, 1 needs the internet) |
| `npm run check` as root | the same, except `tests/stretchService.test.ts` "read-only": root ignores file permissions. Same on untouched `91fc73a` |
| `npm run build`, `npm run mobile:build` | pass |
| `npm run mock` with `MOCK_FAST=1`, `MOCK_SQUAD=1`, `MOCK_STRESS=long-names,unrated` | starts, no errors |
| `radiant`, `hidden`, `nommr` stress, and 125 % and 150 % scaling | looked through screen by screen |
| `npm run screenshots` | 60 of 60 at 1600 × 998, also reviewed at 1366 × 768 |
| `scripts/desktop-check.mjs` | 34 of 34 |
| `npm run dist` | installer and portable build made on Linux with wine; `helper/stretch.exe` compiled with Mono, not the .NET compiler the release workflow uses |
| `SexyVal.exe` under wine | main process starts and creates its data; Chromium's child processes never connect, no window. Not a usable smoke test |
| Both backtests with `--synthetic` | run; see below |
| Packaged `app.asar` in Linux Electron, no mock | starts as 3.0.0, screens open, no errors |
| Upgrade: a 2.9.13 profile opened by 3.0.0 | 2 GB video limit, settings, watchlist, store history and Vault kept |
| Settings in the app | Refresh now 5 of 5, clear one, clear all, 64 MB limit; store history untouched |
| Focus and reconnect | fresh view: 0 Riot requests; after the freshness window, 12 events at once caused 1 round |
| Close to tray, second launch | window hides, comes back |

## Performance

Linux, software rendering, 4 cores, 120 ms added to each mock request, 6 paired runs in alternating order on identical
profiles (`scripts/desktop-perf.mjs`). **These say nothing about speed on Windows**; they compare two builds on one machine.

| Median of 6 | 2.9.13 cold | 3.0.0 cold | 2.9.13 warm | 3.0.0 warm |
| --- | ---: | ---: | ---: | ---: |
| Launch to window (ms) | 251 | 241 | 271 | 273 |
| First paint (ms) | 484 | 470 | 501 | 487 |
| First usable content (ms) | 554 | 548 | 568 | 558 |
| Career first rows (ms) | 2763 | 806 | 635 | 48 |
| Profile reopen (ms) | 1710 | 30 | 141 | 25 |
| Requests on reopen | 24 | 6 | 3 | 5 |
| Requests in the first 6 s | 93 | 80 | 39 | 17 |
| Skin artwork (ms) | 180 | 170 | 65 | 59 |
| Hover to first frame (ms) | 513 | 382 | 507 | 339 |
| Detail first frame (ms) | 202 | 111 | 195 | 109 |
| Detail replay (ms) | 64 | 78 | 60 | 73 |
| CDN requests, whole run | 7 | 1 | 7 | 0 |
| CDN MB, whole run | 14 | 12 | 14 | 0 |
| Memory, all processes (MB) | 1034 | 1111 | 1028 | 1051 |
| Profile on disk (MB) | 30 | 42 | 34 | 45 |
| Career scroll frame p95 (ms), 708 frames | 16.7 | 16.7 | 16.7 | 16.8 |
| Collection scroll frame p95 (ms), 708 frames | 16.7 | 16.8 | 16.8 | 16.7 |

Saved views (200 profiles of 4 KB, `diskCache.ts` inside Electron, 3 runs): write median 0.4 ms, p95 1.1 ms, of which
the caller waits 0.08 ms (p95 0.18); disk read 0.2 ms, p95 0.45; memory read 0.02 ms, p95 0.07. 2.9.13 had no such cache.

Trade-offs:
- Detail replay is about 13 ms slower: the clip now comes from the file on disk through the app, not Chromium's own cache.
- Memory is 2 to 7 % higher, disk 11 to 12 MB higher in this run (one whole clip and the saved views).
- Requests on a warm reopen counted 5 against 3. The run scrolls Career first, so older pages are probably still loading
  then. Traced without the scroll, a reopen makes none, or one status poll.
- Measured before the last three small fixes (a clear racing a write, focus in the Ctrl+K search, the capture runner).

## Estimated MMR, 2.9.13 against 3.0.0

Synthetic careers, the same matches for both, in time order. This is regression coverage, not accuracy for real players.
The weights were not retuned.

| | Solo, all (815 estimates, 596 scorable) | Solo, last 30 % (213 / 82) | Team, all (830 / 399) | Team, last 30 % (233 / 15) |
| --- | --- | --- | --- | --- |
| Direction right | 66.6 → 68.8 % | 93.9 → 92.7 % | 72.4 → 75.9 % | 40 → 40 % |
| Correlation with the next RR gap | 0.777 → 0.765 | 0.954 → 0.936 | 0.857 → 0.841 | not useful at 15 |
| Change per match (divisions) | 0.172 → 0.161 | 0.140 → 0.148 | 0.182 → 0.189 | |
| Shown tier changes per match | 19.2 → 16.4 % | 15.0 → 12.2 % | 16.7 → 18.7 % | 15.5 → 18.9 % |
| Label contradicts the tier | 26.1 → 0 % | 22.5 → 0 % | 26.7 → 0 % | |

The consistency fix is clear. Prediction is mixed, and the team estimate moves slightly more from match to match.

## Bugs found while testing this branch

Each has a test or a step in `scripts/desktop-check.mjs`.

- A failed rank call showed "Unranked" and overwrote the saved rank.
- Hovering a skin whose best clip was missing never tried the next one: both players shared one element.
- The MMR screen switched from solo to team when the slower lookup finished.
- Clearing a cache category while a save was under way brought a file back.
- Escape, or typing, right after Ctrl+K went to the page behind the search.
- The capture runner repeated old frames, shot pictures before they were decoded, and missed the Lifetime tab.

## Not tested

- Windows itself: installer, upgrade in place, tray icon and its menu, start at login, antivirus holding a cache file,
  real display scaling, Stretch and Boost, WARP, both overlays over Valorant.
- The updater's download, install and relaunch.
- A live Riot account, Riot's real rate limits and its real video CDN.
- Android on a phone or emulator. Its web build and the shared tests pass; the shared changes need a check before its next
  release (the MMR screen now opens on Solo unless Team was chosen).
