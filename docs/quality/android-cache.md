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
- [ ] Investigate six desktop mock capture warnings for overlays that were not visible in steps 21a/b/e/c and 22f/g. Compare with the baseline before attributing them to a change.
- [ ] Repeat M8, full interaction matrix, offline restart and timed fresh reconnect on the installed build. Exercise all nested controls, media, transitions and live name recovery.
- [ ] Repeat isolated mock races and partial failures on the latest build. Check rotation under wallet failure, rate limiting, late invalidation, clear and rebuild, limits, LRU, corruption and upgrade.
- [ ] Finish matched startup, frame, memory, network and storage comparisons. Fix confirmed regressions and retest. No exhaustive device or performance sign-off yet.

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
