# CLAUDE.md

SexyVal is a Valorant companion app: today an Electron app for Windows (v2.4.2), soon also an Android app. This file is the working brief for every session in this repo. **Part A** is how the desktop app is built and the rules it never breaks. **Part B** is the Android takeover: the audit of every file, the architecture we port to, every feature's Android plan, and the phased build. **Part C** is the Android design plan: the desktop's exact theme, fonts and components carried over, with phone navigation and a spec for every screen. Update the tracker (B0) in the same commit whenever a step changes state.

Deep references: `README.md` (what it does), `docs/TECHNICAL.md` (every endpoint, the models, mock mode, what is verified live), `CHANGELOG.md`.

---

# Part A — The desktop app

## A1. Repo map

| Path | What | Lines |
| --- | --- | --- |
| `shared/` (43 files) | Pure logic and types: parsing, MMR/Squad models, SV Score, pricing, store archive, reauth-free helpers. **No Node, no Electron, no `Buffer`, no `process.env`** (audited: zero hits). | 7.9k |
| `main/riot/` | `http.ts` (undici fetch), `session.ts` (tokens, region, version), `api.ts` (every pd/glz/shared endpoint + rate limiters), `events.ts` (Riot Client local WebSocket), `netRoute.ts` (loopback SOCKS/HTTP proxy for store calls) | 1.1k |
| `main/auth/` | `accounts.ts` (Sign in with Riot: Electron windows + partitions + cookies), `reauthPolicy.ts` (pure: when an account counts as signed out) | 0.8k |
| `main/services/` (38 files) | One service per feature (shop, catalog, owned, loadout, party, hub, profiles, mmr, squad, mastery, spending, vault, valWebSync, …) plus Windows-only stretch/boost/system/warp | 6.8k |
| `main/*.ts` | `main.ts` (window, tray, IPC, the RPC registry, service wiring), `loop.ts` (GameLoop: phase polling, Live views), `preload.ts` (the `window.sexyval` bridge), `protocol.ts` (`app://`, `svasset://`, `svvideo://`, `svlocal://`), `overlay.ts`, `update.ts`, `settings.ts`, `paths.ts` | 3.1k |
| `renderer/src/` | React 18 + Tailwind + GSAP UI. 19 screens, 16 components, `lib/` (api bridge, stores, media helpers) | 11.2k |
| `mock/` | Fake Riot server (every endpoint the app calls, local WebSocket, sign-in pages), careers, fixtures. `mock/standalone.ts` runs it alone. | 2.2k |
| `tests/` (46 files) | vitest. Pure modules plus services against spies and the mock server | 7.1k |
| `helper/stretch.cs`, `build/installer.nsh` | Windows display helper (Stretch/Boost), NSIS uninstall hook | — |

The renderer only talks to main through `window.sexyval` (`shared/types.ts` → `SexyValApi`): 8 named channels, **112 RPC methods** (`api.rpc('name', …args)`, registered in `main/main.ts`) and **23 push events** (`api.on('event')`, allow-listed in `main/preload.ts`). That bridge is the seam the Android port plugs into.

## A2. Commands

```bash
npm install
npm start            # build + launch against the real Riot Client
npm run mock         # build + launch against the built-in mock Riot server
npm run mock:server  # mock server alone (node dist-electron/mock/standalone.js [port])
npm run check        # lint + typecheck + vitest. Must be green before every commit
npm run screenshots  # mock mode: capture every screen into ./screenshots
npm run dist         # Windows installer + portable into ./release
```
Mock env vars (`MOCK_PHASE`, `MOCK_FAST`, `MOCK_SQUAD`, `MOCK_STRESS`, …) are in `docs/TECHNICAL.md#mock-mode`.

## A3. Hard rules (desktop and Android alike)

1. **Hidden players stay hidden.** `PlayerIdentity.Incognito === true` → no name-service, history, MMR, competitive updates, lifetime, score, tracker link. Enforced in `GameLoop.lookup()`/`row()` and `hiddenInMatch` in every service. Tests prove a hidden PUUID never reaches `api.mmr`, `api.competitiveUpdates`, `api.history` or `names`.
2. **Never touch the game.** No injection, memory or screen reading, no agent select/lock endpoints, no gameplay automation. Agent Mastery (`bloomline`) is read-only.
3. **No enemy info before the match starts.** Enemies are never looked up in agent select; the overlay (and its Android replacement) never shows enemy info.
4. **Tokens live in memory only.** Never written to disk, logs (`shared/redact.ts`), the Vault, settings or crash output. Riot SSO cookies are read out of their jar only for the consent-gated yoshik.xyz/val upload.
5. **Writes only on a button press.** Party, queue, loadout and contract activation change only when the user presses a button.
6. **Never sign an account out on its own** (`main/auth/reauthPolicy.ts`): only Riot's sign-in form, 3 times in a row and hours apart, makes an account "Sign in again". Network errors, 5xx, captchas, clock jumps, updates keep it and retry with backoff.
7. **Account-switch safety.** Work started for one account never commits after the account changed (`RiotSession.generation` / `isCurrent`, puuid checks in mastery/squad RPCs).
8. **Every Riot endpoint is also in the mock** (`mock/server.ts`, `mock/extra.ts`) so `npm run mock`, screenshots and integration tests cover it.
9. **Unofficial endpoints are parsed defensively.** Missing fields fall back, never crash. Nothing undocumented is guessed: unverifiable actions are listed as "Not implemented" (accepting invites, transferring leadership, removing friends…).
10. **Skin art never shows Riot's grey X** (`shared/skinArt.ts`, `main/artGuard.ts`, `PLACEHOLDER_ART` by size + SHA-256).
11. **No analytics, telemetry or ads.** Nothing leaves the device except calls to Riot, valorant-api.com, the opt-in price/lineup/FX sources, GitHub releases, and the opt-in yoshik.xyz/val Worker.

## A4. Conventions

- Pure logic goes in `shared/` with a vitest test; services wire it to I/O; UI in `renderer/src`. Keep that split.
- Targeted changes. Don't rewrite working modules, restyle (AMOLED black tokens in `tailwind.config.cjs`) or rename what the task doesn't need.
- Comments say *why*, in plain English. UI copy is plain, sentence case, says what happened and what to do next. Estimates are labelled as estimates (`≈`, "Estimated MMR").
- Releases: bump `version` in `package.json` + `package-lock.json`, add a `CHANGELOG.md` entry and README "What's new", then Actions → Release → Run workflow (see `docs/TECHNICAL.md#run-from-source`).
- Anything verified only against the mock goes under "Untested against the live game" in `docs/TECHNICAL.md`.

---

# Part B — Android takeover

## B0. Goal and tracker

