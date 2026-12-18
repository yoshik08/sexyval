// What a failed store refresh says to the player (Android audit AND-006). It used to show Riot's raw answer:
// "Shop failed: HTTP 503 on /pd/store/v3/storefront/<puuid>. {json}", which put the player's id and Riot's JSON in a
// toast that ran off a phone screen. The technical detail goes to the log; the player reads what happened and what
// SexyVal does next. The saved store stays on screen either way (core/services/shop.ts).
import { NETWORK, plainError } from './plainError';

/** `status` is Riot's HTTP status when there was an answer; `message` the error text otherwise. */
export function storeErrorText(status: number | undefined, message = ''): string {
  if (status === 401 || status === 400 || status === 403) return 'Riot didn’t accept the sign-in for the store just now. SexyVal tries again in a minute.';
  if (status === 404) return 'Riot didn’t return a store for this account. SexyVal tries again in a minute.';
  if (status === 429) return 'Riot is limiting requests right now. SexyVal tries again in a minute.';
  if (status != null && status >= 500) return `Riot’s store is having trouble (error ${status}). SexyVal tries again in a minute.`;
  if (status != null) return `Riot’s store answered with error ${status}. SexyVal tries again in a minute.`;
  if (/not signed in|not authenticated|sign in/i.test(message)) return 'Sign in with Riot to see your store.';
  // Plain reasons from the session or the proxy ("Riot Client not running", "Could not determine region (start
  // Valorant once…)", "SOCKS5 proxy refused…") say what to do; only network failures get the connection advice.
  const plain = plainError(message);
  if (plain === NETWORK || plain === 'Something went wrong. Try again.') return 'Riot’s store couldn’t be reached. Check your connection; SexyVal tries again in a minute.';
  return plain;
}
