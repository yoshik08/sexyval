<p align="center">
  <a href="https://github.com/yoshik08/sexyval/releases/latest"><img src="docs/readme/hero.svg" width="100%" alt="SexyVal: your Valorant store with the game closed, the Night Market with every discount, and every skin with its levels and variants"></a>
</p>

<p align="center">
  <a href="https://github.com/yoshik08/sexyval/releases/latest"><img alt="Latest version" src="https://img.shields.io/github/v/release/yoshik08/sexyval?filter=v*&label=version&style=for-the-badge&color=f5f5f7&labelColor=1c1c1e"></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-f5f5f7?style=for-the-badge&labelColor=1c1c1e">
  <img alt="Free" src="https://img.shields.io/badge/price-free-f5f5f7?style=for-the-badge&labelColor=1c1c1e">
  <img alt="Updates itself" src="https://img.shields.io/badge/updates-automatic-f5f5f7?style=for-the-badge&labelColor=1c1c1e">
</p>

<p align="center">
  <a href="https://github.com/yoshik08/sexyval/releases/latest"><b>Download for Windows</b></a>
  &nbsp;·&nbsp;
  <a href="#get-started">Get started</a>
  &nbsp;·&nbsp;
  <a href="#sexyval-on-android">Android app</a>
  &nbsp;·&nbsp;
  <a href="#your-store-on-your-phone">Phone widget</a>
  &nbsp;·&nbsp;
  <a href="#faq">FAQ</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

**SexyVal is a free Valorant companion app for Windows and Android.** Your daily store, Night Market and bundles with skin videos. Every skin you own, your loadout, missions, ranks and match history. While you play, a live view of the match with your starting side and every visible player's rank. And your store on your phone, as an app, a web page or a home-screen widget, before the game is even open.

You don't need to open Valorant to see your store. SexyVal works with the Riot Client running, or on its own after you sign in with Riot.

<table>
  <tr><td><b>Platform</b></td><td>Windows 10 and 11 (64-bit), the SexyVal Android app (Android 8+), plus a phone web page, an Android widget (Android 8+) and an iPhone widget</td></tr>
  <tr><td><b>Price</b></td><td>Free. No ads, no account to create, no in-app purchases</td></tr>
  <tr><td><b>Needs</b></td><td>A Valorant account. Sign in with Riot inside the app, or keep the Riot Client running</td></tr>
  <tr><td><b>Touches the game?</b></td><td>No injection, no memory reading, no gameplay automation. The optional scoreboard overlay reads the Tab key state through Windows. The optional Clips feature records only Valorant's window and sound during a match and looks at the kill list in its own recording; clips stay on your PC.</td></tr>
  <tr><td><b>Updates</b></td><td>Installs new versions by itself, at a quiet moment and never during a match</td></tr>
  <tr><td><b>Latest</b></td><td><a href="https://github.com/yoshik08/sexyval/releases/latest">Windows 4.1.0 and Android 3.0.1</a> · <a href="#whats-new-in-410">What's new</a></td></tr>
</table>

## What's new in 4.1.0

### Clips
- **Your best plays save themselves:** 3Ks, 4Ks, aces and clutches, and whatever else you tick. Each clip is one round and one life. After the match each clip is checked against Riot's match details and named.
- **F8 saves the last 30 seconds.** You can pick another key and another length.
- Your graphics card's video chip does the recording. Only the last seconds are kept in memory, and the disk is used only around your kills.
- Watch, rename, trim without losing quality, and copy a clip straight into Discord.
- Only Valorant's window and sound are recorded, only during a match, and nothing leaves your PC. To find your kills the app looks at the kill list in its own recording.
- It is off until you turn it on, under Clips.

### Lighter in the background
- **Less memory while you play:** the overlays stay loaded only while they draw, and what the app doesn't need while you are in another program goes back to Windows.
- Holding Tab again shows the ranks at once, without drawing them again.

