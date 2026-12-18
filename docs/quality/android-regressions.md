# Android audit: issues and regression tests

Severity: P0 account crossover / data loss / security / startup crash · P1 broken core feature, auth, store sync ·
P2 incorrect behaviour, lifecycle, major visual or performance · P3 minor UX · P4 polish.

| ID | Sev | Title | Status | Test |
| --- | --- | --- | --- | --- |
| AND-001 | P1 | Self-only pd reads queued across an account switch go out with the other account's token (403 NONSELF_OPERATION) | Fixed | `tests/nonselfQueued.test.ts` |

## AND-001 · NONSELF_OPERATION after a switch, outside the store

- **Repro (vitest against the mock, which now binds tokens to accounts like Riot):** account A active; the pd limiter
  busy (Career page, Live roster); owned items, loadout, contracts, account XP and daily ticket called for A; switch to
  B; the limiter releases. Before the fix all five went out as `…/<A's puuid>…` with B's bearer token: Riot's
  403 NONSELF_OPERATION. The loadout PUT takes the same path, so an Apply pressed for A just before a switch was sent
  with B's token.
- **Root cause:** `RiotApi` builds the URL with `this.me()` when called but reads `session.headers()` when the limiter
  sends. 5ed9025 (2.9.9) re-checked the owner only for storefront and wallet (`storeOwner`).
- **Fix:** `core/riot/api.ts` takes the owner from any self-only pd path (`SELF_ONLY`: store storefront/wallet/
  entitlements, personalization, contracts, daily ticket, account XP) and checks it before every send and resend; a
  changed owner ends the request with `WaitingError('Account changed')` instead of sending it. NONSELF_OPERATION on
  those paths gets the same single shared refresh the store had.
- **Evidence:** test fails before (5 requests for A on B's token), passes after; `storeIdentity`, `storeResume`,
  `coreShop`, `storeSyncSafety` unchanged and green; full `npm run check` green. Desktop: same code path, the Riot Client
  token source switches the same way, so desktop gets the fix too.
