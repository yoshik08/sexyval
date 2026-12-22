# How SexyVal works

The technical side of SexyVal: what each screen needs, how it connects to Riot, every endpoint it calls, the models behind Estimated MMR, SV Score and the Squad report, Stretch and Boost, mock mode for development, and what has and hasn't been verified against a live account.

For what SexyVal is and how to use it, see the [README](../README.md). For what changed in each version, see the [changelog](../CHANGELOG.md).

## Contents

- [What needs what](#what-needs-what)
- [Connection (Part 1)](#connection-part-1)
- [Sign in with Riot (Part 2)](#sign-in-with-riot-part-2)
- [Features (Parts 3 and 4)](#features-parts-3-and-4)
- [Live loading (2.9)](#live-loading-29)
- [Media rules](#media-rules)
- [Estimated MMR (our own estimate)](#estimated-mmr-our-own-estimate)
- [Round-by-round analysis and ≈ Tracker Score (2.5)](#round-by-round-analysis-and--tracker-score-25)
- [Team-based MMR and Squad (1.4)](#team-based-mmr-and-squad-14)
- [SV Score (our own metric)](#sv-score-our-own-metric)
- [ATK/DEF (starting side)](#atkdef-starting-side)
- [Agent select overlay](#agent-select-overlay)
- [Ranks overlay (Windows 2.9.13)](#ranks-overlay-windows-2913)
- [Desktop saved views and cache (3.0)](#desktop-saved-views-and-cache-30)
- [Stretched resolution](#stretched-resolution)
- [Game boost](#game-boost)
- [Run from source](#run-from-source)
- [Android](#android)
- [Mock mode](#mock-mode)
- [Verified against a live account](#verified-against-a-live-account)
- [Untested against the live game](#untested-against-the-live-game)
- [Limits](#limits)

## What needs what

| Screen | Needs |
| --- | --- |
| Collection catalog, videos, agents/maps/weapons browsers, lineups | Nothing. Public valorant-api.com data, always loads. |
| Shop, wallet, owned items, loadout, missions/passes, profiles, history, leaderboard | Tokens + region + shard + client version: the Riot Client running, **or** a signed-in account. Valorant can be closed. |
| Friends, presence, friend requests | Riot Client running (local chat API). |
| Party & matchmaking | Valorant running (Riot's party service only knows online players). |
| Live (queue / agent select / in game) | Valorant running. This is the only tab that shows "Waiting for Valorant". |
| Agent Mastery | Tokens (as above). Reads Riot's undocumented mastery service (`pd/bloomline/v0`, read-only); MP-per-level, reward track and KC prices come from the VALORANT Wiki and are labelled as such. Without tokens it shows the last saved copy. |
| Skin prices | Nothing. A price list (Valorant wiki, 5 Nov 2026) ships with the app; prices seen in your store replace it. A HenrikDev key is optional. |

The header chip shows both states: **Client** (Riot Client local API reachable and signed in) and **Valorant** (game process in external-sessions).

## Connection (Part 1)

- **Tokens**: Riot Client local API (`lockfile` → Basic `riot:<password>` → `/entitlements/v1/token`). This works with Valorant closed. Self-signed TLS is accepted only for `127.0.0.1` (scoped undici Agent).
- **Region/shard, in order**: Valorant session launch args (`-ares-deployment`, `-config-endpoint`) → riot-geo region of the signed-in account → per-account disk cache → `ShooterGame.log` (glz URL line) → `GET /riotclient/region-locale`. Anything not from the game is **verified**: the account must have owned agents on that shard. If nothing verifies, SexyVal probes na/eu/ap/kr. latam/br use shard `na`. Only verified regions are cached, per PUUID, in `connection-cache.json`.
- **Why region-locale is last**: on a real AP account the Riot Client reported `region: "NA"` (it's the client UI region, not the Valorant shard). Requests then hit `pd.na`, which answers 200 with empty data, so everything looked "not owned". The shard check catches this.
- **Client version, in order**: Valorant session `version` (only if `release-*`) → disk cache → `ShooterGame.log` `CI server version:` → `valorant-api.com/v1/version` `riotClientVersion`.
- **Shop failures**: `POST /store/v3/storefront` first (what the game calls), `GET /store/v2/storefront` as fallback. Errors show the HTTP status and body snippet; raw responses (`storefrontV2`, `storefrontV3`) are in Settings → Debug. Last good items stay on screen.

## Sign in with Riot (Part 2)

Settings → Accounts → **Sign in with Riot** opens Riot's own login page in a window with a persistent partition (`persist:riot-<id>`). SexyVal never touches the password. It captures the `playvalorant.com/opt_in#access_token=…&id_token=…` redirect, then:
`POST entitlements.auth.riotgames.com/api/token/v1` → entitlement, `GET auth.riotgames.com/userinfo` → PUUID + Name#Tag, `PUT riot-geo.pas.si.riotgames.com/pas/v1/product/valorant` → `affinities.live` region.

- Silent re-auth every ~50 min and on 401: the authorize URL loads in a hidden window on the same partition. If Riot asks for a login, the account is marked expired and an alert offers "Sign in again" / "Remove account".
- Multi-account: add, switch, remove (removal clears the partition).
- Token priority: Riot Client if running, else the active signed-in account. Settings shows which is active.
- Tokens live only in main-process memory. Only account metadata (name, tag, region) is written to `accounts.json`; cookies live in the Electron partition.
- **Warning:** this is an unofficial login flow. Riot can show captchas or change it at any time.

## Features (Parts 3 and 4)

| Area | What's there | Endpoints |
| --- | --- | --- |
| Store | Daily, bundles, night market (discounts), wallet, owned badges, watchlist with toast + Windows notification when a watched skin shows up, every tile opens the skin sheet. Past bundles (kept forever, exact prices) and a per-account daily-shop calendar with search and stats, for every signed-in account | store v3/v2 storefront, wallet, owned items |
| Collection | Every skin with owned/not-owned state, counters overall / per weapon / per collection, filters (owned, weapon, tier, collection, search), sort (tier, name, newest*), virtualized grid, lazy images, hover preview video. Buddies, sprays (animated on hover), cards, titles. | valorant-api.com + `store/v1/entitlements/{puuid}/{type}` |
| Skin sheet | Large render (pointer parallax), tier, collection, price (your store, store offers or the bundled list) / approximate price (≈) / contract source, level list, variant swatches, owned markers per level/variant, custom video player (Space, arrows, M, F), "Play all", sound preference | valorant-api.com |
| Loadout | Card, title, sprays (wheel order), per-weapon skin/level/variant, buddies (uses owned InstanceIDs), incognito/hide level, local presets, floating apply bar with change count | `personalization/v3/players/{puuid}/playerloadout` GET/PUT |
| Missions | Daily checkpoints, weeklies, queued weeklies, future weeklies by date, battle pass, event pass, agent contracts (activate), account level | `contracts/v1/contracts`, `account-xp/v1/players`, valorant-api missions/contracts/seasons |
| Party | Queue select, start/stop queue, ready, open/closed, code generate/disable, join by code, invite Name#Tag, decline requests, kick, leave, member card/level/rank, pings per server, the party's RR penalty when Riot reports one | `parties/v1/...` |
| Profiles | Self or Name#Tag, "Open on tracker.gg", title, card, level, rank, peak, RR, RR graph, history with RR impact, filters (queue/agent/map/result/date), full scoreboard (K/D/A, ACS, ADR, HS%, first bloods, avg loadout), analysis (per-agent/map win rate, K/D and ACS trends), Lifetime tab (every act, paged), Estimated MMR chip | `mmr/v1/players`, `competitiveupdates` (paged), match history (paged)/details, name-service |
| MMR | Estimated MMR (our own estimate) for you or any player SexyVal can resolve: headline vs rank, RR split, lobby average, win rate, rank / lobby / estimate graph, forecast, every match with why its RR was what it was. For you: Solo view / Team view (team-adjusted estimate, how you queue by stack size, Squad report per premade) | `mmr/v1/players`, `competitiveupdates` (paged), match details (party data) |
| Hub | Friends + presence + requests (send/cancel), leaderboard by act, agents/maps/weapons browsers, local lineups library (images + links) | local `chat/v4/*`, `mmr/v1/leaderboards`, valorant-api.com |
| Live | Queue timer; agent select with starting-side ATK/DEF badge (hardcoded, see below) + "Loadout & skins" shortcut; current + peak rank, SV Score, last 5 and a tracker.gg button per visible player (allies in agent select, everyone in game), compact / expandable rows; full lifetime profile and Estimated MMR for every visible player in the match when a row is opened. Optional agent-select overlay (map + side). | pregame / core-game, `parties/v1`, `mmr/v1/players`, local WebSocket |
| App | Icon picker (4 colours, tray + window), session-expired alert, poll rate, history queue filter, launch at startup, notifications, video cache toggle with size + clear, platform selector, HenrikDev key, Stretch, Boost, Debug | — |

\* No release date exists in the catalog. "Newest" = first time SexyVal saw the skin, then catalog order.

**Not implemented (no documented endpoint, so nothing is guessed):** accepting party invites or join requests, transferring party leadership, choosing preferred servers, removing a friend, and accepting an incoming friend request. The UI says so and points to the game client.

**Name#Tag lookup:** Riot documents no direct lookup. SexyVal resolves players you've seen (name-service results, scoreboards) and leaderboard players.

## Live loading (2.9)

What happens from queue to match, and why ranks come first (`core/loop.ts`, `core/riot/api.ts`, `core/services/{mmr,history,profiles}.ts`).

- **Order.** `GameLoop.lookup()` runs every tick for the roster it has: rank (`mmr/v1/players`) for everyone, names (one batched `name-service` call) for every supplied player ID, then history (`match-history` list, then up to 5 match details each). Every service dedupes and caches, so running it each tick costs nothing and fills in players whose ids arrive late.
- **When.** In queue: your party's `Members` (the only roster known then). At Match Found / agent select: your team from `pregame/v1/matches`, plus `EnemyTeam.Players` and the opposing side in `Teams` when present. Agent select shows the visible enemy ranks above your own team, using the supplied tier until current MMR arrives. The alternate roster path is covered by mock tests and remains unverified in a live match. Competitive pregame sends `EnemyTeam: null` and only `EnemyTeamSize`/`EnemyTeamLockCount`, so ranked opponents appear when `core-game/v1/matches` answers. In game: both teams.
- **Priority.** The pd `RateLimiter` (4 at a time) now takes a priority: rank and names 3, history lists and competitive updates 2, match details 0 (FIFO within a priority). A roster queues about 50 pd calls, so without this a late player's rank waits behind every queued match detail; with it, it goes out as soon as a slot frees (`tests/liveSpeed.integration.test.ts`: at most the 4 details already running beat it, against 20 without priority).
- **Cached first.** Last known rank per player (`rank-cache.json`) and each player's last-5 match ids (`last5-index.json`, rows rebuilt from the match-details cache on disk) are kept, newest 1500 players. A player seen before shows those at once, marked as loading, while the fresh reads run. Only puuid-keyed game data is stored: no names or tokens.
- **Shared reads.** `RiotApi.mmr`, `history` and `competitiveUpdates` keep one request in flight per key and reuse the answer for 45 s, keyed by the signed-in account. A longer history page answers a shorter request (sliced). Live, Profiles, Lifetime, MMR and the scoreboard peaks therefore never fetch the same player's rank or list twice in a row. Your own entries are dropped when your match ends.
- **Mains.** Most-played agents in the matches loaded so far (the last five), on every row and in the open row.
- **Player names.** Live, the ranks overlay, Squad and encounters use the data Riot returns for each player ID, including players marked `PlayerIdentity.Incognito`. Missing names do not suppress rank, history or encounter data. The next roster polls retry only unresolved IDs after 2, 8 and then 30 seconds. HTTP 4xx responses keep the 30 second cooldown. Live and the overlay can show the latest matching game name from cached last-five details marked “Recent”, then the agent or player number if needed. These labels are excluded from copying and tracker links.

## Media rules

- No Riot assets are bundled. Images go through `svasset://` (only `*.valorant-api.com`, cached on disk). Videos go through `svvideo://`: Range requests stream from the URLs valorant-api.com provides, which point at `valorant.dyn.riotcdn.net`. Playback starts from the first chunks. With **Keep watched videos** on (the default for a new profile, off with Data saver, an explicit choice is kept on upgrade), a clip you hover on purpose or open is saved once in the background (`main/videoStore.ts`): hover and detail share that download, at most a few run at a time, and the file is renamed into place only when every byte arrived. Saved clips answer Range requests from disk. The best level with a video plays first (`previewVideos` in `shared/collection.ts`), then the next valid clip, then the still. 58% of skins (mostly Select and Deluxe) have no video in the game data; those show the still render.
- **Skin art** is the base level's icon, then the base variant's render, then the skin's own icon (`shared/skinArt.ts`). Riot's own skin icon is a grey X placeholder for Luxe Knife, Prime Guardian, Sovereign Guardian and Sovereign Marshal, and a different (red) render for Luxe Judge; for every Standard gun and the Melee even the base level icon is that X (60 places in valorant-api.com's data on 30 Nov 2026, never a `fullRender`). The X is always the same 14,515-byte PNG, recognised by size + SHA-256 (`PLACEHOLDER_ART`):
  - `svasset://` answers 404 for it and deletes a cached copy (`main/protocol.ts`, `main/artGuard.ts`);
  - `<Img alts>` then shows the skin's next picture (`catalogSkinArt`, `ShopItem.iconAlts`), so a refused or missing picture never leaves a broken tile;
  - the web store snapshot uploads the first picture that is a real image, disk cache first (`toVerifiedSnapshot`); `iconAlts` never leave the PC.
  - `node scripts/check-skin-art.mjs` (after `npm run build:main`) downloads every skin's pictures in this order and fails if a store skin's first picture is a placeholder or a skin has no real one: 1,396/1,396 store skins passed on 30 Nov 2026, and the 18 Standard skins fall back to their render. `SEXYVAL_LIVE=1 npm test` also checks the shipped fingerprint against the live file.
  - The yoshik.xyz/val Worker must apply the same rule when it refreshes a store itself: [docs/dev/WORKER_SKIN_ART.md](dev/WORKER_SKIN_ART.md).
- The still render sits under every video and the video fades in on its first frame; errors show a retry. Pointing anywhere at a skin card plays its best level at once, muted and looping (`components/HoverPreview.tsx`, `lib/hoverControl.ts`; a card crossed on the way to another waits 60 ms). While Valorant runs this needs SexyVal to be the window in front. Previews and drop their connection when the pointer leaves (pausing alone keeps downloading). One video plays at a time.

## Estimated MMR (our own estimate)

Riot doesn't expose MMR; everything here is SexyVal's estimate and the screen says so. Riot has said RR = base win/loss + round margin + a small performance effect + a convergence term that pulls your rank toward your MMR (MMR above rank: wins pay more than losses cost). `shared/mmr.ts` reads that back out of your current act's competitive matches (`competitiveupdates`, the last 25 since 1.4, paged 0–20 then 20–25) and their details:

1. **Exclusions** (still listed, greyed): placements, AFK penalties, draws / remakes, 5-stacks (match-details `partyId`), other acts.
2. **Cleaned RR:** least squares per side, `RR = base + a·roundDiff + b·(ACS − 200)/100`, evaluated at roundDiff 0 and ACS 200. Under 6 wins or 6 losses with details: raw averages minus `RankedRatingPerformanceBonus`.
3. **Split gap** = (avg win − avg loss) / `RR_PER_DIVISION` (5).
4. **Lobby average:** mean competitive tier of the other 9 players per match (unranked ignored), averaged.
5. **Blend:** `0.6 · lobby + 0.4 · (your tier + gap)`, clamped to Iron 1…Radiant; the headline rounds to a division.
6. **Confidence:** Low under 5 usable matches, in the first 3 days of an act, or over 40% excluded; High over 10 with a per-match spread ≤ 1.5 divisions; else Medium.
   The label ("2 divisions above your rank") is the difference between the rounded tier shown and your rank (`rankLabel`), never the split gap on its own; the split is explained separately in the RR split card. Until 2.9.13 the two could disagree (AND-026). Small samples are pulled toward your rank (fewer than 3 matches on either side of the split), single outliers are clamped, and a lobby needs 3 ranked players to count. Chips and the MMR tab open on the solo estimate; the team estimate shows only when you pick Team view.
7. **Forecast:** wins to the next division at your raw win RR, the cost of a loss, "Division skip possible" at a gap ≥ 2.

**Self-check:** `node scripts/mmr-backtest.mjs` (after `npm run build:main`) replays stored competitive updates (SexyVal keeps them in `%APPDATA%\SexyVal\mmr-updates\` from 1.3 on) and checks whether the estimate's sign (above / at / below, ±0.5 division) predicts the RR asymmetry of the next 5 usable matches (±2.5 RR), then grid-searches the weights and `RR_PER_DIVISION`. On 6 Nov 2026 there was no real data yet (1.3 had never run against a live account), so it ran on the mock careers only (`--synthetic`, 684 updates, 325 predictions): **71.1% with the shipped values** (W_LOBBY 0.6, W_SPLIT 0.4, RR_PER_DIVISION 5). The best grid point scored 74.2% (0.4 / 0.6 / 7), but tuning on data generated by SexyVal's own mock would be circular, so the defaults stay until the script has run on real updates.

**3.0 against 2.9.13:** `node scripts/mmr-backtest.mjs [--team] --synthetic --baseline <2.9.13 checkout>` runs both on the same matches in time order, with the last 30 % held out. Results are in [quality/windows-3.0.0.md](quality/windows-3.0.0.md). Synthetic careers are regression coverage and say nothing about accuracy for real players, so the tuned weights were left alone.

## Round-by-round analysis and ≈ Tracker Score (2.5)

`shared/rounds.ts` (pure, tested in `tests/rounds.test.ts`), `core/services/performance.ts`, RPCs `perf:match` and `perf:form`.

- **Data.** Match details now keep every round's kills (time, killer, victim, assists, damage type), damage per receiver, economy, plant and defuse (`TrimmedDetails.rounds`), plus `abilityCasts` and `behaviorFactors` per player (`extras`). Both of Riot's kill layouts are read (per round and the top-level `kills` list). Details cached before 2.5 are fetched once more when a screen needs rounds (`getDetails({ needRounds })`).
- **Round win model.** `logit P(attackers win) = c0 + a·(A−D) + b·ln((A+.5)/(D+.5)) + c·planted + e·ln(attacker loadout / defender loadout)`. Prior from a 145M-round study (first blood → 68.6%, full vs eco → 85.0%, eco vs full → 15.9%, attackers after first blood + plant → 73.9%). Refitted by ridge-penalised Newton (λ = 25 toward the prior, at least 60 live states) on every (state, outcome) in the analysed matches. Sides come from plants (half length 12, 4 or 3; overtime alternates).
- **Credit.** Each event's change in win chance is shared: a kill among everyone who damaged the victim that round by damage (the finisher at least half); a death to the victim, refunded by half when traded within 5 s; plant and defuse to whoever did them; the end-of-round remainder to the survivors on each side. A team's credits add up to the round's real swing (`outcome − start chance`, less trade refunds). Round impact = credit per round; Rating = 1 + 5 × impact (clamped 0-3).
- **Reasons.** Opening duels, untraded deaths against the player's own team's rate (most ranked deaths go untraded), clutches, multi-kills, exit frags (kills after the round was 97% decided), ability kills, eco hero, wasted full buys, damage delta, KAST, plants, defuses, ability casts per round vs the team, AFK / spawn rounds / team damage. Team story: first kills taken and converted, rounds won after losing the first duel, pistols, eco/force, full buy lost to eco/force, post-plants, retakes, rounds thrown from ≥80% and stolen from ≤20%.
- **≈ Tracker Score.** tracker.gg says its Tracker Score weighs Win %, KAST, ACS and Damage Delta per Round relative to all players; the weights are private. Ours: each input mapped to 0-250 (win: 60% match result + 40% round share; KAST around 70% ± 9; ACS around 205 ± 60; damage delta around 0 ± 32, logistic) and summed. Always shown with "≈".
- **MMR.** `applyPerformance` (shared/mmr.ts) moves Estimated MMR by round impact: +0.03 per round ≈ +0.5 division, capped at ±1.5, weighted by matches/15 and by 0.35 from Immortal 1 up (Riot: performance counts in RR from Iron to Ascendant, less above). The estimate before it is kept and shown.
- **Checked on a real account (2026-12-01, PC Riot Client, 19 competitive matches, 2,810 kills):** the refitted model put first-kill conversion at 69.1% (published 68.6%); a team's credits in a 13-2 win summed to +5.06 rounds (expected 5.5 before trade refunds); real `abilityCasts` and `behaviorFactors` were present in every match.

## Team-based MMR and Squad (1.4)

The 1.3 estimate treats you as a solo player. Matchmaking doesn't: it balances your whole team (your party plus the randoms who fill it) against an enemy team of about the same average MMR, so your lobby reflects your **party's** MMR, not yours. RR stays personal, but wins and losses are shared. The MMR tab now has **Solo view | Team view** for your own account (remembered in settings; auto = Team view when your window has stacked games). Solo view is the 1.3 screen on the same matches. Everything below is SexyVal's own estimate; Riot doesn't expose MMR, and the screen says so.

**Window.** The last 25 competitive matches (`competitiveupdates` paged as 0–20, then 20–25 only if the first page was full; one call never assumed to return more than 20), current act only, no placements / AFK / remakes; draws count as games but not wins or losses. The solo estimate (and the chips) now use the same 25. Party size per match comes from match-details `partyId` (same party as you, your team). No `partyId` means the stack is "unknown": never guessed, kept out of every party number. Match details cached by SexyVal before 1.3 had `partyId` trimmed away; the team view fetches those once more (`TrimmedDetails.partyData` marks copies that already went through it). Stack sizes are 1, 2, 3 and 5; a 4 is kept only if the data says so.

**Model (`shared/team.ts`, wired into `estimateMmr` when `MmrInput.team` is present; without it every 1.3 step runs unchanged):**

1. **Team facts per match** (`teamFactsFromDetails`): your premades, randoms and enemies with tier, ACS, K/D/A, ADR, HS%, first bloods; team and enemy average tier (ranked only); your ACS place on your team; every player's ACS z-score inside the match (sd floored at 25).
2. **Team-adjusted lobby signal.** Stacked games: `impliedMe = 5 · enemyAvg − Σ proxy(teammate)` (= `enemyAvg + 4 · (enemyAvg − teamOthersAvg)`), where a premade's proxy is their estimated MMR once looked up, else their rank, and a random's is their rank. Unranked players are dropped and the 5 is rescaled to the players actually ranked; a match needs 4 ranked enemies and 3 ranked teammates. Solo games (and games without party data) use the plain lobby average, which is what the formula collapses to in expectation when nobody is a premade, with about a quarter of the noise. Aggregated with a Huber mean (δ = `HUBER_DELTA` 1.5 divisions) and its standard error. `PARTY_TOP_WEIGHT` (default 0 = plain mean) lets the party enter the balance as `(1 − w)·mean + w·max`; it is a backtest knob, not a belief.
3. **Blend.** `est = (split/var_s + team/var_t) / (1/var_s + 1/var_t)` with `var_s = spread²/n + SPLIT_FLOOR²` (0.6) and `var_t = se² + TEAM_FLOOR²` (0.8). These inverse-variance weights are scaled in by the share of stacked games: a solo-only window keeps the tuned 1.3 weights (0.6 lobby / 0.4 split), so it reproduces the 1.3 estimate exactly (a test checks ≤ 0.3 divisions on noisy lobbies with an outlier). The headline shows the weights it used ("Split 61% · Team lobbies 39%").
4. **5-stacks rescaled instead of excluded.** `f5 = median |RR| in 5-stacks / median |RR| in solo, duo and trio games`, per side, when each side has 3+ matches in both groups. Under `FIVE_PENALTY_BELOW` (0.85) the 5-stacks join the RR split divided by `f5` ("5-stack · RR ×0.75 (penalty)"); at or above it they join as they are ("no penalty seen"); if it can't be measured they stay excluded as in 1.3. The factor applies to every 5-stack in the window (the model can't tell which ones Riot docked).
5. **Live party.** `PartyService` and the live loop read `MatchmakingData.SkillDisparityRRPenalty`, normalise it to a 0–1 fraction (above 1 is read as a percentage; the raw value goes to the log at debug level) and expose it as `PartyView.rrPenalty` / `QueueView.rrPenalty`. Party and the Live queue banner show "RR −25%"; the MMR forecast uses it for the next match only ("With your current party: RR ×0.75").
6. **How you queue** (`stackBreakdown`): per stack size, games, W-L-D, win rate, average win / loss RR, net RR, RR per game, round margin, your ACS place, team and enemy average tier. Empty groups say "Never this act".
7. **Squad** (`buildSquad`), for every premade in the window:
   - *Raw:* games, record, your net RR and RR per game with them; the same without them; `delta = with − without`.
   - *Shrunk:* `delta · n / (n + K_SHRINK)` (5), with an 80% interval: bootstrap over their games (1000 resamples, seeded) under 8 games, normal approximation from 8.
   - *Adjusted impact:* ridge regression ("adjusted plus-minus") of your RR on an intercept, one indicator per premade (penalised, `RIDGE_LAMBDA` 3), a 5-stack indicator and lobby difficulty (enemy average − your team's average, both unpenalised, controls dropped when they have no variance). Lobby difficulty counts premades at their estimated MMR once known: by rank alone it moves with any premade whose MMR differs from their rank (the matchmaker balances MMR) and soaks up exactly their effect; the mock showed this with the carry. A second fit with y = ±1 for wins / losses is reported too.
   - *Performance in shared games* (your match details only): their ACS, ADR, K/D, HS%, first bloods per game, mean z, z in your losses, bottom-frag rate in losses, top-frag rate in wins; the same numbers for you.
   - *MMR / rank gap* (their own data, looked up lazily): their rank, their estimated MMR (the 1.3 model on their own updates), above / at / below their rank (estimate vs rank), your estimate − theirs, their own RR in the shared matches (joined on MatchID), and "5-stack penalty risk" when a 5-stack with them would sit outside the rank window below or include an Immortal+.
   - *Drain score:* `0.45·norm(−β) + 0.25·norm(−shrunk Δ) + 0.20·norm(−z in losses) + 0.10·norm(gap)`, each clamped to ±1 after dividing by 8 RR, 8 RR, 1.0 and 2 divisions; ×100, positive = costs you. Every input is on the card.
   - *Headline:* "11 games together · cost you about −88 RR" = Σ over shared games of (your RR − what the ridge expects from stack size and lobby alone, with no premade effects). The spec's intercept-only expectation was changed on purpose: it charged the 5-stack RR penalty to whoever happened to be in the stack ("Helps you" next to "cost you −20 RR").
   - *Verdicts:* Biggest drain / Costs you RR / Neutral (|drain| < 10) / Helps you / Best partner / Not enough games. The two extremes need |drain| ≥ 25 and 5+ games. Ranked only with 3+ games together **and** 3+ without (someone in nearly every match has no baseline). Random teammates appear only as one aggregate row.

**Squad names.** A pending name lookup does not exclude a premade from individual estimates. Squad uses names from shared match details when the name service has no result.

**Service (`main/services/squad.ts`, IPC `mmr:team`, push event `mmr-team`).** The first answer (your window, stacks, squad raw + ridge + performance) never waits for premade lookups. Then, at most `MAX_SQUAD_LOOKUPS` (6) premades with 2+ shared games, most games first: `mmr/v1/players` + their 25 competitive updates (same paging), their estimate from details already on disk plus at most `MAX_PREMADE_DETAIL_FETCH` (10) new details (always their newest games without you, so a second open fetches none). Each lookup that lands pushes a fuller view; the squad list holds its order while lookups run and re-sorts once, with a FLIP (240 ms, reduced motion respected). Lookups are cached 5 min per player with in-flight dedupe and the last good result kept on error; a 4xx shows "RR data unavailable" and the card falls back to your RR. Only on screen open and Refresh, never on a timer, always through the pd limiter. Measured against the mock: **98 pd calls for a cold open** (worst case in the spec: 2 + 25 + 6 × (2 + 10) = 99, plus retried 429s), **19 for an app restart** (ranks and update pages only; every match from the disk cache), **0 within 5 minutes**. The count is logged at debug level.

**Community-reported party rules (not official).** Riot doesn't publish the formula. Players report: a 5-stack inside the normal party rank window with everyone Ascendant 3 or below gets no RR reduction; outside the window about 25% less; any Immortal about 25% less; any Radiant about 75–90% less. Duos and trios must stay inside the window (about 2 ranks / 6 tiers up to Gold, about 1 rank / 3 tiers from Platinum, no trios at Immortal+); 4-stacks can't queue Competitive. `RANK_WINDOWS` and `FIVE_STACK_RULES` in `shared/team.ts` encode this as named constants for the penalty-risk flag and the mock; the estimate itself measures the 5-stack factor from your matches.

**Backtest** (`node scripts/mmr-backtest.mjs --team [--synthetic]`, 7 Nov 2026), same hit-rate method and ±2.5 RR deadband as 1.3:

| Data | 1.3 blend | Team blend (`PARTY_TOP_WEIGHT` 0 / 0.25 / 0.5) | Ridge sign out of sample (λ 1 / 3 / 10) |
| --- | --- | --- | --- |
| Synthetic: the mock squad through the mock server, 15 histories, 683 updates (292 stacked) | 81.4% (354/435) | **82.1%** / 83.0% / 81.4% | 44.6% / **44.9%** / 43.9% (of 719) |
| Real: `%APPDATA%\SexyVal`, 3 histories, 60 updates, 8 with party data (4 stacked) | 42.3% (11/26) | 42.3% / 42.3% / 42.3% | no premade with 3+ games yet |

The synthetic set is SexyVal's own mock, so it can't justify new defaults (circular, as in 1.3): the shipped values stay until the script has run on real stacked games. The real set is too small to say anything: most of those matches were cached before party data was kept, and the stored updates stop at 20 per player. The ridge's out-of-sample direction is at chance on the synthetic set: per-premade effects over a 25-match window are noisy (single games swing ±20 RR), which is why the screen calls teammate impact "a rough signal, not a verdict". The plain 1.3 synthetic backtest (`--synthetic`, mock squad off) still scores 71.1%.

## SV Score (our own metric)

SV Score is SexyVal's own 0–1000 rating, computed in `shared/score.ts` from the last five matches SexyVal already loads for the last-5 pips. It is **not Tracker Score** (that formula is proprietary, and nothing here talks to tracker.gg except the button that opens its page in your browser).

| Part | Weight | 0 at | 1000 at |
| --- | --- | --- | --- |
| ACS (combat score per round) | 30% | 130 | 300 |
| K/D | 20% | 0.6 | 1.6 |
| ADR (damage per round) | 15% | 90 | 180 |
| HS% | 10% | 10% | 35% |
| First bloods per round | 10% | 0.04 | 0.20 |
| Win rate (decided matches) | 15% | 30% | 70% |

Each stat is mapped linearly onto 0–1 between its two reference points and clamped, then weighted. ACS, ADR and HS% are averaged per round across the matches. Only matches with round data count (deathmatch has none); with fewer than three, the score is "—". The tooltip and the expanded row show every part.

## ATK/DEF (starting side)

Riot's API has no attacker/defender field, so the rule is hardcoded in `shared/side.ts` (`getStartSide(teamId, queueID, modeId)`): **Red attacks first, Blue defends first.** Your team comes from the pregame match (`AllyTeam.TeamID`, or the `Teams` entry with your PUUID).

- Spike queues: competitive, unrated, premier, swiftplay, spikerush (decided by queue, not by "Bomb" in the mode name, which Swiftplay lacks). Deathmatch, Escalation and other modes, and blank/custom queues, show no side.
- Only competitive is verified (15 of 15 matches, Nov 2026). Other spike queues get the same answer with the tooltip "assumed from competitive, unverified".
- If Riot changes sides, this will be wrong silently; it has no self-check.

## Agent select overlay

A small black panel with the map (image + name) and "Attack first" (red) or "Defense first" (blue), at the top of the primary display or the one you pick. The current overlay shows "Match found" for a few seconds, then the map and starting side as they arrive during agent select. Custom and no-side modes show the map. The overlay closes when the phase changes. The window (400×62 medium, 330×50 small) is exactly as tall as the panel and wider than it. The panel sizes to its content and hugs the chosen edge. The rest is transparent and click-through. Measured widths on medium range from 305 px (Breeze, Attack first) to 331 px (Fracture, Defense first).

- It is a normal frameless, transparent, always-on-top window: no injection, no hooks, no memory reading, no screen capture. It can't take focus (shown inactive, `focusable: false`), lets every click through and has no taskbar entry.
- Works over Valorant in **Windowed** or **Windowed Fullscreen** (borderless). Windows cannot draw it over **exclusive Fullscreen**; that is an OS limit and SexyVal does not work around it.
- **Fullscreen check** (read-only, local file, nothing touches the game): Valorant keeps its display mode in `%LOCALAPPDATA%\VALORANT\Saved\Config\<puuid>-<region>\WindowsClient\GameUserSettings.ini` (on the install checked it is `WindowsClient`, not `Windows`; both are read) and a machine-wide `Config\WindowsClient\GameUserSettings.ini`. The newest of these wins. `FullscreenMode` (then `LastConfirmedFullscreenMode`) uses Unreal's values: 0 Fullscreen, 1 Windowed Fullscreen, 2 Windowed. If no file is found, nothing is said.
- Settings → General: on/off (default on), "Match found" (default on), position (top center/left/right), size (small/medium), display (when you have more than one). The tray menu has an on/off toggle too.
- Mock: `MOCK_PHASE=pregame` shows it; the screenshot run saves `21a-overlay-match-found.png`, `21b-agent-select-overlay.png` and `21c-agent-select-overlay-small.png`.

Side data saved by earlier versions (`calibration.json`) is deleted on first start.

## Ranks overlay (Windows 2.9.13)

A second click-through window (`main/rosterOverlay.ts`, logic in `shared/rosterOverlay.ts`) that covers the overlay's display and draws one panel at a time, from the same Live rows (rank, RR and peak from mmr/v1, party letters from presences, the same name or fallback label as Live):

- **Agent select:** "Your team" to the right of your team's cards.
- **Loading screen:** "Enemy team" under VS. Shown while your own presence says the party owner is still loading (`partyOwnerMatchCurrentTeam` is `""`, a field from community notes on the presence format, not confirmed in game), for 30 s when the presence doesn't say, never after 90 s or once a round has been played.
- **Hold Tab in a match:** both teams to the left of the scoreboard, level with its two team blocks. Valorant re-sorts its scoreboard by combat score and Riot's API gives no live scores, so the panel lists names and never claims to line up row for row.

A stopped Tab watcher cannot update a later match. Releasing Tab before the window loads cancels its pending render. A temporary connection error hides the panel without restarting its deadline.

Positions are measured on a 1920×1080 canvas from the owner's screenshots and scaled to fit the display, centred (`fitCanvas`). Other aspect ratios assume Valorant letterboxes its menus the same way.

**Tab.** `stretch.exe keywatch 9 VALORANT-Win64-Shipping <pid> 25` reads `GetAsyncKeyState(VK_TAB)` every 25 ms, only while a window of Valorant's process is in front, and prints 1/0 when that changes. It is not a keyboard hook: nothing is installed in an input chain, no key is consumed or sent, and the game still gets Tab. The game's process ids come from the process snapshot (names only); no handle to the game is opened. SexyVal starts it only while a match (not Deathmatch) is on and the setting is on, and stops it when the match ends. Vanguard's view of a process reading key state is not documented by Riot.

- Settings → Overlays: "Ranks in agent select and on the loading screen" and "Hold Tab for ranks", both on by default.
- Mock: the screenshot run saves `21e-agent-select-ranks.png`, `22f-loading-screen-ranks.png` and `22g-hold-tab-ranks.png` (Tab is simulated; the helper never runs in mock mode).

## Desktop saved views and cache (3.0)

The rules are the Android ones, moved to shared code: which answers may be saved, for how long and how a new answer merges into an old one (`shared/savedViews.ts`), the bounded memory cache with one read in flight per key (`core/services/viewCache.ts`), and the RPC layer around them (`core/savedApp.ts`). `mobile/app.ts` and `main/main.ts` both use it. What differs per platform is the disk behind it: IndexedDB on Android, `main/services/diskCache.ts` on Windows.

- **Order:** memory, then an asynchronous disk read, then Riot. Fresh answers (1 minute for your own profile, 15 for anyone else's; see [quality/android-cache.md](quality/android-cache.md)) make no request. Older ones show at once with their saved time and refresh behind the page.
- **Keys** hold account, region where it matters, method, arguments and model version, hashed into file names Windows accepts. Late reads and writes are dropped after an account switch or a clear.
- **Writes** are coalesced, skipped when nothing changed, and go to a temporary file that is renamed. A write that fails (full disk, locked file) is logged and the answer still shows. A file that can't be read is removed.
- **Budget** (`shared/cacheStorage.ts`): half for clips, a quarter each for images and saved views, least recently used first. 512 MB on a new profile. On upgrade the video limit is kept and the total becomes twice that, so 2 GB of clips stays 2 GB.
- **Never in it:** tokens, cookies, headers, raw responses, live rosters, party state, presence. Accounts, settings, watchlist, store history, match archive, presets, Vault and your own lineups are stored elsewhere and no cache clear touches them.
- **Career's rows** come from match history (order, paging) and competitive updates (ranked rows before their details): merged in `shared/last5.ts` `mergeSources`, applied to the screen by `shared/career.ts` and `renderer/src/lib/useCareer.ts` on both apps. Answers after the deadline arrive as `profile-late`, older pages as `profile-page`.
- **Career** (`core/services/profiles.ts` `onPart`): rank, list, RR and name are asked for together and shown as each arrives; the newest five matches go ahead of the other ten. One 14 s deadline covers all of it. A match Riot doesn't answer for is counted (`missing`) and asked for again. Match lines are kept per player in `views/Matches/rows` (`core/services/matchRows.ts`), so a list needs neither the 50-100 KB match files nor Riot. Opening another player drops the matches the last one still waits for.
- **Request slots** (`shared/rateLimit.ts`): four at once, two at most for work nobody is waiting for. A 429 halves them for a while, and a call left hanging for 3 s gives its slot back.
- **If the rank call fails** the rank comes from the last ranked game of the act, else it stays unknown and the saved one is kept. It is never reported as Unranked.

`scripts/desktop-check.mjs` drives the real app through these cases against the mock; `scripts/desktop-perf.mjs` measures two builds side by side.

## Stretched resolution

Settings → Stretch: on/off, 1440×1080 / 1280×960 / 1280×1024 / 1080×1080 / custom, monitor, "Native while alt-tabbed". One status line ("Stretched to 1440×1080 @ 144 Hz" / "Native") and errors only when something failed.

- **Valorant's ini** (only while the game is closed; queued until it closes otherwise): every `GameUserSettings.ini` under `%LOCALAPPDATA%\VALORANT\Saved\Config` (per account `WindowsClient` or `Windows`, plus the machine-wide one) gets `ResolutionSizeX/Y`, `LastUserConfirmedResolutionSizeX/Y`, `DesiredScreenWidth/Height`, `LastUserConfirmedDesiredScreenWidth/Height`, `bShouldLetterbox=False`, `bLastConfirmedShouldLetterbox=False`, `FullscreenMode=1`, `LastConfirmedFullscreenMode=1`, `PreferredFullscreenMode=1` (Windowed Fullscreen, so the overlay keeps working). All of these keys were checked on a real install (Nov 2026). The original is backed up once (`GameUserSettings.sexyval-backup.ini`), then the file is made read-only. Off: read-only removed, backup restored.
- **Display:** when `VALORANT-Win64-Shipping.exe` appears (process list polled every 2 s, not the Riot API, no handle to the game), `helper/stretch.exe` switches the chosen monitor with `ChangeDisplaySettingsExW` + `dmDisplayFixedOutput = DMDFO_STRETCH`, at that size's highest refresh rate. The change is not saved to the registry, so a reboot always comes back native. When Valorant exits, the native mode saved at start comes back.
- **Crash safety:** a detached watchdog (`stretch.exe watchdog <pid>`) restores native if SexyVal dies while stretched; every start restores native if the desktop is still stretched with no game running; quitting SexyVal restores native before it exits.
- **Helper:** `helper/stretch.cs`, built with the .NET Framework C# compiler that ships with Windows (`npm run build:helper`), unsigned, shipped in `extraResources`. `--dry-run` everywhere (CI, mock mode).
- **Not done (needs real hardware):** the vendor fallbacks. If the driver ignores `DMDFO_STRETCH` (read back after the switch), SexyVal says "The graphics driver kept black bars: set its scaling to Full-screen" instead of calling NvAPI / AMD ADLX, and a resolution the monitor doesn't list is reported, not created as a custom resolution. Writing NvAPI/ADLX struct code that changes display configuration without a machine to test it on was not worth the risk.

## Game boost

Settings → Boost: one master switch, then a switch and a status dot per tweak (green = active, amber = waiting for Valorant, red = failed). Nothing opens, reads or changes the Valorant process; no injection; nothing touches Vanguard. Every change is written to a journal (`boost-journal.json`) with the original value **before** it is made, and reverted from it (`shared/boost.ts`).

| Tweak | When | How |
| --- | --- | --- |
| SexyVal gets out of the way | while Valorant runs | videos paused, hover previews off, no video caching, background catalog / price work deferred, renderer throttled, Below Normal priority, minimise goes to tray |
| High performance power plan | while Valorant runs | Ultimate Performance (created with `powercfg -duplicatescheme e9a42b02-…` if missing), else High performance; your plan back after |
| Pause Windows Search indexing (opt-in) | while Valorant runs | `sc stop WSearch` if it was running, started again after |
| Pause update delivery optimization (opt-in) | while Valorant runs | `sc stop DoSvc` the same way |
| High CPU priority | while on | `HKLM\…\Image File Execution Options\VALORANT-Win64-Shipping.exe\PerfOptions\CpuPriorityClass = 3` (Windows applies it at launch) |
| High-performance GPU | while on | `HKCU\Software\Microsoft\DirectX\UserGpuPreferences`, `GpuPreference=2;` for the Valorant exe (path from the Riot Client's product settings) |
| Windows Game Mode | while on | `HKCU\Software\Microsoft\GameBar` `AutoGameModeEnabled=1`, `AllowAutoGameMode=1` |
| Game Bar recording off | while on | `GameConfigStore\GameDVR_Enabled=0`, `GameDVR\AppCaptureEnabled=0` |
| Optimizations for windowed games | while on | `DirectXUserGlobalSettings` gets `SwapEffectUpgradeEnable=1;` (other flags in that value are kept) |
| Hardware-accelerated GPU scheduling | while on | `GraphicsDrivers\HwSchMode=2`; shows its current state and "takes effect after restart" |

**Admin with one prompt:** tweaks that need admin (CPU priority, HAGS, the two services) go through one Windows Scheduled Task registered with Highest privileges the first time one is needed (`SexyVal\Helper`, created from an XML definition through one UAC prompt). After that SexyVal writes the commands to a file and runs the task: no prompts. The helper only accepts an allow-list from that file: `reg query/add/delete` on exactly the IFEO PerfOptions key and the GraphicsDrivers key (values `CpuPriorityClass` / `HwSchMode`, DWORD only), `sc query/stop/start` for `WSearch` / `DoSvc`, and deleting its own task. Everything else is refused (tested). SexyVal itself never runs elevated.

**Crash / uninstall:** on start, session tweaks left in the journal with no game running are reverted. The NSIS uninstaller (`build/installer.nsh`, not on updates) runs `SexyVal.exe --sexyval-uninstall`: native display, Valorant's original ini, every Boost tweak reverted, the task removed.

**Competitive FPS preset** (game closed, backup first): sets every `[ScalabilityGroups]` `sg.*` quality to 0 (view distance, anti-aliasing, shadows, global illumination, reflections, post-process, textures, effects, foliage, shading). Those keys were verified on a real install; bloom, vignette, distortion and anisotropic filtering are not in the local ini files there, so they are not written. Resolution, stretch and NVIDIA Reflex live in other keys and aren't touched. "Restore my settings" puts back only the `[ScalabilityGroups]` values from the backup.

Not done, on purpose: timer-resolution hacks, "network throttling" registry tweaks, RAM cleaners, killing processes, editing game files, overclocking. No FPS numbers are shown: they can't be measured from outside the game.

## Run from source

Requires Node 20+ (tested with Node 26 for tooling; Electron 45 brings its own Node).

```bash
npm install
npm start            # build + launch against the real Riot Client
npm run mock         # build + launch against the built-in mock Riot server
npm run check        # lint + typecheck + tests
npm run screenshots  # mock mode, captures every screen to ./screenshots, then quits
npm run dist         # icons + build + electron-builder --win (NSIS + portable) into ./release
npm run mock:update  # fake update feed for manually testing the auto-updater against a packaged build
npm run build:helper # helper/stretch.exe (Stretch / Boost) with Windows' own C# compiler; part of build and dist
```

**Releasing:** bump `version` in `package.json` and `package-lock.json`, add the changelog entry and commit on main. Then either:
- **GitHub → Actions → Release → Run workflow** (on main; works from the GitHub app on a phone). It stops if that version is already tagged on another commit or published, runs `npm run check`, builds, tags the commit it built, uploads, and publishes the release only once `SexyVal-Setup-<v>.exe`, its `.blockmap`, `SexyVal-Portable-<v>.exe` and `latest.yml` are all there (untick **publish** to keep a draft). Installed copies update from the published release.
- or push a tag (`git tag v<version>` + `git push origin v<version>`): CI builds and uploads a **draft** release, which you then publish.

Troubleshooting first install:
- **npm 11 skips install scripts** (`npm warn install-scripts … electron`). Run `node node_modules/electron/install.js` once.
- **Electron download hangs extracting on very new Node**: unzip `%LOCALAPPDATA%\electron\Cache\*\electron-v*-win32-x64.zip` into `node_modules/electron/dist` and write `electron.exe` into `node_modules/electron/path.txt`.
- **App starts as plain Node** (`Cannot read properties of undefined (reading 'setPath')`): your shell has `ELECTRON_RUN_AS_NODE=1` (VS Code terminals set it). The npm scripts use `scripts/run-electron.mjs`, which strips it.

## Android

The Android app is a Capacitor project: `mobile/` is the web entry and bridge, `android/` the Gradle project with the Kotlin plugins, and it runs the same `core/` services and RPCs as desktop (`core/app.ts`). The plan, the spikes and what was verified where are in [android-port.md](android-port.md) (B0, B13).

```bash
npm run android:debug   # web build + cap sync + debug APK: android/app/build/outputs/apk/debug/app-debug.apk ("SexyVal debug")
npm run mobile:dev      # the phone UI with demo data in a desktop browser
npm run android:release # release APK: android/app/build/outputs/apk/release/ (signed when a key is set up, below)
```

Needs Node 24+ (Capacitor 9's CLI), JDK 21 and the Android SDK (compileSdk 37). The debug build is a separate app (`xyz.yoshik.sexyval.debug`) with its own data, so it installs next to the release app.

### Android release

- **Version:** `versionName` in `android/version.properties`, separate from the desktop version. `versionCode` is derived from it (major×10000 + minor×100 + patch), so it always rises. Bump it in every release that changes Android behaviour (anything in `mobile/`, `android/`, `core/`, `shared/` or `renderer/`). If it isn't bumped, the release carries the previous release's APK again (with a warning in the run), so installed apps are never offered a rebuild under an old version number.
- **Signing key (once):** Android only installs an update signed with the same key as the installed app, so this key must never change or be lost. Keep the `.jks` file and its password somewhere safe outside GitHub.
  ```bash
  keytool -genkeypair -v -keystore sexyval-release.jks -alias sexyval -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=SexyVal"
  ```
  Then add three repository secrets (GitHub → Settings → Secrets and variables → Actions): `ANDROID_KEYSTORE_B64` (the file as base64: `base64 -w0 sexyval-release.jks` on Linux, `base64 -i sexyval-release.jks` on macOS, `[Convert]::ToBase64String([IO.File]::ReadAllBytes("sexyval-release.jks"))` in PowerShell), `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS` (`sexyval`); add `ANDROID_KEY_PASSWORD` only if the key's password differs from the store's (keytool's default PKCS12 keystores use one password for both). For a signed build on a PC, `android/keystore.properties` (gitignored) takes the same values as `storeFile`, `storePassword`, `keyAlias`, `keyPassword`.
- **Pinned key:** `android/release-signer.sha256` holds the SHA-256 of the release certificate (`e64930be…c70a`, made 2026-12-14). The Release workflow refuses any APK signed with another key, however it was signed.
- **Signing outside CI** (while the key isn't in repository secrets; this is how 1.0.0 was released): every push to `main` puts that commit's unsigned release APK on the `android-unsigned` branch (`SexyVal-Android-unsigned.apk`, `source-commit`). Sign it with the release key (`apksigner sign --ks sexyval-release.jks --ks-key-alias sexyval --min-sdk-version 26 --out SexyVal-Android.apk SexyVal-Android-unsigned.apk`), then push a branch `android-signed` holding `SexyVal-Android.apk` and the same `source-commit`. With no key in secrets, the Release workflow takes that APK only if it was built from the very commit being released, then checks it like a CI-signed one. Adding the three secrets switches it back to signing in CI; nothing else changes.
- **Release → Run workflow** builds the Android app next to the Windows one (untick **Build and attach the Android app** to release desktop alone). The `android` job builds and signs the minified release APK (or takes the one signed outside CI), and refuses an APK that isn't `xyz.yoshik.sexyval` at the version in `version.properties`, is debuggable or debug-signed, isn't 4-byte aligned, isn't signed with the pinned key, or is signed with a different key than the last release (`signerSha256` in its `latest-android.json`). It then smoke-tests that exact file on an Android 14 emulator. The `publish` job attaches `SexyVal-Android.apk` and `latest-android.json` and publishes only once every desktop and Android file is on the release.
- **Android only** (Run workflow with **Android only** ticked, first used for Android 3.0.0): no Windows build. The `carry` job tags the commit `android-v<versionName>` and creates a release holding the latest release's Windows files unchanged (`latest.yml`, installer, blockmap, portable) with this version's CHANGELOG section as notes; the `android` job builds, signs and checks the APK as above; `publish` makes it the latest release. Phones read `releases/latest/download/latest-android.json` and update; installed Windows copies read the same `latest.yml` as before and see no update (electron-updater takes the latest release's tag as is and reads the version from `latest.yml`). The next desktop release (Run workflow without **Android only**) is tagged `v<package.json version>` as before.
- **CI** (`.github/workflows/android.yml`, every push that touches the app): lint, typecheck, tests (minus the two Windows-only desktop tests), both APKs (the release one signed with a throwaway key), the Kotlin tests, then on an Android 14 emulator: a smoke test of each APK (the sign-in screen renders, **Sign in with Riot** opens Riot's page in the native screen, Back closes it, no crash; nothing is typed into Riot's page) and a real in-app update of the debug app from a local feed, which also checks Android's notification permission as the app reads it and that the "update ready" notification is posted. Its artifacts hold the debug APK, the R8 mapping and the screenshots.

### In-app updates

`mobile/live/updater.ts` and `shared/androidUpdate.ts` decide, `SvUpdatePlugin.kt` (rules in `UpdateRules.kt`) does the native part. 20 s after start, every 6 hours while the app is open and when it comes back to the foreground with a check due, the app reads `https://github.com/yoshik08/sexyval/releases/latest/download/latest-android.json`: version, versionCode, minSdk, the APK's URL (this repository's releases only), size and SHA-256. A newer versionCode downloads in the background when **Download updates automatically** is on (Settings › General › Updates), else on **Update now**. Every hop of every download stays on github.com or GitHub's release-asset hosts over HTTPS (redirects are followed one at a time and checked). The APK lands in the app's cache and is checked before Android sees it: exact size, SHA-256, package name, the announced versionCode, newer than the installed one, and the installed app's signing certificate. **Update now** hands it to `PackageInstaller`; Android shows its confirmation (on Android 12+ it may skip it once SexyVal itself installed the current version), and asks once to let SexyVal install apps. Nothing installs on its own. Downloads of installed versions are deleted at the next start. A debug build never updates from GitHub (the release APK is a different app); `localStorage['sv:dev:updateFeed']` plus `node scripts/android-update-feed.mjs <apk> <version> [port]` let it update from a feed on the PC instead, like desktop's `SEXYVAL_UPDATE_FEED_URL`.

### Store widget

`StoreWidget.kt` (the widget), `StoreWorker.kt` (its background refresh), `WidgetData.kt`/`WidgetRules.kt` (files and pure rules), fed by `mobile/live/widget.ts` through `SvWidgetPlugin.kt`. The look follows the separate Store widget (docs/android-design.md C8): a black card, today's four on their tier's glow with names in Archivo (bundled TTF, SIL OFL, `assets/widget/`), a refresh circle; 4×2 by default, 2×2 and 4×1 show pictures only. It is drawn into one bitmap; pictures go through `SvMedia`'s cache and its grey-X rule. Tap opens the Store.

- **What the app hands it** (each only when it changed): today's four of the active account (`store.json`); a skin index (level id → name, tier colour, pictures as `AssetService.skinIndex()` orders them; `skins.json`); and the refresh's settings (`config.json`): account id, PUUID, label, pd base, authorize and entitlement URLs, the browser headers for authorize, and the client headers (version, platform, user agent) without any token. Removing the last account clears them.
- **The refresh** (WorkManager, network required): one run about 90 s after the store's reset, and every 3 hours as a safety net, only while a widget is on the home screen or a watchlist alert can fire. It skips when the saved store is still current, and a forced refresh (the button) waits a minute after the last fetch. Each fetch is the app's: cookie-only re-auth with the account's saved cookies (`SsoStore`, Riot's new cookies saved back, under the same per-account lock as the app's re-auth), entitlement, storefront v3 POST then v2 GET. Offers are named from the skin index ("New skin" when it doesn't know one yet). A watchlist hit posts the app's "Wishlist skin in your store" notification once per rotation. Tokens live only in the run's memory. Riot's login page makes the widget say "Sign in again in SexyVal" and changes nothing else; other failures retry twice and keep the last store, marked "Yesterday's store" once it's out of date.
- Debug builds point the refresh at the mock server like the rest of the app and write the drawings for each size to `cache/widget-*.png`; CI checks the whole flow on an emulator (`scripts/android-widget-e2e.mjs`).

### Notifications

`SvNotifyPlugin.kt` and `Notify.kt`, used by `AppShell.notify` (desktop: Windows notifications). Channels, each switchable in Android's settings: **Store & watchlist** (a watched skin in your store or another account's, a new bundle; opens the Store, Night Market or Bundles), **Friends** (a watched friend comes online or finishes a match; opens Hub › Friends) and **Updates** (opens Settings › General). Every notification also shows as a toast in the app, as on desktop. Android 13+ asks for permission: once after sign-in, with a card that says what they're for, or from Settings › General › Notifications, which also links to Android's settings when they're off there. The app sends them while its process runs (open, or still alive in the background); with the app closed, the Store widget's refresh sends the watchlist one.

## Mock mode

`MOCK=1` starts a fake Riot server (`mock/server.ts` + `mock/extra.ts`) inside the app, writes a fake lockfile, and points glz/pd/shared/auth at it. Shapes follow valorant-api-types. It covers: local entitlements, external-sessions, region-locale, chat friends/presences/requests, sign-in (authorize redirect, entitlement, userinfo, geo), pregame/core-game, history/details (with a 429), name-service, storefront (v3, bundles, night market), wallet, owned items (docs `EntitlementsByTypes` shape), contracts, account XP, loadout v3 GET/PUT (`ActiveExpressions`), MMR, competitive updates, leaderboard, content, the party endpoints (with a real `MATCHMAKING` state and `QueueEntryTime` in the queue phase), the local WebSocket (same handshake and `OnJsonApiEvent` frames as the Riot Client, sent on every phase change and party action), and HenrikDev store offers at `/henrik` (401 for a bad key; with the key `HDEV-mock-0000-key` it answers 404 RiotImplementationRemoved like production, or a v1/v2 offers payload with `MOCK_HENRIK=offers`). It also writes a fake `GameUserSettings.ini` in exclusive Fullscreen so the overlay warning can be seen. Retired routes (`store/v1/offers`, personalization v2) answer 404 as they do in production.

1.3 mock additions: every player has a deterministic career (`mock/career.ts`) that drives history, `competitiveupdates` (paged with `startIndex`/`endIndex`) and match details together, so RR sign, score, lobby ranks and party size agree; you have 52 matches and each persona 48, across two acts. One persona is flagged `trackerPrivate` in mock data only (the app never reads that flag or any tracker; a test asserts only `pd` endpoints were called). A second featured bundle rotates every 90 s (30 s with `MOCK_FAST`) and includes a card and a buddy; the daily store resets at 00:00 UTC like Riot's. The app seeds 60 days of shop history for two accounts (with gaps and a night market) into the mock profile. Stretch runs the real helper with `--dry-run` (it reads your monitors but never changes them) and Boost runs against a pretend Windows (`mock/fakeWindows.ts`). The mock server logs every request path (`mock.requests`) for tests. `MOCK_DAILY=<levelId,…>` sets the daily store, e.g. to the skins whose Riot icon is a placeholder (Luxe Knife `e57317ac-4a93-50a9-30e9-93a098513fa9`). `MOCK_NEWBUNDLE=1` makes the featured bundle look like a release-day bundle (Prime 3.0, 2026-12-01): skins valorant-api.com doesn't know yet and a melee given away with it, for the "New skin" / "Free" path.

1.4 mock additions: a fixed squad (`SQUAD` in `mock/data.ts`: Rahul#drain, Arjun#carry, Kabir#mid, Dev#rare, Zoya#five). Your newest 25 competitive matches follow a fixed plan (8 solo, 7 duo, 4 trio, 6 five-stack; Dev in 2 games only; drain and carry together in four 5-stacks), with the drain about 2 divisions under you and below his rank, ACS z about −0.7, fewer wins; the carry above you, z about +0.8, more wins. Each member's own career contains those matches (same MatchID, result, score and map) with their own RR from their own persona, and their other games keep them near their rank offset from you. Match details put them in your party slots (shared `partyId`) at their own rank and ACS, and fill both teams around the party's MMR, so the lobby reflects the party. A 5-stack outside the community rank window (decided from the ranks it actually had) gives everyone RR × 0.75. With the squad on, your live party is your squad, and squad-mode matches get their own ids so a profile cached by an older mock run can't leak in. `MOCK_STRESS=radiant` now also makes every lobby in match details Radiant.

`mock/fixtures/collection.json` (from `scripts/make-mock-fixtures.mjs`) holds only real UUIDs, dates and prices: owned items, shop skins with and without videos, loadout, missions and contracts.

| Env var | Effect |
| --- | --- |
| `MOCK=1` | Use the mock server. Separate data dir `%APPDATA%\SexyVal-mock`. |
| `MOCK_PHASE=pregame` | Pin a phase at startup: `idle`, `queue`, `pregame`, `ingame`, `offline` (Riot Client closed), `noval` (Riot Client open, Valorant closed). The automatic scenario runs idle → queue → pregame → ingame. |
| `MOCK_FAST=1` | Short scenario (6 s / 4 s / 12 s / 10 s). |
| `MOCK_HENRIK=offers` | Mock HenrikDev serves an offers payload instead of production's 404. |
| `MOCK_MMR=<persona>` | Your own MMR persona: `above` (default: +23/−11, lobbies ~2 divisions up), `at` (+18/−18), `below` (+12/−23, low lobbies), `excluded` (mostly AFK / 5-stack / placements). The at / below / excluded personas and a tracker-private player always sit in the mock match, so Live can open each. |
| `SEXYVAL_DRY_RUN=1` | Not mock: Stretch and Boost only report what they would do (helper `--dry-run`, pretend Windows). Mock mode always does this. |
| `MOCK_SQUAD=<mode>` | Who you queue with: `on` (default, the squad above), `off` (1.3: random parties, no squad), `solo` (no premades this act), `penalty` (on, plus a 5-stack party with `SkillDisparityRRPenalty: 0.25`), `many` (12 regulars), `five` (only 5-stacks). |
| `MOCK_ENEMY_ROSTER=1` | Agent select includes the enemy roster (`EnemyTeam.Players`), with ids arriving one by one and one hidden-name enemy. Competitive on the real servers sends `EnemyTeam: null`. |
| `MOCK_STRESS=<case>` | Worst-case data for UI checks: `long-names` (16-character, non-Latin, emoji Riot IDs), `radiant` (everyone Radiant, peak Radiant), `unrated` (no rank anywhere), `nommr` (MMR answers 503), `hidden` (everyone but you marked incognito). |
| `SEXYVAL_SHOT_ONLY=04,08` | Only run those screenshot steps. |
| `SEXYVAL_USER_DATA=<dir>` | Use a separate profile (own single-instance lock), e.g. to test next to an installed copy. |
| `SEXYVAL_LIVE_SHOTS=<dir>` | Not mock: capture Store, Collection, Loadout and Live against the real Riot Client, then quit. Opens without taking focus. |
| `SEXYVAL_EVAL=<js>` | In either capture mode, log what this page expression returns after every step. |

## Verified against a live account

- Riot Client tokens with Valorant closed; version from ShooterGame.log; region via ShooterGame.log plus the shard check.
- Owned items per type: HTTP 200, flat `{ ItemTypeID, Entitlements: [...] }` (not the docs' `EntitlementsByTypes`; both are parsed). Skins, variants, buddies, sprays, cards, titles and agents all return data.
- **1.4 (from the data SexyVal 1.3 cached on a real AP account, 6–7 Nov 2026):** match-details `players[].partyId` is there: every match fetched since 1.3 has it (32 matches, 16 competitive; party sizes 1, 2 and 3 seen); copies cached before 1.3 don't, because older versions trimmed it. `competitiveupdates` for other players works with your token (two teammates' lists were stored by real calls). `RankedRatingPerformanceBonus` is present, mostly 0, and was +4 on a loss.

## Untested against the live game

Built from the docs and verified only against the mock:
- **Career from two sources (3.0.1):** ranked rows from competitive updates before match history, answers after the deadline, the new request order and Android's progressive Career ran against the mock only: the Windows app, the phone build in headless Chromium (429s, a hung history, an expired token, 500s) and the debug APK on an emulator (two accounts switched while loading).
- **Windows 3.0.0:** saved views, the disk cache, clip saving, Career's progressive loading and retries, the account switch and the new layout ran in the real Electron app on Linux against the mock and a local stand-in for Riot's CDN. Nothing in this version has run on Windows or with a live account yet ([quality/windows-3.0.0.md](quality/windows-3.0.0.md)). Night Market events are told apart by their offers and by days without one, which was tested on made-up history only.
- **Ranks overlay (Windows 2.9.13):** panel placement was checked by drawing the panels over the owner's 1920×1080 screenshots of agent select, the loading screen and the Tab scoreboard, and in mock mode under xvfb. The follow-up review checked all three panels with long names in headless Chromium at 1920×1080 and tested window and helper events with mocks. The desktop screenshot run could not start Electron in the review environment. Not run over a live Valorant window. Unconfirmed: the loading-screen presence field, other aspect ratios and scaling, `stretch.exe keywatch` on Windows (compiled with Mono's `mcs` only), and how the key read behaves alongside Vanguard.
- **Android production audit (branch `audit/android-production`, 2026-12-18):** account switching with two accounts (the owner's phone has one) ran only against the mock's two bound accounts on the emulator: the NONSELF_OPERATION guard for queued self-only reads (`core/riot/api.ts`), the widget following a switch (`WidgetFeed`, `WidgetRules.dropStoreOnConfigure`), the retry when the network returns (`Host.onOnline`) and the store error copy and refresh floor. The rest of the audit's fixes (Back over popovers and in-screen views, popover placement, MMR chip refresh, notification card, Diagnostics log) were checked on the Nord 4 with the owner's account (docs/quality/).
- **2.9.8 / Android 2.3.2:** the store's recovery after expired tokens (one shared refresh in `RiotApi`, the account generation kept across a same-account refresh, `ShopService` retry after a dropped answer) was checked against the mock and in unit tests with two test accounts, not on a real account after a night in the background (docs/android-port.md B13, 2026-12-18).
- **Android 2.2:** Live watch (`LiveWatchService`, glz party/pregame/core-game from the phone) and the native Match found notice have only run in JUnit and the CI build; the Web Worker backend, swipe, long-press, sheets, share cards and the rail were checked in headless Chromium against the mock and in the CI emulator smoke tests, not on a phone (docs/android-port.md B13, 2026-12-17).
- **Android 2.1:** the Match found / agent select notices (`shared/liveNotify.ts`), the three-strikes sign-in rule on Android (`mobile/live/accounts.ts`, `ReauthRules.kt`), predictive Back progress and haptics are covered by vitest and JUnit and built in Android CI; none has run on a phone or against a live account yet (docs/android-port.md B13, 2026-12-17).
- **2.9 Live loading:** checked live in one real Skirmish match on Windows and Android (ranks, history, mains, hidden-name players). Seen only in the mock: the queue warm-up, the queue → agent select → match transition with cold caches, and an agent-select enemy roster (`MOCK_ENEMY_ROSTER=1`). Competitive pregame sends `EnemyTeam: null`, so no real pregame payload with enemy players has been seen.
- **Replays from .vrf files (unreleased):** `shared/vrf.ts` reads a local replay file's header and Riot's replay events: round starts, deaths, ults and spike events. It never reads the network data. Valorant scrambles the player data in it (anti-cheat), and SexyVal does not try to unscramble it. Per round, the k-th death in the file is matched to the k-th kill in match details. The offset is the buy phase, about 29.9 s, or 45 s on pistol rounds. That match gives the round clock and each player's in-file id, so every ult gets a time and a player. The pure parser and alignment were run against the owner's 13 real files (patches 13.10 and 13.11). On the 10 that had cached match details, all 197 rounds lined up and all 253 ults got a player. The service path, which reads the file and caches `<id>.vrf.json`, and the viewer were verified only in mock mode, with a synthetic file. A real file has not been opened through the app with live tokens.
- **2.7:** the sidebar account switcher and "Check now" were run against the owner's real Riot Client with one account. Showing a second saved account while the client runs another (pinned) is covered by tests against the mock only. `stretch.exe procwatch` was checked on Windows 11 with the Riot Client running and Valorant closed, but never while Valorant was starting.
- **1.2:** the party `MATCHMAKING` state and `QueueEntryTime` during a real queue; the Riot Client WebSocket (handshake, subscription, event URIs) on a real client; how fast `MapID` fills in on a real pregame match.
- **1.2:** the fullscreen value mapping. A real install read `FullscreenMode=1` while in Windowed Fullscreen; 0 = Fullscreen and 2 = Windowed come from Unreal and were not confirmed by switching modes in game.
- **1.2:** the overlay over a real borderless Valorant after alt-tab (the z-order re-claim).
- **1.2:** the bundled price list's accuracy beyond spot checks (it mirrors the wiki's Store tables).
- **1.2:** HenrikDev store offers with a real key. Without a key both versions answer 401; HenrikDev's spec says the endpoint now always returns 404, so the offers coverage (how many store skins get a price) could not be measured. Both shapes are parsed from HenrikDev's docs and Riot's legacy offers body.
- **1.2:** `mmr/v1/players` for other players (current rank, peak and the act it was reached in), and tier numbering for acts before Episode 5.
- **1.3:** the whole silent auto-update path against a real NSIS install: a published GitHub release, the differential blockmap download, and `quitAndInstall(true, true)` actually relaunching a packaged build. `scripts/mock-update-server.mjs` exercises check → download → `update-downloaded` → safe-moment wait → resume.json against a locally faked feed, but someone has to watch a real installed copy do the relaunch at least once before this is trusted. `isSafeToInstall` itself (`shared/update.ts`) is fully unit-tested.
- **1.3:** Estimated MMR against real competitive updates (the backtest has only run on mock data plus 60 real updates).
- **1.4:** `competitiveupdates` / `match-history` page size: assumed to be at most 20 per request (the mock enforces it); never tested whether one call with `endIndex=25` would return 25. SexyVal pages anyway.
- **1.4:** `MatchmakingData.SkillDisparityRRPenalty`: its scale (0–1 fraction or a percentage) and when Riot sets it. No real value has been captured yet (the mock sends 0 or 0.25); the Party screen logs the raw value at debug level whenever it changes, and the full party JSON is in Settings → Debug.
- **1.4:** the team-adjusted estimate and the Squad report on real stacked games: the real backtest had 8 matches with party data (4 stacked), and no premade with 3+ games, so the ridge and the drain score have only run on mock data. The community party rules (rank windows, 5-stack RR factors) are unofficial.
- **1.4:** a premade's `competitiveupdates` answering 4xx (handled as "RR data unavailable", not seen live).
- **1.3:** the paginated lifetime fetch against a real account with a long competitive history: rate-limit behaviour over 100+ matches, and whether Riot throttles `competitiveupdates` paging. It pages sequentially through the pd limiter (4 at a time) and caps at 50 pages per list.
- **1.3:** store sync for a second signed-in account on a real store (`storefrontFor`, tokens per account); bundle rotation times from `DurationRemainingInSeconds` on the live store; the per-game-version wiki scrape inside the app.
- **1.3 Stretch:** `DMDFO_STRETCH` on real drivers (on the dev laptop the panel is driven by an NVIDIA RTX 3050; only `list` and `--dry-run` were run, never a real switch, since the game may be running), Valorant accepting a read-only `GameUserSettings.ini`, the watchdog restoring after a real crash, the uninstaller hook. NvAPI / AMD ADLX fallbacks and custom resolutions are not implemented (see Stretch).
- **1.3 Boost:** every tweak against real Windows (all were tested only against the pretend Windows), the scheduled task registration (XML, one UAC prompt) and whether a standard user can trigger it with `schtasks /Run`, Ultimate Performance duplication on Home editions, `sc stop` on `DoSvc`, and SexyVal's own CPU use while quiet (the < 1% target is not measured).
- Everything in Part 2 (the real Riot login page, captchas, cookie lifetime, silent re-auth, riot-geo).
- `auth.riotgames.com/userinfo` `affinity` (live value `{"pp":"as"}`, undocumented, not used).
- Bundle `DiscountPercent` scale (fraction vs percent), bundle names (valorant-api `/bundles/{DataAssetID}`).
- Loadout edits that change buddies (InstanceIDs). Reading and writing the loadout itself is verified (1.1).
- All party actions, custom game configs.
- Contracts/missions field mapping, account XP, MMR/peak, competitive updates, leaderboard.
- Friends/presence decoding, friend request send/cancel.
- Console platform values for `X-Riot-ClientPlatform` (only PC is documented).
- The external-sessions `version` format, and real 429 behaviour.
- The starting side for queues other than competitive.
- **1.7:** a real Riot Client account switch while SexyVal runs (simulated with the mock's subject switch only); a real network outage on a saved sign-in; the store proxy against Riot's real pd servers (SOCKS5 + TLS was verified against a public HTTPS host, not against Riot); the NSIS uninstall prompt; Vault restore/import on the installed app; whether `warp-cli settings` prints the proxy port in proxy mode (the Network tab falls back to 40000).
- **Android (debug builds, `mobile/` + `android/`):** every Riot call. Sign in with Riot (`RiotNativePlugin.kt`, `RiotSignInActivity.kt`, `mobile/live/accounts.ts`), the Keystore-encrypted SSO cookie store (`SsoStore.kt`), the cookie-only re-auth on every app start and the live Store (`mobile/live/bridge.ts`) were built against the mock server (`npm run mock:server`, reached as `10.0.2.2` from the emulator or through `adb reverse` from the Nord 4). Live on 2026-12-01, on the Nord 4 only: a real sign-in, the cookie re-auth across an app update and three cold starts (Riot rotating the cookies), the live Store and a skin sheet. Not yet live: the 48-hour re-auth run, account switching, reboot, and Riot's "sign in again" answer (spike S2). The canned demo Store (`mobile/mock/`, `sv:dev:demo`) makes no Riot calls. Verified on an Android 16 emulator (WebView 133, padded under the status bar) and the owner's Nord 4 (Android 16, WebView 157, edge to edge). The plan and the spike log are in `docs/android-port.md` (B0, B13).
- **Android 1.1 Store widget (2026-12-14):** the widget and its background refresh were run only on CI's Android 14 emulator against the mock server (`scripts/android-widget-e2e.mjs`): store, skin index and settings from the app, the refresh with the app's process killed (cookie re-auth, entitlement, storefront v3, the watchlist notification), and the widget drawn at its three sizes. Not yet seen: a widget placed on a launcher, the run at the reset time, Riot's real answers to a background refresh, and any phone.
- **Android 1.0 updater and notifications (2026-12-14):** the in-app update was run end to end only on CI's Android 14 emulator, debug app from a local feed (`scripts/android-update-e2e.mjs`: check, background download, every check, `PackageInstaller`, Android's dialog, new version installed, download cleaned up). The GitHub path (the real `latest-android.json`, GitHub's redirects, a release-signed APK) runs for the first time with the first release that carries it, and was only covered by unit tests (`UpdateRulesTest.kt`, `tests/androidUpdate.test.ts`). On the same emulator, Android's notification permission as the app reads it (`prompt`, then `granted`) and a real notification posted on the `updates` channel were checked. The permission card, Allow and a tap opening its screen were checked only in the browser build (`?mock=`) with the web stand-in; Android's permission dialog and tapping a real notification have not been exercised on Android yet, nor anything on the Nord 4. The minified release APK passed the emulator smoke test with a throwaway key, not the release key.

## Limits

- Endpoints are unofficial; shapes are handled defensively (missing fields fall back, never crash), but Riot can change things.
- The starting side is hardcoded (Red attacks first). If Riot changes sides, it is wrong silently; there is no self-check.
- The overlay can't appear over exclusive Fullscreen.
- Prices: the bundled list is a snapshot of the Valorant wiki (5 Nov 2026) and can be wrong where the wiki is; newer skins show an approximation (≈) until they appear in your store. Run `node scripts/scrape-prices.mjs` to refresh the list.
- SV Score is a fixed-range blend of five recent matches: a small sample, comparable only with other SV Scores.
- Estimated MMR is an estimate from RR changes and lobby ranks; Riot doesn't show real MMR.
- The Squad report works from your last 25 competitive matches: one premade's effect rests on a handful of games that each swing about ±20 RR, so it is a rough signal, not a verdict. The party rank windows and 5-stack RR factors it mentions are community-reported, not Riot's.
- Lifetime profiles work for players in your live match (by PUUID) or players SexyVal can resolve from stored match details, friends or the leaderboard. Profiles display Riot IDs when available, including for players marked incognito.
- A bundle or daily shop is captured only if SexyVal runs with valid tokens at least once while it's in the store; start-with-Windows + the tray keep that near 100%. Days SexyVal never saw stay empty on the calendar.
- Valorant may sync its settings from the cloud and override the ini (stretch keys are read-only against that; the FPS preset isn't).
- Windows only. Unsigned builds.