Installed copies update themselves. The source of the Windows app is in [awesome-valorant](https://github.com/yoshik08/awesome-valorant); this repository keeps the Android app and the Electron app up to 3.0.1.

<details>
<summary><b>Windows 4.0.0</b></summary>

**The Windows app has been rebuilt from zero in Rust.** Same app, same screens, your data comes along. The old one was a web browser dressed up as an app; this one is a real Windows program.

| Measured on one laptop, 5 runs each | SexyVal 3.0.1 | **SexyVal 4.0.0** |
| --- | --- | --- |
| Memory, store open | 360 MB | **94 MB** |
| Memory, skin video playing | 534 MB | **204 MB** |
| Memory, in the tray | 487 MB | **40 MB**, 85 MB after a video |
| Until the store is on screen | 1.30 s | **0.45 s** |
| Slowest frame while scrolling every skin | 26 ms | **12 ms** |
| Download | 108 MB | **13 MB** |

- **The enemy team's overlay says far more:** ranks, the last five results, K/D, who queued together, whom you met before and the average rank. One button takes every overlay off the screen.
- **Estimated MMR** no longer lags behind when you climb or fall, shows a likely range, and says what climbing takes.
- **All 2,700 lineups at once,** for every agent and map, with a search.
- **Every skin's picture** is ready before you scroll to it, and the keyboard reaches everything.
- Riot accounts you added in Settings sign in once more. Stretch and Boost start switched off, with your PC put back to normal first.

</details>

<details>
<summary><b>Android 3.0.1</b></summary>

- **Career fills in as it loads.** Ranked matches show with map, time, rank and RR first, then agent, score and K/D on the same row. The result is never guessed from the RR.
- **Queues.** Career opens on Competitive unless you pick another queue in Settings → General → History queue (pick "All queues" once more if you had it). The chips above the list ask Riot for that queue.
- **Pull to refresh really refreshes.** Friends, Party, Missions, Mastery, Collection and MMR ask Riot again instead of showing the saved copy.
- **Offline cache.** Clearing Players or Matches also clears what the app held in memory, and it says so when files in use had to stay.
- **Fixes.** A rank Riot hasn't sent reads "Rank unavailable", not "Unranked". Slow answers still reach the profile on screen.

</details>

Everything in 4.1.0 and all earlier versions are in the [changelog](CHANGELOG.md).

## Live match: starting side, ranks and an overlay

<p align="center">
  <img src="docs/readme/live.svg" width="100%" alt="Agent select in SexyVal with five team mates, their ranks and last five games, and the overlay that says Pearl, Attack first. Then both teams in game with one player opened">
</p>

SexyVal follows you from the queue (with a timer) through agent select into the match. It shows whether your team **starts on attack or defense**, and for every player Riot sends: **current and peak rank** with RR, SV Score (SexyVal's own 0–1000 rating from their last five matches), their last five results and their recent mains. Ranks load first, from Match Found on, and players you've seen before show their last known rank straight away. Open a row for lifetime stats and an estimated MMR. Opponent cards show the full Riot ID and peak when supplied.

The optional overlay puts the **map and your starting side** at the top of the screen during agent select. It needs Valorant in Windowed Fullscreen or Windowed, and it lets every click through.

## Store, Night Market and bundles.

<p align="center">
  <img src="docs/readme/watch.svg" width="100%" alt="Store history: a calendar fills up with every daily store, then a Windows notification says that a wishlist skin is in the store">
</p>

Your daily four with prices and the time left until the reset. Featured bundles show what's in them and the discount, and the Night Market shows each skin's discount and the total you save. Your wallet (VP, Radianite, Kingdom Credits) sits at the top. SexyVal keeps every store it sees, so **Store → History** is a calendar of your past daily stores (search a skin to see how often and when it showed up), and **Past bundles** lists every bundle with exact prices. Put a skin on your **watchlist** and Windows tells you the day it shows up in your store, on any of your accounts.

<p align="center">
  <img src="docs/screenshots/night-market.webp" alt="Night Market with discounts and the total saved" width="49%">
  <img src="docs/screenshots/bundles.webp" alt="Featured bundle with every item and its discount" width="49%">
</p>

## Every skin, with videos, levels and variants

Every weapon skin in the game, marked owned or not, with filters by weapon, edition and collection, plus counters for how much you own. Open any skin for its large render, its price, every **level** with its in-game video (VFX, animation, finisher, kill banner), **Play all**, and every **variant** to preview. Buddies, sprays, player cards and titles have their own tabs.

<p align="center">
  <img src="docs/screenshots/skin-sheet.webp" alt="SexyVal's skin page: the Reaver Vandal's in-game video playing, with its price, levels and variants" width="100%">
</p>
<p align="center">
  <img src="docs/screenshots/collection.webp" alt="Collection of every weapon skin with owned markers and filters" width="49%">
  <img src="docs/screenshots/collection-variant.webp" alt="Skin page previewing a variant with the level video playing" width="49%">
</p>

**Loadout.** Pick the skin, level and variant for every gun, plus buddies, your player card, title and spray wheel, then apply it all at once, without opening the game's collection screen. Save loadouts as presets and switch between them.

<p align="center">
  <img src="docs/screenshots/loadout.webp" alt="Loadout editor with the weapon panel open" width="100%">
</p>

## Ranks, MMR and match history

Look up yourself or anyone you've played with: rank, peak rank, an RR graph, match history with full scoreboards (K/D/A, ACS, ADR, HS%, first bloods), per-agent and per-map win rates, and lifetime stats across every act. Ranked matches appear first with map, rank and RR, then agent, score and K/D fill in. It opens on Competitive; choose another queue in Settings → General → History queue.

**Estimated MMR** is SexyVal's own estimate from your RR gains and losses and your lobbies' ranks. Riot doesn't publish MMR, and the screen says so. **Team view** corrects the estimate for who you queued with and shows how you do solo, in a duo, trio or 5-stack.

<p align="center">
  <img src="docs/screenshots/profiles.webp" alt="Profile with rank and every ranked match" width="49%">
  <img src="docs/screenshots/mmr-team.webp" alt="Estimated MMR with the team view: RR per game solo, duo, trio and 5-stack" width="49%">
</p>

## Missions, Agent Mastery, party and friends

Daily checkpoints, weeklies, the battle pass and event passes, agent contracts, and Agent Mastery for every agent. Run your party without the game client: queue, ready up, invite by Riot ID, party codes and pings per server. Hub shows your friends and what they're doing, the leaderboard, agent, map and weapon browsers, and a lineups library.

<p align="center">
  <img src="docs/screenshots/mastery.webp" alt="Agent Mastery for every agent" width="49%">
  <img src="docs/screenshots/missions.webp" alt="Missions and passes" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/party.webp" alt="Party and matchmaking controls" width="49%">
  <img src="docs/screenshots/hub-friends.webp" alt="Friends list with what each friend is doing" width="49%">
</p>

**Also in the box**

- **Several Riot accounts.** Sign in as many as you like and switch in seconds. Each account's store is checked every day, so watchlist alerts work for all of them.
- **Stretched resolution** (beta). Plays at 1440×1080 or 1280×960 stretched while Valorant runs and switches back when it closes, with crash safety.
- **Boost.** Optional Windows tweaks while Valorant runs (power plan, Game Mode, high-performance GPU and more). Every change is logged first and reverted when you turn it off.
- **Vault.** A backup of your settings, watchlist, store history and match history that survives a reinstall.
- **Light on your PC.** A lightweight mode turns off animations and background work while Valorant runs.

<sub>Screenshots use SexyVal's built-in demo data, so the names and stats are made up. The skins, videos and prices are real.</sub>

## SexyVal on Android

<p align="center">
  <img src="docs/readme/phones.svg" width="100%" alt="SexyVal for Android: home, the daily store, the Night Market and career, one after another">
</p>

A phone app, not a port: Home (your day at a glance), a store that fits one screenshot and shares as a picture, store history that keeps every day, Career, plus collection, loadout, missions, mastery, MMR, friends, party, lineups and replays. Live follows the game on your PC: queue up and agent select and the match appear on your phone. Install `SexyVal-Android.apk` from the [latest release](https://github.com/yoshik08/sexyval/releases/latest) (Android 8 or newer; allow installs from your browser when Android asks), open it and sign in with Riot.

- **Offline:** everything you've opened is kept on your phone, so the app opens and works without a connection and refreshes when you're back online. Settings → General → Offline cache shows and clears it.
- **Skin videos:** hold any skin for a muted preview of its best level, or open it for every level with sound. Videos you've watched are kept, so they start instantly next time.
- **Career:** ranked matches show first with map, rank and RR, then agent, score and K/D fill in. Your match list keeps growing on your phone, past what Riot's own history returns.
- **Store widget:** add **Store** from your home screen's widgets: today's four skins, refreshed by itself after the daily reset even with the app closed.
- **Updates:** the app downloads new versions by itself and installs them when you tap **Update now** in Settings › General › Updates. Android asks you to confirm, and asks once to let SexyVal install apps.
- **Notifications:** watchlist skins in your store, new bundles, friends you watch, and updates. Android 13 and newer ask for permission once after you sign in.

## Your store on your phone

Check today's store from your phone, even when your PC is off. SexyVal links your account to **[yoshik.xyz/val](https://yoshik.xyz/val)**, which shows your daily four, Night Market, bundles and wallet, with skin videos, levels and variants like the desktop app. It refreshes by itself at the daily reset (00:00 UTC), as long as you open SexyVal on your PC about once a month.

- **Any phone:** open yoshik.xyz/val in the browser.
- **Android:** the SexyVal app has the Store widget built in (today's four on your home screen, updated right after the reset). Without the app, the separate `store.apk` widget from the [widget release](https://github.com/yoshik08/sexyval/releases/tag/store-v1.3.0) does the same through yoshik.xyz/val.
- **iPhone:** a free [Scriptable](https://apps.apple.com/app/scriptable/id1405459188) widget. Tap **iPhone?** at the bottom of yoshik.xyz/val for the steps.

<p align="center">
  <img src="docs/screenshots/phone-store.webp" alt="yoshik.xyz/val on a phone showing the daily store" width="30%">
  <img src="docs/screenshots/phone-skin.webp" alt="yoshik.xyz/val skin page with the video playing and levels" width="30%">
  <img src="docs/screenshots/phone-night-market.webp" alt="yoshik.xyz/val Night Market" width="30%">
</p>
<p align="center">
  <img src="docs/screenshots/android-widget.webp" alt="SexyVal Store widget on an Android home screen with today's four skins and a refresh button" width="60%">
</p>

The web store is **off until you turn it on**. When it's on, SexyVal sends the server your Riot sign-in cookies (never your password), stored encrypted and used only to fetch your own store. Turning it off, or **Disconnect**, deletes them and your saved store from the server. The page and widgets can only read your store; they can't buy anything or change your account.

## Get started

1. **Download** `SexyVal-Setup-<version>.exe` from the [latest release](https://github.com/yoshik08/sexyval/releases/latest) and run it. The installer is per-user and lets you pick the folder. The build isn't code-signed, so Windows SmartScreen may warn: click **More info**, then **Run anyway**. A portable `.exe` that runs without installing is there too.
2. **Connect your account.** Either keep the Riot Client open and signed in (SexyVal picks it up by itself, and Valorant can stay closed), or go to **Settings → Accounts → Sign in with Riot**. That opens Riot's own sign-in page; SexyVal never sees your password. Signed-in accounts work without the Riot Client.
3. **Look around.** Store, Collection, Loadout, Missions, Profiles and the rest load straight away. **Live** comes alive once Valorant is running.
4. **Optional: the overlay.** Settings → Overlays. Set Valorant's display mode to Windowed Fullscreen so Windows can draw it.
5. **Optional: your phone.** Settings → Network → Web store: turn it on, read what it shares, then **Add device** and pick any 4-digit PIN. On your phone, open yoshik.xyz/val and enter your Riot ID and that PIN. For the Android widget, install `store.apk`, tap **Connect with Chrome**, sign in the same way, then add the **Store** widget to your home screen.

SexyVal starts with Windows and waits in the tray. It updates itself in the background and installs the update at a quiet moment: never during a match, never while you're watching a video or editing a loadout.

### What needs what

| To see | You need |
| --- | --- |
| Skin catalog, videos, agents, maps, weapons, lineups | Nothing but an internet connection (public game data) |
| Store, wallet, collection, loadout, missions, profiles, history, leaderboard | A signed-in account **or** the Riot Client running. Valorant can be closed |
| Friends and their status | The Riot Client running (desktop), or a signed-in account (Android) |
| Party and matchmaking | Valorant running |
| Live (queue, agent select, in game) and the overlay | Valorant running |

## FAQ

<details>
<summary><b>Is there an app to check my Valorant store without opening the game?</b></summary>

Yes. SexyVal shows your daily store, Night Market, bundles and wallet on Windows with Valorant closed, either through the Riot Client or after you sign in with Riot inside the app. With the web store turned on you can also check it on your phone at yoshik.xyz/val or with the Android or iPhone widget.

</details>

<details>
<summary><b>How do I check my Night Market on my phone? Is there a Valorant store widget?</b></summary>

Turn on Settings → Network → Web store in SexyVal and add your phone with a PIN. yoshik.xyz/val then shows your daily store and Night Market on any phone. The Android widget (`store.apk`) and the iPhone widget (through the free Scriptable app) show today's four skins on your home screen and refresh after the daily reset.

</details>

<details>
<summary><b>Can I watch skin videos and see every level and variant before I buy?</b></summary>

Yes. Every skin opens a page with its render, price, each upgrade level with its in-game video, and every variant. It works for skins in your store, in bundles, in the Night Market and across the whole catalog, on the desktop and on yoshik.xyz/val.

</details>

<details>
<summary><b>Can I see the ranks of the players in my match?</b></summary>

Yes: current rank, peak rank and RR, SV Score, last five matches and recent mains for every player Riot sends. That's your team during agent select, plus opponents if Riot includes them there, and both teams once the match loads. Names returned by Riot are shown even when the incognito flag is set. If opponent IDs are missing, lookups start when the roster arrives.

</details>

<details>
<summary><b>Does it tell me whether I start on attack or defense?</b></summary>

Yes, in agent select, in the app and in the optional overlay along with the map. Red attacks first, Blue defends first. That rule is checked on competitive matches and applied to the other Spike modes.

</details>

<details>
<summary><b>Can SexyVal show my MMR?</b></summary>

Riot doesn't publish MMR. SexyVal shows an **estimate** worked out from your RR gains and losses and your lobbies' ranks, labelled as an estimate, with a confidence level. Team view corrects it for who you queued with.

</details>

<details>
<summary><b>Is SexyVal safe? Can it get me banned?</b></summary>

SexyVal doesn't touch the game: no injection, no memory reading, no gameplay automation, no instalock (agent select and lock aren't implemented at all), and nothing touches Vanguard. It records only when you switch Clips on, only Valorant's window and sound, and only during a match; to find your kills it looks at the kill list in its own recording, and clips stay on your PC. It talks to the same Riot web services the Riot Client and the game use, with your own sign-in, and only changes your party, queue or loadout when you press a button. Those services are unofficial and undocumented, and SexyVal isn't endorsed by Riot, so use it at your own risk.

</details>

<details>
<summary><b>Does SexyVal see my Riot password?</b></summary>

No. You either use the Riot Client you're already signed in to, or Riot's own sign-in page inside SexyVal. SexyVal saves your account name, tag and region; Riot's sign-in cookies stay in the app's own browser profile on your PC, the way a browser keeps you signed in.

</details>

<details>
<summary><b>Is it free? Who makes it?</b></summary>

Free, with no ads and no in-app purchases. SexyVal is an independent fan project; the source is on this page.

</details>

<details>
<summary><b>Does it work on Mac, Linux or console?</b></summary>

The desktop app is Windows only, like Valorant on PC. SexyVal for Android runs on Android 8 or newer, and the phone page works in any phone browser.

</details>

<details>
<summary><b>Will it slow down my game?</b></summary>

SexyVal is light: in the last measurement it used about 0.3% CPU with the window open. While Valorant runs it switches to a lightweight mode: no animations, background work postponed, lower process priority.

</details>

## Privacy and safety

- Everything SexyVal keeps (settings, store history, match cache, watchlist) stays on your PC, in `%APPDATA%\SexyVal`, with backups in `%LOCALAPPDATA%\SexyVal\Vault`. On Android it stays in the app's own storage on your phone. Nothing is uploaded unless you turn on the web store.
- Riot tokens live only in memory. Riot's sign-in cookies stay in the app's own browser profile on your PC, or in an encrypted store on your phone. The offline cache keeps only what's shown on screen, never sign-in data.
- No analytics, no telemetry, no ads.
- The overlay is a normal transparent window. It can't take focus and lets every click through.
- Party, queue and loadout changes only happen when you press a button.

## Documentation

- **[Changelog](CHANGELOG.md)**: what changed in every version.
- **[How SexyVal works](docs/TECHNICAL.md)**: every endpoint it calls, how it connects and signs in, the models behind Estimated MMR, SV Score and the Squad report, Stretch and Boost, mock mode, and what has and hasn't been verified against a live account.

## Build from source

This builds the Electron app (Windows up to 3.0.1) and the shared code of the Android app. SexyVal 4 for Windows is built from [awesome-valorant](https://github.com/yoshik08/awesome-valorant) with `node tools/dist.mjs sexyval`.

Needs Node 20 or newer, on Windows.

```bash
npm install
npm start            # build and launch against your real Riot Client
npm run mock         # build and launch against the built-in mock Riot server (demo data)
npm run check        # lint, typecheck and tests
npm run screenshots  # mock mode: capture every screen into ./screenshots
npm run dist         # installer and portable build into ./release
```

Troubleshooting and every development switch: [docs/TECHNICAL.md](docs/TECHNICAL.md#run-from-source).

## Credits

- Skin images, videos and game data: [valorant-api.com](https://valorant-api.com)
- Riot endpoint documentation: [valapidocs.techchrism.me](https://valapidocs.techchrism.me) and [valorant-api-types](https://github.com/techchrism/valorant-api-types)
- Bundled skin price list: the [Valorant Wiki](https://valorant.fandom.com). Agent Mastery levels and rewards: the [VALORANT Wiki](https://wiki.playvalorant.com)
- Community lineups: [Blitz](https://blitz.gg). Currency rates: [Frankfurter](https://frankfurter.dev)
- Icons: [Phosphor](https://phosphoricons.com). Fonts: [Archivo](https://fonts.google.com/specimen/Archivo) and [Geist](https://vercel.com/font)

## Contributors

- [Yoshik](https://github.com/yoshik08) maintains SexyVal
- Claude and OpenAI Codex contributed code and tests
- [Codex contributions](https://github.com/yoshik08/sexyval/commit/914eadd0eb74800bd96c2cae709ee34fcfc718dc) include desktop opponent profiles, competitive rank fixes and roster tests

## Legal

SexyVal isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

SexyVal uses unofficial endpoints that can change or stop working at any time.