**Goal:** an Android app with **every** desktop feature, signed in with Riot inside the app (no PC needed to get tokens). Explicitly **out of scope: Boost and Stretch** (with their helper, elevated task, game watcher and competitive FPS preset). A handful of things are physically impossible on a phone (drawing over the PC game window, reading the PC's files); each gets the closest phone equivalent in B6 rather than being dropped.

| Phase | What | Status |
| --- | --- | --- |
| P0 | Audit (this file) | ✅ done 2026-11-30 |
| P0 | Design plan (Part C) | ✅ done 2026-11-30; owner decisions D1–D7 open |
| P0 | Owner answers to B12 + spikes S1–S6 (B10) | ⬜ not started |
| P1 | Extract `core/` behind a Platform port; desktop unchanged | ⬜ |
| P2 | Android shell, sign-in, read-only features | ⬜ |
| P3 | Live, Party, Spending, Friends | ⬜ |
| P4 | Background store sync, notifications, widget, Live watch | ⬜ |
| P5 | Parity polish, updater, vault, release | ⬜ |

## B1. Audit: what ports and what doesn't

Grep-verified against every file (`grep` for `electron`, `node:*`, `undici`, `Buffer`, `child_process`, `BrowserWindow`, `protocol.handle`):

| Layer | Lines | Verdict |
| --- | --- | --- |
| `shared/` | 7.9k | **Reuse verbatim.** Zero platform imports. |
| `renderer/src/` | 11.2k | **Reuse** behind `window.sexyval`. Needs a responsive/touch pass (B7). Desktop-isms: sidebar + `minWidth 1100`, window drag strips, `titleBarOverlay`, hover previews (8 screens), keyboard shortcuts (Ctrl+K, Ctrl+1…0, video Space/arrows/M/F), fixed `w-[NNNpx]` panels and wide tables. |
| `main/services/` platform-neutral (30 files) | ~5.4k | **Reuse after swapping I/O.** Only `node:fs`/`node:path` (14 files), `node:crypto` (randomUUID/hashes in hub, loadout, valWebSync, vault), `Buffer` base64 (assets, hub, valWebSync, vault), `node:zlib` (vault gzip), `setInterval(...).unref`, `process.env` and `httpRequest` from undici. |
| `main/riot/api.ts`, `session.ts`, `http.ts` | 0.7k | **Reuse**; `http.ts` becomes the Platform HTTP port. Session's Riot Client half (lockfile, external-sessions, `ShooterGame.log`, region-locale) is desktop-only and becomes an optional provider. |
| `main/loop.ts` | 0.5k | **Reuse**; the "is Valorant running" source (external-sessions) and chat presences (local API) become pluggable. |
| `main/auth/reauthPolicy.ts` | 0.1k | **Reuse verbatim** (pure). |
| `main/auth/accounts.ts` | 0.7k | **Rewrite the I/O half natively** (Electron `BrowserWindow` + `session.fromPartition` + cookie jar). Token/state logic and the policy stay. |
| `main/services/spending.ts` | 0.3k | Logic reused; the hidden `BrowserWindow` that runs `PAGE_FETCH` on support.riotgames.com becomes a native WebView. |
| `main/services/hub.ts` (friends half), loop presences | 0.1k | Local chat API (`/chat/v4/*`) **doesn't exist on a phone** → Riot XMPP (B5). Pure presence decoders move to `shared/`. |
| `main/riot/events.ts` | 0.1k | Local WebSocket **doesn't exist on a phone** → polling, plus XMPP self-presence as the "nudge". |
| `main/protocol.ts`, `artGuard.ts` | 0.5k | Custom schemes → native request interception with the same caching, Range and placeholder rules. |
| `main/main.ts` | 1.2k | Split: ~700 lines of service wiring + the RPC registry move to `core/app.ts`; window/tray/dialogs/IPC stay Electron. |
| Excluded: stretch, boost, system, gameSystem, displayMode, overlay, helper, shared/{boost,stretch,fullscreen} | 1.7k | Desktop only (Boost/Stretch out of scope; overlay/display mode → B6 replacements). |
| Desktop-only but replaced: warp, netRoute, update, appIcon, perf, screenshots | 1.1k | Each has an Android equivalent in B6. |
| `mock/` | 2.2k | **Reuse** as the Android dev backend (`npm run mock:server`, emulator reaches `http://10.0.2.2:<port>`). |

**Bottom line:** about 29k of the ~34.5k app lines (plus the 7k lines of tests) carry over unchanged or with mechanical I/O swaps. The real new work is native: HTTP without CORS, Riot sign-in + cookie jars, XMPP chat, background workers, notifications, widget, media interception, APK updates, and the responsive UI pass.

## B2. Architecture decision

**Chosen: Capacitor (latest stable, Android only) + a platform-neutral `core/` + Kotlin plugins.**

- The React renderer runs in the Capacitor WebView unchanged except for layout.
- Today's main-process services move to `core/` and depend on a `Platform` interface instead of Node/Electron. Desktop keeps running the same `core/` through an Electron adapter, so one codebase serves both and weekly desktop releases don't fork from Android.
- On Android, `core/` runs in a **Web Worker** inside the WebView. The worker ↔ UI boundary is message passing, exactly like Electron's IPC today (payloads are already structured-clone safe), so heavy work (Squad bootstrap, ridge fits, warehouse ingest, catalog builds) never janks the UI. Platform calls from the worker are proxied to the main thread, which calls the Capacitor plugins. Fallback if workers cause trouble: run core in-process (same API).
- Kotlin only where the web platform can't do it (B3).

Rejected:
- **Kotlin/Compose rewrite:** throws away ~27k lines of tested TS and doubles every future feature.
- **React Native:** the UI is DOM + Tailwind + GSAP; it would be a full UI rewrite.
- **nodejs-mobile running `main/` as is:** +30–50 MB, an older Node, no good background story, and every Electron API still needs shimming. Kept as the fallback if `core/` extraction stalls.
- **PWA / extending yoshik.xyz/val:** browsers can't call Riot (no CORS), so a server would have to hold every user's live session for writes (party, loadout). Not acceptable.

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
Lint rule (P1): `no-restricted-imports` bans `electron`, `node:*`, `undici` and the `Buffer`/`process` globals under `core/` and `shared/`.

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
| `RiotHttp` (OkHttp) | undici `httpRequest`/`httpBinary` | No CORS; per-request headers incl. `User-Agent`; `redirect: manual` (needed for cookie re-auth); timeouts; optional proxy (netMode parity). Returns `{status, headers, text \| base64, url}`. Rate limiting stays in JS (`shared/rateLimit.ts`). Never logs headers or bodies. |
| `RiotAuth` | `AccountManager` windows/partitions | B4. Encrypted per-account SSO cookie store (Android Keystore), sign-in Activity, silent re-auth, cookie injection for the spending page. Excluded from Auto Backup (`dataExtractionRules`). |
| `RiotChat` (XMPP over TLS) | local `/chat/v4/*`, local WebSocket | B5. Spike S4 first. |
| `Media` (`shouldInterceptRequest` on `https://localhost/_sv/…`) | `svasset://`, `svvideo://`, `svlocal://` | Image disk cache with the placeholder guard (404 for `PLACEHOLDER_ART`, delete cached copy), video Range streaming with "Keep watched videos" LRU cache (`videoCacheMaxMb`), at most 2 hover previews, lineup images from app files. Host allow-lists stay the same as `main/protocol.ts`. |
| `Files` | `node:fs` via `paths.ts`/`jsonStore.ts` | Atomic write (temp + rename), per-file write queue, `readJsonStrict` semantics (missing vs unreadable). `@capacitor/filesystem` is acceptable if atomic rename holds. |
| `RiotPage` | spending's hidden `BrowserWindow` + `executeJavaScript` | WebView with the account's cookies injected; `evaluateJavascript` doesn't await promises, so `PAGE_FETCH` reports back through a `@JavascriptInterface` callback. |
| Workers | tray + `setInterval` while closed | B8: `StoreWorker`, `ValWebWorker`, `UpdateWorker` (WorkManager), Live watch foreground service. |
| Widget | `store.apk` (separate, source not in this repo) | Today's four for the active account from the store inbox/archive. |
| Updater | `electron-updater` | GitHub release check, APK download, `PackageInstaller` (`REQUEST_INSTALL_PACKAGES`), same "safe moment" rule (`shared/update.ts`: not in a match, no video, no unsaved loadout). |
| Icon picker | `appIcon.ts` | One `activity-alias` per icon (red, teal, gold, mono), toggled with `setComponentEnabledSetting`. |
| Stock plugins | dialogs, shell, clipboard, Notification | `@capacitor/app` (back button, pause/resume, state restore), `browser`, `clipboard`, `share`, `local-notifications` (+ `POST_NOTIFICATIONS` on 13+), photo picker. |

## B4. Sign-in and tokens on Android

The owner's idea, and the core of the port: tokens come from Riot's own sign-in page inside the app.

1. **Add account.** A full-screen WebView loads `AUTHORIZE_URL` (`shared/connection.ts`, `client_id=play-valorant-web-prod`, `response_type=token id_token`). JS, DOM storage and third-party cookies are on (hCaptcha). The app never sees the password. The navigation to `https://playvalorant.com/opt_in#access_token=…&id_token=…&expires_in=…` is caught in `shouldOverrideUrlLoading` (server redirects included) with `onPageStarted` as a fallback, cancelled, and parsed with the existing `parseAuthRedirect`. The window title hint ("tick Stay signed in") carries over as a banner.
2. **Complete** exactly as desktop `complete()`: `POST entitlements.auth.riotgames.com/api/token/v1`, `GET auth.riotgames.com/userinfo` (PUUID, Name#Tag), `PUT riot-geo.pas.si.riotgames.com/pas/v1/product/valorant` (region, authoritative), all through `RiotHttp`.
3. **Keep the sign-in.** Copy `RIOT_SSO_COOKIE_NAMES` (`ssid, clid, csid, ccid, tdid, sub, asid`, `shared/valWeb.ts`) for `https://auth.riotgames.com/` out of the WebView `CookieManager` into the encrypted per-account store; give a session-only `ssid` a 30-day expiry (`KEEP_SIGNED_IN_S` parity). Then clear Riot cookies from the shared WebView jar so accounts never leak into each other. (androidx.webkit multi-profile is an optional upgrade, not a requirement.)
4. **Silent re-auth** (every ~50 min, on a 400/401, 15 s after start, and inside background workers): native `GET AUTHORIZE_URL` with the stored cookies and `redirect: manual`. A 3xx to `playvalorant.com/opt_in#…` → tokens, and `Set-Cookie` refreshes the store. Riot's login page → `login-required`; a challenge page → `challenge`; I/O error → `network`. The result feeds `classifyReauth`/`onLoginForm` unchanged, so rule A3.6 holds. If the HTTP path says `login-required`, retry once in a hidden WebView with the cookies injected and `PAGE_PROBE` before counting a strike (desktop behaviour). This cookie-only path is what the yoshik.xyz/val Worker already runs in production; spike S2 confirms it from a phone.
5. **Tokens stay in memory** (JS core and native workers each mint their own; nothing persisted). The reauth policy is ported to Kotlin for the workers, tested against shared golden fixtures (`tests/fixtures/reauth-policy.json`) that the TS tests read too.
6. **No Riot Client on a phone:** token source is always the active saved sign-in. `accountMode` (follow/pinned) is hidden on Android; region comes from riot-geo, version from `valorant-api.com/v1/version` (cached, refreshed on a game update). `X-Riot-ClientPlatform` keeps the PC platform: requests are made for the PC account.
7. **Sign out & wipe** per account deletes its cookies, tokens and per-account data.

## B5. Live, party and friends without the Riot Client

- **"Is Valorant open on the PC?"** Desktop reads external-sessions from the local client. Android probes `GET glz /parties/v1/players/{puuid}`: a 200 with `CurrentPartyID` means the player is online in the game; 404 means closed. `GameLoop` gets a pluggable `GameOnlineProbe` (desktop: external-sessions; Android: party probe + XMPP self-presence). Cadence on Android: 15 s idle while the app is open, then the existing `nextDelay` cadences (1 s in queue and agent select; backoff always wins).
- **Instant updates.** No local WebSocket; polling is the baseline. With XMPP connected, the presence of your own PC session (`sessionLoopState`, `partyState`) calls `loop.nudge()`, same as `RiotEvents` today.
- **Party brackets** in Live (`groupParties` via presences): from XMPP presences (friends only, same coverage as desktop).
- **Party screen:** every glz party action works with signed-in tokens as long as the game is open on the PC (Riot's party service only knows online players). Gate on the probe, not on `conn.valorant` from the local client.
- **Overlay replacement:** "Match found" as a heads-up notification the moment the queue pops; during agent select an ongoing notification with the map and starting side (ATK/DEF, `shared/side.ts`), never enemy info, removed on the next phase. `overlayEnabled` / `overlayMatchFound` drive these; position, size and display pickers are hidden.
- **Friends (XMPP, spike S4).** Flow to verify: PAS token from `riot-geo.pas.si.riotgames.com/pas/v1/service/chat` → chat host from `clientconfig.rpg.riotgames.com` (`chat.affinities`) → TLS (5223) → SASL with the RSO access token + PAS token → bind/session → roster → presences (`<valorant><p>` base64, decoded by today's `decodePresence`/`friendPresence`/`presenceStatus`, moved to `shared/`). Friend requests (send/cancel) over the roster are undocumented: implement only if verified, else list under "Not implemented". Our own presence must not disturb the PC session; the expected answer is a mobile-style presence like Riot Mobile's (`isMobilePresence` already understands it). Friend watch notifications (`watchEvents`) run in the Live watch service when the app is backgrounded.

## B6. Feature parity matrix

✅ reuse core as is · 🔧 adapt · 📱 native plugin · ⊘ impossible on a phone → replacement · ✖ out of scope

| Area | Feature | Android plan | Phase |
| --- | --- | --- | --- |
| Shell | Sidebar nav, Ctrl+K palette, Ctrl+1…0 | 🔧 bottom nav (Live, Store, Collection, Loadout, More) + "More" sheet with the other screens; search button opens the same palette full screen | P2 |
| Shell | Connection pill + health panel | 🔧 status chip in the top bar + sheet; `shared/health.ts` takes the platform kind (no lockfile/Riot Client rows; adds XMPP and probe rows) | P2 |
| Shell | Session-expired alert, toasts, What's new, vault tip, resume after update | 🔧 same components; resume uses app pause/resume + saved nav state (process death) | P2/P5 |
| Live | Queue timer, RR penalty banner | ✅ via party probe | P3 |
| Live | Agent select: map, ATK/DEF side, timer, allies' rank/peak/SV Score/last 5, party brackets, Loadout shortcut | ✅ + B5 | P3 |
| Live | In game: both teams, compact/expanded rows, lifetime + Estimated MMR on open, tracker.gg button | ✅ (tracker opens the browser) | P3 |
| Live | Agent select overlay, Match found | ⊘ notifications (B5) | P3 |
| Store | Daily, Night Market, bundles, wallet, owned badges, skin sheet (render, levels, videos, variants, Play all, sound) | ✅ + 📱 Media; pointer parallax off on touch | P2 |
| Store | Watchlist + alerts on any account | ✅ foreground; 📱 `StoreWorker` when closed | P2/P4 |
| Store | History calendar (search, stats), past bundles | ✅; capture while closed by `StoreWorker` | P2/P4 |
| Store | Spending: Riot purchase history, paste text, add by hand, refunded, Battle Pass override, FX, CSV export | ✅ + 📱 `RiotPage`; CSV via share sheet | P3 |
| Collection | Skins grid (filters, sort, counters, virtualized), buddies/sprays/cards/titles | ✅; hover preview → long-press preview | P2 |
| Loadout | Guns (skin/level/variant), buddies, card, title, spray wheel, incognito/hide level, presets, apply bar | ✅ (apply already re-reads the live loadout and merges, safe while the PC game is open) | P2 |
| Missions | Dailies, weeklies, queued/future weeklies, battle/event pass, agent contracts (activate), account level | ✅ | P2 |
| Mastery | Every agent, detail, rewards, offline snapshot | ✅ | P2 |
| Profiles | Self / Name#Tag, history + filters, scoreboard, analysis, Lifetime tab, MMR chip, peaks, encounters | ✅; wide tables scroll sideways or become cards | P2 |
| MMR | Estimate, Solo/Team view, Squad report, forecast | ✅ (runs in the worker) | P2 |
| Party | Queue, start/stop, ready, open/closed, codes, join by code, invite Name#Tag, decline, kick, leave, pings, RR penalty | ✅ gated on the probe | P3 |
| Hub | Leaderboard, agents/maps/weapons browsers | ✅ | P2 |
| Hub | Friends, presence, requests, watch | 📱 XMPP (B5, spike S4) | P3/P4 |
| Lineups | Blitz library, my lineups (images, links) | ✅; image import via photo picker; images served by Media | P2 |
| Replays | 2D minimap replays from match details | ✅ | P2 |
| Replays | Local `.vrf` list, reveal in folder | ⊘ list shows recent matches only; note that replay files live on the PC | P2 |
| Insights | Warehouse / Performance Intelligence, export CSV/JSON | ✅; export via share sheet / save dialog | P2 |
| Settings · General | Notifications, poll rate, history queue, icon picker, video cache + limit + clear, previews, sound, Live density, MMR view, platform type | ✅ / 📱 icon via activity-alias | P2/P5 |
| Settings · General | Launch at startup, close to tray, overlay position/size/display, display-mode warning | ⊘ workers survive reboot (`RECEIVE_BOOT_COMPLETED`); overlay → notifications | — |
| Settings · Accounts | Add, switch, remove, retry, sign in again, status + retry times | 📱 `RiotAuth` | P2 |
| Settings · Accounts | Follow the Riot Client vs pinned | ⊘ always the saved sign-in | — |
| Settings · Network | yoshik.xyz/val web store: consent, connect, add device (PIN), sign out all phones, sync now | ✅ + cookies from `RiotAuth`; the phone can be the uploader (B12 Q7) | P4 |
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
- **Web store:** `val:status` `val:connect` `val:disconnect` `val:syncNow` `val:addDevice` `val:cancelDevice` `val:clearDevices` ✅ (+ cookies from `RiotAuth`)
- **Accounts:** `accounts:list` `accounts:add` `accounts:switch` `accounts:remove` `accounts:signInAgain` `accounts:retry` 📱
- **Missions, Mastery, Party, Loadout:** `progress:get` `progress:future` `progress:activate` `mastery:get` `mastery:refresh` `mastery:agent` `party:get` `party:action` `party:configs` `loadout:get` `loadout:apply` `loadout:presets` `loadout:savePreset` `loadout:deletePreset` ✅
- **Players:** `profile:get` `profile:match` `profile:peaks` `mmr:get` `mmr:chip` `mmr:team` `lifetime:get` `encounters:get` `encounters:recent` `warehouse:get` ✅ · `warehouse:export` 🔧
- **Hub & lineups:** `hub:leaderboard` `hub:acts` `hub:lineups` `hub:saveLineup` `hub:deleteLineup` `lineups:library` ✅ · `hub:friends` `hub:friendRequest` `hub:cancelRequest` `hub:watchList` `hub:watch` 📱 XMPP · `hub:pickImage` 📱
- **Spending:** `spending:get` `spending:add` `spending:remove` `spending:refunded` `spending:clear` `spending:battlePasses` `spending:preview` `spending:commit` ✅ · `spending:openRiot` `spending:fetchRiot` 📱 · `spending:csv` 🔧
- **Replays:** `replays:list` `replays:get` ✅ (no `.vrf` part) · `replays:reveal` ⊘
- **Vault:** `vault:status` `vault:snapshot` `vault:reminders` `vault:reminderSeen` `vault:export` `vault:import` `vault:restore` 🔧 · `vault:openFolder` ⊘
- **App:** `app:whatsNew` `health:get` `health:reconnect` `ui:report` `perf:status` 🔧 · `videos:info` `videos:clear` `clipboard:write` `open:tracker` `open:url` `update:status` `update:check` `update:install` `update:openReleases` 📱
- **Replaced or excluded:** `overlay:displayMode` `overlay:displays` `warp:status` `warp:set` `warp:install` ⊘ · `stretch:status` `stretch:monitors` `boost:status` `boost:preset` `boost:restorePreset` ✖
- **Events (23):** `state` `toast` `nav` `shop` `catalog` `owned` `prices` `accounts` `alert` `resume` `update` `store-archive` `mmr-team` `spending` `health` `vault-tip` `wishlist` `mastery` `val` ✅ · `quiet` ⊘ (data saver) · `warp` ⊘ · `stretch` `boost` ✖

## B7. UI adaptation (renderer)

The full design plan is **Part C**. Engineering notes that sit outside it:
- One renderer, two shells. The bridge adds `platform` to app state so copy can differ ("Riot Client · Valorant closed" → "Valorant closed on your PC"; `phaseLabel`, empty states, Hub's "needs the Riot Client").
- `App.tsx` has no history stack today; the mobile shell adds per-tab stacks and a Back router (C3).
- Build: `vite.config.ts` targets `chrome128`; the mobile build targets an older baseline (decide in P2) and checks the WebView major version at start, offering "Update Android System WebView" when too old. CSP moves from the `app://` response header to a meta tag allowing only `https://localhost/_sv/` media.
- WebView settings: background `#000` (no white flash), `mediaPlaybackRequiresUserGesture` off only for muted previews, `textZoom` follows the system font scale (C1), overscroll glow off (pull-to-refresh is ours, C5).

## B8. Background work

WebView JS is suspended in the background, so anything that must happen with the app closed is native:

- **`StoreWorker`** (WorkManager): for every signed-in account, shortly after each rotation (`nextFetchAt` in `shared/storeArchive.ts`, 00:00 UTC + ~1 min; minutes late is fine, no exact alarms) and hourly as a safety net: cookie re-auth → entitlement → storefront v3 POST (v2 GET fallback) → write the raw JSON to `store-inbox/<puuid>-<ts>.json` → wishlist hits (core exports wishlist ids to a small JSON) and new-bundle check → notification → widget refresh. **Single writer:** only `core/` writes the archive; it ingests the inbox on start/resume through the existing StoreSync/StoreArchive path.
- **`ValWebWorker`**: the daily yoshik.xyz/val key upload when the web store is on (B12 Q7).
- **`UpdateWorker`**: daily release check.
- **Live watch** (opt-in foreground service with a persistent notification): while backgrounded, the party probe (10 s idle, 1 s in queue/agent select) for Match found / agent select notifications, plus friend watch over XMPP. Stops itself after the game has been closed for a while. FGS type to settle in P4 (`specialUse` fits a sideloaded app).
- OEM battery killers: show "last captured" on the calendar and offer the battery-optimisation exemption screen.

## B9. Testing, mock, CI, release

- **Core:** the 46 vitest files keep running; services get an in-memory `Platform` (`tests/platform/memory.ts`) instead of `vi.mock('electron')`. Desktop `npm run check`, `npm run mock` and screenshots must stay green and visually unchanged through P1.
- **Mobile UI:** Playwright against the mobile web build with mock plugins (no emulator needed), Pixel 7 and 360×640 viewports, one screenshot per screen like `npm run screenshots`.
- **Kotlin:** JUnit for redirect parsing, cookie store, re-auth classification and XMPP stanza parsing, using JSON fixtures shared with the TS tests.
- **Dev backend:** `npm run mock:server` on the host; debug builds only allow a cleartext `SEXYVAL_MOCK_BASE` (e.g. `http://10.0.2.2:<port>`) for pd/glz/shared/auth. Release builds can't reach it.
- **CI:** a new `android.yml` (ubuntu, JDK 21, Android SDK): `npm ci` → `npm run check` → mobile build → `npx cap sync android` → `./gradlew assembleRelease`, signed from repo secrets (keystore never committed), APK uploaded to the GitHub release. `release.yml` (Windows) is untouched. `versionName` = package.json version; `versionCode` derived from it.
- **Docs:** README gets an Android section, `docs/TECHNICAL.md` gets "Android" (sign-in, probe, XMPP, workers) and every Android path that is mock-only goes under "Untested against the live game".

## B10. Spikes (P0, before P1 code)

Record results in B13 with dates.

| # | Question | Pass when |
| --- | --- | --- |
| S1 | Riot sign-in in an Android WebView: page loads, hCaptcha works, the `opt_in#access_token` redirect is caught | Real account signed in on an emulator and a phone |
| S2 | Cookie-only re-auth (OkHttp, `redirect: manual`) from a phone keeps working | Tokens minted every 50 min for 48 h, then after a reboot |
| S3 | glz pregame/core-game/party and party actions with signed-in tokens from the phone while the PC plays | Live and Party match the desktop app through one full match |
| S4 | XMPP: connect, roster, presences; what friends see; no effect on the PC client or party | Friends list + statuses match the desktop Hub; PC session undisturbed |
| S5 | Spending page fetch in a WebView with injected cookies | Same purchases as desktop for the same account |
| S6 | Bundle size, cold start and memory on a low-end phone with the full catalog + match cache | Cold start < 3 s to cached Store; no OOM on a 3 GB device |

## B11. Risks

1. Riot changes or blocks the WebView login (captcha, WebView detection). Never automate captchas; if S1 fails, stop and decide with the owner.
2. Cookie re-auth from a phone IP gets throttled. The Worker already does it; S2 measures it on a phone.
3. XMPP is undocumented and has side effects (presence). Feature-flag it; Hub degrades to leaderboard/browsers without it.
4. Background limits (Doze, OEM killers) make store capture late or missed; the inbox design tolerates gaps, the calendar already shows unseen days as empty.
5. `core/` extraction regresses desktop. Mitigate with small PRs, tests, desktop screenshots diffed per PR.
6. Cookies on a phone are a target. Keystore encryption, backup exclusion, never in logs or the vault, per-account wipe.
7. Phone and PC writing at once (loadout, party): loadout already merges into the live copy; party actions refresh after each press.
8. Unofficial endpoints and ToS: same position as desktop, stated in the README.

## B12. Open questions for the owner

1. Package id and name (e.g. `xyz.yoshik.sexyval`, "SexyVal")? Same repo (this layout) OK?
2. Should this app replace `store.apk` (the Store widget, release `store-v1.3.0`)? Its source isn't in this repo: where is it?
3. Distribution: GitHub Releases sideload only (no Play Store)? Affects FGS types, naming and the updater.
4. Minimum Android version: 8.0 (API 26) like the widget?
5. Friends over XMPP: OK to show as "on Riot Mobile" to friends while the app is connected?
6. Live watch: OK with a persistent notification while it watches for queue pops?
7. Should the phone also upload to yoshik.xyz/val (keeps the web store fresh without the PC)?
8. Moving data between PC and phone: is a one-way `.sxyval` import on the phone enough, or do you want ongoing sync?
9. Store proxy on Android: is the "store blocked on my network" case relevant on mobile data? Allow non-loopback proxies there?
10. Versioning: same version numbers as desktop, or separate Android versions?

## B13. Spike log and decisions

_Empty. Add dated entries: what was tried, the result, and the decision it led to._

## B14. Rules for Android sessions

- Read B0 and B13 first; update B0/B13 in the same commit when a step or a spike changes state.
- Part A's hard rules apply unchanged. Android adds: cookies only in the encrypted store, never in WebView storage between operations, logs, backups or the vault.
- Don't break desktop: every `core/` change keeps `npm run check`, `npm run mock` and the screenshots working.
- Nothing platform-specific under `core/` or `shared/` (lint-enforced from P1).
- Every native capability is a plugin with a TS interface in `mobile/plugins/` and a web/mock implementation so Playwright and vitest cover it.
- Every Riot call path, native ones included, also works against the mock server.
- Commit on the session branch; never push to `main` or tag a release without the owner asking.

---

# Part C — Android design plan

## C0. Brief

- **Exact copy of the desktop look.** Every colour, font, radius, ring, shadow, material, motion curve and component comes from the desktop's sources of truth: `tailwind.config.cjs`, `renderer/src/styles.css`, `renderer/src/components/ui.tsx` + `kit.tsx`, `renderer/src/lib/motion.ts` + `icons.ts`. The Android build imports those same files: there is no second theme to drift. **Only structure changes for thumbs**: navigation, layout at phone widths, touch instead of hover and keyboard.
- **Precedent already shipped at phone width** (same language, use as the reference): yoshik.xyz/val `docs/screenshots/phone-store.webp` (wordmark header, wallet row, Segmented tabs, two-column tiles), `phone-skin.webp` (skin bottom sheet: grabber, round close button, video stage, Levels list), `phone-night-market.webp`, `phone-sign-in.webp` (numbered step rows, pill fields, white primary button) and the Store widget `android-widget.webp`. The app extends that language to every screen.
- **Mode: Operate** (task UI). Conflict rule: **SexyVal wins on look, Android wins on behaviour.**
  - Look: no Material You dynamic colour, no Roboto, no Material ripples, tonal surfaces or M3 switch. SexyVal's pills, Segmented, white primary button and green switch stay.
  - Behaviour: a navigation bar with 5 destinations, system and predictive Back on every layer, edge-to-edge with insets, 48 dp touch targets, the system font size respected, native notifications, widget and share sheet.
- **Desktop must not change.** Every mobile rule lives in the mobile shell or behind window-size classes/container queries; desktop screenshots diff clean after every UI PR.

## C1. Tokens (verbatim from desktop; the mobile build adds no colours and no fonts)

**Colour**

| Token | Value | Used for |
| --- | --- | --- |
| `bg` | `#000000` | Page ground (OLED pixels off); behind status and navigation bars |
| `surface` | `#0b0b0d` | Panels, tiles, cards |
| `raised` | `#151517` | Raised fills, select options |
| `hover` | `#1d1d20` | Pressed/hover fill (desktop) |
| sidebar / rail | `#060607` | Desktop sidebar → Android navigation rail |
| sheet / stage / dialog | `#09090a` / `#050506` / `#101012` | Skin sheet body / video stage / alert dialog |
| `line` / `line2` | `rgba(255,255,255,.08)` / `.14` | Hairlines (rare: edges are fades, not dividers) |
| `ink` / `muted` / `faint` | `#f5f5f7` / `#a1a1a6` / `#76767b` | Primary / secondary / tertiary text |
| `accent` | `#ffffff` | Primary button (white, black text), active ring, scrub fill |
| `atk` / `def` | `#ff6b61` / `#5ad8c6` | Attack / Defense, enemy / your team dots |
| `win` / `loss` / `warn` | `#32d74b` / `#ff453a` / `#ffd60a` | Results, owned, switch-on / errors / waiting, beta, watched bell |

Colour is meaning only: tier light (game hex through `tint()` radial glows and `TierMark`), ownership, win/loss, side. White fills by alpha do the rest: `white/[0.05]` notes, `[0.08]` fields, Segmented track, icon buttons, `[0.1]` default button and active row, `[0.12–0.16]` pressed and Segmented thumb.

**Materials, rings, shadows, radii**
- `.material` `rgba(20,20,22,.74)` + blur 28 saturate 170; `.material-thick` `rgba(16,16,18,.86)` + blur 40 saturate 180; solid `#121214` under `html.lite` and reduced transparency.
- Rings: tile `ring-inset white/[0.06]`, panel `white/[0.07]`, floating `white/10`, focus `2px white/90` offset 2.
- Shadows (the only ones): floating `0 24px 60px -12px rgba(0,0,0,.9)`, toast `0 18px 50px -10px .9`, palette `0 30px 80px -12px .95`, art `drop-shadow(0 16px 24px .55)` on tiles and `0 26px 36px .6` in the sheet.
- Radii: Tailwind remap `sm 10 · DEFAULT 12 · md 14 · lg 18 · xl 22 · 2xl 28 · 3xl 36`; literals tile 22, panel 20, agent card 26, dialog 28, sheet 32; every control is a pill (`rounded-full`).

**Type**
- Fonts: **Geist Variable** (all UI text, `@fontsource-variable/geist`) and **Archivo Variable with the `wdth` axis** (display, `@fontsource-variable/archivo/wdth.css`), bundled as woff2 in the APK, never fetched. The fallbacks in the config (`Segoe UI Variable`, `system-ui`) must never show on Android: preload both faces so the first paint is never Roboto.
- Styles: `.t-display` Archivo 122% width, 760, −0.03em, lh 1.02 (map names, hero). `.t-title` 112%, 700, −0.02em, 1.08 (page titles, wordmark). `.t-head` 112%, 650, −0.004em, 1.2 (sections, card and sheet titles). `.t-num` 112%, 660, tabular (prices, wallet, timers, counters). Body Geist 14/20. `.label` 12 medium muted. Tabular figures only in columns (`.num`, tables). Sentence case everywhere (`.uppercase` is neutralised on purpose).
- Scale: `2xs 11/14 · xs 12/16 · sm 13/18 · base 14/20 · md 16/22 · lg 20/26 · xl 28/32 · 2xl 40/42 · 3xl 64/60`. Fluid: `page clamp(27px,1.25vw+13px,34px)` → **27** on phones, `hero` → **42**, `hero-sm` → **30**, `stat` → **26**. Those floors were made for small windows and hold at 360 dp.
- **System font size:** the native shell sets WebView `textZoom` = system font scale × 100 (clamped 85–130%), so px type follows Android's setting; every screen is checked at 130%.

**Motion** (C7 covers use): `--ease-out cubic-bezier(.23,1,.32,1)` (GSAP `expo.out`), `--ease-in-out (.77,0,.175,1)`, `--ease-drawer (.32,.72,0,1)`; press 120, quick 160, fast 240, sheet 380, screen-in 170, toast 280, pop-in 180, Segmented thumb 320, nav highlight 360, row expand 220 open / 170 close, skin-art morph 460.

**Icons:** Phosphor only (`renderer/src/lib/icons.ts`), regular at rest, fill when active, 13–20 inline, 24 in the navigation bar.

**Mobile-only layout tokens** (added to `styles.css` under the mobile shell, never colours): `--gutter` 16/24/32 px (compact/medium/expanded), `--appbar-h 56px`, `--nav-h 64px`, `--rail-w 80px`, `--sat/--sab/--sal/--sar` (window insets injected by the native shell), `--kb` (keyboard height), `--tap 48px`.

**Sizes that grow for touch (and only these):** text fields 36 → 44 px tall, Segmented 36 → 40, list rows ≥ 56, every hit area ≥ 48 through the `.tap` utility (a transparent pseudo-element extends the target while the visual keeps desktop's `h-8`/`h-9`). Everything else keeps desktop px (owner decision D4).

## C2. Brand on Android

- **Wordmark:** the `Wordmark` in `App.tsx` (22 px white square, `rounded-[7px]`, the glyph path, "SexyVal" in `t-title` 16 px). On the sign-in screen, the More screen header and the navigation rail.
- **Launcher icons:** the four desktop icons (`build/icons/{red,teal,gold,mono}.png`) as adaptive icons (glyph foreground, colour background) plus a monochrome layer for Android 13 themed icons. Settings › General › App icon switches `activity-alias`es; default `mono`, as on desktop.
- **Splash** (Android 12 SplashScreen API): `#000` background, centred icon, no text, then the cached Store paints with no white frame (`windowBackground` and the WebView background are `#000`).
- **System bars:** edge-to-edge and transparent with light icons. Content scrolls under the status bar; the compact app bar's material sits behind it. The gesture handle sits over the navigation bar's material.
- **Notification small icon:** the wordmark glyph as a white monochrome vector.

## C3. Navigation (the user-friendly part)

```
Compact (phones, < 600 dp)
  Bottom navigation bar:  Live · Store · Collection · Loadout · More
  More screen:            account card
                          Missions · Mastery · Profiles · MMR · Party · Hub · Lineups · Replays
                          Settings
                          connection pill
Medium (600–839 dp: foldables, small tablets, phones in landscape)
  Navigation rail (80 dp) with every destination, no More tab
Expanded (≥ 840 dp: tablets)
  The desktop sidebar itself and desktop two-pane layouts
```

- **Why these five:** the bar is the desktop sidebar's first two groups in the same order, so desktop habits carry over; the third group is one tap away, in the sidebar's order. Long-press a More row → **Put in the bar** swaps it into slot 4 (e.g. Hub instead of Loadout), saved per device (D1).
- **Navigation bar:** 64 dp + bottom inset, `.material-thick`, no top border (desktop separates floating chrome with blur and edge fades, not lines). Item = Phosphor icon 24 (regular, fill when active) over a 12/16 medium label; active `ink`, inactive `muted`. The active indicator is a 56×32 `bg-white/[0.1]` pill behind the icon that slides between items (transform, 360 ms ease-out: the desktop sidebar highlight). Press = `.press` (scale .97).
- **Badges:** Live: 8 px `win` dot with `pulse-dot` during a match, `warn` in queue. Store: white dot when a watched skin is in today's store (any account). More: `warn` dot when an account needs a new sign-in.
- **Per-tab stacks:** each tab keeps its own history, scroll position and sub-tab. Profiles and MMR opened from a Live row push onto Live's stack. Re-tapping the current tab pops to its root, then scrolls to top.
- **App bar:** the desktop `PageHeader` (`t-title text-page`, left at the gutter) is the large title at the top of the content. When it scrolls under, a compact bar fades in: `.material-thick`, 56 dp + status inset, `t-head text-md` title, `.edge-fade-top` below it.
  - Root tabs: search (MagnifyingGlass) and the account avatar (player card icon, 32 dp circle, health dot) on the right.
  - Pushed screens: CaretLeft back on the left (48 dp target), the screen's own actions on the right.
- **Sub-tabs:** the desktop `Segmented` is visually unchanged. When its options outgrow the width it becomes a horizontally scrolling rail (`no-scrollbar` + `rail-fade`, the active option scrolled into view), sticky under the compact bar. Swiping the content left/right changes sub-tab on Store, Collection, Hub, Mastery detail and Profiles; the thumb tracks the swipe.
- **Search:** the Ctrl+K palette becomes a full-screen search (same entries: screens, sub-tabs, players, skins) opened from the app bar, field focused, keyboard up.
- **Account switching:** the avatar opens a sheet: each account (Name#Tag, region, status dot, retry time), **Add account**, **Manage accounts** → Settings › Accounts. Switching clears the RPC cache as on desktop.
- **Start screen:** Store, or Live when a match is in progress (D2). During a match every other tab shows a slim banner under the app bar ("Agent select · Pearl · 17 s") that opens Live.
- **Deep links** reuse the desktop `nav` strings: `live`, `shop:night`, `shop:history`, `skin:<id>`, `mmr:<puuid>`, `profiles:<puuid>`, `settings:accounts`. Notifications and the widget open through them.
- **Back order:** full-screen video → open tooltip → sheet (skin, weapon, menus) → search → pushed screen → the tab's root → the start tab → exit. Sub-tabs are not history. Predictive Back animates sheets and pushed screens (C7).

## C4. Layout system

- **Window size classes** from viewport width, never device model: compact < 600, medium 600–839, expanded ≥ 840. Desktop (≥ 1100) is untouched.
- **Gutters** 16 / 24 / 32; each screen keeps its desktop `max-w`.
- **Columns (compact → medium → expanded):** skin tiles 2 → 3 → desktop (gap-x 12, gap-y 24 on compact); Night Market 2 → 3; bundle items 2 → 3; Collection 2 (min 156) → 3; buddies and sprays 3 → 4; cards 2 → 3; Loadout weapons 2 → 3; Mastery agents 3 → 4; lineups 1 → 2.
- **Tables:** every data table gets a phone column set of at most 4; the rest move into the row's expansion. Only the full match scoreboard scrolls sideways, with a sticky player column.
- **Two panes → one:** Live idle, Loadout grid + aside, Hub list + detail, Settings' two columns, Diagnostics list + raw view and the Skin sheet's two columns become one column plus a pushed screen or a sheet on compact, and two panes again on expanded.
- **Sticky elements:** compact app bar, sub-tab rail, Collection's search + filter row, the Loadout apply bar, the Party primary action, team headers in Live.
- **Insets:** content bottom padding = `--nav-h` + `--sab` + 16; app bar top padding = `--sat`; sheets pad `--sab`; a focused field scrolls above `--kb`.
- The container queries already in the CSS (`.tile-meta`, `.ig-team`/`.ig-cols`, `.cq-hide-sm`) do most of the narrowing; prefer them to new breakpoints.

## C5. Components: desktop → Android

Visuals stay identical; the right-hand column is what changes.

| Desktop | Android |
| --- | --- |
| Sidebar + sliding highlight | Navigation bar (compact) / rail (medium) / sidebar (expanded), same highlight motion |
| `ConnectionPill` + `HealthPanel` popover | Health dot on the avatar; full pill at the bottom of More; panel opens as a sheet |
| `PageHeader` | Large title + collapsing compact app bar |
| `Segmented` / `TabBar` | Same control, 40 px tall; scrolling rail when it overflows; swipeable content |
| `Select` popover | Bottom sheet list: `.material-thick`, top radius 28, grabber, 52 dp rows with the same label, hint and `Check` |
| `Btn` (primary white, default, danger, ghost) | Same tones and pill shape; full width when it is a sheet's main action |
| `Toggle` (green, 44×26) | Identical; the whole row is the target (it already is) (D3) |
| `.field` / `.field-area` | Same pill / 18 px field, 44 px tall; native date picker for `type=date` |
| `Panel`, `Note`, `ErrorNote`, `BetaTag`, `Untested`, `Bar`, `Skeleton` shimmer | Identical |
| `SkinTile` (hover lift, 350 ms hover preview) | No hover lift. Tap opens the sheet; long-press (350 ms, haptic tick) plays the muted preview while held. Owned mark, watched bell, discount badge, video badge unchanged |
| `SkinDetail` centred two-column dialog | Full-height bottom sheet exactly like `phone-skin.webp`: grabber, round close (`h-9 w-9 bg-white/10`, 48 dp target), video/render stage on top (~45% height), details scrolling below; drag down or Back to close; the tile → stage `skin-art` morph stays |
| `VideoPlayer` (Space, arrows, M, F) | Same chrome. Tap shows or hides controls (hide after 2.5 s while playing); double-tap left/right = −/+5 s; full screen = landscape immersive; scrubber 6 px on touch |
| Tooltips (`.tip`, `PipTip`, SV Score parts, side note, price reason) | Tap opens the same card as a popover; outside tap or scroll closes it; long content opens a small sheet |
| Toasts (bottom-right, 360 px) | Bottom-centre above the navigation bar, `min(360px, 100% − 32px)`, same card, swipe sideways to dismiss, optional trailing ghost action |
| Command palette | Full-screen search |
| Session-expired alert dialog | Centred dialog `min(440px, 100% − 32px)`, `#101012`, radius 28, `sheet-in`; buttons stack full width when they don't fit |
| Loadout floating apply bar | Same pill, docked above the navigation bar (bottom = nav + 12), full width minus gutters |
| Loadout side panel (`aside`, sticky) | Weapon editor sheet: half height (stage + skin rail), drag to full (level, variant, buddy) |
| Desktop master–detail lists | List screen → pushed detail screen |
| Charts (hover) | Full width, 180–200 px tall; touch-and-drag scrubs a value bubble |
| Window drag strips, title-bar overlay, `kbd` hints, Ctrl+1…0 | Removed on Android |
| — (new) | **Sheet** primitive, **FAB**, **pull-to-refresh**, **swipe pager**, **list row**, **settings group** (below) |

New primitives, all built from existing tokens:
- **Sheet.** Content sheets (skin, weapon editor, day in history) use `#09090a` and top radius 32. Menus and selects use `.material-thick` and radius 28. Grabber 36×4 `white/20`, 8 dp from the top. Detents: menus fit their content (max 80vh); content sheets open half and drag to full. Dismiss at 25% drag or a fast flick. Scrim `black/75` (the desktop skin sheet's) fades with the drag. Opens with `sheet-in` (380 ms, drawer curve), closes in 240 ms ease-out.
- **FAB:** 56 dp white circle, black 24 px bold icon, toast shadow, bottom-right above the navigation bar. Only where a screen has one create action: Spending (Add purchase), My lineups (New lineup).
- **Pull-to-refresh:** a 36 px `.material-thick` circle with `ArrowClockwise` 16 bold that rotates with the pull and spins (0.8 s linear, like the desktop refresh button) while loading. On Store, Collection, Missions, Mastery, Profiles, MMR, Party, Hub and Spending.
- **List row:** ≥ 56 dp, 16 px horizontal padding, optional 20 px muted Phosphor icon, title `base` ink, subtitle `sm` muted, trailing value/chevron/switch. Groups sit in a `Panel` (radius 20).

## C6. Screen specs (compact; medium and expanded follow C4)

**First run and sign-in** (desktop has this in Settings; on Android it is the front door; follows `phone-sign-in.webp`)
- Wordmark top-left. Large `t-title text-page` "Sign in with Riot". Muted body: "SexyVal opens Riot's own sign-in page. It never sees your password." Three numbered step rows (the phone-sign-in style): *Sign in on Riot's page* / *Tick "Stay signed in" so SexyVal can keep you signed in* / *Your store loads*. Full-width white primary **Sign in with Riot**.
- Riot's page: native screen, `#000` 56 dp bar with a close X and `t-head` "Riot sign-in", a `Note` under it repeating the Stay-signed-in tip, a 2 px white progress line while loading.
- After sign-in: toast "Signed in as Name#Tag", then a notification permission sheet that says what it's for ("Get told when a watched skin is in your store, when your queue pops, and when Riot needs you to sign in again"): **Allow** / **Not now**. Then Store.

**Store** (Daily · Bundles · Night Market · Past bundles · History · Spending)
- Header as `phone-store.webp`: the large title follows the sub-tab ("Daily Store", "Night Market"…), the muted line "Resets in 55:53 · 7,100 VP for all 4 (≈ ₹5,673)" with the warn "Saved store, 2 h ago" when cached, then the wallet row (VP white dot, Radianite `def` dot, Kingdom `warn` dot; `t-num` with `countTo`), then the sticky sub-tab rail. Refresh is in the app bar and pull-to-refresh.
- **Daily:** two-column `SkinTile`s. **Night Market:** two columns with `-31%` badges, a "You save 2,350 VP" line above. **Bundles:** bundle hero card (art 16:9, radius 22, name `t-head`, time left, total vs base price), then its items in two columns.
- **Past bundles:** list of bundle cards; tap opens a sheet with the items and exact prices.
- **History:** account Segmented (when there are several accounts), search field, a horizontal row of stat cards, then a 7-column month calendar (48 dp cells, a dot on days SexyVal saw, a `warn` dot on watched-skin days, today ringed). Tap a day → sheet with that day's four (and Night Market). A search shows matching dates as a list.
- **Spending:** 2-column stat cards (spent ₹, VP bought, account value, Battle Passes), per-year bars, then the purchase list (date, amount with original currency, Riot's method name, VP; long-press → Mark refunded / Remove). "Fetched 2 h ago · Refresh" row; **Sign in on Riot's page** opens the native Riot page sheet. FAB **Add purchase**; Paste text and Export CSV (share sheet) in the overflow menu.
- Empty, signed out: centred panel (the desktop one, radius 28) with **Sign in with Riot**. Error with nothing cached: `ErrorNote`.

**Skin sheet** (from any tile anywhere)
- Stage: tier-tinted radial glow on `#050506`, render with the art drop shadow, video playing when there is one ("Riot has not published a video for this level" in faint otherwise). No pointer parallax.
- Body: name `t-title text-page`, "Phantom · Oni · ▽ Premium" line with `TierMark`; price `t-num` 36 + "VP", ₹ equivalent, strike-through base and discount pill when on sale, "In your store · Daily Store"; owned chip + **Watch** toggle (`Btn` primary when watching); **Levels** list (rows 52 dp: number, label, play glyph, owned dot) with **Play all**; **Variants** swatches 56 px with owned dots.

**Collection** (Skins · Buddies · Sprays · Cards · Titles)
- Large title per tab ("Weapon skins"…) with the owned counter ("412 of 1,396 · 29%") under it; tab rail; sticky row = search pill (flex) + **Filter** button with an active-count badge; active filters as removable chips beneath.
- Filter sheet: Owned (All / Owned / Not owned), weapon chips (two columns, as the desktop popover), edition, collection select, battle pass include/exclude, sort (Tier, Name, Newest).
- Grids: skins 2 columns virtualized (`VirtualGrid` gets the column count from width); buddies and sprays 3 (sprays animate on long-press, not hover); cards 2 (tall art); titles as list rows. Long-press preview on skins.

**Loadout**
- Large title + **Reload**. A presets chip row (saved presets + "Save current"). Category sections (Sidearms, SMGs, Shotguns, Rifles, Sniper rifles, Machine guns, Melee) as two-column weapon tiles exactly like `loadout.webp` (render on tier glow, weapon name `t-head`, skin name muted, selected = white ring).
- Identity section: player card (wide art tile → picker sheet with search), title (row → list sheet with search), spray wheel as four square slots labelled by wheel position, toggles for hide account level / incognito.
- Weapon editor sheet: stage with **Watch** (opens the skin sheet), skin rail (`SkinChip`s 104×84, owned count), level circles 1–4 with the "Variants need level 4" note, variant swatches, buddy picker.
- Apply bar docked above the navigation bar: "2 unsaved changes · Discard · **Apply**", result message in the same pill. Leaving the tab or app with changes asks: **Apply** / **Discard** / Keep editing (desktop only guards updates; Back makes leaving easy on a phone).

**Live** (states driven by phase)
- **Waiting:** the radar SVG centred, "Waiting for Valorant", muted "Open Valorant on your PC. This page fills in by itself."
- **Idle:** your card (rank, peak, SV Score, last 5) then recent matches as rows (result bar, agent, map, K/D/A, ACS); the desktop two-column grid stacks.
- **Queue:** the queue `Panel`: queue name, RR penalty chip, timer `t-num` 40 "in queue".
- **Match found:** a full-width white banner slides down for 3 s with a haptic, then agent select.
- **Agent select:** edge-to-edge hero (200 dp map splash under the status bar with the desktop's two gradients, map name `t-display text-hero`, chips Agent select / mode / queue / Team). Under it, two equal cards side by side: the `SideBadge` (ATK/DEF `t-title` 36, "Attack first", tinted fill) and the timer (`t-num` 40, "seconds left"). Then a full-width ghost **Loadout and skins →**. Then "Your team": compact rows by default (Live density `auto` already chooses compact when narrow); Detailed = the 26-radius agent cards in a horizontal snap carousel (72% width). Density lives in the overflow menu.
- **In game:** compact hero (140 dp), "Copy names" in the overflow, then **Your team** and **Enemy team** panels stacked, team dot `def` / `atk`, sticky team headers. Rows use `.ig-cols` at ≤ 460 px (player · ranks 56 · SV 36 · pips 66). Tap a row → inline expansion: current and peak rank, the 7-stat strip wrapped 4 + 3, last five matches, the lifetime line, **Estimated MMR** and **Full profile** buttons (they push onto Live's stack). Hidden players show "Hidden", agent and level, nothing else.

**Missions:** account level badge + XP `Bar`; daily checkpoints (four-segment bar + reset timer); weeklies as cards with progress bars; queued and future weeklies by date (date chip rail); battle pass tier progress + a horizontal reward rail (96 px tiles, current tier ringed); event pass the same; agent contracts as rows with progress and **Activate**.

**Mastery:** sort Segmented (Act / Lifetime / Name), 3-column agent portrait tiles (radius 22, level badge bottom-left, `mastery-glow` at level 10). Agent detail is a pushed screen: hero portrait on the agent's colour gradient, tab rail (Overview, Act, Lifetime, Rewards, Agent ID, Statistics), Wiki-sourced values labelled as on desktop.

**Profiles:** search pill (Name#Tag) + **Me** with recent-player chips; header card (player card art banner 96 dp radius 20, name `t-title text-lg`, title, level chip, current rank icon 40 + RR, peak, Estimated MMR chip, ghost "Open on tracker.gg"); tab rail (Match history · n, Analysis, Lifetime, Recent players); history rows (6 px result bar, agent 40, map · queue · date, K/D/A, ACS, RR change chip); filters in a sheet. Match detail pushes: map hero 140 with the score `t-num` "13 – 4", team panels stacked (Player, ACS, K/D/A; ADR, HS%, first bloods and loadout in the expansion), **Full table** opens the sideways-scrolling scoreboard.

**MMR:** look-up from the app bar (sheet with Name#Tag field + Me); headline card (rank icon 48, "Estimated MMR · Ascendant 2" `t-title text-xl` wrapping, the divisions-above chip, confidence chip, the plain-English line from `mmr.webp`); Solo / Team Segmented; stat cards stacked (RR split bars, lobby average, win rate 10/20); the rank/lobby/estimate chart full width with legend chips and touch scrub; forecast card; match rows with the "why this RR" expansion. Team view: stack cards (Solo, Duo, Trio, 5-stack) in a horizontal rail, Squad cards vertical with every input visible, the "rough signal, not a verdict" note kept.

**Party** (needs Valorant open on the PC; otherwise a `Note` saying so)
- Member rows: card art 40, name, level, rank icon, Ready check, owner mark, best ping.
- Controls: queue select (sheet), Open / Closed Segmented, Ready row with the `Toggle`, the code panel (code `t-num`, Copy, Share via the share sheet, Disable), join-by-code field, invite Name#Tag field, requests with **Decline**, pings per server in a collapsible table, RR penalty chip.
- Sticky bottom primary: white **Start queue** (danger-tone **Stop queue** with the running timer while matchmaking).

**Hub** (Friends · Leaderboard · Agents · Maps · Weapons)
- **Friends:** add-friend field in a Panel at the top, Requests (in/out, **Cancel**), friend rows (online first, status from presence, rank, party size, watch bell); tap → profile.
- **Leaderboard:** act select (sheet) + search; rows rank 40 · card 32 · name · RR, with wins and tier in the expansion; pages as you scroll.
- **Agents, Maps, Weapons:** list rows with icons → pushed detail (agent portrait hero + abilities; map splash + facts; weapon stats grid + skins rail).

**Lineups:** Library = agent icon rail (48 dp circles), map chips, side Segmented (Both / Attack / Defense), lineup cards (16:9 media radius 20, title, site chips) → detail sheet with the video, steps and **Open on Blitz** (credit kept). My lineups = card list + FAB **New lineup** → form page (title, agent and map sheets, site, notes `.field-area`, links, images from the photo picker).

**Replays:** match rows (map thumb, result, date) → player screen: square minimap full width (pinch to zoom), round chip rail, timeline scrubber, play/pause + speed Segmented (0.5× 1× 2× 4×), kill feed below. Landscape: minimap left, feed right. A note says replay files themselves live on the PC.

**Insights:** desktop sections stacked one per row; export via the share sheet or a save dialog.

**More:** account card at the top (player card art, Name#Tag, region, chevron to the account sheet); destination rows in sidebar order with their sidebar icons; Settings row; the `ConnectionPill` at the bottom (tap → health sheet).

**Settings:** a root list of groups instead of eight tabs: Accounts, General, Notifications, Video & data, Web store, Prices, Data & Recovery, Updates, Diagnostics, About. Each page reuses the desktop tab content in one column (`Panel` groups, `Toggle` rows, `t-head text-md` group titles, faint notes). Android-specific: Notifications (channels, Match found, the agent-select card), Video & data (video cache + limit, previews, sound, Data saver), App icon. Gone: Stretch, Boost, Performance (→ Data saver), overlay position/size/display, launch at startup, close to tray, Follow client / Pinned. Diagnostics: raw-response list → pushed raw view (selectable, sideways scroll), log with **Share** (redacted).

**States everywhere:** loading = the shimmer `Skeleton` in the shape of the content; cached = show it with the warn "Saved …, 2 h ago" line (existing pattern); offline = cached content + toast; error with nothing to show = `ErrorNote` + retry; signed out = the centred sign-in panel.

## C7. Motion and haptics

- Tab switch: `screen-in` (170 ms, 4 px rise), as desktop. Push: the new screen slides in 24 px from the right with a fade (240 ms ease-out) while the old one dims; pop reverses.
- Predictive Back (Android 14+): pushed screens and sheets follow the gesture (up to 15% translate, scale .96), commit or spring back. The native shell forwards back-progress events to the WebView (P5).
- Sheets: `sheet-in` open, finger-tracked drag, 240 ms close. Popovers `pop-in`. Toasts `toast-in`. Row expand 220/170 (`expandTo`). Live roster `staggerIn` on phase change only. Wallet and counters `countTo`. Side badge `reveal`. Agent `lockIn` flash. The tile → sheet `skin-art` morph (460 ms, drawer curve; WebView supports View Transitions).
- No pointer parallax on touch; no motion on high-frequency actions (scrolling the rail, typing).
- Haptics (Capacitor Haptics): tick on long-press preview, confirm on loadout applied and party action done, reject on errors, a distinct pattern on Match found.
- Reduced motion: Android's Remove animations reaches the WebView as `prefers-reduced-motion: reduce`; the existing CSS and `reducedMotion()` already honour it.
- Performance: blur only on the app bar, navigation bar, sheets and toasts. Low-end devices (≤ 4 GB RAM or measured long frames) and Data saver switch on `html.lite` (solid `#121214`, no blur, 1 ms animations). Target 60 fps scrolling Collection on a mid-range phone.

## C8. Notifications and widget

Notifications follow the UI copy rules. Small icon: the glyph. Channels:

| Channel | Example | Tap opens |
| --- | --- | --- |
| Store & watchlist | "Reaver Vandal is in your store" · "Vibe#0001 · 1,775 VP · until 05:30", big picture = the render on black with its tier glow | `skin:<id>` |
| Store & watchlist | "New bundle: Altitude" · "4 skins · 7,100 VP", bundle art | `shop:bundles` |
| Match (high importance) | heads-up "Match found" · "Competitive · Pearl" | `live` |
| Match (ongoing) | "Pearl · Attack first" · "Agent select", countdown chronometer, accent `atk`/`def`; gone on the next phase; never enemy info | `live` |
| Friends | "mintleaf is online (In menus)" | Hub › Friends |
| Account | "Sign-in needed" · "Vibe#0001: Riot asked for a new login. Your account and its data are kept." | `settings:accounts` |
| Updates | "SexyVal 2.5.0 is ready to install" | Settings › Updates |
| Live watch (low, persistent) | "Watching for your queue" | Live |

**Widget** (follows `android-widget.webp`): black rounded card, today's four renders on their tier glows, names in Archivo centred, a refresh circle (`white/[0.12]`) top-right. Sizes 4×2 (default, with names), 2×2 (renders only), 4×1 (a row of four); optional faint "Resets in 5 h". Tap a skin → its sheet, elsewhere → Store. Text uses the bundled Archivo/Geist the same way the current `store.apk` widget renders it (if a RemoteViews layout can't use the font, draw the text into the bitmap).

## C9. Accessibility

- Contrast on `#000`: ink 19:1, muted 8.2:1, faint 4.65:1. **Faint on `surface` is 4.35:1 and on `raised` 4.0:1, below WCAG AA for small text** (a desktop issue too). Proposal D5: nudge `faint` to `#808085` on both platforms (≥ 4.6:1 on all three grounds); until then, faint text on panels must be ≥ 14 px or non-essential.
- TalkBack: icon buttons already carry `aria-label`; navigation items are tabs with labels; sheets are `role=dialog` with focus trapped and Back closing; Match found is announced (`aria-live`); W/L pips get labels ("Win · Haven 13–4"); charts get a one-line text summary; colour is never the only signal (ATK/DEF and results also have text).
- 48 dp targets with 8 dp spacing; 130% font scale without clipping; keyboard never covers a focused field; reduced motion honoured.

## C10. Building the UI

- `renderer/src/shell/`: `useWindowClass.ts` (compact/medium/expanded from viewport), `DesktopShell.tsx` (today's `App` layout moved unchanged), `MobileShell.tsx` (navigation bar/rail, per-tab stacks, app bar host, live banner, sheet host, Back router), `nav.ts` (tabs, More list, pinning, deep-link parser shared with the `nav` event strings).
- `renderer/src/components/mobile/`: `AppBar`, `LargeTitle`, `NavBar`, `NavRail`, `Sheet`, `ScrollSegmented` (wraps `Segmented`), `TapTip`, `ListRow`, `SettingsGroup`, `Fab`, `PullToRefresh`, `SwipePager`, `LongPressPreview`, `AccountSheet`, `LiveBanner`.
- `styles.css`: mobile layout tokens, `.tap`, inset utilities, all scoped to the mobile shell; no desktop selector changes.
- Screens: compact variants live inside each screen file (e.g. `Live.tsx` → `AgentSelectCompact`), chosen with `useWindowClass()`; shared pieces are reused, not forked.
- Guardrails: no new hex colours or font families outside `tailwind.config.cjs` / `styles.css` (lint check); desktop screenshot diff clean per PR; `sh .claude/skills/impeccable/scripts/impeccable detect --json <changed files>` on UI changes.
- Order: P2a shell, sign-in, Store, skin sheet, Collection → P2b Loadout, Missions, Mastery, Profiles, MMR, Hub, Lineups, Replays, Insights, More, Settings → P3 Live, Party, Spending, Friends → P4 notifications, widget → P5 predictive Back, haptics, tablet layouts, accessibility pass.

## C11. Design QA

- Screenshot set (Playwright with mock data, like `npm run screenshots`): `m01-store-daily`, `m02-night-market`, `m03-bundles`, `m04-store-history`, `m05-spending`, `m06-skin-sheet`, `m07-collection`, `m08-collection-filter`, `m09-loadout`, `m10-weapon-sheet`, `m11-live-waiting`, `m12-live-queue`, `m13-agent-select`, `m14-in-game`, `m15-in-game-expanded`, `m16-missions`, `m17-mastery`, `m18-mastery-agent`, `m19-profile`, `m20-match`, `m21-mmr`, `m22-mmr-team`, `m23-party`, `m24-hub-friends`, `m25-leaderboard`, `m26-lineups`, `m27-replay`, `m28-more`, `m29-settings`, `m30-account-sheet`, `m31-search`, `m32-sign-in`. Emulator-only (adb `screencap`): notification shade, widget, splash, predictive Back.
- Viewports: 360×800, 412×915 (Pixel 7), 673×841 (foldable, rail), 1280×800 tablet landscape; 412 again at 130% font scale.
- Pass when: tokens match exactly (no new colours or fonts); no horizontal page scroll at 360; every hover-only thing has a tap path; every target ≥ 48 dp; Back works on every layer; insets right with gesture and 3-button navigation; the keyboard never hides a field; 130% text doesn't clip; reduced motion works; Collection scrolls without jank on a mid-range phone; TalkBack can reach and name everything.

## C12. Design decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Bar slots | Live · Store · Collection · Loadout · More, with long-press "Put in the bar" (alternative: Hub in place of Loadout) |
| D2 | Start screen | Store, or Live when a match is in progress (alternatives: always Live like desktop; last screen) |
| D3 | Switch control | Keep SexyVal's green switch, an exact copy (alternative: Material switch) |
| D4 | Touch sizes | Fields 44, Segmented 40, rows ≥ 56, hit areas 48 (alternative: pixel-exact desktop sizes) |
| D5 | Faint text contrast | `#76767b` → `#808085` on both platforms (alternative: keep exact) |
| D6 | Phone landscape | Supported through the rail layout (alternative: portrait only except video and replays) |
| D7 | Tablets | Desktop sidebar and two-pane layouts at ≥ 840 dp |
