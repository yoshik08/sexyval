<p align="center">
  <img src="docs/assets/banner.webp" alt="SexyVal, a free Valorant companion app for Windows" width="100%">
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

**SexyVal is a free Valorant companion app for Windows and Android.** It shows your daily store, Night Market and bundles with skin videos, every skin you own, your loadout, missions, ranks and match history. While you play, it shows a live view of the match: the starting side (attack or defense) and every visible player's rank. It also puts your daily store on your phone, as a web page and an Android or iPhone home-screen widget, so you can check it before the game is even open.

You don't need to open Valorant to see your store. SexyVal works with the Riot Client running, or on its own after you sign in with Riot.

<p align="center">
  <img src="docs/screenshots/skin-sheet.webp" alt="SexyVal's skin page: the Reaver Vandal's in-game video playing, with its price, levels and variants" width="100%">
</p>

<table>
  <tr><td><b>Platform</b></td><td>Windows 10 and 11 (64-bit), the SexyVal Android app (Android 8+), plus a phone web page, an Android widget (Android 8+) and an iPhone widget</td></tr>
  <tr><td><b>Price</b></td><td>Free. No ads, no account to create, no in-app purchases</td></tr>
  <tr><td><b>Needs</b></td><td>A Valorant account. Sign in with Riot inside the app, or keep the Riot Client running</td></tr>
  <tr><td><b>Touches the game?</b></td><td>No. No injection, no memory reading, no automation, nothing near Vanguard</td></tr>
  <tr><td><b>Updates</b></td><td>Installs new versions by itself, at a quiet moment and never during a match</td></tr>
  <tr><td><b>Latest</b></td><td><a href="https://github.com/yoshik08/sexyval/releases/latest">2.9.7</a> and SexyVal for Android 2.3.1, see <a href="#whats-new-in-297-sexyval-for-android-231">what's new</a></td></tr>
</table>

## What's new in 2.9.7 (SexyVal for Android 2.3.1)

- **Career is always you.** Looking up another player (search, a recent name, People, or a player in a match) now opens them on their own screen above your Career. Back, the Career button, Home's rank card and "Last matches" always bring you back to your own profile, where you left it. Before, the last player you looked up stayed in the Career tab.
- **Windows:** no changes in 2.9.7.

## What's new in 2.9.6 (SexyVal for Android 2.3)

- **Career has every match.** Scroll down and older matches keep loading, one page at a time, slowing down when Riot asks it to. Matches you've already seen are kept on the phone, so they don't load twice. At the end it says so: Riot only keeps each player's recent history.
- **Competitive first.** Career opens on Competitive, Home's "Last matches" and Live's "Last five matches" show competitive matches only. All your other modes are one tap away in Career.
- **Home is simpler.** The Missions card is gone (Missions is still in More), and the Night Market shows without a percentage, in the Store too.
- **Switch accounts with a double tap on More.** SexyVal shows you how the first time you add a second account.
- **Skin videos start sooner.** They start loading the moment you touch a skin, the picture shows straight away, and videos you've watched are kept on the phone (up to 1 GB), so they play instantly next time. Data saver turns all of this off.
- **Watching a skin with notifications off** now says so ("Watching · notifications are off"); tap it to turn them on.
- **Store history fills in on its own.** The daily background save is set up every time the app opens, and up to a year of days waits for you even if you don't open SexyVal.
- **Fixes:** screens that fit no longer scroll, no scroll bars anywhere, and the widgets lost the "Resets in" timer that sat on top of a skin.
- **Windows:** no changes in 2.9.6.

## What's new in 2.9.5 (SexyVal for Android 2.2.1)

