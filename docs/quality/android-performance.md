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
