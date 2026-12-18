# Android audit: performance

Every number says where it came from. Debug builds are slower than release (no R8, debuggable WebView); release-build
numbers are labelled.

## Baseline (2026-12-18, Nord 4, 2.3.3-debug from d40cae6, real account, signed in, Wi-Fi)

| Metric | Value | How |
| --- | --- | --- |
| Cold start after install (first run) | 1,065 ms | `am start -W` TotalTime |
| Cold start ×3 | 697 / 597 / 611 ms | `am force-stop`, 2 s, `am start -W` |
| Page DOMContentLoaded / load | 249 / 268 ms | Navigation Timing in the WebView |
| First paint / first contentful paint | 260 / 440 ms | Paint Timing |
| JS heap (UI thread) after start | 16 MB | `performance.memory` |
| Process PSS / RSS after start | 182.8 MB / 345.7 MB | `dumpsys meminfo` (Java heap 39 MB, native 41 MB, graphics 5.6 MB) |
| Resources loaded at start | 17 | Resource Timing |
| Mobile bundle | index 907.7 kB (gzip 268.5), app chunk 281.6 kB (gzip 101.8), worker separate | `npm run mobile:build` |
| Debug APK | 6,195,993 bytes | `assembleDebug` |

## Scrolling at 120 Hz (Nord 4, 2.3.3-debug + audit fixes, real account)

6 flings down and 6 up per screen (`adb shell input swipe`, 180 ms), `dumpsys gfxinfo` reset before each.

| Screen | Frames | Janky | p90 | p99 | Slow UI thread |
| --- | --- | --- | --- | --- | --- |
| Career | 761 | 0.92 % | 12 ms | 19 ms | 2 |
| Store › History | 641 | 8.11 % | 14 ms | 22 ms | 20 |
| Store › Night Market | 278 | 4.32 % | 16 ms | 24 ms | 4 |
| More › Collection | 924 | 1.41 % | 13 ms | 17 ms | 5 |

Night Market was 15.9 % janky in the 2026-12-01 baseline (B13). Main thread while scrolling (rAF gaps, 2,550
frames): p50 8.3 ms, p90 8.4 ms, 37 over 12 ms, 3 over 25 ms on both Career and History, and one Long Animation Frame
(46 ms, a worker message) in History: the History jank is draw/raster work, not script. A/B with CSS switched off at
runtime (two runs each): blur 6.8/8.6 % → 9.6/9.6 %, images hidden 9.3/8.4 %, shadows+filters off 8.2/9.5 %,
gradients off 8.0/9.6 %: none of them is the cause (AND-012, open).

## Memory across repeated navigation (Nord 4)

`scripts/android-walk.mjs` (all 21 routes) three times in a row:

| | PSS | UI-thread JS heap |
| --- | --- | --- |
| Before | 166.6 MB | 26 MB |
| After walk 1 | 188.8 MB | 26 MB |
| After walk 2 | 184.5 MB | 26 MB |
| After walk 3 | 188.2 MB | 26 MB |

Flat after the first walk (lazy screens and images loaded once): no growth from leaked listeners, timers or retained
screens.

## Start and resume after the audit fixes (Nord 4, c4196bf debug)

| | Value |
| --- | --- |
| Hot resume (Home key, 5 s, `am start -W`) ×3 | 54 / 54 / 52 ms |
| Cold start ×2 | 655 / 608 ms (baseline 697 / 597 / 611 ms) |
| R8 release APK | 2,210,582 bytes (debug 6.2 MB); emulator cold start 2,376 ms in the smoke test |
