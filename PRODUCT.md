# Product

<!-- impeccable:product-schema 1 -->

Scope: SexyVal for Android (this record was written for the Android redesign, December 2026). The Windows app shares the product truth below; its own look is the desktop baseline and is not changed by Android work.

Inferred, not interviewed: the owner asked for a total Android redesign and said they would not answer questions ("you have total freedom"). Everything below comes from that request, the README, CLAUDE.md and the docs in `docs/`. Facts marked *(inferred)* are mine.

## Platform

android

## Users

- Valorant players on their phone, away from the PC: checking today's store and Night Market, their rank and last games, mission progress, and who is online. Short, frequent visits, one-handed, often in bed or on the go *(inferred from the request: "ss friendly" store, "ultimate companion")*.
- The same players at the PC during a match, with the phone beside the keyboard: the Live screen shows agent select and every visible player's rank.
- They screenshot and share their store with friends; a store that fits in one screenshot is a stated requirement.

## Product Purpose

A free, ad-free Valorant companion: the daily store (with skin videos), Night Market, bundles, the store history of every day SexyVal has seen, collection, loadout, missions and passes, Agent Mastery, match history with round-by-round analysis, Estimated MMR, party, friends, lineups and 2D replays. Success: opening the app answers "what's in my store, how am I doing, what's next" in one glance, and every deeper feature works on a phone as well as on desktop.

## Positioning

Uses the player's own Riot sign-in and the same endpoints the Riot Client uses, keeps a private archive of every store it has seen across all signed-in accounts, and computes its own round-by-round performance model and Estimated MMR, all on the device with no account, no ads and no telemetry.

## Operating Context

- Capacitor app: React 18 + Tailwind in an Android System WebView, native Kotlin plugins for sign-in, sockets, notifications, the home-screen Store widget and self-updates.
- The phone has no Riot Client: party and Live need Valorant running on the player's PC with the same account; friends come from Riot chat over XMPP.
- Owner's device: OnePlus Nord 4 (360×804 dp, 120 Hz, OLED, gesture navigation, OxygenOS kills background apps aggressively).

## Capabilities and Constraints

- Hard rules in CLAUDE.md bind every change: hidden players stay hidden, never touch the game, no enemy info before the match starts, tokens in memory only, writes only on a button press, never sign an account out on its own, account-switch safety, every endpoint in the mock, defensive parsing, no Riot grey-X art, no analytics.
- Estimates are labelled as estimates (≈, "Estimated MMR").
- Unverifiable Riot actions stay "Not implemented" (accepting invites, transferring leadership).

## Brand Commitments

- Name: SexyVal. Wordmark in `renderer/src/components/Wordmark.tsx`.
- True OLED black (#000) as the background everywhere: an explicit owner requirement for this redesign.
- Owner's standing taste: AMOLED black, Apple-like quiet chrome, Archivo (expanded) for titles and numbers with Geist for text, Phosphor icons (fill = active), tier colour only as light behind renders, no eyebrow labels, prices never "unknown".
- Look: SexyVal's own; behaviour: Android (system Back, edge to edge, 48 dp targets, notifications, widget, share sheet).

## Evidence on Hand

- Real Riot data through the owner's account on the Nord 4; the mock server (`mock/`) for everything else.
- valorant-api.com art for skins, agents, maps, ranks and cards.
- No testimonials, user counts or ratings exist; none may be invented.

## Product Principles

1. One glance answers the question: the first screen of every tab holds its answer without scrolling.
2. Screenshot-ready: a store, a rank card or a match should fit one phone screen and look good shared.
3. Phone first, not desktop shrunk: dense, thumb-reachable, no hover, no desktop-only wording.
4. Truthful: cached data says how old it is, estimates say they are estimates, missing data falls back instead of guessing.

## Accessibility & Inclusion

Respect the system font size and Remove animations (prefers-reduced-motion); 48 dp touch targets; text contrast at least 4.5:1 on black.
