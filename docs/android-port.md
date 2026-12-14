# SexyVal Android port

Implement Android inside this repository: `mobile/` for the Capacitor web entry and bridge, `android/` for the native Gradle project, `core/` for shared services extracted one at a time. The Windows app stays in `main/` with its current startup and release flow. Apply the root [project rules](../CLAUDE.md), including **How SexyVal talks to Riot**, and the [Android design spec](android-design.md). Inventories and line counts below are the 2026-11-30 audit snapshot: re-check paths, APIs and counts against the current checkout before using them as acceptance criteria.

## B0. Goal and tracker

**Goal.** An Android app with every desktop feature, signed in with Riot inside the app the same way the desktop app does it, so no PC is needed to get tokens. Boost and Stretch stay desktop-only (with their helper, elevated task, game watcher and competitive FPS preset). Things a phone can't do (drawing over the PC game window, reading the PC's files) get the closest phone equivalent in B6.

| Phase | What | Status |
| --- | --- | --- |
| P0 | Audit (B1) | ✅ documented 2026-11-30 |
| P0 | [Android design spec](android-design.md) | ✅ documented 2026-11-30; D1–D7 = the recommended choices (owner default, 2026-12-01) |
| P0 | Desktop baseline | ✅ 2026-12-01: `npm run check` green (45 files, 490 passed, 1 live-only skip), 55 mock screenshots kept to compare |
| P0 | Android mock Store prototype (debug APK) | ✅ 2026-12-01 on the emulator, headless Chromium and the Nord 4 |
| P0 | Owner answers for this slice | ✅ package id, sideload only, Android 8+, D1–D7 (B13); `store.apk` source located; B12 Q2 (replace it?) and Q5–Q10 open |
| P0 | Spikes S1–S5 | ✅ S1 passed on the Nord 4 2026-12-01 (owner's real account; emulator run still open). 🟡 S2: re-auth across an app update and three cold starts, with Riot rotating the cookies; the 48 h run is open. S3–S5 ⬜ |
| P1 | Extract the smallest `core/` seam the first slice needs; grow it behind `Platform` | ✅ 2026-12-01: every portable service, the Riot session/API, the game loop, settings and the RPC registry run from `core/app.ts` on both shells (B13) |
| P2 | Android shell, Riot sign-in (after S1/S2), Store and the other read-only features; S6 on the first representative Store build | 🟡 every screen reachable on Android (tabs + More), phone layouts via the `m:` variant; every screen's data verified live on the Nord 4. Open: medium/expanded layouts, long-press previews, S6 |
| P3 | Live, Party, Spending, Friends (each after its spike) | ⬜ |
| P4 | Background store sync, notifications, widget, Live watch | 🟡 2026-12-14: native notifications (store, friends, updates channels; permission card after sign-in; a tap opens its screen); the Store widget with `StoreWorker` (refresh and watchlist alert with the app closed). Open: `ValWebWorker`, the store-inbox ingest into the archive, Live watch and the match notifications |
| P5 | Parity polish, updater, vault, release | 🟡 2026-12-14: Android 1.0.0 released with v2.7.1 (signed, minified APK; `latest-android.json`), in-app updater, Android CI with emulator smoke and update tests. Open: the signing key in repository secrets (signed outside CI until then), vault folder, icon picker, store proxy, tablet layouts |

### First implementation session

1. Inspect the checkout: the desktop startup entry, the `window.sexyval` contract (`shared/types.ts`, `main/preload.ts`, the RPC registry in `main/main.ts`) and the mock Store fixtures. Run `npm ci`, `npm run check` and `npm run screenshots` (needs a display; on a headless Linux session try `xvfb-run -a npm run screenshots`, else record it as pending). Record failures and keep the screenshots to compare against before changing shared code.
2. Build a small Android debug prototype in `mobile/` and `android/` on the session branch: the existing Store rendered with mock data through the existing bridge shape. Verify build, startup, four Store tiles, refresh and opening the skin sheet. A temporary mock adapter is fine; the prototype needs nothing live.
3. Use that run to decide where the smallest `core/` seam belongs. Move one service and its callers at a time; run the desktop checks and compare the mock screenshots after each shared change.
4. Run S1 and S2 as soon as an emulator or the phone is available: sign-in unlocks everything live. Record S3–S5 as each becomes possible. Keep building mock-backed UI, adapters and tests while results are pending. Run S6 once Store uses the full catalog and a representative cache.

Status 2026-12-01: steps 1–3 done on branch `android/p0`, and step 4's sign-in is built and waiting for S1 (B13). Build and run: `npm run android:debug`, then install `android/app/build/outputs/apk/debug/app-debug.apk`; `npm run mobile:fixture` only when the mock Store changes. `npm run mobile:dev` serves the demo Store in a desktop browser. Debug switches, set from Chrome's remote DevTools (`chrome://inspect`): `localStorage['sv:dev:mock'] = 'http://10.0.2.2:5199'` (emulator) or `'http://127.0.0.1:5199'` (phone after `adb reverse tcp:5199 tcp:5199`) runs the real sign-in and Store code against `node dist-electron/mock/standalone.js 5199`; `sv:dev:demo = '1'` shows the canned demo Store; `sv:dev:ua = 'chrome'` drops the WebView marker from the sign-in page's user agent (S1 fallback).

## B1. Audit: what ports and what doesn't

Grep-verified against every file (`grep` for `electron`, `node:*`, `undici`, `Buffer`, `child_process`, `BrowserWindow`, `protocol.handle`):

| Layer | Lines | Verdict |
| --- | --- | --- |
| `shared/` | 7.9k | **Reuse verbatim.** Zero platform imports. |
| `renderer/src/` | 11.2k | **Reuse** behind `window.sexyval`. Needs the responsive/touch pass in the design spec. Desktop-isms: sidebar + `minWidth 1100`, window drag strips, `titleBarOverlay`, hover previews (8 screens), keyboard shortcuts (Ctrl+K, Ctrl+1…0, video Space/arrows/M/F), fixed `w-[NNNpx]` panels and wide tables. |
| `main/services/` platform-neutral (30 files) | ~5.4k | **Reuse after swapping I/O.** Only `node:fs`/`node:path` (14 files), `node:crypto` (randomUUID/hashes in hub, loadout, valWebSync, vault), `Buffer` base64 (assets, hub, valWebSync, vault), `node:zlib` (vault gzip), `setInterval(...).unref`, `process.env` and `httpRequest` from undici. |
| `main/riot/api.ts`, `session.ts`, `http.ts` | 0.7k | **Reuse**; `http.ts` becomes the Platform HTTP port. Session's Riot Client half (lockfile, external-sessions, `ShooterGame.log`, region-locale) is desktop-only and becomes an optional provider. |
| `main/loop.ts` | 0.5k | **Reuse**; the "is Valorant running" source (external-sessions) and chat presences (local API) become pluggable. |
| `main/auth/reauthPolicy.ts` | 0.1k | **Reuse verbatim** (pure). |
| `main/auth/accounts.ts` | 0.7k | **Same flow, native I/O** (B4). The token/state logic and the policy are shared; Electron's `BrowserWindow`, `session.fromPartition` and cookie jar become the `RiotAuth` plugin. Desktop keeps its adapter. |
| `main/services/spending.ts` | 0.3k | Logic reused; the hidden `BrowserWindow` that runs `PAGE_FETCH` on support.riotgames.com becomes a native WebView (`RiotPage`). |
| `main/services/hub.ts` (friends half), loop presences | 0.1k | The local chat API (`/chat/v4/*`) **doesn't exist on a phone** → Riot XMPP (B5). Pure presence decoders move to `shared/`. |
| `main/riot/events.ts` | 0.1k | The local WebSocket **doesn't exist on a phone** → polling, plus XMPP self-presence as the "nudge". |
| `main/protocol.ts`, `artGuard.ts` | 0.5k | Custom schemes → native request interception with the same caching, Range and placeholder rules. |
| `main/main.ts` | 1.2k | Split: ~700 lines of service wiring + the RPC registry move to `core/app.ts`; window, tray, dialogs and IPC stay Electron. |
| Excluded: stretch, boost, system, gameSystem, displayMode, overlay, helper, shared/{boost,stretch,fullscreen} | 1.7k | Desktop only (Boost/Stretch out of scope; overlay and display mode get B6 replacements). |
| Desktop-only but replaced: warp, netRoute, update, appIcon, perf, screenshots | 1.1k | Each has an Android equivalent in B6. |
| `mock/` | 2.2k | **Reuse** as the Android dev backend (`npm run mock:server`; the emulator reaches `http://10.0.2.2:<port>`, a USB phone uses `adb reverse`). |

**Bottom line:** about 29k of the ~34.5k app lines (plus the 7k lines of tests) carry over unchanged or with mechanical I/O swaps. The new work is native: HTTP without CORS, Riot sign-in with per-account cookie jars, XMPP chat, background workers, notifications, widget, media interception, APK updates, and the responsive UI pass.

The renderer talks to the backend only through `window.sexyval` (`SexyValApi` in `shared/types.ts`). The audit counted 8 named channels, 112 RPC methods (`api.rpc`, registered in `main/main.ts`) and 23 push events (`api.on`, allow-listed in `main/preload.ts`). Compare the B6 checklist with the current registry and allow-list before implementing.

## B2. Architecture decision

**Chosen: Capacitor (latest stable, Android only) + a platform-neutral `core/` + Kotlin plugins.**

- The React renderer runs in the Capacitor WebView unchanged except for layout.
- Today's main-process services move to `core/` and depend on a `Platform` interface instead of Node/Electron. Desktop keeps running the same `core/` through an Electron adapter, so one codebase serves both and weekly desktop releases don't fork from Android.
- On Android, `core/` runs in a **Web Worker** inside the WebView. The worker ↔ UI boundary is message passing, exactly like Electron's IPC today (payloads are already structured-clone safe), so heavy work (Squad bootstrap, ridge fits, warehouse ingest, catalog builds) never janks the UI. Platform calls from the worker are proxied to the main thread, which calls the Capacitor plugins. Fallback if workers cause trouble: run core in-process (same API).
- Kotlin only where the web platform can't do it (B3).

Alternatives considered:
- **Kotlin/Compose rewrite:** throws away ~27k lines of tested TS and doubles every future feature.
- **React Native:** the UI is DOM + Tailwind + GSAP; it would be a full UI rewrite.
- **Embedded Node runtime (nodejs-mobile) running `main/` as is:** +30–50 MB, an older Node, a weak background story, and every Electron API still needs an adapter. Revisit only if the `core/` extraction stalls.
- **PWA / extending yoshik.xyz/val:** browsers can't call Riot (no CORS), so a server would have to hold every user's live session for writes (party, loadout), and there would be no native widget, workers or storage. The web store stays a separate product.

### Target layout

```
shared/     pure logic (unchanged rules)
core/       platform-neutral app: platform.ts (the port), app.ts (createApp: wiring + RPC registry + events),
            riot/{api,session,http}.ts, auth/{accounts,reauthPolicy}.ts, loop.ts, services/*
main/       Electron only: main.ts, preload.ts, protocol.ts, overlay.ts, update.ts, platform/electron.ts,
            riot/{events,netRoute,localClient}.ts, services/{stretch,boost,system,gameSystem,displayMode,warp,perf}.ts
renderer/   React UI shared by both shells (responsive)
mobile/     Capacitor web entry: index.html, bridge.ts (SexyValApi on the UI thread), worker.ts (core),
            platform/android.ts, plugins/*.ts (TS interfaces + web/mock implementations for Playwright)
android/    Capacitor Gradle project: Kotlin plugins, workers, widget (package id: see B12)
mock/       mock Riot server (desktop mock mode and the Android dev backend)
tests/      vitest, plus tests/platform/memory.ts (in-memory Platform for core tests)
```
Configure lint in P1 to reject `electron`, `node:*` and `undici` imports under `core/` and `shared/`, and the `Buffer`/`process` globals there.

### The Platform port (sketch, settle in P1)

```ts
export interface Platform {
  kind: 'desktop' | 'android';
  http: { request(url: string, o: { method?; headers?; body?; timeoutMs?; redirect?: 'follow' | 'manual'; route?: 'store' }): Promise<HttpResult>;
          binary(url: string, o?): Promise<{ status: number; type: string; bytes: Uint8Array }> };
  files: { readText; writeTextAtomic; readBytes; writeBytes; list; stat; remove; rename; mkdir }; // relative to the data root
  crypto: { uuid(): string; randomHex(n: number): string; sha1Hex(b: Uint8Array): Promise<string>; sha256Hex(b: Uint8Array): Promise<string> };
  gzip: { compress(b: Uint8Array): Promise<Uint8Array>; decompress(b: Uint8Array, max: number): Promise<Uint8Array> };
  signIn: { add(): Promise<AuthRedirect | null>; signInAgain(id); attempt(id): Promise<ReauthAttempt>; ssoCookies(id); clear(id) };
  riotPage: { run(url: string, script: string, accountId: string | null, timeoutMs: number): Promise<unknown> }; // spending
  chat?: ChatBackend;          // desktop: local /chat/v4; android: XMPP plugin
  localClient?: LocalClient;   // desktop only: lockfile, external-sessions, ShooterGame.log, local WebSocket
  notify(title: string, body: string, o?: { channel?: string; tag?: string }): void;
  ui: { openExternal(url); clipboard(text); saveFile(name, data, mime); pickImage(); pickFile(exts) };
  config: Record<string, string | undefined>; // replaces process.env
  log: Logger;
}
```
`assetUrl()`/`img()`/`video()` (today `svasset://img/<b64url>` built with `Buffer` in `main/services/assets.ts` and `btoa` in `renderer/src/lib/media.ts`) become one helper that asks the platform for its media URL prefix.

## B3. Native pieces (Kotlin, Capacitor plugins)

| Plugin / component | Replaces | Notes |
| --- | --- | --- |
| `RiotHttp` (OkHttp) | undici `httpRequest`/`httpBinary` | No CORS; per-request headers incl. `User-Agent` (the desktop's `ShooterGame/...` value); `redirect: manual` (needed for cookie re-auth); timeouts; bounded response size; optional proxy (netMode parity). Returns `{status, headers, text \| base64, url}`. Rate limiting stays in JS (`shared/rateLimit.ts`). Never logs headers, cookies or bodies. |
| `RiotAuth` | `AccountManager` windows/partitions | B4. Sign-in Activity, encrypted per-account SSO cookie store (Android Keystore), silent re-auth, cookie hand-out for the web store and the spending page. Excluded from Auto Backup (`dataExtractionRules`). |
| `RiotChat` (XMPP over TLS) | local `/chat/v4/*`, local WebSocket | B5. Spike S4 first. |
| `Media` (`shouldInterceptRequest` on `https://localhost/_sv/…`) | `svasset://`, `svvideo://`, `svlocal://` | Image disk cache with the placeholder guard (404 for `PLACEHOLDER_ART`, delete cached copy), video Range streaming with the "Keep watched videos" LRU cache (`videoCacheMaxMb`), at most 2 previews, lineup images from app files. Host allow-lists match `main/protocol.ts`. |
| `Files` | `node:fs` via `paths.ts`/`jsonStore.ts` | Atomic write (temp + rename), per-file write queue, `readJsonStrict` semantics (missing vs unreadable). `@capacitor/filesystem` is fine if atomic rename holds. |
| `RiotPage` | spending's hidden `BrowserWindow` + `executeJavaScript` | WebView with the account's cookies injected loads Riot's purchase-history page and runs the desktop's `PAGE_FETCH`; `evaluateJavascript` doesn't await promises, so the script reports back through a `@JavascriptInterface` callback. |
| Workers | tray + `setInterval` while closed | B8: `StoreWorker`, `ValWebWorker`, `UpdateWorker` (WorkManager), Live watch foreground service. |
| Widget | `store.apk` (separate, source not in this repo) | Today's four for the active account from the store inbox/archive. |
| Updater | `electron-updater` | GitHub release check, APK download, `PackageInstaller` (`REQUEST_INSTALL_PACKAGES`), same "safe moment" rule (`shared/update.ts`: not in a match, no video, no unsaved loadout). |
| Icon picker | `appIcon.ts` | One `activity-alias` per icon (red, teal, gold, mono), toggled with `setComponentEnabledSetting`. |
| Stock plugins | dialogs, shell, clipboard, Notification | `@capacitor/app` (back button, pause/resume, state restore), `browser`, `clipboard`, `share`, `local-notifications` (+ `POST_NOTIFICATIONS` on 13+), photo picker. |

## B4. Sign-in and tokens on Android

The owner's requirement, and the heart of the port: tokens come from Riot's own sign-in page inside the app, exactly as the desktop's **Settings → Accounts → Sign in with Riot** does today (`main/auth/accounts.ts`). Same client, same redirect, same endpoints, same re-auth rules; only the window and cookie jar are native. Build it against the mock's sign-in pages first (`mock/server.ts` serves `/__auth/authorize`, `/__auth/entitlements`, `/__auth/userinfo`, `/__auth/geo`), then run S1 and S2 on a real account.

1. **Add account.** A full-screen WebView loads `AUTHORIZE_URL` (`shared/connection.ts`: `client_id=play-valorant-web-prod`, `redirect_uri=https://playvalorant.com/opt_in`, `response_type=token id_token`). JS, DOM storage and third-party cookies are on (Riot's page uses hCaptcha). The app never sees the password. The navigation to `https://playvalorant.com/opt_in#access_token=…&id_token=…&expires_in=…` is caught in `shouldOverrideUrlLoading` (server redirects included) with `onPageStarted` as a fallback, cancelled, and parsed with the existing `parseAuthRedirect`. The desktop's window-title hint ("tick Stay signed in") becomes a banner.
2. **Complete** exactly as desktop `complete()`: `POST entitlements.auth.riotgames.com/api/token/v1` → entitlement, `GET auth.riotgames.com/userinfo` → PUUID and Name#Tag, `PUT riot-geo.pas.si.riotgames.com/pas/v1/product/valorant` → region (authoritative), all through `RiotHttp`.
3. **Keep the sign-in.** Copy `RIOT_SSO_COOKIE_NAMES` (`ssid, clid, csid, ccid, tdid, sub, asid` in `shared/valWeb.ts`) for `https://auth.riotgames.com/` out of the WebView `CookieManager` into the encrypted per-account store; give a session-only `ssid` a 30-day expiry (the desktop's `KEEP_SIGNED_IN_S`). Then clear Riot cookies from the shared WebView jar so accounts never mix. (androidx.webkit multi-profile is an optional upgrade, not a requirement.)
4. **Silent re-auth** (every ~50 min, on a 400/401, 15 s after start, and inside background workers): native `GET AUTHORIZE_URL` with the stored cookies and `redirect: manual`. A 3xx to `playvalorant.com/opt_in#…` → fresh tokens, and `Set-Cookie` refreshes the store. Riot's login page → `login-required`; a challenge page → `challenge`; I/O error → `network`. The result feeds `classifyReauth`/`onLoginForm` unchanged, so the never-sign-out rule holds. If the HTTP path says `login-required`, retry once in a hidden WebView with the cookies injected and `PAGE_PROBE` before counting a strike (desktop behaviour). This cookie-only refresh is what the yoshik.xyz/val Worker already runs in production; S2 confirms it from a phone.
5. **Tokens stay in memory** (the JS core and the native workers each mint their own; nothing persisted). The reauth policy is ported to Kotlin for the workers and tested against golden fixtures (`tests/fixtures/reauth-policy.json`) that the TS tests read too. Cover cancellation, network failure, expiry, retry, account switch and process restart with mock accounts before S2.
6. **No Riot Client on a phone:** the token source is always the active saved sign-in. `accountMode` (follow/pinned) is hidden; region comes from riot-geo, the client version from `valorant-api.com/v1/version` (cached, refreshed on a game update). `X-Riot-ClientPlatform` keeps the PC value from `main/riot/session.ts`: requests are made for the PC account.
7. **Sign out & wipe** per account deletes its cookies, tokens and per-account data.

If S1 fails (Riot blocks or changes the WebView login), keep mock sign-in, cached data and manual paths working, record the failure in B13 and decide the next step with the owner. Never automate a captcha.

## B5. Live, party and friends without the Riot Client

Build each against the standalone mock first (`MOCK_PHASE`, `MOCK_SQUAD`; see `docs/TECHNICAL.md#mock-mode`), then turn it on live after its spike.

- **"Is Valorant open on the PC?"** Desktop reads external-sessions from the local client. Android probes `GET glz /parties/v1/players/{puuid}` with the signed-in tokens: a 200 with `CurrentPartyID` means the player is online in the game; 404 means closed. `GameLoop` gets a pluggable `GameOnlineProbe` (desktop: external-sessions; Android: party probe + XMPP self-presence). Cadence on Android: 15 s idle while the app is open, then the existing `nextDelay` cadences (1 s in queue and agent select); backoff always wins. Live after S3.
- **Instant updates.** No local WebSocket; polling is the baseline. With XMPP connected, the presence of your own PC session (`sessionLoopState`, `partyState`) calls `loop.nudge()`, as `RiotEvents` does today.
- **Party brackets** in Live (`groupParties` via presences): from XMPP presences (friends only, the same coverage as desktop).
- **Party screen:** every glz party action the desktop has works with signed-in tokens while the game is open on the PC (Riot's party service only knows online players). Gate controls on the probe, not on `conn.valorant` from the local client. Every write is still a button press. Live after S3.
- **Overlay replacement:** "Match found" as a heads-up notification the moment the queue pops; during agent select an ongoing notification with the map and starting side (ATK/DEF, `shared/side.ts`), never enemy info, removed on the next phase. `overlayEnabled` / `overlayMatchFound` drive these; position, size and display pickers are hidden.
- **Friends (XMPP, S4).** The flow to verify: PAS token from `riot-geo.pas.si.riotgames.com/pas/v1/service/chat` → chat host from `clientconfig.rpg.riotgames.com` (`chat.affinities`) → TLS (5223) → SASL with the access token + PAS token → bind/session → roster → presences (`<valorant><p>` base64, decoded by today's `decodePresence`/`friendPresence`/`presenceStatus`, moved to `shared/`). Friend requests (send/cancel) over the roster are undocumented: implement only if verified, else list them under "Not implemented" like desktop's accept-request. Our own presence must not disturb the PC session; the expected answer is a mobile-style presence like Riot Mobile's (`isMobilePresence` already understands it). Friend watch notifications (`watchEvents`) run in the Live watch service when the app is backgrounded. Without XMPP, the rest of Hub still works.

## B6. Feature parity matrix

✅ reuse core as is · 🔧 adapt · 📱 native plugin · ⊘ impossible on a phone → replacement · ✖ out of scope. Anything live turns on after its spike (B10).

| Area | Feature | Android plan | Phase |
| --- | --- | --- | --- |
| Shell | Sidebar nav, Ctrl+K palette, Ctrl+1…0 | 🔧 bottom nav (Live, Store, Collection, Loadout, More) + More screen; search button opens the same palette full screen | P2 |
| Shell | Connection pill + health panel | 🔧 status dot on the avatar + sheet; `shared/health.ts` takes the platform kind (no lockfile/Riot Client rows; adds XMPP and probe rows) | P2 |
| Shell | Session-expired alert, toasts, What's new, vault tip, resume after update | 🔧 same components; resume uses app pause/resume and saved nav state after process death | P2/P5 |
| Live | Queue timer, RR penalty banner | ✅ via the party probe (S3) | P3 |
| Live | Agent select: map, ATK/DEF side, timer, allies' rank/peak/SV Score/last 5, party brackets, Loadout shortcut | ✅ + B5 (S3) | P3 |
| Live | In game: both teams, compact/expanded rows, lifetime + Estimated MMR on open, tracker.gg button | ✅ (tracker opens the browser) (S3) | P3 |
| Live | Agent select overlay, Match found | ⊘ notifications (B5) | P3 |
| Store | Daily, Night Market, bundles, wallet, owned badges, skin sheet (render, levels, videos, variants, Play all, sound) | ✅ + 📱 Media; pointer parallax off on touch | P2 |
| Store | Watchlist + alerts on any account | ✅ foreground; 📱 `StoreWorker` when closed | P2/P4 |
| Store | History calendar (search, stats), past bundles | ✅; captured while closed by `StoreWorker` | P2/P4 |
| Store | Spending: Riot purchase history, paste text, add by hand, refunded, Battle Pass override, FX, CSV export | ✅ manual flows + 📱 `RiotPage` for Riot's history (S5); CSV via share sheet | P3 |
| Collection | Skins grid (filters, sort, counters, virtualized), buddies/sprays/cards/titles | ✅; hover preview → long-press preview | P2 |
| Loadout | Guns (skin/level/variant), buddies, card, title, spray wheel, incognito/hide level, presets, apply bar | ✅ same pd endpoints as desktop's signed-in mode; apply re-reads the live loadout and merges, safe while the PC game is open | P2 |
| Missions | Dailies, weeklies, queued/future weeklies, battle/event pass, agent contracts (activate), account level | ✅ | P2 |
| Mastery | Every agent, detail, rewards, offline snapshot | ✅ | P2 |
| Profiles | Self / Name#Tag, history + filters, scoreboard, analysis, Lifetime tab, MMR chip, peaks, encounters | ✅; wide tables scroll sideways or become cards | P2 |
| MMR | Estimate, Solo/Team view, Squad report, forecast | ✅ (runs in the worker) | P2 |
| Party | Queue, start/stop, ready, open/closed, codes, join by code, invite Name#Tag, decline, kick, leave, pings, RR penalty | ✅ gated on the probe (S3) | P3 |
| Hub | Leaderboard, agents/maps/weapons browsers | ✅ | P2 |
| Hub | Friends, presence, requests, watch | 📱 XMPP (B5, S4) | P3/P4 |
| Lineups | Blitz library, my lineups (images, links) | ✅; image import via photo picker; images served by Media | P2 |
| Replays | 2D minimap replays from match details | ✅ | P2 |
| Replays | Local `.vrf` list, reveal in folder | ⊘ list shows recent matches only; a note says replay files live on the PC | P2 |
| Insights | Warehouse / Performance Intelligence, export CSV/JSON | ✅; export via share sheet / save dialog | P2 |
| Settings · General | Notifications, poll rate, history queue, icon picker, video cache + limit + clear, previews, sound, Live density, MMR view, platform type | ✅ / 📱 icon via activity-alias | P2/P5 |
| Settings · General | Launch at startup, close to tray, overlay position/size/display, display-mode warning | ⊘ workers survive reboot (`RECEIVE_BOOT_COMPLETED`); overlay → notifications | — |
| Settings · Accounts | Add, switch, remove, retry, sign in again, status + retry times | 📱 `RiotAuth` (S1/S2) | P2 |
| Settings · Accounts | Follow the Riot Client vs pinned | ⊘ always the saved sign-in | — |
| Settings · Network | yoshik.xyz/val web store: consent, connect, add device (PIN), sign out all phones, sync now | ✅ same Worker API and consent screen as desktop; cookies come from `RiotAuth`; the phone can be the uploader (B12 Q7) | P4 |
| Settings · Network | Smart Store Sync proxy (netMode, proxyUrl, test) | 🔧 OkHttp proxy (loopback rule revisited, B12 Q9) | P5 |
| Settings · Network | Cloudflare WARP row | ⊘ status hint + deep link to the 1.1.1.1 app (WARP on Android is a system VPN) | P5 |
| Settings · Data | Vault: snapshots, reminders, export/import/restore `.sxyval`, open folder | 🔧 export/import via the system file picker; optional auto-snapshots to a user-picked folder (survives reinstall); restore restarts the app; gzip via `CompressionStream` | P5 |
| Settings · Performance | Lightweight mode while Valorant runs | ⊘ becomes "data saver": no video autoplay/previews on mobile data, reduced motion | P5 |
| Settings · Prices | HenrikDev key (masked), offers status/refresh | ✅ key stored encrypted | P2 |
| Settings · Debug | Raw responses, unknown keys, logs | ✅ + share logs (redacted) | P2 |
| Settings · Updates | Auto update, check, install, releases link | 📱 APK updater | P5 |
| Settings · Stretch, Boost | — | ✖ | — |
| Dev | Mock mode, mock phase controls, screenshots | 🔧 `mock:server` on the dev machine + debug-only base URL; Playwright mobile screenshots (B9) | P1/P2 |

### Bridge checklist (every RPC and event in `main/main.ts` / `main/preload.ts`)

Parity is done when each line below works on Android or has its listed replacement. Same legend as above.

- **Channels (8):** `state:get` `shop:get` `shop:refresh` `settings:get` `settings:set` `debug:get` ✅ · `mock:is` `mock:phase` 🔧 (standalone mock control URL)
- **Catalog & prices:** `catalog:get` `catalog:refresh` `browse:get` `owned:get` `owned:refresh` `prices:get` `offers:status` `offers:refresh` ✅
- **Store:** `store:bundles` `store:history` `wishlist:get` `wishlist:info` `wishlist:toggle` ✅ · `network:status` `network:test` `network:syncNow` 🔧
- **Web store:** `val:status` `val:connect` `val:disconnect` `val:syncNow` `val:addDevice` `val:cancelDevice` `val:clearDevices` ✅ (cookies from `RiotAuth`, consent-gated as on desktop)
- **Accounts:** `accounts:list` `accounts:add` `accounts:switch` `accounts:remove` `accounts:signInAgain` `accounts:retry` 📱
- **Missions, Mastery, Party, Loadout:** `progress:get` `progress:future` `progress:activate` `mastery:get` `mastery:refresh` `mastery:agent` `party:get` `party:action` `party:configs` `loadout:get` `loadout:apply` `loadout:presets` `loadout:savePreset` `loadout:deletePreset` ✅
- **Players:** `profile:get` `profile:match` `profile:peaks` `mmr:get` `mmr:chip` `mmr:team` `lifetime:get` `encounters:get` `encounters:recent` `warehouse:get` ✅ · `warehouse:export` 🔧
- **Hub & lineups:** `hub:leaderboard` `hub:acts` `hub:lineups` `hub:saveLineup` `hub:deleteLineup` `lineups:library` ✅ · `hub:friends` `hub:friendRequest` `hub:cancelRequest` `hub:watchList` `hub:watch` 📱 XMPP · `hub:pickImage` 📱
- **Spending:** `spending:get` `spending:add` `spending:remove` `spending:refunded` `spending:clear` `spending:battlePasses` `spending:preview` `spending:commit` ✅ · `spending:openRiot` `spending:fetchRiot` 📱 `RiotPage` · `spending:csv` 🔧
- **Replays:** `replays:list` `replays:get` ✅ (no `.vrf` part) · `replays:reveal` ⊘
- **Vault:** `vault:status` `vault:snapshot` `vault:reminders` `vault:reminderSeen` `vault:export` `vault:import` `vault:restore` 🔧 · `vault:openFolder` ⊘
- **App:** `app:whatsNew` `health:get` `health:reconnect` `ui:report` `perf:status` 🔧 · `videos:info` `videos:clear` `clipboard:write` `open:tracker` `open:url` `update:status` `update:check` `update:install` `update:openReleases` 📱
- **Replaced or excluded:** `overlay:displayMode` `overlay:displays` `warp:status` `warp:set` `warp:install` ⊘ · `stretch:status` `stretch:monitors` `boost:status` `boost:preset` `boost:restorePreset` ✖
- **Events (23):** `state` `toast` `nav` `shop` `catalog` `owned` `prices` `accounts` `alert` `resume` `update` `store-archive` `mmr-team` `spending` `health` `vault-tip` `wishlist` `mastery` `val` ✅ · `quiet` ⊘ (data saver) · `warp` ⊘ · `stretch` `boost` ✖

## B7. UI adaptation (renderer)

The [Android design spec](android-design.md) covers the shell and every screen. Engineering notes that sit outside it:
- One renderer, two shells. The bridge adds `platform` to app state so copy can differ ("Riot Client · Valorant closed" → "Valorant closed on your PC"; `phaseLabel`, empty states, Hub's "needs the Riot Client").
- `App.tsx` has no history stack today; the mobile shell adds per-tab stacks and a Back router (design spec C3).
- Build the Android web assets through a separate entry in `mobile/`; keep Electron's Vite target (`chrome128`) and entry point. Pick the Android WebView baseline in P2 from the devices in use, check the WebView major version at start and offer "Update Android System WebView" when it is too old. The Android CSP (a meta tag) allows the local app assets and the `https://localhost/_sv/` media path.
- WebView settings: background `#000` (no white flash), `mediaPlaybackRequiresUserGesture` off only for muted previews, `textZoom` follows the system font scale (design spec C1), overscroll glow off (pull-to-refresh is ours, design spec C5).

## B8. Background work

WebView JS is suspended in the background, so anything that must happen with the app closed is native:

- **`StoreWorker`** (WorkManager): for every signed-in account, shortly after each rotation (`nextFetchAt` in `shared/storeArchive.ts`, 00:00 UTC + ~1 min) and hourly as a safety net. The time is a target: handle late runs and retries, no exact alarms. Steps: cookie re-auth → entitlement → storefront v3 POST (v2 GET fallback, as `main/riot/api.ts`) → write the raw JSON to `store-inbox/<puuid>-<ts>.json` → wishlist hits (core exports wishlist ids to a small JSON) and new-bundle check → notification → widget refresh. **Single writer:** only `core/` writes the archive; it ingests the inbox on start/resume through the existing StoreSync/StoreArchive path.
- **`ValWebWorker`**: the daily yoshik.xyz/val upload (fresh SSO cookie set + parsed store, `main/services/valWebSync.ts` semantics) when the web store is on and B12 Q7 is yes. Reuse the existing consent, disconnect and "sign out all phones" controls.
- **`UpdateWorker`**: daily release check.
- **Live watch** (opt-in foreground service with a persistent notification): while backgrounded, the party probe (10 s idle, 1 s in queue/agent select) for Match found / agent select notifications, plus friend watch over XMPP. Stops itself after the game has been closed for a while. FGS type to settle in P4 (`specialUse` fits a sideloaded app).
- OEM battery killers (OnePlus included): show "last captured" on the calendar and offer the battery-optimisation exemption screen.

## B9. Testing, mock, CI, release

- **Core:** the 46 vitest files keep running; services get an in-memory `Platform` (`tests/platform/memory.ts`) instead of `vi.mock('electron')`. Desktop `npm run check`, `npm run mock` and screenshots stay green and visually unchanged through P1.
- **Mobile UI:** Playwright against the mobile web build with mock plugins (no emulator needed), the viewports in design spec C11, one screenshot per screen like `npm run screenshots`.
- **Kotlin:** JUnit for redirect parsing, the cookie store, re-auth classification, worker deduplication and XMPP stanza parsing, with JSON fixtures shared with the TS tests where behaviour must match.
- **Dev backend:** `npm run mock:server` on the host; debug builds only allow a cleartext `SEXYVAL_MOCK_BASE` (e.g. `http://10.0.2.2:<port>`) for pd/glz/shared/auth. Release builds can't reach it.
- **CI:** an Android workflow beside the Windows one. On a clean checkout: `npm ci` → `npm run check` → mobile web build → `npx cap sync android` → debug Gradle build → mobile mock UI checks. Add signing (keystore from repo secrets, never committed) and a release job uploading the APK to the GitHub release when the release plan calls for it. `release.yml` (Windows) is untouched. Derive `versionName`/`versionCode` once B12 Q10 is settled.
- **Docs:** README gets an Android section; `docs/TECHNICAL.md` gets "Android" (sign-in, probe, XMPP, workers); every Android path verified only against the mock goes under "Untested against the live game".

### Emulator and USB phone testing

- Use Playwright and an emulator by default. For physical checks the owner connects their **OnePlus Nord 4** with a USB data cable and USB debugging on. Run `adb devices -l`; the owner accepts the authorization prompt on the phone if asked. Use `adb -s <serial>` for every phone command and only the intended device.
- Install the debug APK (`adb -s <serial> install -r android/app/build/outputs/apk/debug/app-debug.apk` once it exists). When the debug build needs the host mock server, use the debug-only base URL with `adb -s <serial> reverse tcp:<port> tcp:<port>`. Keep the debug app and its data separate from a release install.
- On the phone, exercise: first launch and Riot sign-in, Back navigation, refresh, notifications, widget placement, tap and refresh. Watch behaviour after backgrounding, screen lock, network loss and recovery, and a reboot when the owner agrees. Record the real refresh delay and the visible "last captured" state. Use mock fixtures for repeatable failure cases. Report the device and OS version with every observed result.
- With no phone connected, finish builds, desktop checks and emulator coverage and record hardware checks as pending. Confirm S6 on a device or emulator configured as the low-memory target before claiming it; Nord 4 numbers are a separate real-device baseline.

## B10. Spikes

Each spike gates its own feature; record dated results in B13. S1 and S2 come first.

| # | Question | Pass when |
| --- | --- | --- |
| S1 | Riot sign-in (the desktop's `play-valorant-web-prod` flow) in an Android WebView: the page loads, hCaptcha works, the `opt_in#access_token` redirect is caught, entitlement/userinfo/geo complete | The owner signs in a real account on an emulator and on the Nord 4 |
| S2 | Cookie-only re-auth (OkHttp, `redirect: manual`) from a phone keeps working | Tokens minted every 50 min for 48 h, and again after app restart, account switch and reboot; no false "Sign in again" |
| S3 | glz pregame/core-game/party reads and party actions with signed-in tokens from the phone while the PC plays | Live and Party match the desktop app through one full match; writes only on button presses |
| S4 | XMPP: connect, roster, presences; what friends see; no effect on the PC client or party | Friends list and statuses match the desktop Hub; PC session undisturbed |
| S5 | Riot purchase history through `RiotPage` with the account's cookies injected | Same purchases as desktop for the same account; manual import works either way |
| S6 | Bundle size, cold start and memory with the full catalog and a representative cache, on the first representative Store build | Cold start < 3 s to the cached Store; no OOM on a 3 GB target |

## B11. Risks

1. Riot changes or blocks the WebView login (captcha, WebView detection). Never automate captchas; if S1 fails, stop and decide with the owner.
2. Cookie re-auth from a phone IP gets throttled. The Worker already does it; S2 measures it on a phone. Account data stays put on network or challenge errors.
3. XMPP is undocumented and has side effects (presence). Feature-flag it; Hub keeps leaderboard and browsers without it.
4. Background limits (Doze, OEM killers) make store capture late or missed; the inbox design tolerates gaps and the calendar already shows unseen days as empty.
5. `core/` extraction regresses desktop. Small PRs, tests, desktop screenshots compared per PR.
6. Cookies on a phone are a target. Keystore encryption, backup exclusion, never in logs or the vault, per-account wipe.
7. Phone and PC writing at once (loadout, party): loadout already merges into the live copy; party actions refresh after each press.
8. Unofficial endpoints and Riot's terms: the same position as desktop, stated in the README ("use at your own risk").

## B12. Open questions for the owner

1. Confirm the package id and name (proposed `xyz.yoshik.sexyval`, "SexyVal"). Android lives in this repo.
2. Should this app replace `store.apk` (the Store widget, release `store-v1.3.0`)? Its source isn't in this repo: where is it?
3. Distribution: GitHub Releases sideload only (no Play Store)? Affects FGS types, naming and the updater.
4. Minimum Android version: 8.0 (API 26) like the widget?
5. Friends over XMPP: OK to show as "on Riot Mobile" to friends while the app is connected?
6. Live watch: OK with a persistent notification while it watches for queue pops?
7. Should the phone also upload to yoshik.xyz/val, like the desktop does (keeps the web store fresh without the PC)?
8. Moving data between PC and phone: is a one-way `.sxyval` import on the phone enough, or do you want ongoing sync?
9. Store proxy on Android: is the "store blocked on my network" case relevant on mobile data? Allow non-loopback proxies there?
10. Versioning: same version numbers as desktop, or separate Android versions? *Settled 2026-12-14 (follows the 0.x practice): separate, in `android/version.properties`, starting at 1.0.0 for the first signed release; each GitHub release carries both apps.*

## B13. Spike log and decisions

Add dated entries: what was tried, on which device (emulator, Nord 4, mock), the result, and the decision it led to.

**2026-12-01 · Owner defaults.** Package id `xyz.yoshik.sexyval`, name "SexyVal"; the debug build installs beside it as `xyz.yoshik.sexyval.debug`, "SexyVal debug". GitHub sideload only, no Play Store. minSdk 26 (Android 8). D1–D7: the recommended column of the design spec's C12. B12 Q2: the `store.apk` source is `C:\vibecoded\sexyval-store` on the owner's PC (local git only, separate app `xyz.yoshik.store`); whether this app replaces it is still open.

**2026-12-01 · Checkout and toolchain (owner's Windows 11 PC).** Local `main` was 3 commits behind `origin/main`; `android/p0` starts at `origin/main` d8812ce (2.4.2, which has the grey-X guard CLAUDE.md describes). Node 26.13, JDK 21.0.13 (Microsoft), Android SDK with platforms 37.2 and 37.0 (AGP installed 37.0 by itself on the first build), build-tools 36/37, emulator 37.3, adb 37.0.3. Capacitor 9.0.0 is the latest stable (published 2026-11-30): AGP 9.4+, compileSdk 37, minSdk 26, Java 21, Node ≥ 24. Pinned AGP 9.5.3, Gradle 9.9.2 and Kotlin 2.4.21, already in the Gradle cache from the Store widget. The Windows release workflow uses Node 20: the future Android CI job needs Node 24+. npm on this PC blocks install scripts, so after `npm ci` run `node node_modules/electron/install.js` or Electron has no binary.

**2026-12-01 · Desktop baseline (mock).** `npm ci` ok. `npm run check`: lint and typecheck clean, 45 test files, 490 passed, 1 skipped (the `SEXYVAL_LIVE=1` placeholder fingerprint test, by design). No failures before any change. `npm run screenshots`: 55 screens in 4 min 50 s, off-screen. B9's "46 vitest files" was 45 at this checkout.

**2026-12-01 · The first `core/` seam (decision).** The Store slice's whole service moved: `ShopService` and `WishlistStore` now live in `core/services/`, behind `core/platform.ts` (`http`, `json`, `log`, `assetUrl`) plus two interfaces for what stays desktop-side for now: `StoreApi` (Riot store calls and the session's generation; desktop: `RiotApi`) and `SkinLookup` (desktop: `AssetService`). `main/services/shop.ts` and `wishlist.ts` are thin desktop subclasses, so `main.ts`, `loop.ts`, `storeSync.ts` and the tests didn't change. `HttpError` moved to core (re-exported from `main/riot/http.ts`). Why here: with Riot calls and the skin lookup as interfaces the service needs nothing desktop-only, and the Android prototype can run the same code. `RiotApi`/`RiotSession`/`AccountManager` stay in `main/` until `RiotHttp` and `RiotAuth` exist. ESLint now rejects `electron`, `undici`, `node:*` and the Node built-ins, `Buffer`, `process`, and imports from `main/`, `mobile/` or `renderer/` under `core/` and `shared/` (shared was already clean). `tests/coreShop.test.ts` runs the service on the in-memory platform (`tests/platform/memory.ts`) with no electron mock. After each move: `npm run check` green; the screenshot diff against the baseline showed only mock randomness (map, agents, match ids), clocks and video frames.

**2026-12-01 · Android mock Store prototype (mock data only, no Riot calls).**
- Web: `mobile/` is its own Vite entry (`vite.mobile.config.ts`, out to `dist-mobile/`). `mobile/mock/bridge.ts` implements `window.sexyval` by running core `ShopService` over `mobile/fixtures/store.json`, which `scripts/make-mobile-fixture.mjs` captures from desktop mock mode (the mock server's storefront and wallet, the catalog entries built by the desktop's own services). `mobile/platform/android.ts`: JSON in localStorage until the Files plugin, redacted console log, media through `/_sv/`.
- Shared UI (desktop unchanged): `renderer/src/shell/` (`useWindowClass`, `back`, `scroll`, `MobileShell`) and `renderer/src/components/mobile/` (`AppBar`, `StickyRail`, `NavBar`, `Sheet`, `ScrollSegmented`, `PullToRefresh`). `Shop.tsx` and `SkinDetail.tsx` got compact branches; at expanded width (every desktop window) they render exactly as before. The media URL prefix is configurable (desktop default unchanged). Mobile CSS is scoped to `html.m-shell`. Phone Store shows Daily, Bundles and Night Market; Past bundles, History and Spending come with their own phone layouts. The other four tabs say what they wait for.
- Native: `android/` is the Capacitor 9 project. `MainActivity.kt`: SplashScreen, edge to edge with light bar icons, WebView `textZoom` from the font scale (85–130%), no overscroll glow, system Back routed to the web layers first. `SvMedia.kt`: `/_sv/img` (same host allow-list as `main/protocol.ts`, disk cache, Riot's placeholder answered 404) and `/_sv/video` (Range passed through, streamed, never buffered). Backups off (`allowBackup=false`, data extraction rules exclude everything). Adaptive launcher icon from the desktop mono mark, with a monochrome layer. `tests/androidParity.test.ts` keeps the Kotlin placeholder fingerprint and host lists equal to desktop's.
- Checks: headless Chromium (Playwright from another project) at 412×915 and 360×800: no horizontal scroll, tiles, the bar collapsing and the sticky rail, Night Market, Bundles, the sheet opening and closing on Back, refresh spinning and then the store again, Back from another tab to the Store, no console errors. Emulator (AVD `storetest`: Pixel 7 profile, Android 16, WebView 133): install ok; real taps open the sheet with the video playing (readyState 4, time advancing); Back closes the sheet; Night Market shows 6 tiles and Bundles 9; Back on the start tab leaves the app; refresh spins; every image loads through `/_sv/img`; ranged video requests return exact bytes. Kotlin JUnit 5/5. Cold start on the settled emulator 2.0–2.3 s (5.6 s on the first run after install). This is not S6: that needs the full catalog, a real cache and the low-memory target.
- Found and fixed on the emulator: WebView seeks into the stream it is given (skip to the range start, size from `available()`), so `/_sv/video` hands it the whole file from byte 0 and turns a skip into a fresh Range request. Empty cached images appeared after emulator crashes (rename without fsync), so writes sync before the rename, an empty cache file counts as missing, and a short download fails instead of being cached.
- Emulator notes for this PC: the headless emulator binary crashed (0xc0000005) three times under `-gpu guest`, and a "System UI isn't responding" dialog ate input. Stable: `-qt-hide-window -gpu host` (no window on screen) plus `adb shell settings put global hide_error_dialogs 1`. WebView 133 is below the 140 that Capacitor's SystemBars needs to draw under the status bar, so the emulator shows the padded fallback; a phone with an up-to-date WebView should draw edge to edge. Capacitor logs "Error injecting safe area CSS" when it runs while the page has no document (going to the background); harmless.
- Not done yet: the Nord 4 (no device connected); S1–S6; pull-to-refresh (built, not exercised: only the app bar's refresh button was); 130% font scale; TalkBack; predictive Back; the rail and sidebar layouts; long-press previews; the video cache.

**2026-12-01 · Nord 4, first run (P0 build, owner's phone).** OnePlus Nord 4 (CPH2661, OxygenOS 16.0.5, Android 16, WebView 157, 1080×2414 at 480 dpi = 360×804 dp, gesture navigation, 120 Hz). Installed over USB. The WebView draws edge to edge: Capacitor passes the insets through (`--safe-area-inset-top` 40 px, bottom 16 px once unlocked). Re-checked with the sign-in build below.

**2026-12-01 · Sign in with Riot, built for S1 (verified against the mock, not with a real account).** Step 4 of the first session: sign-in unlocks everything live, so it is built and tested against the mock first; S1 itself waits for the owner.
- Native: `RiotNativePlugin.kt` (plugin `RiotNative`, TS interface `mobile/plugins/riotNative.ts`). `signIn` empties the WebView cookie jar, opens `RiotSignInActivity` (design spec C6: black 56 dp bar, close X, "Riot sign-in", the Stay-signed-in Note, a 2 dp progress line; JS, DOM storage and third-party cookies on; no JS bridge; non-web schemes blocked), catches the `playvalorant.com/opt_in#access_token=` navigation in `shouldOverrideUrlLoading` (server redirects included) with `onPageStarted` as a fallback, hands the redirect to JS in memory (never in the result Intent), copies only `RIOT_SSO_COOKIE_NAMES` into `SsoStore` and empties the jar again; a fresh app start empties it too, in case a killed process cut a sign-in short (B14). `SsoStore.kt`: one file per account, AES-256-GCM with a non-exportable Android Keystore key, fsync before rename. `http`: Riot requests the WebView can't make (no CORS), host allow-list (`riotgames.com`, `pvp.net`, `valorant-api.com`; the PC's mock server only in debuggable builds, whose network config is the only one allowing plain HTTP). With `cookiesFrom` the account's saved cookies are attached (auth.riotgames.com only, refused for any other host) and Riot's `Set-Cookie` is merged back natively: JS never sees a cookie value. `forget` deletes an account's file. Pure rules in `RiotWeb.kt` with JUnit (4 new, 9 total).
- Web: `mobile/live/accounts.ts` signs in (`completeSignIn` in `core/auth/signIn.ts`, the same three calls and errors as desktop `complete()`), keeps tokens in memory only and mints new ones with a cookie-only re-auth when they are within 10 minutes of expiry, which is every app start. The re-auth sends browser headers (never `Accept: application/json`, which Riot answers with 406) and reads the answer with the val Worker's rules (`classifyAuthorize`): only Riot's login page means "sign in again"; 5xx/IO errors and odd answers keep everything and retry on the next refresh. No answer ever removes an account: only More › Remove does. `mobile/live/bridge.ts` runs core `ShopService` over Riot's real storefront (v3 POST, v2 fallback, desktop order) and wallet, with `AssetService` and `CatalogService` (moved to `core/`, desktop keeps thin subclasses) for names, art, levels and videos. JSON lives in IndexedDB (the catalog is several MB). valorant-api.com is fetched by the WebView directly (it sends `access-control-allow-origin: *`; CSP `connect-src` allows exactly it); Riot goes through the plugin. `mobile/install.ts` picks the backend (B0 status paragraph).
- UI: signed out, the sign-in screen is the front door (`renderer/src/screens/mobile/SignIn.tsx`, after `phone-sign-in.webp`); then a "Signed in as Name#Tag" toast and the Store. More › Account lists the account with Sign in again and Remove. When the active account has no tokens, the Store keeps its saved copy and a bar above the navigation says why, with Sign in again or Try again. Toasts sit above the navigation on Android (desktop keeps bottom-right). The desktop `Wordmark` moved to `components/Wordmark.tsx` unchanged.
- Decisions: Capacitor's `loggingBehavior` is `none`. In debug builds its bridge logs every plugin call's options and result, which would put Authorization headers, tokens and the redirect into logcat (rule 4). `AuthUrls`/`REAL_AUTH_URLS` moved to `shared/connection.ts`; desktop re-exports them. The mock's `/__auth/authorize` now sets `ssid` (new value on every visit) and `tdid` like Riot, so the encrypted store and the Set-Cookie merge run against the mock; desktop mock mode never reads them.
- Checks: `npm run check` green (49 files, 516 passed, 1 live-only skip; new `tests/coreRiot.test.ts` (headers byte for byte equal to desktop's, `completeSignIn`, the Worker's verdicts), `tests/mobileAccounts.test.ts` (cancel, failed completion, duplicate account, restart re-auth shared by concurrent callers, login page / network / 5xx / 406 keep the account, tokens never stored), parity for the Kotlin cookie names). Emulator against the mock: real tap on Sign in → the Riot screen opened and closed on the redirect → Vibe#0001 (eu) → 4 daily offers from a live-path `v3 POST`; force-stop and reopen → cookie re-auth → fresh Store with no sign-in; the skin sheet with catalog levels and the video playing; Back; More › Remove → front door; cookie file sealed (no plaintext), both cookies sent on re-auth, the file rewritten after `ssid` rotated, the WebView jar empty afterwards; cookies refused for a pd host and `example.com` refused outright; pull-to-refresh with real touch events (one refresh, spinner). Riot's real page opened in the native screen (form, social buttons, Stay signed in) and Back closed it with no error and nothing kept; nothing was typed into it. Nord 4 against the mock (`adb reverse`): cold start 851 ms to the front door; sign-in → Store; sheet with video; Back; pull-to-refresh; signed-in cold start 694 ms to first frame, saved Store on screen by 440 ms page time, fresh Store (re-auth + entitlement + storefront + wallet) at 1.08 s. logcat on both devices: no token, cookie value or `opt_in#` URL from SexyVal. Scrolling Night Market on the Nord 4 at 120 Hz: 372 frames, median 12 ms, p95 18 ms, 15.9 % missed the 8.3 ms deadline, no missed vsync (a baseline for S6 and the P5 polish, not a blocker). The phone was left on the sign-in screen, pointed at Riot, with no account, its screen-timeout setting restored.
- Desktop: `npm run screenshots` (55, off-screen) diffed against the baseline: only clocks and dates (the Store countdown, the history calendar now in December, mission dates, log times), mock randomness (agents, match ids) and video frames differ; the sidebar with the moved `Wordmark` is pixel-identical. The final APK (with the start-up jar clearing) was re-run on the emulator: restart re-auth, Remove, a tapped sign-in, both cookies captured and sent.
- Not done yet (B4 gaps, on purpose until S1/S2 say they hold): the three-strikes `reauthPolicy` streak (a login page shows "Sign in again" but counts nothing), the hidden-WebView `PAGE_PROBE` retry, the 50-minute background timer (tokens are minted on demand), the Kotlin policy port for workers, account switching UI, the notification-permission sheet (P4). The native bar uses the system sans (the app's woff2 fonts can't load natively). An offline sign-in page shows the WebView's own error page. At 360 dp the wallet row wraps its third currency onto a second line.
- S1 with the owner: install the debug APK, open SexyVal debug, Sign in with Riot, sign in on Riot's page (hCaptcha if asked) with Stay signed in ticked. Pass: back on the Store with the real daily offers, wallet and the right Riot ID. Then force-stop and reopen: the Store refreshes with no sign-in (the first S2 data point). If Riot refuses the page, retry with `sv:dev:ua = 'chrome'` before deciding anything (B10); never automate a captcha.

**2026-12-01 · S1 passed on the Nord 4 (owner's real account, live Riot).** The owner signed in on Riot's page inside the debug build (build `dd2a768` minus the start-up jar clearing). Result: the redirect was caught, entitlement, userinfo and riot-geo completed (region ap), and the Store loaded from a live `v3 POST`: 4 daily offers with names, tiers, art and prices, the Snowfall bundle, and the wallet. Same PUUID as the desktop app's main account; wallet (394 VP, 200 Radianite, 4,001 KC) and bundle equal the desktop's saved store (its daily offers were from before the 00:00 UTC rotation). A live skin sheet played its video with the catalog's levels. Decision: Sign in with Riot inside an Android WebView works with the default WebView user agent; the `sv:dev:ua` fallback was not needed. Whether hCaptcha appeared was not observed (the owner signed in alone). Emulator S1 not run.

**2026-12-01 · S2, first data points (Nord 4, live Riot).** The final build installed over the signed-in one (`adb install -r`) kept the sign-in. Three cold starts each minted fresh tokens with the saved cookies only (no sign-in shown): saved Store on screen at 0.78 s page time, fresh live Store at 2.3 s. Riot answered the cookie re-auth with new cookies and `SsoStore` rewrote the account's file (the rolling window that keeps a sign-in alive). logcat: no token, cookie or `opt_in#` URL. Still open for S2: the 48-hour run (a token every 50 min while the app is open; there is no background timer yet), account switch, reboot, and a real "Riot asked for a new sign-in" answer.

**2026-12-01 · Owner: "complete the port first, implement everything cleanly".** Decision: no more per-feature mobile RPCs. The desktop's wiring and RPC registry moved from `main/main.ts` into `core/app.ts` (`createApp(shell)`), so desktop and Android run the same services and the same RPCs; each shell provides an `AppShell` (accounts, emit/toast/notify, file save/open, open link, clipboard, network route, Riot page, art bytes, vault, desktop-only hooks).
- `core/platform.ts` is now the full port (`AppPlatform`: atomic files, strict JSON, binary HTTP, an opaque `via` route for Smart Store Sync, config, app version); `core/io.ts` installs it once per process and keeps main's helper names. Base64, hashes, gzip and timers use web standards (a pure SHA-256 in `shared/sha256.ts` for the vault's sync check). Moved: RiotSession (the Riot Client half runs only when a lockfile path is given), RiotApi, GameLoop, settings (Windows login item as a hook), artGuard rules, and every portable service. Spending's Riot page is a `RiotPageHost` (desktop windows in `main/platform/riotPage.ts`); the vault and lineup images work on bytes; replays and the vault get their Windows folders from `main/riot/localPaths.ts`. `main/main.ts` went from 1,216 to 655 lines.
- Android (`mobile/app.ts`): `createApp` with `RiotAccounts` (a full `AccountsProvider`), an IndexedDB file store (compatible with the first builds' records, so the owner stayed signed in), native HTTP, and a new `SvSystem` plugin (open link, save via the system picker, pick a file or photo). Events and RPC results are structured-cloned like IPC (the game loop mutates its state in place; React ignored same-reference updates). No Riot Client on a phone: a glz party probe (`/parties/v1/players/{puuid}`, read-only) tells Live whether the game is open on the PC (B5).
- UI: `MobileShell` routes every desktop screen (tabs Live, Store, Collection, Loadout; More: Missions, Mastery, Profiles, MMR, Party, Hub, Lineups, Replays, Settings) with a back bar; `m:` (Tailwind variant `html.m-shell &`) gives phone layouts without changing a desktop class: two-pane layouts stack, stat rows go to two columns, wide match tables scroll sideways, segmented tabs scroll, the match row drops ACS/HS%. Phone-only copy and hiding through `renderer/src/lib/platform.ts` `onPhone`: no tray/login item, overlay, video cache, desktop updater, Performance/Stretch/Boost tabs, WARP/proxy, vault folder, or `.vrf` files.
- Browser harness (B9, B14): `?mock=http://127.0.0.1:5199` runs the full Android app in a desktop browser against the mock server through the Vite proxy (`vite preview` with the production build: the page's CSP blocks dev-mode style tags); `RiotNative` and `SvSystem` have web versions. All 14 screens were screenshotted at 360×800 after each pass until no page scrolled sideways (MMR keeps a deliberate sideways table).
- Checks: `npm run check` green (50 files, 517 passed); desktop mock screenshots after the move and after the rewire diff clean (clocks, dates, mock randomness, video frames); APK builds; Kotlin JUnit 9/9. Nord 4, live account: cold start 678 ms; connected (ap), party probe "Valorant closed", real Store, full catalog; `owned:refresh`, `loadout:get`, `progress:get`, `mastery:get`, `profile:get`, `mmr:get`, `hub:leaderboard`, `replays:list`, `spending:get`, `val:status`, `health:get` all answered from live Riot.
- Still to build (native or after a spike): RiotPage plugin (Spending's Riot history, S5), XMPP friends (S4), background workers and notifications (P4: StoreWorker, ValWebWorker, Live watch), the widget, the APK updater, the icon picker, vault folder outside the app, the store proxy; medium/expanded layouts; the Web Worker split.

**2026-12-14 · Android 1.0.0: release build, updater, notifications, CI (owner: "complete android build, make it professional prod ready, release to releases").** Checked first: the `SexyVal-Android.apk` on releases 2.6.0 and 2.6.1 is the debug build (`xyz.yoshik.sexyval.debug`, `0.3.2-debug`, debuggable, signed with an Android Debug key); 2.6.2 and 2.7.0 carry none. This session's container has no Android SDK (`dl.google.com` isn't reachable from it), so every Gradle build, the Kotlin tests and the device checks ran in GitHub Actions.
- Release build: `android/version.properties` holds the Android version (1.0.0, versionCode 10000; B12 Q10); `build.gradle` signs the release from `SEXYVAL_KEYSTORE*` environment variables or a gitignored `android/keystore.properties`, never from the repo; R8 on (Capacitor's consumer rules keep the plugins); no Play dependency report. The `sv:dev:*` switches now work only in debug builds (`window.Capacitor.DEBUG`).
- Updater (B3): `SvUpdatePlugin.kt` + `UpdateRules.kt`, `mobile/live/updater.ts`, `shared/androidUpdate.ts`, behind the desktop's `update:*` RPCs; Settings › General › Updates on the phone. Feed `releases/latest/download/latest-android.json`; downloads only from this repository's releases over GitHub's hosts (each redirect checked); size, SHA-256, package, versionCode and signing certificate checked before `PackageInstaller`; install only on **Update now**. Debug builds update only from a local feed (`sv:dev:updateFeed`, `scripts/android-update-feed.mjs`), like desktop's `SEXYVAL_UPDATE_FEED_URL`.
- Notifications (C8): `SvNotifyPlugin.kt` + `Notify.kt`; channels `store`, `friends`, `updates` (`core/app.ts` `NOTIFY_CHANNELS`, parity-tested); `AppShell.notify` takes the channel and the screen to open (desktop ignores both). The C6 permission card after sign-in promises only what is sent today (no queue pops). No Account channel yet: Android accounts don't run the three-strikes policy (B13 2026-12-01), so a "sign in again" notification would fire on every cold start with an expired sign-in.
- Release workflow: an `android` job (signed APK, checks package/version/debug key/key continuity via `signerSha256`, re-attaches the previous APK when `version.properties` wasn't bumped) and a `publish` job that attaches the Android files and publishes once every file is there; desktop's steps are unchanged. Needs the `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` secrets (docs/TECHNICAL.md#android-release); the owner creates the key.
- CI (`.github/workflows/android.yml`, run 49317502645 on `9aa5827`, Android 14 `google_apis` x86_64 emulator, all green): lint, typecheck, 53 test files (the two Windows-only ones skipped); Kotlin JUnit; debug APK 5.2 MB and R8-minified release APK 1.6 MB (`aapt2`: `xyz.yoshik.sexyval` 1.0.0 / 10000, targetSdk 37; signed with the throwaway CI key). Smoke test, both APKs: cold start (`am start` TotalTime 3.8 s release, 3.0 s debug, emulator), the sign-in screen rendered, **Sign in with Riot** opened Riot's page in the native screen (a plugin call through the minified bridge), Back closed it, no crash. Update test (debug app, local feed): `notify:permission` read `prompt` on a fresh install and `granted` after `pm grant`; `update:check` fetched the feed and downloaded 9.9.9 with every check; the "SexyVal 9.9.9 is ready to install" notification was posted on the `updates` channel (`dumpsys notification`); `update:install` → Android's dialog → **Update** → 9.9.9-debug installed; the new version started, deleted its download and kept running. Run 2 had failed only that last step: the test relaunched the app while Android was still finishing the install, which stopped the new process; the test now waits for the install to settle and prints Android's log if a process stops. Found by CI and fixed: `apksigner` prints `V2 Signer: certificate SHA-256 digest:` (the release check's `Signer #1` pattern wouldn't have matched); the emulator image once downloaded corrupt (now retried).
- Desktop screenshots (`npm run screenshots` equivalent under `xvfb-run`, mock mode, this branch against a worktree of `main`): 55 screens each. `23-settings` (General: Notifications and Updates, the screens this change touches on desktop) and every Store, Collection, Loadout, Live, MMR, Profiles and Hub screen match pixel for pixel or differ only by clocks, mock randomness (the overlay's map) and video frames. The Stretch, Boost and Diagnostics captures show a stale frame in both runs (Live in one, Accounts in the other): the harness under Xvfb, not this change.
- Desktop baseline in this container (Linux, root): `npm run check` had 2 failures before any change, both Windows-only desktop tests (`tests/warp.test.ts` "prefers warp-cli on PATH": `where.exe` path handling; `tests/stretchService.test.ts`: read-only ini files are writable for root). Unchanged after the change; the Android CI job skips those two, the Windows release job runs them.
- Browser harness (`vite preview` + `?mock=` + the standalone mock server, 360×800, headless Chromium): sign-in, the permission card (with an undecided permission faked; headless Chromium reports `denied`, and the card correctly stays hidden then), Allow, Settings › General › Updates (check → background download with the web stand-in → "Update ready to install" → Update now), and a simulated notification tap opening the Night Market.
- Signing (owner: "do it yourself and release a build"): this session can't read or write repository secrets (its proxy refuses GitHub's Actions secrets paths), so the release key (RSA 4096, made in the session, certificate SHA-256 `e64930be3f180586176b8c829412ee79b66251a767142666a56053319a4ac70a`, pinned in `android/release-signer.sha256`) signs outside CI: the Android workflow publishes each `main` commit's unsigned release APK on `android-unsigned`, the session signs it (APK Signature Scheme v2, Google's apksig 2.3.0 from Maven Central; v1 isn't needed for minSdk 26) and pushes it to `android-signed`, and the Release workflow checks and smoke-tests it before publishing. The owner was given the keystore and password; adding them as the three secrets moves signing into CI with the same key.
- **Released 2026-12-14: v2.7.1 with SexyVal for Android 1.0.0** (Release run 49327037721 on `6f0a005`, the first with an Android build). Android workflow on `main` green, unsigned APK signed in the session and pushed to `android-signed`; the release's `android` job took it (no secrets), checked package/version, not debuggable, alignment, the pinned key and the commit, then smoke-tested that exact APK on an Android 14 emulator; `publish` attached `SexyVal-Android.apk` (1,573,259 bytes, SHA-256 `6b452825…a5e0`) and `latest-android.json` and published the release as latest. Checked afterwards from the session: the feed URL the app reads resolves to that manifest, the APK it names matches its size and SHA-256, verifies with APK Signature Scheme v2, is signed only by the pinned certificate, and is `xyz.yoshik.sexyval`, not debuggable. The release page has no notes text: this session can't edit releases.
- Not done: the Nord 4 (no device connected this session); Android's own notification and permission UI on a device; the GitHub path of the updater (first real release); `StoreWorker` and the widget (P4).

**2026-12-14 · Android 1.1.0: the Store widget, built in (owner: "make a widget for the SexyVal app just like the Store app has").** The look of the separate Store widget (`store.apk`, `docs/screenshots/android-widget.webp`) inside this app, with its own background refresh instead of the yoshik.xyz/val Worker.
- Built: `StoreWidget.kt` (AppWidgetProvider; one drawn bitmap: black card, tier glows, Archivo names, 4×2 / 2×2 / 4×1; refresh circle; tap → Store), `StoreWorker.kt` (B8 `StoreWorker`: WorkManager, after each reset + 90 s and every 3 h while a widget or a watchlist alert needs it; cookie re-auth under a per-account lock shared with `RiotNativePlugin.http`, entitlement, storefront v3 then v2, the watchlist notification once per rotation), `WidgetRules.kt` (pure: storefront parse, a Kotlin port of `classifyAuthorize` with the TS test cases, layout, image URL rules), `WidgetData.kt` (atomic files), `SvWidgetPlugin.kt`; JS `mobile/live/widget.ts` (store, skin index from `AssetService.skinIndex()`, refresh settings without tokens; vitest `tests/androidWidget.test.ts`). Archivo is bundled as the OFL TTF from google/fonts (Android can't load the app's woff2).
- Found by the emulator checks and fixed: (1) the R8 release build crashed at launch, `NoSuchMethodException: androidx.work.impl.WorkDatabase_Impl.<init>` (Room's generated database is created by reflection): keep rule in `proguard-rules.pro`. (2) Android killed the app when Play services restarted ("depends on provider com.google.android.gms/.fonts.provider.FontsProvider in dying proc"): EmojiCompat's start-up initializer bound it to that provider; removed in the manifest (the UI is a WebView). On a phone, Play services updates would have done the same.
- (3) A watchlist toggle is announced as a store update, which didn't resync the refresh's settings: added. (4) The widget plugin redrew with picture downloads on its single thread, so a slow image host held the next update from the app for minutes: it now saves, redraws from the cache and leaves downloads to a background job, each URL at most once per redraw. (5) "Updating…" stayed after a refresh that found the store current: every refresh run now ends it.
- Verified on CI's Android 14 emulator against the mock (run 49382000065, all green): sign-in, the app handing over the store, the skin index (1,401 skins) and settings without any token; a watchlist skin; then with the app's process killed, the refresh button's broadcast started the app's process for the widget alone, and StoreWorker signed in with the saved cookies ("re-auth: Ok"), read the store ("store updated (4 offers)"), posted "Wishlist skin in your store" on the store channel, and drew the widget at 4×2, 2×2 and 4×1 (checked by eye from the job log); nothing in the app's logcat matched a token or cookie. The minified release APK passed the smoke test in the same run. Not seen yet: a widget placed on a real launcher, the reset-time run (only the button's and the periodic path were exercised), a real Riot account, the Nord 4.
- **Released 2026-12-14: v2.7.2 with SexyVal for Android 1.1.0** (Release run 49390419847 on `29875b3`; signed outside CI with the pinned key like 1.0.0, so 1.0.0 installs update in-app). Checked from the session afterwards: the feed resolves to 1.1.0 / 10100, the APK (2,002,849 bytes) matches its SHA-256, verifies with v2, is signed by `e64930be…c70a`, is the release package with the widget receiver, not debuggable.
- CI hardening on the way: every adb call has a deadline (a stuck `uiautomator dump` hung one run for 45 min), each e2e check starts from both apps uninstalled and waits for its own app in front (the release app's sign-in screen once stood in for the debug app's), and the widget check runs on its own emulator (a shared one was lost midway twice).

## B14. Rules for Android sessions

- Read B0 and B13 first; update them in the same commit when a step or a spike changes state.
- The root project rules apply unchanged. Android adds: SSO cookies live only in the encrypted account store, never in WebView storage between operations, logs, backups or vault exports.
- Don't break desktop: every `core/` change keeps `npm run check`, `npm run mock` and the screenshots working.
- Nothing platform-specific under `core/` or `shared/` (lint-enforced from P1).
- Every native capability is a plugin with a TS interface in `mobile/plugins/` and a web/mock implementation, so Playwright and vitest cover it. Every Riot call path, native ones included, also works against the mock server.
- Record which live capabilities were verified (and where) and keep the rest gated.
- Commit on the session branch; never push to `main` or tag a release without the owner asking.
