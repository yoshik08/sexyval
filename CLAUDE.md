# CLAUDE.md

SexyVal is a Valorant companion app: today an Electron app for Windows (v2.4.2), soon also an Android app. This file is the working brief for every session in this repo. **Part A** is how the desktop app is built and the rules it never breaks. **Part B** is the Android takeover: the audit of every file, the architecture we port to, every feature's Android plan, and the phased build. Update the tracker (B0) in the same commit whenever a step changes state.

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

- One renderer, two shells. Add `platform` (and a `narrow` breakpoint) to app state so copy and layout can differ ("Riot Client · Valorant closed" → "Valorant closed on your PC"; `phaseLabel`, empty states, Hub's "needs the Riot Client").
- Layout: sidebar → bottom nav under `md`; remove drag strips and title-bar padding; safe-area insets; `minWidth 1100` gone; fixed-width panels (`w-[440px]` dialogs, `grid-cols-4+`) get breakpoints; scoreboards, Squad and lifetime tables scroll horizontally or collapse to cards; charts take container width.
- Touch: every hover-only affordance needs a tap or long-press path (skin tiles, tooltips on SV Score/MMR parts, chart hovers); 44 px minimum targets; pull-to-refresh on Store/Profiles/Party.
- Navigation: `App.tsx` has no history stack today. Add one so Android Back closes the skin sheet → dialogs/palette → returns to the previous screen → exits.
- Video: touch controls, landscape full screen, `mediaPlaybackRequiresUserGesture` off only for muted previews, one video at a time (`claimPlayback`) unchanged.
- Build: `vite.config.ts` targets `chrome128`; the mobile build targets an older baseline (decide in P2) and checks the WebView major version at start, offering "Update Android System WebView" when too old. CSP moves from the `app://` response header to a meta tag allowing only `https://localhost/_sv/` media.
- Respect `prefers-reduced-motion` and reuse the `html.lite` class for data saver; test at 1.3× font scale and on a 360×640 screen.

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
