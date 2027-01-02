# Changelog

Every SexyVal release, newest first. Installed copies update themselves; the full notes for each version are also on the [Releases page](https://github.com/yoshik08/sexyval/releases). Releases not listed here (1.5, 1.6, 1.8) are described on their release pages.

See [docs/TECHNICAL.md](docs/TECHNICAL.md) for the implementation and [CLAUDE.md](CLAUDE.md#hard-rules-both-apps) for current development rules. Entries below describe the behaviour at each release.

## What's new in 4.1.0 for Windows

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

## What's new in 4.0.0 for Windows

**SexyVal has been rebuilt from zero in Rust.** Same app, same screens, your data is all here. But the old one was a web browser dressed up as an app, and this one is a real Windows program.

### What Rust did to it
- **94 MB of memory instead of 360** with your store open. While a skin video plays, 204 instead of 534.
- **In the tray: about 40 MB**, and close to no processor time. Your game keeps the rest.
- **Your store is up in 0.45 seconds.** It used to take 1.3.
- **A 13 MB download instead of 108.** One program instead of four or five running at once.
- **Smooth at 180 Hz.** In all long lists together the slowest frame took 14 ms. The old one had some of 73.
- No browser engine, no garbage collector, no fans spinning up for a list of guns.

### Live and overlays
- **The enemy team's overlay says far more**: ranks in their colours, the last five results, K/D, who queued together, whom you met before, and the team's average rank.
- **Force close**: one button in Settings and in the tray menu takes every overlay off the screen at once.
- Try both overlays with a made-up match in Settings, without queueing.

### MMR
- **The estimate no longer lags behind when you climb or fall.** Each match now counts against the rank it was played at, and newer ones count more.
- **A likely range** instead of one bold number.
- **What climbing takes**: the win rate that holds your rank, RR for an average game, and your chance of the next rank within ten games.

### Lineups
- **All 2,700 at once.** Every agent, every map, or both, with a search over all of them.
- Lineups without a picture show the map with the spot on it.
- One click opens the same agent and map on two other large sites.

### Store and collection
- **Every skin's picture is saved ahead of time**, so nothing pops in while you scroll.
- A fresh price list, read again for each new version of the game.
- Collection, store and career open from your PC first, also offline.

### Everywhere
- **The keyboard reaches everything**: Tab moves on, Enter presses, Ctrl+K jumps anywhere.
- Broken files, bad connections and a Riot that answers nonsense were tried on purpose. It keeps what it has and carries on.
- A PC whose clock was wrong no longer keeps an old store.

### Please read
- **Riot accounts you added in Settings need to sign in once more.** The old app's sign-ins were locked away in its browser. Whoever only uses the Riot Client notices nothing.
- **Stretch and Boost are off, and your PC is back to normal.** Switch them on again in Settings if you want them.
- Your old data stays where it was. If something is wrong, SexyVal 3.0.1 can be installed again and finds everything.
- SexyVal for Android stays as it is.

## What's new in 3.0.1 for Windows

- **Ranked matches show first.** Career lists a ranked match with its map, time, rank and RR as soon as Riot's rank history answers. Agent, score and K/D fill in on the same row. The result is never guessed from the RR, and unfinished rows stay out of win rate, K/D and ACS.
- **Competitive first everywhere.** Career and other players open on Competitive unless you pick another queue in Settings → General → History queue. If you had picked "All queues" before, pick it once more.
- **Slow answers aren't lost.** What Riot sends after the time limit still fills the profile on screen, and older matches load without waiting for a refresh to finish.
- **Live goes first.** While you're in a match, its ranks and history load ahead of any profile you open.
- **Scoreboards open doors.** Open a match, then one of its players, and that match shows on their profile at once.

## What's new in SexyVal for Android 3.0.1

- **Career fills in as it loads.** Ranked matches show with map, time, rank and RR first, then agent, score and K/D on the same row. The result is never guessed from the RR.
- **Queues.** Career opens on Competitive unless you pick another queue in Settings → General → History queue (pick "All queues" once more if you had it). The chips above the list ask Riot for that queue.
- **Pull to refresh really refreshes.** Friends, Party, Missions, Mastery, Collection and MMR ask Riot again instead of showing the saved copy.
- **Offline cache.** Clearing Players or Matches also clears what the app held in memory, and it says so when files in use had to stay.
- **Fixes.** A rank Riot hasn't sent reads "Rank unavailable", not "Unranked". Slow answers still reach the profile on screen.

## What's new in 3.0.0 for Windows

- **Skins play when you point at them.** No click and no wait, on every skin card: store, bundles, Night Market, past bundles, history, collection, loadout and search. It also works while Valorant runs, with SexyVal in front.
- **Career opens at once.** Your saved profile and matches show immediately and refresh behind the page. A player you haven't opened shows rank first, then matches, then analysis. Scroll, filters and loaded pages are where you left them when you come back from a match.
- **Career keeps going.** After Riot's history ends, matches already seen on this PC follow, up to 5,000 per player. Slow or failed answers keep what's on screen, say why and try again by themselves. A failed rank lookup no longer reads as "Unranked".
- **Works offline.** Career, missions, mastery, loadout, collection, store, friends, leaderboard, MMR and replays open from this PC first. Another player's profile is reused for 15 minutes. Who's online is never shown from an old copy.
- **Offline cache.** Settings → General shows what's kept by category, with a size limit (64 MB to 4 GB), Clear and Refresh now. An existing video limit stays as it was.
- **Skin videos.** Hovering and opening a skin start on its highest upgrade with a video (Ora level 5, Kuronami Phantom level 4, its melee level 2). A clip you've watched is kept whole and plays offline. If one is missing, the next one plays, then the picture. Loadout still opens the level and variant you have equipped.
- **Store history.** "Most repeated" counts daily stores only, per account. A Night Market counts once per event.
- **Estimated MMR.** The label always matches the tier shown: a Silver 1 player estimated at Silver 2 never reads "below rank" again. The solo estimate is the default everywhere and the team estimate is labelled as such.
- **Search.** What you type right after Ctrl+K lands in the search, and Escape always closes it.
- **New layout.** Larger store art with the whole offer on one screen, agent select as two readable teams on smaller windows, overlay settings in their own tab, and a sidebar that fits at the smallest window size.
- **Android** stays on 3.0.0 with the same signed APK. Shared fixes in this version reach Android with its next release.

## What's new in SexyVal for Android 3.0.0

- **Best level first.** Hold a skin or open it and you see its highest upgrade straight away: Ora's level 5, Kuronami's Phantom level 4, its melee level 2. From Loadout a skin still opens on the level you have equipped.
- **Videos you've watched start instantly.** Every clip you open or hold is kept on your phone, so the next time it starts in about 0.2 s instead of loading again. Data saver turns this off.
- **Works offline.** Home, Store, Career, profiles, matches, missions, loadout, collection, friends, leaderboard, lineups and replays open from what's saved on your phone, then refresh by themselves. Offline you see what was saved and when; friends' online status is never shown from an old copy.
- **Fewer requests to Riot.** A profile you opened in the last 15 minutes opens from your phone, and screens you come back to show their last answer at once.
- **Your matches, kept.** Career keeps scrolling past the end of Riot's match history with matches you've already seen on this phone.
- **Offline cache settings.** Settings → General → Offline cache shows what's kept per category, lets you set the size (64 MB to 4 GB) and clear one category or everything. Your accounts, settings, store history, presets and lineups are never cleared.
- **Fixes.** Store history's "most repeated" counts the daily store only (a Night Market skin counts once per Night Market). More shows who's online again. A profile no longer stays "loading", and offline errors are in plain words and keep what was on screen. Live names from an earlier match are marked Recent until Riot confirms them.

## What's new in 2.9.13 for Windows

- **Ranks overlay** shows your team during agent select and the enemy team on the loading screen. Hold **Tab** in a team match to see both teams with names, ranks, RR and peaks when available.
- **Controls** are in Settings → General → Ranks overlay. Both options start enabled. The Tab option checks the key state only during a match while Valorant is in front. Use Windowed or Windowed Fullscreen.
- **Squad and encounters** use available player data even when the name lookup is pending or the player is marked incognito. An unavailable name no longer blocks individual estimates.
- **Android** stays on 2.3.6 with the same signed APK.

## What's new in 2.9.12 (SexyVal for Android 2.3.6)

- **Live** prioritizes the newest match for each player before older games. Ranks and names still go first. Windows uses match events to start the right lookup sooner.
- **Returning players** can see recent results from saved summaries while Riot refreshes them. Shared matches reuse round analysis and encounter lookups skip files already indexed.
- **Reliability** fixes a request limit race and respects Riot's cooldown before the next queued request. Incomplete histories can retry after 30 seconds. Your rank refreshes after a match even when you requeue immediately.
- **Short histories** now show an estimated Tracker Score even with only one or two scored matches. SV Score still requires three.

## What's new in 2.9.11 (SexyVal for Android 2.3.5)

- **Competitive history on Windows** opens by default for your own profile. Scroll down to load older matches until Riot has no more to show. Changing queues starts a fresh history request.
- **Your Riot ID** can come from the matching saved account or verified Riot account details when the name service misses you. Windows shows You if neither source has your name.
- **Android** now uses matching saved account names as a fallback and includes the latest competitive peak and roster fixes.

## What's new in 2.9.10 (SexyVal for Android 2.3.4)

- **Windows rebuild.** Open an opponent’s profile from agent select and see the full Riot ID and peak when available. Rank rows retain the lobby rank while loading. Profiles ignore zero-win tiers and other queues when calculating competitive peaks. Download the installer or portable build manually if you already use 2.9.10.
- **Same-version rebuild.** Show available Riot IDs in live play and match results. Long names wrap on Android. When a session expires, saved accounts stay available for switching and signing in again. Install this rebuild over the existing app to keep your data.

- **Enemy ranks in agent select.** See available ranks above your team as soon as Riot shares opponents. When Riot withholds the roster, ranks wait until player IDs arrive.
- **Competitive alerts on Android.** The match alert includes the map and whether you start on ATK or DEF. Live watch waits for both details and stays quiet for other queues.
- **Account switching.** Home, Store, History and the Android widget follow the active player. Queued requests check the account again before sending.
- **Store recovery.** Android retries after reconnecting, marks expired offers as out of date and avoids repeated error messages.
- **Navigation and stats.** Back closes filters and detail views first. Friends and Explore have matching titles. Home and Career use the same MMR estimate.

## What's new in 2.9.9 (SexyVal for Android 2.3.3)

- **Store sync after switching accounts.** The store and wallet check which player is active before sending each request. If Riot reports an account mismatch, they share a sign-in refresh and retry.
- **Safer sign-in on Android.** Signing in again with the wrong Riot account keeps your existing sign-in intact. A successful sign-in reloads the store. Automatic retries wait after a failure and you can still retry manually.
- **Stale offers and balances.** Disconnecting clears the previous store view. Late responses from removed accounts no longer update the archive or trigger watchlist alerts.

## What's new in 2.9.8 (SexyVal for Android 2.3.2)

- **The new store shows up after the daily reset.** When SexyVal had been in the background for hours, its Riot sign-in had run out. On reopening, the store and the wallet both asked Riot at once, and the sign-in refresh that followed made the store throw away its fresh answer and wait, so the Store tab kept showing yesterday's saved store ("Saved store, fetched 10 h ago") with the refresh button greyed out until the app was restarted. Now requests wait for one shared refresh, a refreshed sign-in for the same account no longer counts as switching accounts, and a store answer dropped after a real account switch tries again on its own.
- **Several accounts stay apart.** Each account gets its own new store after the reset, switching never shows another account's saved store, and the widget follows the account you're using.
- **Windows:** the same fix is in the shared code, so the desktop app no longer drops a store or other request when Riot's sign-in refreshes.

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

## What's new in 2.9.2 (Profiles load sooner)

- Profiles on Windows and Career and Home on Android show the rank card while match history loads. Live and Profiles reuse rank lookups and show cached ranks when available.
- SexyVal for Android 2.0.2 includes the same profile loading changes.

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

## What's new in 2.6.2

- **New skins have names on release day.** With a HenrikDev key in Settings, SexyVal reads skin names from Riot's own content list, so a just-released bundle shows "Prime Warden", "Prime Kunai"… instead of "New skin", and the bundle is named after its skins. Pictures still arrive once valorant-api.com adds them (checked every 30 minutes, no restart).
- Android 0.3.3 has the same change.

## What's new in 2.6.1

- **New bundles fill in on their own.** On release day a bundle can be newer than the skin list SexyVal reads names and pictures from (valorant-api.com), so its skins showed as "Unknown item". SexyVal now fetches that list again straight away, keeps checking every 30 minutes, and fills names and pictures in as soon as they're out. Until then the skins say "New skin · Just released".
- **Free bundle items say Free.** Items Riot gives away with a bundle (like the Prime 3.0 Kunai) showed their full price; they now show **Free** with the old price crossed out.
- **No more ≈ ₹ / $ next to skin prices.** Store, skin details and Collection show VP only. The Spending tab still shows real money from your purchase history.
- Android 0.3.2 has the same store fixes.

## What's new in 2.6

### Desktop
- **Friends show what they're doing again.** Riot changed the format of Valorant's chat presence; friends now show "In game · Competitive 5–0", "In queue · Unrated" or "Agent select" again, with their party size, level and rank.
- **Deathmatch on Live** is one list of players instead of everyone under "Your team".
- **Daily checkpoints** in Missions: the four daily-ticket checkpoints, your progress on each and when they refill (Riot replaced daily missions with these).
- **Estimated MMR for 5-stack players.** If you almost only play 5-stacks, there were no solo games to measure a 5-stack RR penalty against, so the estimate gave up. Stacks whose wins are normal-sized are now counted at face value. The MMR chip on profiles shows the same team-adjusted estimate as the MMR tab.
- **Every rank and peak on Live** (2.5.1), and **round-by-round analysis** with praise, blame and ≈ Tracker Score (2.5): see the [changelog](#whats-new-in-25).

### SexyVal for Android (new)
- **The whole app on your phone:** store, collection with videos, loadout, missions, mastery, profiles with round-by-round analysis, MMR, lineups and replays, laid out for a phone.
- **Friends from Riot's chat**, with what each is doing, straight from Riot (no PC needed).
- **Live from your phone.** Start a match on your PC and agent select and the live match (ranks, SV Score, last five, ≈ Tracker Score) appear on your phone. While the game is closed, Live shows your recent matches and Party shows which friends are in Valorant.
- Sign in with Riot inside the app. Get `SexyVal-Android.apk` from the [latest release](https://github.com/yoshik08/sexyval/releases/latest) (Android 8+, sideloaded).

## What's new in 2.5.1

- **Every rank and peak on Live.** Version 2.5.1 added current and peak rank for players using Valorant's hide-name setting. This release kept the rest of their player row limited to in-match fields.

## What's new in 2.5

### Round by round: who really won each round, and why
- **Every round is replayed.** Each kill, death, plant and defuse is priced by how much it changed the round's win chance (players alive on each side, spike down or not, the buy difference) and shared out: a kill to everyone who damaged the victim (the finisher keeps at least half), a death to the victim (half if a teammate traded it), plants and defuses to whoever did them, and what's left when the round ends to the players still alive. **Round impact** is the share of rounds a player won (or cost) per round; **Rating** turns it into a 1.00-is-even number.
- **The round model learns your lobbies.** It starts from published data on 145 million rounds (first blood wins 68.6% of rounds, a full buy beats an eco 85.0% of the time) and is refitted on your recent matches. On a real account it learned 69.1% for the first kill, close to the published figure.
- **Praise and blame with reasons.** For every player in a match: opening duels, deaths nobody traded (compared with their own team), clutches, multi-kills, exit frags, kills on an eco against full buys, full buys wasted with under 50 damage, damage dealt minus taken, ability use per round against the team's, KAST, plants and defuses, AFK and spawn rounds, damage to teammates. Each comes with its numbers.
- **Why you won or lost.** Each match says what decided it: opening duels taken and converted, rounds won after losing the first duel, pistols, eco and force rounds, post-plants and retakes, rounds thrown from 80%+ and rounds stolen from 20% or worse.
- **Tap a round** in a match to see your side's win chance through it, every kill, plant and defuse with how much it moved the round, and each player's share.
- **Profiles › Rounds**: your last 25 competitive matches replayed round by round, with what wins you rounds, what loses you rounds, opening-duel and trade rates, clutches, utility per round, match-by-match impact, and a report on every teammate you played 2+ games with (who carries you, who costs you rounds, and why).
- **≈ Tracker Score** in match history, in match details and on Live player rows: an estimate from the four inputs tracker.gg says its Tracker Score uses (win, KAST, ACS, damage delta per round). Tracker.gg's own formula is private, so it's labelled "≈".

### Better MMR
- **Estimated MMR now counts how you play, not just RR.** Riot weighs individual performance into RR and MMR (fully from Iron to Ascendant, less at Immortal and up). The estimate moves by your round impact over the window, up to 1.5 divisions, only at full weight after 15 analysed matches and at about a third from Immortal up. The MMR screen shows the adjustment, why, and the estimate before it.

### SexyVal on Android
- The Android app (debug build, sideloaded) runs the same app as desktop: every screen, signed in with Riot inside the app, the same round analysis.

## What's new in 2.4.2

- **Skins never show Riot's grey X.** Riot's own picture for Luxe Knife (and Prime Guardian, Sovereign Guardian, Sovereign Marshal and every Standard gun) is a grey "X" placeholder. The Store, Collection, search, store history, the skin page and Loadout now show the skin's real base-level picture.
- **The X can't come back.** SexyVal recognises Riot's placeholder by its exact file and never shows it, wherever it turns up: that skin's next real picture is shown instead. Copies cached by older versions are deleted.
- **Real pictures on your phone.** Every picture SexyVal sends to yoshik.xyz/val (daily store, Night Market, bundles) is checked first; a placeholder is replaced by the skin's next real picture.
- **Luxe Judge shows its blue base look** in the Collection (Riot's own picture of it is red).

## What's new in 2.4.1

- **Spending: no more false "sign in".** With VALORANT running, Riot's sign-in on its purchase-history page could take longer than SexyVal waited, so the fetch said you were signed out. It now waits up to 40 seconds, uses the support token Riot's page gets for itself, and retries the sign-in exchange until Riot answers.
- **Everything in rupees.** The US $ / India ₹ switch is gone; dollar payments show their original amount next to the ₹ value at today's rate.
- **Payment methods** use the names from Riot's own purchase-history page (Riot gift card, Riot Access code, …).
- **"Estimated spend from your collection"** shows "—" instead of ₹0.00 while your collection hasn't loaded.

## What's new in 2.4

### Spending: real payments from Riot
- **Store → Spending fetches your real payments** from Riot's purchase history (the list behind **Get my purchase history** on Riot Support): exact amount, currency, payment method and date for every VALORANT purchase. Totals, the per-year bars and the account value use these amounts. The collection estimate only shows when there are no purchases.
- **Uses your saved Riot sign-in**, in a hidden window, with nothing to log into. The list refreshes when you open the tab (if it's older than 6 hours) and with **Refresh**. Without a saved sign-in, **Sign in on Riot's page** opens Riot's page and the list is fetched once you're signed in.
- **VP per purchase** comes from Riot's VP wallet log (about the last 3 months). Older purchases take the VP of a same-price purchase or of the standard pack at that price; anything else says "VP not on record" instead of guessing.
- **Scan the page** is gone. **Paste text** (date order now in its dialog) and adding a purchase by hand are still there.

## What's new in 2.3

### Web store: sign out, switch, iPhone
- **Sign out all phones.** Settings → Network → Web store → **Sign out all phones** signs out every phone at yoshik.xyz/val, the Android widget and every iPhone widget key at once, the moment you click it. This PC stays linked; add phones again with **Add device**.
- **yoshik.xyz/val has an account menu.** Tap your Riot ID at the top: **Log out**, or **Switch account**, which remembers the Riot IDs you used on that phone so switching back is two taps.
- **iPhone widget.** Tap **iPhone?** at the bottom of yoshik.xyz/val: install Scriptable (free), copy the script, copy your widget key, and add a Scriptable widget. It shows today's four skins and refreshes after the 05:30 reset. The key can only read your store.
- **Android widget:** the app has **Switch account** next to Disconnect (widget 1.2.0).

## What's new in 2.2

### You stay signed in, for real
- **SexyVal never signs you out on its own.** Only Riot's own sign-in page, three times in a row and hours apart (with every try in between failing too), turns an account into **Sign in again**. No internet, Riot errors, a "verify you're human" check, a wrong PC clock, updates and restarts all keep your account and retry by themselves.
- **"Sign in again" is offered early, never forced.** The first time Riot turns the saved sign-in down, the button appears next to the account so you can fix it right away if you want; SexyVal keeps trying in the background either way.
- **Faster check after an update.** SexyVal checks your saved sign-in a few seconds after it starts instead of up to 50 minutes later.

### The web store refreshes itself
- **yoshik.xyz/val now updates every morning even when your PC is off.** The server's own 05:30 refresh had never worked: it sent Riot a request Riot always refuses. Fixed, and checked against your real store.
- **SexyVal keeps the server's copy of your sign-in fresh.** It sends it when the app opens, after every silent sign-in refresh, and at least once a day while running (also from the tray). Connection trouble is retried quietly in the background; you only see a message if it's something you need to fix, or if it has failed for a whole day.
- **The server and SexyVal no longer overwrite each other.** Whichever has the fresher sign-in keeps it, and an older store never replaces a newer one.
- **Settings → Network → Web store** now shows when the server last refreshed your store by itself, and the page tells you why when it couldn't.

## What's new in 2.1

### Web store: add your phone with a PIN you pick
- **Add device.** Settings → Network → Web store → **Add device**, then pick any 4-digit PIN (1111 is fine). On your phone, open **yoshik.xyz/val** and enter your Riot ID and that PIN. SexyVal says **Phone added** the moment it works. No more random codes.
- **Your Riot ID has to match.** The PIN only works together with the Riot ID of the account linked in SexyVal (capital letters and spaces don't matter), for 10 minutes and one phone. Five wrong PINs cancel it.
- Phones that are already signed in stay signed in.

### yoshik.xyz/val is smooth now
- **Opening a skin no longer stutters.** The gun flies from its tile into the detail while the sheet slides up, and the detail is never blank while it loads. It runs at your screen's own refresh rate: 60, 90, 120, 144 Hz and up.
- **Loads faster.** Switching between Daily, Bundles and Night Market is instant, and their images are ready before you tap.
- **Drag the sheet down, or flick it, to close it.**

## What's new in 2.0.1

### You stay signed in
- **Saved Riot accounts no longer sign out on their own.** Riot only keeps a sign-in when "Stay signed in" is ticked, and SexyVal lost unticked ones every time it restarted (each auto-update, every reboot). It now keeps your sign-in across restarts either way. Accounts already signed out show **Sign in again** (they used to look "Ready"); sign in once more and it sticks.
- **A Riot hiccup is no longer a sign-out.** Riot turns away a good session now and then; SexyVal now tries again after 2 and 6 minutes before asking you to sign in.

### Web store
- **Works with your signed-in account.** It said "No Riot session cookie" even when you were signed in; it now finds your sign-in.
- **One switch.** Settings → Network → Web store is a single on/off switch. Off means nothing is sent anywhere; turning it off deletes your sign-in and store from the server.

### Store
- **"Shop failed: No proxy is set" is gone.** With "Proxy only" picked but no proxy entered, every store refresh failed and the banner never cleared. With no proxy entered, the store now just connects directly. A failed refresh no longer covers the store you already have with a red banner.

### Text
- **Even spacing everywhere.** Headings, numbers and labels share one type setting, so spacing no longer changes from screen to screen; numbers in sentences no longer get gaps; settings switches no longer wrap onto two lines.

## What's new in 2.0

### Your store on your phone: yoshik.xyz/val
- **See today's store without your PC.** Settings → Network → Web store (needs an account signed in under Settings → Accounts, not just the Riot Client). Turn it on, read what it shares, and type the code it shows at **yoshik.xyz/val** on your phone, once. The page shows your daily four, Night Market, bundles and wallet, in the same look as the Store tab, and it refreshes at the daily reset even on days SexyVal and your PC are off.
- **What it shares, plainly:** the Riot sign-in cookies that keep you signed in (never your password), stored encrypted on a server so it can fetch your own store. Off by default. **Disconnect** deletes the key and your saved store from the server; if the server can't be reached, SexyVal says so and keeps the link until the delete is confirmed. Removing the linked account from SexyVal disconnects it too.
- The key stays usable while you open SexyVal every so often (about once a month).

### Under the hood
- **Electron 45** (was 33, which no longer gets security fixes).

### Fixed
- **Boost's one-time admin setup** failed when the Windows user folder had an apostrophe in its name (O'Brien).

## What changed in 1.9

### Faster and snappier
- **Instant tab switching.** Sidebar clicks no longer run a full-window transition that blocked input for 220 ms; the new screen appears at once and fades in on its own.
- **Less background work.** Game state reaches the window only when something actually changes, screens that don't use it no longer redraw every poll, and nothing is sent while SexyVal is minimized or in the tray.
- **Revisited tabs show their data immediately** (Missions, Party, Loadout, Hub, Lineups, Replays) and refresh behind it. Cleared when you switch Riot accounts.
- **Smoother images:** decoded off the main thread, off-screen art loads as you scroll to it.
- Switching tabs now starts the new screen at the top.

### Removed
- **Discord Rich Presence** is gone completely: the Integrations tab, its settings (deleted from your settings file on first start) and the health-panel entry.

## What changed in 1.7 (Project Phoenix)

Reliability, persistence and your own history. Everything here is local; nothing is uploaded anywhere.

- **Account switching is instant** (Phase 1). Switching accounts inside the Riot Client is picked up within about 4 seconds without restarting SexyVal. Every Riot response is tagged with the account it was asked for, so a slow answer for the old account is thrown away instead of mixing two accounts. Settings › Accounts › *Which account SexyVal shows*: **Follow client** (default) or **Pinned** (keep a saved sign-in even while the Riot Client runs another account).
- **Saved accounts survive** (Phase 1). A network failure is no longer treated as "signed out": saved sign-ins retry with backoff (30 s up to 15 min) and only a real Riot login page marks one as needing a new login. If `accounts.json` can't be read, SexyVal uses its `.bak` copy or refuses to overwrite it, never "forgets" accounts.
- **SexyVal Vault** (Phase 2, Settings › Data & Recovery). A checksummed `.sxyval` snapshot of your settings, saved account list, wishlist, store history, purchases, presets, MMR history and cached matches, in `%LOCALAPPDATA%\SexyVal\Vault` (outside the install folder). Snapshots are verified before they replace the previous one; a damaged one falls back to the newest valid version; a reinstall restores whatever is missing. Export / Import / Restore any version. Never contains Riot passwords, tokens or cookies.
- **Connection health** (Phases 1 and 3). The status pill opens a panel with every component: Riot Client, sign-in, instant updates, saved sign-ins, account storage, vault, store sync and store proxy, each with a plain-language state (healthy, connecting, degraded, offline, sign-in needed, error) and the action that fixes it. Reconnect resets the Riot Client handshake, the event socket and the proxy route without a restart.
- **Smart Store Sync** (Phase 3, Settings › Network). Store and wallet requests can go **Direct**, **Direct, then proxy** or **Proxy only**. The proxy must run on this PC (`socks5://` or `http://` on 127.0.0.1): for example Cloudflare WARP in proxy mode (`warp-cli mode proxy` gives SOCKS5 on 127.0.0.1:40000). SexyVal reads WARP's mode but never changes it, never touches system network settings, and keeps full TLS certificate checks, so the proxy only carries an encrypted tunnel to Riot. Sign-in and live game data never use the proxy. Each proxied request uses a fresh connection that is closed afterwards. Every account keeps its last good store on disk and shows it, labeled with when it was fetched, when a refresh fails; a failed sync never signs an account out.
- **Wishlist per account** (Phase 4). Each Riot account has its own wishlist (the old shared list is copied to each account the first time it is used). A wished-for skin in the daily store, a bundle or the Night Market sends one Windows notification per store appearance, including for your other signed-in accounts during store sync. Alerts are remembered across restarts; cached (offline) stores never alert. The skin page shows when it was last in your store and when you were last alerted.
- **Lifetime history** (Phase 4, MMR tab, your own solo view). A per-account warehouse (`warehouse/<puuid>.json`) built incrementally from the match cache and stored competitive updates, deduplicated by match ID: rank over time, win rate by month, maps, agents and acts with attack/defense round win rates and RR. Matches Riot reported RR for but whose details were never stored are shown as a gap, not invented. Export CSV or JSON. JSON per account was chosen over SQLite: a few thousand rows load in milliseconds, and the Vault already protects both sources.
- **Performance Intelligence** (Phase 4). Evidence-backed statements only, each with its sample size, the numbers compared and the method: map and agent win rates (Wilson 95% interval must exclude your overall rate, minimum 8 matches), attack vs defense (two-proportion z-test, 100+ rounds per side), "your defense on Bind has declined over your last 15 matches" (last 15 vs earlier on that map), opening duels (first kills vs first deaths, 30+), recent form (Welch t-test on ACS), fading in long sessions, and RR per win/loss from Riot's own updates. Fewer than 10 matches gives no insights at all. Nothing models Riot's hidden MMR. Opening-duel losses (first deaths) are stored from 1.7 on.
- **Lightweight mode** (Phase 5, Settings › Performance): **While Valorant runs** (default), **Always** or **Off**. Turns off animations, blur and hover previews, throttles background drawing, runs SexyVal below normal priority, and postpones store sync for other accounts, friend-watch polling, history indexing and the game-update catalog refresh until Valorant closes (then runs them a few seconds apart). The live loop, Live screen, overlay, account switching, and your active store never wait. Boost's "quiet" tweak still works and now uses the same mode. Measured numbers: see [Performance](#performance-17).

### Performance (1.7)

Measured with `node scripts/perf-measure.mjs 90` (mock build, the mock cycling menus → queue → agent select → match, window shown but not focused, first 20 s dropped, 13 samples of `app.getAppMetrics()` over all 5 SexyVal processes; Ryzen 7 7435HS, Windows 11, 16 Nov 2026):

| | Normal | Lightweight |
| --- | --- | --- |
| CPU, median of all processes | 0.3 % | 0.2 % |
| Memory (working set), median | 473 MB | 458 MB |

SexyVal's baseline is already low, so the CPU difference is within measurement noise and is **not** claimed as an improvement; memory is about 15 MB (3 %) lower. The bigger effects of lightweight mode (no animation or blur work while the window is visible, background work moved out of the match) don't show in an idle mock run. Not measured: GPU use, and anything against a real game session.

### Verifying 1.7 on Windows

Things that need a real Riot account or network and can't run in CI:

1. **Account switch:** with SexyVal open, sign out of the Riot Client and into another account. Within about 5 s the sidebar name, store, collection and MMR change; nothing from the previous account stays on screen.
2. **Saved sign-in recovery:** with a saved account and the Riot Client closed, disconnect the network for a minute. Settings › Accounts shows "Riot unreachable, retrying", not "needs a new login"; reconnect and it recovers by itself.
3. **Store proxy:** in a terminal run `warp-cli mode proxy`, then Settings › Network › *Use WARP's proxy* › **Test** (should say "Proxy works"). Pick *Proxy only* and press **Sync now**; the status says "via proxy". Switch WARP back with `warp-cli mode warp` when done. Use this only where your network's rules allow it.
4. **Wishlist:** watch a skin that is in today's store from another account (or wait for a rotation); exactly one notification arrives, and none after restarting SexyVal.
5. **Lightweight mode:** start Valorant; Settings › Performance shows "Lightweight" and the CPU/memory figures; close Valorant and it returns to Normal.
6. **Uninstall:** uninstalling asks whether to delete your data (default No); the Vault folder stays unless you say Yes.

## What changed in 1.4

- **Team-based MMR and Squad.** The MMR tab gets Solo view | Team view for your own account: an estimate corrected for who you queued with, a breakdown by stack size (solo / duo / trio / 5-stack), and a Squad report for everyone you queued with over your last 25 competitive matches (who costs you RR, who carries, with numbers and a confidence level). See [Team-based MMR and Squad](docs/TECHNICAL.md#team-based-mmr-and-squad-14).
- **25 matches per estimate** (two pages of competitive updates), for the solo view and the chips too.
- **Party RR penalty.** Party and the Live queue banner show "RR −25%" when Riot reports a `SkillDisparityRRPenalty` for your party; the MMR forecast uses it for your next match.
- **Match details cached before 1.3** (no party data) are fetched once more when the team view needs them.
- **Mock squad** (`MOCK_SQUAD`): five regulars whose own careers share your matches, so every number on the team view can be seen and tested.

## What changed in 1.3

- **Silent auto-update.** `electron-updater` against GitHub Releases (`.github/workflows/release.yml` publishes on a `v*` tag). Checks 30 s after start and every 4 h, downloads in the background (differential, via the NSIS blockmap), and never shows a dialog or OS notification. Once downloaded, it waits for a safe moment — Valorant idle, no video playing, no unsaved loadout edits, and either hidden in the tray or unfocused/idle 5+ minutes (`isSafeToInstall`, `shared/update.ts`) — before saving window bounds, tab, scroll position and the video/loadout flags to `resume.json` and calling `quitAndInstall(true, true)`. The relaunch restores that state and shows a brief "Updated to x.y.z" toast; nothing else is visible. If no safe moment ever comes, it installs on the next normal quit. Settings → General → Updates has an "Install updates automatically" toggle (on by default) and "Check now"; the portable build shows a plain "New version on GitHub" link instead, since it can't replace itself.
- **Fix: sidebar highlight stuck after resize/maximize.** The sliding highlight behind the active sidebar tab only re-measured on tab change, so maximizing (or any resize) left it behind — worst on Settings, which sits at the bottom. It now also watches the sidebar's size with a `ResizeObserver` and re-measures when fonts finish loading, snapping instantly for a layout-driven move instead of sliding (tab changes still slide).
- **Estimated MMR (new MMR tab).** See [Estimated MMR](docs/TECHNICAL.md#estimated-mmr-our-own-estimate). Profiles and an opened Live row get an "Estimated MMR" chip that opens the tab for that player.
- **Lifetime profile for each player whose row could be opened.** Open a Live row (agent select: your 5; in game: all 10) and it shows a lifetime line (matches, win rate, K/D, ACS, ADR), the Estimated MMR chip and **Full profile**, which opens Profiles on the new **Lifetime** tab by PUUID. Lifetime = competitive updates and match history paged 20 at a time until a short page (every act), then match details 20 at a time ("Load 20 more"), all from Riot's own `pd` endpoints with your session, through the pd rate limiter and the existing disk cache (a match seen for anyone is never fetched again). It shows totals (matches, win rate from every act, K/D, ACS, ADR, HS%, first bloods), current-act form (last 10 / 20), per-agent and per-map tables, best / worst agent and map (3+ games), rank across acts with act boundaries, and the full match list. Pure aggregation: `shared/lifetime.ts`. This release started lifetime lookups on row click and added opponents to Live when the game provided their roster.
- **Hide-name handling in 1.3.** This release displayed "Hidden", the agent, level, and the rank badge supplied by the game for players the match marked incognito. Version 2.5.1 added an explicit current and peak rank lookup for these rows.
- **Store archive: past bundles and a daily-shop calendar.** Every featured bundle (`bundles.json`) and every daily shop + night market per account and day (`shop-history.json`) is kept forever, merged, never overwritten; every price seen also goes to `prices.json`. Store → **Past bundles** lists them (art, every item incl. cards/buddies, exact base and discounted prices, dates seen, which account). Store → **History** is a month calendar per account: four tier-tinted thumbnails and the day's VP per day, a marker for night market days, a star when a watchlist skin showed up, a dash for days not captured, arrow / Page Up / Page Down keys. Click a day for its skins (opens the skin sheet), prices, night market discounts and what you own now. Search highlights every day a skin appeared ("Horizon Vandal · seen 14 times · last Nov 6"); the skin sheet says how often a skin was seen. Stats: days captured, most repeated skin, highest-value day, watchlist days. Shops are keyed by their rotation date (UTC, from the time left), never local midnight. A new bundle gives a toast + Windows notification (notifications setting respected).
- **Store fetch cadence.** A minute after every daily / bundle / night-market rotation, at least hourly, on start, when tokens appear, and after a game update — for every signed-in account (one after another, through the pd rate limiter; the active account through the normal store). After a game update SexyVal also refreshes the valorant-api catalog and bundle names and re-runs the wiki price scrape once per game version into the user data folder (`skin-prices.json`; the bundled list stays the fallback, a thin result never replaces a good list). Files that fail to parse are kept as `<name>.corrupt-<timestamp>.json`; a failed write is retried and the in-memory copy kept.
- **Stretch (Settings → Stretch).** See [Stretched resolution](docs/TECHNICAL.md#stretched-resolution).
- **Boost (Settings → Boost).** See [Game boost](docs/TECHNICAL.md#game-boost).
- **Fix: launch at startup is now on by default.** `launchAtStartup` defaulted to `false` and was only pushed to Windows' login items when the setting *changed*, so the default never actually registered. Fresh installs and upgrades from before this change now get it turned on once (a `settingsVersion` migration — `shared/settingsMigration.ts`); after that, whatever you pick sticks. Every start also re-syncs Windows' login item to the setting, so a moved install folder or an updated install path can't silently disable it.

## What changed in 1.2

**Queue detection and 1 s sync.** A new `queue` phase: when there is no pregame or core-game match, the loop reads your party (`parties/v1/players/{puuid}` → `CurrentPartyID`, cached until a party call returns 404, then `parties/v1/parties/{id}`); `State: MATCHMAKING` means you're queuing. Live shows "In queue · Competitive" with the time since `QueueEntryTime`; the header chip and tray say "In queue". Queue and agent select tick every **1 s** on their own cadence (the poll-rate setting and its 2–30 s clamp no longer apply there); menus and running matches keep the poll setting. A 429/5xx backoff always wins over the fast cadence. On top of polling, SexyVal listens to the Riot Client's local WebSocket (`wss://127.0.0.1:{lockfile port}`, Basic `riot:{password}`, `[5, "OnJsonApiEvent"]`) and polls at once on any `ares-parties` / `ares-pregame` / `ares-core-game` event, reconnecting with backoff when the client restarts. Events that arrive during a backoff are dropped. The map is pushed to the screen the moment `MapID` appears, without the 80 ms debounce.

**Overlay: map + side, "Match found", fullscreen check.** The agent-select pill now shows the map (name and its small list image) next to the starting side; modes without sides show the map alone. When the queue pops it appears at once with "Match found" (Settings toggle, on by default). It re-claims the top of the z-order (`setAlwaysOnTop('screen-saver')` + `moveTop()`) every time it is shown. SexyVal reads Valorant's `GameUserSettings.ini` (read-only, see below); if the game is in exclusive Fullscreen and the overlay is on, it shows a one-time toast and a note in Settings: "Valorant is in Fullscreen. Switch Display Mode to Windowed Fullscreen to see the overlay."

**Prices: a bundled price list, approximations for newer skins.** The 1.1 tier tables are gone. Every skin's price now comes from, best first:
1. your own store (daily, night market, bundles; remembered in `prices.json`): "Price as shown in your store";
2. HenrikDev store offers (`api.henrikdev.xyz/valorant/v1|v2/store-offers`, optional key in Settings → Accounts, cached in `offers.json` per game version or 24 h);
3. **the bundled price list** `shared/data/skin-prices.json`: 686 skins, scraped on 5 Nov 2026 from the "Store" table of every weapon page on the Valorant wiki (`node scripts/scrape-prices.mjs` rebuilds it), matched to valorant-api.com skins by name; it covers 686 of the 860 skins that are sold;
4. contract rewards keep their source ("Battle Pass · …");
5. **approximations (≈, muted)** for skins newer than the list: the price the rest of its collection sells for, else the usual price of its edition (the median of listed prices for that tier, guns and melee apart). The skin sheet says it is approximate, and a price seen in your store replaces it;
6. otherwise "Price not available" (nothing to go on; none on today's catalog).

On the current catalog that is 670 skins from the list, 531 contract rewards and 169 approximations (137 of them VCT team Classics, which are sold only inside team capsules). HenrikDev's own OpenAPI spec (checked 5 Nov 2026) documents `store-offers` as *"Removed by Riot. This endpoint unconditionally returns 404 with RiotImplementationRemoved."*, so that source is empty today; its client stays in place in case it returns. Weapon credit costs in Hub come from the game files (`shopData.cost`); melee shows no cost.

**Overlay look.** The pill is now a minimal AMOLED panel: a solid black rectangle with a 1 px hairline border, the map image large on the left, the map name, and "Attack first" / "Defense first" in red or blue with "Starting side" under it. No gradients, glow or shadow; it fades in with a 4 px drop (200 ms).

**Friends.** The Riot Client's chat reports a "product" for every online friend, and for someone who only has the Riot Client open it is often `riot_client` or even `league_of_legends`. Hub used to print that as "Playing riot_client". Now only a Valorant presence gives a status (In menus, In queue, Agent select, In game 7-5); anything else is "Online", "Away" or "On Riot Mobile", and when a friend has several presences the Valorant one wins.

**Players in Live.** Every visible player row (allies in agent select, both teams in game) shows current rank, peak rank, **SV Score** and the last-5 pips, with an "Open on tracker.gg" button. Rows are compact by default (one line; details in tooltips). Click a row, or Enter/Space, to expand it in place: rank names + RR, peak + the act it was reached in, the SV Score breakdown, the last five matches, tracker.gg. Esc or another click closes it; one open row per team. The Live header has **Auto / Compact / Detailed** (remembered); Auto is compact when the Live area is under 1100 px wide or a 10-player match is on screen. Expanding animates the measured height (220 ms open, 170 ms close, `expo.out`; content fades in 60 ms after the height starts; rows below slide), rank icons scale with a transform, and `prefers-reduced-motion` swaps instantly. Players marked incognito used the basic row with the rank badge supplied by the game.

## What changed in 1.1

Three pipelines were broken against the live API (release 13.09) while the old mock still answered, so nothing flagged them. The mock now mirrors production, including the 404s.

| Symptom | Cause | Fix |
| --- | --- | --- |
| Loadout never loaded | `personalization/v2/.../playerloadout` returns 404; the game uses **v3**, where `Sprays` became `ActiveExpressions` | GET/PUT v3 (v2 kept as fallback). Apply re-reads the live loadout first and merges only your edits into Riot's own object, so unknown fields survive. Verified on a live account: read, and a no-op write (Version 172 → 173, content identical). |
| "Price unknown" on almost every skin | `store/v1/offers/` returns 404 and the error was swallowed | Price book: exact prices seen in your store are remembered (`prices.json`); contract rewards say where they come from ("Battle Pass · Season 2026 Act III"). 1.1 filled the rest with a tier price; 1.2 replaces that with a bundled price list (see above). |
| Videos slow or never starting | Videos are 1080p, 3–147 MB (median ~22 MB). With "Cache videos" on, the whole file was downloaded into memory before the first byte, and hover previews did the same | Range streaming with upstream cancel; hover previews (`?p=1`) are never cached and capped at two; deliberate plays are tee'd to disk only when complete, with an LRU size limit (Settings). |

Also: valorant-api.com refreshes are keyed to the game version and tolerate a failing endpoint; the store is fetched with v3 first (what the game calls).

The interface was rebuilt: true-black (AMOLED) ground, Archivo (variable, set expanded) for titles and numbers with Geist for UI text, Phosphor icons, tier colour used only as light behind the renders, a sliding-highlight sidebar, popover selects, a skin sheet whose render travels from its tile (View Transitions), and a custom video player. Design and motion guidance came from the project skills in `.claude/skills`.
