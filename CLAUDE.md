# CLAUDE.md

**Windows since 4.0.0 is the Rust app in [awesome-valorant](https://github.com/yoshik08/awesome-valorant)** (`node tools/dist.mjs sexyval`). The Electron code here stays as the reference and for Android's shared code: never release it for Windows again, installed copies would go back. Android releases: "Run workflow" with "Android only"; every release that becomes "latest" has to carry both the Windows files and `latest-android.json`.

SexyVal is a free Valorant companion app for Windows and Android. Keep the desktop app at its current paths and use it as the regression baseline for behaviour outside the requested change.

## How SexyVal talks to Riot (both apps)

Riot has no official API for the store, loadout, party, friends or purchase history. SexyVal uses the same unofficial endpoints the Riot Client and the game use, with the player's own Riot sign-in. This already works on desktop and in the yoshik.xyz/val Worker; Android reuses it unchanged.

- **Sign-in:** Riot's own login page (`AUTHORIZE_URL` in `shared/connection.ts`, client `play-valorant-web-prod`). SexyVal never sees the password. It catches the `playvalorant.com/opt_in#access_token=…` redirect (`parseAuthRedirect`), then fetches the entitlement, PUUID, Riot ID and region (`complete()` in `main/auth/accounts.ts`).
- **Staying signed in:** Riot's SSO cookies (`RIOT_SSO_COOKIE_NAMES` in `shared/valWeb.ts`) re-authorise silently about every 50 minutes; `main/auth/reauthPolicy.ts` decides when an account really needs a new sign-in.
- **Data:** the pd/glz/shared endpoints in `main/riot/api.ts`, with the headers built in `main/riot/session.ts`.
- **Web store:** with the user's consent, the SSO cookies and the parsed store go to the yoshik.xyz/val Worker (`main/services/valWebSync.ts`), which refreshes the store itself with the same cookie flow.

It's unofficial, so Riot can change it at any time; the README says so ("use at your own risk"). In these docs, "works" means "works the way the desktop app already does", confirmed on Android by the spikes in `docs/android-port.md` B10.

## Repository layout

| Path | What |
| --- | --- |
| `shared/` | Pure logic and types (parsing, MMR/Squad models, SV Score, pricing, store archive). No Node, Electron, `Buffer` or `process.env`; reused by both apps |
| `main/riot/` | `http.ts` (undici), `session.ts` (tokens, region, version, headers), `api.ts` (every endpoint + rate limiters), `events.ts` (Riot Client WebSocket), `netRoute.ts` (store proxy) |
| `main/auth/` | `accounts.ts` (Sign in with Riot, Electron partitions and cookies), `reauthPolicy.ts` (pure) |
| `main/services/` | One service per feature (shop, catalog, owned, loadout, party, hub, profiles, mmr, squad, mastery, spending, vault, valWebSync, …) plus Windows-only stretch/boost/system/warp |
| `main/*.ts` | `main.ts` (window, tray, IPC, the RPC registry), `loop.ts` (Live), `preload.ts` (the `window.sexyval` bridge), `protocol.ts` (media schemes), `overlay.ts`, `update.ts`, `settings.ts` |
| `renderer/src/` | React 18 + Tailwind + GSAP UI and design tokens; desktop shell today, mobile shell added for Android |
| `mock/`, `tests/` | Mock Riot server (every endpoint, sign-in pages, local WebSocket) and vitest, shared by both builds |
| `core/` (new) | Shared service wiring and portable services, moved here one at a time behind `Platform` |
| `mobile/` (new) | Android web entry, Capacitor bridge, Web Worker, TypeScript plugin interfaces and mocks |
| `android/` (new) | Capacitor Gradle project, Kotlin plugins, workers, notifications, widget |

Create `core/`, `mobile/` and `android/` when the first Android slice needs them. Keep Electron in `main/` with its current startup, packaging and renderer entry points, and add Android scripts beside the desktop ones. The renderer talks to the backend only through `window.sexyval` (`SexyValApi` in `shared/types.ts`); keep that contract intact.

## Choose the work for this session

- **Android work:** read [the Android port plan](docs/android-port.md) (tracker in B0, spike log in B13) before editing. Read [the Android design spec](docs/android-design.md) for UI, motion, notifications or widget work.
- **Desktop work:** start from the existing implementation and `docs/TECHNICAL.md` (every endpoint, the models, mock mode, what is verified live). Check `README.md` and `CHANGELOG.md` when changing user-facing behaviour.
- Finish one testable slice at a time. Run the relevant checks after every shared change and update the Android tracker and spike log with what was actually exercised.

## Commands

```bash
npm ci               # install from the lockfile
npm run check        # lint, typecheck and vitest; green before every commit
npm run mock         # build and launch against the built-in mock Riot server
npm run mock:server  # the mock server alone (node dist-electron/mock/standalone.js [port])
npm run screenshots  # mock mode: capture every desktop screen into ./screenshots
npm start            # build and launch against the real Riot Client
npm run dist         # Windows installer and portable build into ./release
```

Mock scenarios (`MOCK_PHASE`, `MOCK_FAST`, `MOCK_SQUAD`, `MOCK_STRESS`, …) are in `docs/TECHNICAL.md#mock-mode`. `npm run screenshots` needs a display: on a headless Linux session try `xvfb-run -a npm run screenshots`, and record it as pending if it can't run. Before the first `core/` change, record `npm run check` and keep the desktop mock screenshots to compare against; note failures that were already there.

## Hard rules (both apps)

1. **Use available player data.** For all players, including those marked `PlayerIdentity.Incognito`, show the name, rank, peak, history, most-played agents, stats, Estimated MMR and full profile fields Riot makes available to the signed-in player for that view. Show unavailable fields as such when Riot omits them. Existing guards and tests document the shipped behaviour. Update them alongside any requested change to player lookups.
2. **Never touch the game.** No injection or memory reading, no agent select/lock endpoints, no gameplay automation. Agent Mastery (`bloomline`) is read-only. The only thing that may look at the game's picture is Clips in the Rust app: off until switched on, only during a match, only the kill list in its own recording, and nothing leaves the PC.
3. **Load player data early.** Start rank, peak and profile lookups at Match Found as soon as the roster provides the player IDs. During agent select, show opponents’ ranks, peaks, most-played agents and profiles when Riot supplies the roster and data. Display rank and peak as they arrive and fill in history and analysis progressively. Reuse cached results and in-flight requests, respect the Riot rate limiter, and fill in missing players when their roster becomes available.
4. **Tokens live in memory only.** Never written to disk, logs (`shared/redact.ts`), the Vault, settings or crash output. Riot SSO cookies stay in the account's sign-in jar (desktop: its Electron partition; Android: the Keystore-encrypted account store) and leave it only for the consent-gated yoshik.xyz/val upload. Never in logs, backups or vault exports.
5. **Writes only on a button press.** Party, queue, loadout and contract activation change only when the user presses a button.
6. **Never sign an account out on its own** (`main/auth/reauthPolicy.ts`): only Riot's sign-in form, 3 times in a row and hours apart, makes an account "Sign in again". Network errors, 5xx, captchas, clock jumps and updates keep it and retry with backoff.
7. **Account-switch safety.** Work started for one account never commits after the account changed (`RiotSession.generation` / `isCurrent`, puuid checks in mastery/squad RPCs).
8. **Every Riot endpoint is also in the mock** (`mock/server.ts`, `mock/extra.ts`) so `npm run mock`, screenshots, integration tests and the Android dev build cover it.
9. **Unofficial endpoints are parsed defensively.** Missing fields fall back, never crash. Nothing undocumented is guessed: unverifiable actions are listed as "Not implemented" (accepting invites, transferring leadership, removing friends…).
10. **Skin art never shows Riot's grey X** (`shared/skinArt.ts`, `main/artGuard.ts`, `PLACEHOLDER_ART` by size + SHA-256).
11. **No analytics, telemetry or ads.** Nothing leaves the device except calls to Riot, valorant-api.com, the opt-in price/lineup/FX sources, GitHub releases, and the opt-in yoshik.xyz/val Worker.

## Conventions

- Pure logic goes in `shared/` with a vitest test; services wire it to I/O; UI in `renderer/src`. Keep that split.
- Targeted changes. Don't rewrite working modules, restyle (AMOLED black tokens in `config/tailwind.config.cjs`) or rename what the task doesn't need.
- Comments say *why*, in plain English. UI copy is plain, sentence case, says what happened and what to do next. Estimates are labelled as estimates (`≈`, "Estimated MMR").
- Releases: bump `version` in `package.json` + `package-lock.json`, add a `CHANGELOG.md` entry and README "What's new", then Actions → Release → Run workflow (see `docs/TECHNICAL.md#run-from-source`).
- Anything verified only against the mock goes under "Untested against the live game" in `docs/TECHNICAL.md`.

## Finish the change

- Review the diff for unrelated changes and verify through the normal app entry point.
- Record the exact checks you ran and whether each result came from the mock, an emulator, the Nord 4 or a live account.
- Commit on the session branch. Push to `main`, tag or release only when the owner asks.
