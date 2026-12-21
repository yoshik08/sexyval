# Android cache and live names · 2026-12-21

Branch `qa/android-device-2026-12-21` started at `77f3a53`. Use the [master prompt](android-cache-handoff.md) to continue testing. Device evidence is local under ignored `screenshots/cache-qa/` and `screenshots/android-audit/`. Never upload unredacted account data.

## Progress

- [x] Read CLAUDE.md and Android port, design, performance and QA notes. Fetch QA branch, inspect production 2.3.6 on a OnePlus Nord 4 CPH2661 running Android 16 at 1080 × 2414.
- [x] Apply and review the 12-file live names patch. Keep recent names display-only. Add subject, retry, account transition, partial Career history and Home retry regression coverage.
- [x] Add the Android saved view layer, bounded storage, reconnect handling, write invalidation and Settings controls. See scope below.
- [x] Run lint, typecheck and Vitest including mock integrations. A Career import hook timed out during a concurrent Gradle build. All six Career tests passed separately and the full unchanged rerun passed 92 suites, 730 tests, one art guard skip (`check4.log`).
- [x] Desktop build, Android sync, assembleDebug, assembleRelease, 33 Kotlin tests and Android lint passed. Lint reported 33 warnings and one hint. Release was never installed.
- [x] Update the **existing** debug package in place and compare the SHA-256 of the installed base APK with the Gradle artifact. Production and real debug accounts were retained. Temporary mock packages were removed and airplane mode restored to off.
- [x] Earlier debug build on real account completed 20 route visits and 40 of 41 interaction checks. Saved Friends lacked search in M8. Added the field. Small touch targets were recorded. The latest rerun stopped after C2 at handoff.
- [x] Earlier offline restart in airplane mode reached saved Home, Store, Career, More, Loadout, Missions, Collection, Friends, MMR, Replays, Mastery, Explore and Lineups. Friends did not claim current presence. After reconnect, still waiting at five seconds, later connected with four noncached offers without a tap.
- [x] Earlier isolated mock run passed 11 stress checks including A/B switches, lag, resets, process death and backgrounding. No second real account was available. Saved Store can satisfy the stress script, so timings from that check do not prove fresh sync.
- [x] Desktop mock screenshot run finished with 53 captures. See local `screens.log`.
- [x] Desktop overlay warnings (21a/b/e/c, 22f/g): not a regression. The runner warns when the overlay window was never created, which happens when the capture profile has the overlays off. A fresh profile (default settings) on this branch captured all 59 steps, including the six overlays, with content (`run2/desk-run.log`).
- [x] Repeated on the installed build, real account (see Run 2). M8, walk 20/20, interactions 41/41, offline restart, reconnect, long press, live name recovery (mock).
- [x] Isolated mock races, Riot-unreachable restart, changed-fixture recovery, cache limits, LRU, per-category and full clear on the latest build (Run 2). Corruption, schema and future records stay covered by `tests/viewCache.test.ts`; upgrade over an older APK not repeated.
- [x] Matched startup, frame, memory, network and storage comparison: 5 paired trials (Run 2). One regression fixed (More's Friends count).

## Scope and storage

`shared/savedViews.ts` is the read allowlist and TTL source. `mobile/viewCache.ts` keeps 48 entries in memory and versioned display models in the existing Android IndexedDB file store, scoped by owner, method and arguments. It coalesces reads and guards account/cache generations. Renderer reads can paint saved data while refreshing. Never add raw HTTP, authentication, writes, party, queue, live roster or presence to this layer.

| Data | Refresh policy |
| --- | --- |
| Profile, header and loadout | 1 minute |
| Progress and contracts | 2 minutes |
| History pages, estimated MMR, form, warehouse, leaderboard and replay list | 5 minutes |
| Peaks, lifetime and ownership | 10 minutes |
| Community lineup library | 1 day |
| Match detail and performance rounds | 30 days |
| Friend identities | Always refresh, omit live presence and requests |
| Store, metadata, images and watched video | Existing rotation, catalog and media paths with managed storage |

Settings → General → Offline cache reports managed payloads across accounts. The default 512 MiB is configurable from 64 to 4096 MiB, split one quarter data, one quarter images and half videos. Last sync reflects the latest retained saved view across accounts. Manual sync requests profile, progress, loadout, Store and ownership. This is not a complete resync of every route. `mobile/cacheStorage.ts` lists managed paths. Accounts, settings, local lineups, presets, wishlist, Store history, original match data, mastery/warehouse archives and Vault are separate. Managed bytes exclude database overhead and other app storage. Check mounted views separately after clearing.

## Measurements

The first mock comparison on the same phone used two isolated debug packages and a local server via ADB reverse. Baseline was 77f3a53. The candidate was the first cache build, before final edits. These are single repeat RPC samples after priming, measured inside WebView. They do not measure complete screen paint.

| Measurement | Baseline | First candidate |
| --- | ---: | ---: |
| Loadout, 21 guns | 24 ms | 3 ms |
| Progress, 3 weeklies | 174 ms | 3 ms |
| Leaderboard, 50 players | 34 ms | 5 ms |
| Requests during sample including control and ambient polling | 9 | 1 |
| WebView origin storage estimate | 5,522,374 B | 5,660,629 B |
| Empty debug launch | 658 ms | 636 ms |

Production cold launch samples were 320, 277 and 287 ms, hot 101 and 42 ms. Timestamped frames first showed the shell at +564 ms, rank and offers at +1938 ms and matches at +2484 ms. Sampling intervals were hundreds of milliseconds. Production PSS was 96,296 kB and RSS 278,884 kB. Twelve Career swipes produced 12 janky frames of 410 (2.93%), p90 13 ms and p99 23 ms. The first debug snapshot was 190,663 kB PSS and 372,652 kB RSS. The offline debug restart took 669 ms and latest debug post-install launch took 941 ms. Different build modes and data make these samples unsuitable for claiming a startup or memory improvement.

ColorOS denied native recording output and stop signals for a stalled screenrecord process. Timestamped ADB frames were assembled locally instead. No phone reboot was attempted. See `production.txt`, `before2.log`, `after2.log`, `offline.log`, `walk.log`, `interact.log`, `interact2.log` and `stress.log` on the QA workstation.

## Run 2 · 2026-12-21 (device QA continuation)

Start: `9a1e307`, Nord 4 `c08816bc` (CPH2661, Android 16, WebView 159.0.8154.107, battery 61 % charging, thermal 0, 5G with
USB tethering to the PC). Installed debug APK SHA-256 `ebe0579b…5398` matched the handoff and a rebuild of `9a1e307`
byte for byte. Gates: `npm run check` (92 files, 730 passed, 1 skip), build, Android sync, assembleDebug, 33 Kotlin
tests, lintDebug (0 errors, 33 warnings), assembleRelease (not installed). Evidence: ignored `screenshots/cache-qa/run2/`.

**The phone's network is never toggled again.** One airplane-mode restart on the real debug app (below) also cut the
PC's internet, which runs through the phone's USB tethering. Every later offline and fault case ran on the isolated
`.debug.cacheqa` package with mock faults (`/__mock/fault?kind=reset`) instead.

| Case | Build · package · data | Result |
| --- | --- | --- |
| M8 Friends online | 9a1e307 · `.debug` · real | Pass |
| Offline cold restart (airplane, once) | 9a1e307 · `.debug` · real | Pass: launch 689 ms; Home, Store and Friends saved with "Offline · Showing saved data"; Friends says "Presence and requests unavailable", no online count; search filters saved friends |
| Reconnect | 9a1e307 · `.debug` · real | Pass: banner cleared and Friends showed live "3 online" without a tap |
| More › Friends tile | 9a1e307 · `.debug` · real | **Regression, fixed:** always "Who's online, requests" because live presence was never kept in memory. Now a live answer is reused for 60 s, saved copies never (`renderer/src/lib/rpcMemory.ts`, `tests/rpcMemory.test.ts`); device shows "3 online now" |
| Walk / interactions | fix build · `.debug` · real | 20/20 clean; 41/41 |
| Long press skin card | fix build · `.debug` · real | Pass: video plays while held (no video card: nothing), no sheet on release |
| Account stress | fix · `.cacheqa` · mock | 10/10 (airplane step skips on a phone by design) |
| A→B→A races, 1.5 s latency, 6 screens × 2 orders | fix · `.cacheqa` · mock | 12/12: 0 mixed frames of 2,264 sampled every 50 ms; active account, store owner and header always the final account. Loadout, Collection and MMR show no Riot ID, so the frame check there rests on wallet text only |
| Riot unreachable → cold start → changed wallet | fix · `.cacheqa` · mock | Saved rank and store painted 1.3 s after `am start`; changed wallet (9,999) shown 57 s after Riot answered again, no tap (the 60 s retry; real network return uses the `online` event) |
| Live phases, then restart with Riot unreachable | fix · `.cacheqa` · mock | Pregame 5 and in-game 10 Riot IDs; after restart Live shows no match, roster or presence from disk; Party claims no party |
| Name service withholding names | fix · `.cacheqa` · mock | 9 players "· Recent" + "Checking the Riot ID", own ID current; names back: 10 current, 0 Recent within 3 s |
| Offline cache controls | fix · `.cacheqa` · mock | Limit 64 MB trimmed images 72 MB → 14 MB (quarter = 16 MB); Clear Store removed Store only; Clear all → 0; accounts 2, settings 38, wishlist 1, Store history 2, local lineup 1, preset 1 survived; Refresh now 5/5; limit back to 512. Confirm dialog: Android's stock dialog, like every other destructive action in the app |
| Desktop mock capture | fix · Electron · mock | 59 captures, no warnings, overlays render |
| Logcat (whole session) | all | No SexyVal crash, ANR or page error |

### Paired measurements (5 trials, alternating order)

Same phone, mock data, two mock accounts, mock latency 120 ms. `cachebase` = `77f3a53`, `cacheqa` = this branch, both
debug. Median [range].

| Metric | 77f3a53 | This branch |
| --- | ---: | ---: |
| `am start -W` launch | 608 [598–653] ms | 639 [612–685] ms |
| First contentful paint | 460 [424–468] ms | 456 [428–508] ms |
| Largest contentful paint | 2,376 [2,244–2,444] ms | 552 [528–592] ms |
| Riot requests in the first 6 s | 56 | 39 [32–57] |
| Repeat read: profile / missions / leaderboard | 165 / 311 / 172 ms | 4 / 2 / 11 ms |
| Repeat read: loadout (1 min TTL, not read at startup) | 161 ms | 168 [6–180] ms |
| Riot requests for those four reads | 7 [7–8] | 1 [0–2] |
| Riot requests, two rapid tab tours | 10 [9–31] | 8 [8–12] |
| Riot requests, 30 s idle on Home | 44 [44–54] | 44 [44–45] |
| Career scroll jank / p90 / p99 | 5.13 % / 17 / 26 ms | 2.02 % / 14 / 15 ms |
| PSS / RSS | 127.3 / 311.6 MB | 129.8 / 314.8 MB |
| WebView origin storage | 5.6 MB | 9.3 MB |

Launch is ~30 ms slower within overlapping ranges; meaningful content arrives ~1.8 s sooner. Idle traffic is the Live
loop (party, pregame and core-game every ~2 s, unchanged from the baseline) plus one storefront call a minute.

### Not covered in Run 2

Cold empty launch (would need reinstalling and signing in the test package per trial), update over an older APK, TTL
boundaries on a device, a second real Riot account, a real match, the widget on the launcher. The real debug app was
taken offline only once; no further device-level offline tests (see above).

## Run 3 · 2026-12-21 (Android 3.0.0 candidate)

Changes: best level by default (`bestLevel` in `shared/collection.ts`), native background download of whole video clips
(`SvMedia.keep`) and cacheable holds, other players' views reused for 15 minutes (`otherTtl`), matches kept past Riot's
history (`shared/matchArchive.ts`, `core/services/matchArchive.ts`), Night Market counted once per run and left out of
"most repeated", profile no longer stuck "loading" for a match without the player. Android `versionName` 3.0.0.

| Case | Build · package · data | Result |
| --- | --- | --- |
| Best level | 3.0.0 · `.debug` · real | Kuronami no Yaiba (2 levels): hold plays level 2, sheet opens on level 2 "Animation" |
| Video cache | 3.0.0 · `.debug` · real | Cache folder was empty on 2.3.6-debug after many plays; now holds the clips. First play 1,256 ms; saved clips start in 159–184 ms (6 holds, 2 skins) |
| Store › History | 3.0.0 · `.debug` · real | "Seen 8× Minima Vandal" (Night Market) → "Seen 2× Neo Frontier Marshal" (daily) |
| Walk / interactions | 3.0.0 · `.debug` · real | 20/20 clean; 41/41 |
| Account stress / races | 3.0.0 · `.cacheqa` · mock | 10/10; 12/12 after limiting the wallet check to Home and Store (a Collection skin costs 4,350 VP, the mock wallet) |
| Riot unreachable / Live / names | 3.0.0 · `.cacheqa` · mock | Saved paint ~1.4 s, changed wallet 57 s after recovery without a tap; no match or party from disk; Recent names → current in 3 s |
| Offline cache controls | 3.0.0 · `.cacheqa` · mock | Limit, per-category and full clear, survival as in Run 2. Refresh now reported 4 of 5 until the profile "loading" fix; then 5 of 5 |
| Update signing | production 2.3.6 | Installed APK = released APK (`c264a42c…`), signer `e64930be…` = `android/release-signer.sha256`; 3.0.0 is versionCode 30000 > 20306 |

Paired trials (5, same method as Run 2), 77f3a53 vs 3.0.0: launch 607 vs 635 ms, FCP 444 vs 496 ms, LCP 2,332 vs
600 ms, first-6 s requests 56 vs 35, repeat reads profile/missions/leaderboard 167/280/177 vs 4/2/9 ms, Career jank
4.92 % vs 2.25 % (p99 24 vs 16 ms), PSS 127.0 vs 131.1 MB, origin storage 5.6 vs 8.8 MB. FCP is ~50 ms later than the
baseline in this run (Run 2: level); not isolated.

Not covered: device-level offline (the phone's network is never toggled: it tethers the PC), a real over-the-air
update to a signed 3.0.0 (needs the release), cold empty launch, upgrade over an older APK with saved views.
