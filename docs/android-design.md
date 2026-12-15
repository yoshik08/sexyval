# SexyVal Android design spec

Use this spec with the [Android port plan](android-port.md) and the [repo instructions](../CLAUDE.md). The native shell lives in `android/`, its web entry and bridge in `mobile/`, and the shared UI in `renderer/`. Live screens below describe the app once their spike in the port plan (B10) has passed; until then build them against mock fixtures and show the existing cached and unavailable states.

## 2.0 redesign (2026-12-15)

Android 2.0 replaced the "exact copy of the desktop look" brief below with a phone app on the same tokens (owner: total redesign, OLED black). Where this section and C0–C12 disagree, this section wins.
- **Navigation:** Home · Store · Live · Career · More. Collection and Loadout are More tiles; Career is the phone's Profiles.
- **Screens built for the phone** live in `renderer/src/mobile/`: compact headers (26 px Archivo, a black blur and hairline once scrolled), cards on `#0c0c0e` with a white/7 ring, chip rails and underline tabs instead of the desktop Segmented.
- **Screenshot rule:** the daily store (2 × 2 `SkinCard`) and Night Market (3 × 2) fit one 360 × 800 screen with wallet, date, account and reset time. Share draws the same composition as a picture.
- The black navigation bar (`bg-black/86`, blur, hairline) replaces `.material-thick` on phone chrome.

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
- **Spending:** 2-column stat cards (spent ₹, VP bought, account value, Battle Passes), per-year bars, then the purchase list (date, amount with original currency, Riot's method name, VP; long-press → Mark refunded / Remove). "Fetched 2 h ago · Refresh" row; **Sign in on Riot's page** opens the native Riot page sheet (port plan B3 `RiotPage`). FAB **Add purchase**; Paste text and Export CSV (share sheet) in the overflow menu. Paste, export and adding by hand work in every state, signed in or not.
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
- **In game:** compact hero (140 dp), "Copy names" in the overflow, then **Your team** and **Enemy team** panels stacked, team dot `def` / `atk`, sticky team headers. Rows use `.ig-cols` at ≤ 460 px (player · ranks 56 · SV 36 · pips 66). Tap a row → inline expansion: current and peak rank, the 7-stat strip wrapped 4 + 3, last five matches, the lifetime line, **Estimated MMR** and **Full profile** buttons (they push onto Live's stack). Use "Hidden" when a player's name is withheld and lay out the available fields according to the [Live and profile rules](../CLAUDE.md#hard-rules-both-apps).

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
| Match (ongoing) | "Pearl · Attack first" · "Agent select", countdown chronometer, accent `atk`/`def`. Closes on the next phase. | `live` |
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
- Real-phone QA follows the USB checklist in [the port plan](android-port.md#emulator-and-usb-phone-testing): the owner's OnePlus Nord 4 checks launcher widgets, background refresh, notifications, gesture navigation and predictive Back.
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