- **Add more Riot accounts on your phone.** Settings › Accounts now has **Add another Riot account** (Riot's own sign-in page, like the first one) and **Use this account** to switch between them.
- **Career no longer gets stuck on "Loading matches…".** A short drop in the connection (Riot asking SexyVal to slow down, a sign-in refresh) used to restart the match history from scratch, so on a busy account it never finished. Now it carries on. If Riot is slow, Career shows the matches that arrived after 25 seconds and a **Load the rest** button, and keeps the rank it already showed.
- **Windows:** no changes in 2.9.5.

## What's new in 2.9.4 (SexyVal for Android 2.2)

**SexyVal for Android 2.2: Match found with the app closed, a faster app, and the rest of the phone design.**

- **Live watch.** Turn it on in Settings › General. While Valorant is open on your PC, SexyVal checks your party (every 10 seconds, every second in queue) and tells you when your match is found, even with the app closed. Agent select and the match show as an ongoing notice with the map and your side. A quiet notification shows while it watches, with a Stop button. It stops on its own 15 minutes after the game closes.
- **Faster.** Everything that talks to Riot and does the maths now runs in the background, away from what draws the screen. Scrolling and tab switches stay smooth while the store, history and MMR load. The code the screen itself loads is 25 % smaller.
- **Long-press a skin** in the Store, Night Market, History or Collection to play its video while you hold. You'll feel a tick when it starts.
- **Swipe sideways** to change tabs in the Store (Daily, Night Market, Bundles, History, Spending) and in Career.
- **Screens slide in and out.** Pull down to refresh on Collection, Missions, Mastery, MMR, Party and Hub. The match sheet opens halfway and pulls up to full screen.
- **Widgets.** Tap a skin on the Store widget to open it. The 4×2 size shows a live "Resets in" countdown. There's a new **Night Market** widget with your six offers while it runs.
- **Watchlist notifications** show the skin on its tier colour, and tapping one opens that skin.
- **Share your rank or a match** as a picture: the share button in Career, and in a match.
- **Since you last looked.** Home lists what changed since you last opened the app: a new store, RR won or lost, missions completed.
- **Foldables and tablets** get a side rail with every screen instead of the bottom bar. The store shows in one row.
- **Data saver** (Settings › General): videos only play when you press play, nothing loads ahead of time and animations are kept to a minimum.
- **Back where you left off.** If Android closes SexyVal in the background, it reopens on the same screen and scroll position.
- **Fixes:** Career › Lifetime numbers were cut off ("5.") and Spending totals ran off the card on small phones.
- **Windows:** no changes in 2.9.4.

## What's new in 2.9.3 (SexyVal for Android 2.1)

**SexyVal for Android 2.1: faster, and it tells you when your match is found.**

- **Match found on your phone.** While SexyVal is open on your phone and Valorant pops a match on your PC, you get a heads-up notification with its own double buzz. Through agent select a notice shows the map, your side ("Attack first") and a countdown; in the match it says which map you're on, and it goes away when you're back in the menus. On Android 16 it may show as a Live Update. Turn each one off in Android's notification settings (Match found, Agent select and match).
- **Never signed out by one bad answer.** Like the Windows app, Android now asks you to sign in again only after Riot turns the saved sign-in down three times, hours apart. In between it keeps your account and quietly tries again. The Store widget's background refresh follows the same rule. If it does happen, a notification on the new Account channel tells you.
- **Instant tab switches.** Home, Store, Live, Career and More stay loaded once opened: switching back is instant and keeps where you were.
- **Predictive Back.** On the start screen Back shows Android's own preview of going home. Sheets and screens opened from More follow your finger during the Back gesture and spring back if you change your mind.
- **Sheets you can drag from anywhere.** Pull a sheet down from its content once it's scrolled to the top, not just from the handle.
- **Haptics.** A confirming tap when a loadout, preset, party action, contract or friend request goes through, and a different one when it fails. Android's own touch feedback setting decides.
- **App shortcuts.** Long-press the SexyVal icon for Store, Night Market, Live and Career.
- **Lighter on the phone.** Returning to the app shows your saved data at once and only fetches a new store if it has rotated. In the menus SexyVal stops polling while it's in the background. Mastery, MMR, Lineups and Replays load when first opened, so the app starts with 11 % less code. Phones with 4 GB of RAM or less get lightweight mode (fewer animations) automatically.
- **Windows:** no changes in 2.9.3.

## What's new in 2.9.2

Profiles shows rank and peak while match history loads. Android 2.0.2 brings the same change to Career and Home.

## What's new in 2.9.1 (Replays: utility, smoother and faster)

- **Utility panel.** Every player's ability casts for the match (grenade, both abilities, ult) with the agent's own ability icons, casts per round, and how many kills each ability got. Click a row to follow that player.
- **Utility kills stand out.** A kill made with an ability flashes that ability's icon on the map where the victim fell, and the new **Utility kills** filter skips straight through them. Ability icons now also show for grenade-slot kills in the killfeed (they were missing).
- **Smoother.** Players ease between Riot's recorded spots instead of moving at a constant speed, and in **Exact positions** they glide to each newly recorded spot instead of jumping.
- **Faster.** Playback no longer rebuilds every row and the whole match's events on every frame, so the map stays smooth at 4× on long matches.
- Riot doesn't record where smokes, walls or mollies landed, and SexyVal doesn't unscramble the player data in replay files, so utility is shown as casts and kills, not placements.
- **SexyVal for Android 2.0.1** gets the same Replays changes.

## What's new in 2.9 (faster Live ranks + SexyVal for Android 2.0)

**Faster Live ranks and profiles (Windows and Android).**

- **Ranks first.** Current rank, peak and RR now jump the queue: SexyVal asks Riot for ranks before match history and match details, so in a full lobby they show up seconds sooner instead of waiting behind about 50 match lookups.
- **Loading starts earlier.** While you queue, your party's ranks and history load. From Match Found, every player is looked up as soon as Riot sends their ID, and players whose IDs arrive later are filled in.
- **Cached first.** Players you've seen before show their last known rank and last five matches straight away, from data saved on your device, while the fresh numbers load.
- **Shared requests.** Live, Profiles, Lifetime and MMR now share Riot requests for the same player, so opening a profile from Live doesn't fetch the same rank or history again.
- **Recent mains.** Every player row shows the agents they played most in their recent matches.
- **Opponents in agent select, when Riot sends them.** If Riot includes the enemy roster in agent select, their ranks, peaks, mains and profiles show there. Competitive agent select doesn't include it today (Riot sends no enemy roster), so in ranked, opponents still appear the moment the match loads.
- **Players who hide their name** now get the same rank, peak, history, SV Score, mains, lifetime stats and Estimated MMR as everyone else. Their name stays **Hidden**, because Riot hides it in the match, and SexyVal never looks it up.

**SexyVal for Android 2.0: rebuilt for phones.**

SexyVal for Android was the desktop app squeezed onto a phone. 2.0 is a phone app: new screens, true OLED black everywhere, and every screen checked on a real phone with a real account.

- **Home.** One glance at your day: rank and RR, today's ranked games, your streak and how many wins to the next rank, Estimated MMR, today's store, Night Market, daily checkpoints, weeklies, battle pass, your last five matches and which friends are online. While Valorant is in a queue, agent select or a match on your PC, a banner at the top opens Live.
- **A store that fits one screenshot.** Wallet, reset time, who and which day, and all four skins on one screen. Night Market shows all six on one screen too. A **NEW** tag appears when the store has rotated since you last looked.
- **Share your store as a picture.** The share button draws your Daily Store or Night Market as a clean image (account, date, skins on their tier colours, prices, total) and opens Android's share sheet.
- **Store history on your phone.** Store › History: a calendar of every store SexyVal has seen, with each day's four tier colours as dots, the day's store and Night Market as cards, a search that finds every day a skin was offered, and past bundles with their exact prices.
- **Every day is saved, even when you don't open the app.** A few minutes after each daily reset SexyVal fetches your new store in the background (the same refresh the Store widget uses) and adds it to History the next time you open the app. Settings › Store history turns it off.
- **Career.** Your rank card, then your matches as rows built for a phone (agent, map, score, K/D/A, ACS, RR). Tap a match for the scoreboard and the round-by-round story. Analysis, Rounds, Lifetime and recent players are one tab away. Look anyone up by Name#Tag; your last look-ups stay as chips.
- **More, rebuilt.** A grid of everything else, each tile saying something current: skins owned, checkpoints, friends online, your Estimated MMR.
- **Phone layouts:** Loadout shows three weapons per row and edits a weapon in a bottom sheet (Back closes it). Collection and Mastery show three per row. MMR shows one section at a time (Overview, Squad, Matches, Insights). Agent select is one compact list with who has locked in. The leaderboard fits the screen.
- **Fixes:** "Refills in 0:00" after finishing all daily checkpoints (now "Done for today"; desktop too), a finished battle pass showing an empty bar, Skirmish matches labelled "SKIRMI" (desktop too), cut-off dates and map names, and desktop wording (the overlay, "this PC") on phone screens.
- On Windows, 2.9 adds the faster Live above and the two shared fixes.

<p align="center">
  <img src="docs/screenshots/android-home.jpg" alt="SexyVal for Android: Home with rank, session, store, missions" width="24%">
  <img src="docs/screenshots/android-store.jpg" alt="SexyVal for Android: the whole daily store on one screen" width="24%">
  <img src="docs/screenshots/android-night.jpg" alt="SexyVal for Android: Night Market, six skins on one screen" width="24%">
  <img src="docs/screenshots/android-career.jpg" alt="SexyVal for Android: Career with rank card and match rows" width="24%">
</p>

## What's new in 2.8 (exact replays + ults from your replay files)

- **Exact positions in Replays (on by default).** Players now stay on the last spot Riot actually recorded (at every kill, plant and defuse) instead of sliding along a guessed straight line. A dashed, fading ring means the spot was recorded a while ago; hover it to see how long. Players with nothing recorded yet this round aren't drawn. Turn **Exact positions** off for the old smooth playback.
- **Every ult, to the millisecond, from your Valorant replay files.** When a match's `.vrf` is on your PC, SexyVal reads Riot's replay events from it and lines them up with the match: who used their ultimate and exactly when (buy-phase ults are marked), shown as a purple pulse on the map, purple ticks on the timeline, rows in the round list and a new **Ults** filter. Riot's match data doesn't record ults at all.
- **Spike explosions** from the same file, on the timeline and in the round list.
- SexyVal only reads the plain parts of a replay file: the player data inside is scrambled by Riot's anti-cheat, and SexyVal leaves it alone. The file still plays only in Valorant, on the patch it was recorded on.
- **SexyVal for Android 1.2** gets Exact positions too (replay files live on the PC, so ults are desktop only).

## What's new in 2.7.2 (SexyVal for Android 1.1: Store widget)

- **A Store widget for your home screen, built into the app.** Long-press your home screen, open **Widgets**, find **SexyVal** and add **Store**: today's four skins on their tier colours, with their names. Make it smaller for pictures only (2×2) or a single row (4×1). Tap it to open the Store; the round button refreshes it.
- **It updates itself after the daily reset, with SexyVal closed.** A few minutes after the store changes (and every 3 hours as a backup), it signs in with your saved Riot sign-in and fetches the new store, the same way the app does. If Riot asks you to sign in again, the widget says so; your account is kept.
- **Watchlist alerts with the app closed.** The same refresh tells you when a skin on your watchlist is in the new store.
- No separate widget app or web store needed: the widget only talks to Riot and valorant-api.com, like the app. The Windows app is the same as 2.7.1.

## What's new in 2.7.1 (SexyVal for Android 1.0)

- **SexyVal for Android is a real release now.** `SexyVal-Android.apk` on the [latest release](https://github.com/yoshik08/sexyval/releases/latest) is the full app, signed with SexyVal's own key and optimised for phones (about a third of the size of the test builds). The APKs on earlier releases were test builds named "SexyVal debug". The new app installs next to them: sign in once in **SexyVal**, then uninstall **SexyVal debug**.
- **The Android app updates itself.** It checks GitHub for a new version, downloads it in the background and installs it when you tap **Update now** in Settings › General › Updates (Android asks you to confirm). Each download is checked against the release (size, SHA-256, package and signing key) before Android sees it.
- **Notifications on Android:** a skin on your watchlist is in your store, a new bundle is out, a friend you watch comes online, or an update is ready. Tap one to open that screen. SexyVal asks once after you sign in, and Settings › General › Notifications turns them on or off. They arrive while SexyVal is open or still running in the background; checking your store while the app is closed comes in a later version.
- The Windows app is the same as 2.7.0.

## What's new in 2.7 (bugs fixed)

- **Switch Riot accounts from the sidebar.** The account button next to the status pill lists the account signed in to the Riot Client plus every account you've added. Pick one and SexyVal shows it, even while the Riot Client is signed in to another. You can also add a second account from the same menu.
- **Check now.** If you just switched accounts in the Riot Client, this button asks the client who is signed in right now and reloads your store and collection. It's in the account menu and in Settings › Accounts.
- **"Switch" in Settings › Accounts now works while the Riot Client is running.** Before, it did nothing unless "Pinned" was on. The button is now called "Show this account".
- **Lighter in the tray.** When SexyVal started with Windows, it kept drawing its animations in a window nobody could see. It also launched `tasklist.exe` every 2 seconds to look for Valorant. Now nothing is drawn until you open the window, and one small watcher replaces the tasklist runs. Idle CPU went from about 4% of a core to about 1%.
- **The sidebar fits again.** Settings no longer slips below the bottom edge, WARP's warning is now a tooltip, and the status pill shows which account you're on.
- **Replays recorded on another account** show their final score instead of a blank row.
- Small fixes: Hub says "Skirmish 2v2" instead of "Skirmish2v2", and the RR chart reads 10·06 instead of 10·6, with the rank name on hover.

## What's new in 2.6

### Desktop
- **Friends show what they're doing again.** Riot changed the format of Valorant's chat presence; friends now show "In game · Competitive 5–0", "In queue · Unrated" or "Agent select" again, with their party size, level and rank.
- **Deathmatch on Live** is one list of players instead of everyone under "Your team".
- **Daily checkpoints** in Missions: the four daily-ticket checkpoints, your progress on each and when they refill (Riot replaced daily missions with these).
- **Estimated MMR for 5-stack players.** If you almost only play 5-stacks, there were no solo games to measure a 5-stack RR penalty against, so the estimate gave up. Stacks whose wins are normal-sized are now counted at face value. The MMR chip on profiles shows the same team-adjusted estimate as the MMR tab.
- **Every rank and peak on Live** (2.5.1), and **round-by-round analysis** with praise, blame and ≈ Tracker Score (2.5): see the [changelog](CHANGELOG.md).

### SexyVal for Android (new)
- **The whole app on your phone:** store, collection with videos, loadout, missions, mastery, profiles with round-by-round analysis, MMR, lineups and replays, laid out for a phone.
- **Friends from Riot's chat**, with what each is doing, straight from Riot (no PC needed).
- **Live from your phone.** Start a match on your PC and agent select and the live match (ranks, SV Score, last five, ≈ Tracker Score) appear on your phone. While the game is closed, Live shows your recent matches and Party shows which friends are in Valorant.
- Sign in with Riot inside the app. Get `SexyVal-Android.apk` from the [latest release](https://github.com/yoshik08/sexyval/releases/latest) (Android 8+, sideloaded).

## Features

> Screenshots use SexyVal's built-in demo data, so the names and stats are made up. The skins, videos and prices are real.

### Store, Night Market and bundles

Your daily four with prices and the time left until the reset. Featured bundles show what's in them and the discount, and the Night Market shows each skin's discount and the total you save. Your wallet (VP, Radianite, Kingdom Credits) sits at the top. SexyVal keeps every store it sees, so **Store → History** is a calendar of your past daily stores (search a skin to see how often and when it showed up), and **Past bundles** lists every bundle with exact prices. Put a skin on your **watchlist** and Windows tells you the day it shows up in your store, on any of your accounts.

<p align="center">
  <img src="docs/screenshots/store.webp" alt="Daily store with four skins, prices and the wallet" width="49%">
  <img src="docs/screenshots/night-market.webp" alt="Night Market with discounts and the total saved" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/bundles.webp" alt="Featured bundle with every item and its discount" width="49%">
  <img src="docs/screenshots/history.webp" alt="Store history calendar with every past daily store" width="49%">
</p>

### Every skin, with videos, levels and variants

Every weapon skin in the game, marked owned or not, with filters by weapon, edition and collection, plus counters for how much you own. Open any skin for its large render, its price, every **level** with its in-game video (VFX, animation, finisher, kill banner), **Play all**, and every **variant** to preview. Buddies, sprays, player cards and titles have their own tabs.

<p align="center">
  <img src="docs/screenshots/collection.webp" alt="Collection of every weapon skin with owned markers and filters" width="49%">
  <img src="docs/screenshots/collection-variant.webp" alt="Skin page previewing a variant with the level video playing" width="49%">
</p>

### Loadout

Pick the skin, level and variant for every gun, plus buddies, your player card, title and spray wheel, then apply it all at once, without opening the game's collection screen. Save loadouts as presets and switch between them.

<p align="center">
  <img src="docs/screenshots/loadout.webp" alt="Loadout editor with the weapon panel open" width="80%">
</p>

### Live match: starting side, ranks and an overlay

SexyVal follows you from the queue (with a timer) through agent select into the match. It shows whether your team **starts on attack or defense**, and for every player Riot sends: **current and peak rank** with RR, SV Score (SexyVal's own 0–1000 rating from their last five matches), their last five results and their recent mains. Ranks load first, from Match Found on, and players you've seen before show their last known rank straight away. Open a row for lifetime stats and an estimated MMR. Players who hide their name show as **Hidden** with all of their stats.

An optional overlay shows the **map and your starting side** at the top of the screen during agent select. It needs Valorant in Windowed Fullscreen or Windowed, and it lets every click through.

<p align="center">
  <img src="docs/screenshots/agent-select.webp" alt="Agent select with the map, starting side, timer and every teammate's rank" width="49%">
  <img src="docs/screenshots/in-game-expanded.webp" alt="In-game view with both teams' ranks, SV Score and one player's stats opened" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/overlay.webp" alt="Agent select overlay showing the map Pearl and Attack first" width="46%">
</p>

### Ranks, MMR and match history

Look up yourself or anyone you've played with: rank, peak rank, an RR graph, match history with full scoreboards (K/D/A, ACS, ADR, HS%, first bloods), per-agent and per-map win rates, and lifetime stats across every act. **Estimated MMR** is SexyVal's own estimate from your RR gains and losses and your lobbies' ranks. Riot doesn't publish MMR, and the screen says so. **Team view** corrects the estimate for who you queued with and shows how you do solo, in a duo, trio or 5-stack.

<p align="center">
  <img src="docs/screenshots/profiles.webp" alt="Profile with rank, RR graph and RR per match" width="49%">
  <img src="docs/screenshots/mmr.webp" alt="Estimated MMR compared with the current rank" width="49%">
</p>

### Missions, Agent Mastery, party and friends

Daily checkpoints, weeklies, the battle pass and event passes, agent contracts, and Agent Mastery for every agent. Run your party without the game client: queue, ready up, invite by Riot ID, party codes and pings per server. Hub shows your friends and what they're doing, the leaderboard, agent, map and weapon browsers, and a lineups library.

<p align="center">
  <img src="docs/screenshots/missions.webp" alt="Missions and passes" width="49%">
  <img src="docs/screenshots/mastery.webp" alt="Agent Mastery for every agent" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/party.webp" alt="Party and matchmaking controls" width="49%">
  <img src="docs/screenshots/hub-friends.webp" alt="Friends list with what each friend is doing" width="49%">
</p>

### Also in the box

- **Several Riot accounts.** Sign in as many as you like and switch in seconds. Each account's store is checked every day, so watchlist alerts work for all of them.
- **Stretched resolution** (beta). Plays at 1440×1080 or 1280×960 stretched while Valorant runs and switches back when it closes, with crash safety.
- **Boost.** Optional Windows tweaks while Valorant runs (power plan, Game Mode, high-performance GPU and more). Every change is logged first and reverted when you turn it off.
- **Vault.** A backup of your settings, watchlist, store history and match history that survives a reinstall.
- **Light on your PC.** A lightweight mode turns off animations and background work while Valorant runs.

## SexyVal on Android

A phone app, not a port: Home (your day at a glance), a store that fits one screenshot and shares as a picture, store history that keeps every day, Career, plus collection, loadout, missions, mastery, MMR, friends, party, lineups and replays. Live follows the game on your PC: queue up and agent select and the match appear on your phone. Install `SexyVal-Android.apk` from the [latest release](https://github.com/yoshik08/sexyval/releases/latest) (Android 8 or newer; allow installs from your browser when Android asks), open it and sign in with Riot.

- **Store widget:** add **Store** from your home screen's widgets: today's four skins, refreshed by itself after the daily reset even with the app closed.
- **Updates:** the app downloads new versions by itself and installs them when you tap **Update now** in Settings › General › Updates. Android asks you to confirm, and asks once to let SexyVal install apps.
- **Notifications:** watchlist skins in your store, new bundles, friends you watch, and updates. Android 13 and newer ask for permission once after you sign in.
- **Coming from "SexyVal debug"?** That was a test build. The real app installs next to it: sign in once in SexyVal, then uninstall SexyVal debug.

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

1. **Download** `SexyVal-Setup-2.9.2.exe` from the [latest release](https://github.com/yoshik08/sexyval/releases/latest) and run it. The installer is per-user and lets you pick the folder. The build isn't code-signed, so Windows SmartScreen may warn: click **More info**, then **Run anyway**. A portable `.exe` that runs without installing is there too.
2. **Connect your account.** Either keep the Riot Client open and signed in (SexyVal picks it up by itself, and Valorant can stay closed), or go to **Settings → Accounts → Sign in with Riot**. That opens Riot's own sign-in page; SexyVal never sees your password. Signed-in accounts work without the Riot Client.
3. **Look around.** Store, Collection, Loadout, Missions, Profiles and the rest load straight away. **Live** comes alive once Valorant is running.
4. **Optional: the overlay.** Settings → General → Agent select overlay. Set Valorant's display mode to Windowed Fullscreen so Windows can draw it.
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

**Is there an app to check my Valorant store without opening the game?**
Yes. SexyVal shows your daily store, Night Market, bundles and wallet on Windows with Valorant closed, either through the Riot Client or after you sign in with Riot inside the app. With the web store turned on you can also check it on your phone at yoshik.xyz/val or with the Android or iPhone widget.

**How do I check my Night Market on my phone? Is there a Valorant store widget?**
Turn on Settings → Network → Web store in SexyVal and add your phone with a PIN. yoshik.xyz/val then shows your daily store and Night Market on any phone. The Android widget (`store.apk`) and the iPhone widget (through the free Scriptable app) show today's four skins on your home screen and refresh after the daily reset.

**Can I watch skin videos and see every level and variant before I buy?**
Yes. Every skin opens a page with its render, price, each upgrade level with its in-game video, and every variant. It works for skins in your store, in bundles, in the Night Market and across the whole catalog, on the desktop and on yoshik.xyz/val.

**Can I see the ranks of the players in my match?**
Yes: current rank, peak rank and RR, SV Score, last five matches and recent mains for every player Riot sends. That's your team during agent select, plus opponents if Riot includes them there (competitive agent select doesn't), and both teams once the match loads. Players who hide their name show as Hidden, with their stats.

**Does it tell me whether I start on attack or defense?**
Yes, in agent select, in the app and in the optional overlay along with the map. Red attacks first, Blue defends first. That rule is checked on competitive matches and applied to the other Spike modes.

**Can SexyVal show my MMR?**
Riot doesn't publish MMR. SexyVal shows an **estimate** worked out from your RR gains and losses and your lobbies' ranks, labelled as an estimate, with a confidence level. Team view corrects it for who you queued with.

**Is SexyVal safe? Can it get me banned?**
SexyVal doesn't touch the game: no injection, no memory reading, no screen reading, no gameplay automation, no instalock (agent select and lock aren't implemented at all), and nothing touches Vanguard. It talks to the same Riot web services the Riot Client and the game use, with your own sign-in, and only changes your party, queue or loadout when you press a button. Those services are unofficial and undocumented, and SexyVal isn't endorsed by Riot, so use it at your own risk.

**Does SexyVal see my Riot password?**
No. You either use the Riot Client you're already signed in to, or Riot's own sign-in page inside SexyVal. SexyVal saves your account name, tag and region; Riot's sign-in cookies stay in the app's own browser profile on your PC, the way a browser keeps you signed in.

**Is it free? Who makes it?**
Free, with no ads and no in-app purchases. SexyVal is an independent fan project; the source is on this page.

**Does it work on Mac, Linux or console?**
The desktop app is Windows only, like Valorant on PC. The phone page works in any phone browser.

**Will it slow down my game?**
SexyVal is light: in the last measurement it used about 0.3% CPU with the window open. While Valorant runs it switches to a lightweight mode: no animations, background work postponed, lower process priority.

## Privacy and safety

- Everything SexyVal keeps (settings, store history, match cache, watchlist) stays on your PC, in `%APPDATA%\SexyVal`, with backups in `%LOCALAPPDATA%\SexyVal\Vault`. Nothing is uploaded unless you turn on the web store.
- Riot tokens live only in memory. Riot's sign-in cookies stay in the app's own browser profile on your PC.
- No analytics, no telemetry, no ads.
- The overlay is a normal transparent window. It can't take focus and lets every click through.
- Party, queue and loadout changes only happen when you press a button.

## Documentation

- **[Changelog](CHANGELOG.md)**: what changed in every version.
- **[How SexyVal works](docs/TECHNICAL.md)**: every endpoint it calls, how it connects and signs in, the models behind Estimated MMR, SV Score and the Squad report, Stretch and Boost, mock mode, and what has and hasn't been verified against a live account.

## Build from source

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

## Legal

SexyVal isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

SexyVal uses unofficial endpoints that can change or stop working at any time.
