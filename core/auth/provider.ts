// What the app needs from Sign in with Riot, whichever shell runs it: desktop's AccountManager (Electron windows
// and partitions, main/auth/accounts.ts) or Android's RiotAccounts (the RiotNative plugin, mobile/live/accounts.ts).
import type { AccountInfo } from '../../shared/features';
import type { ValCookie } from '../../shared/valWeb';
import type { SignInProvider } from '../riot/session';
import type { SignedInAccounts } from '../services/storeSync';

export interface SignedInRef {
  id: string;
  puuid: string;
  region: string;
  label: string;
}

export interface AccountsProvider extends SignInProvider, SignedInAccounts {
  /** The accounts file can't be written (Settings shows it). */
  readonly storageReadOnly?: boolean;
  list(): AccountInfo[];
  /** Riot's page; null when the user closed it. */
  add(): Promise<AccountInfo | null>;
  switchTo(id: string): void;
  remove(id: string): Promise<void>;
  signInAgain(id: string): Promise<boolean>;
  retry(id: string): Promise<boolean>;
  activeSignIn(): SignedInRef | null;
  signInByPuuid(puuid: string): (SignedInRef & { status: AccountInfo['status'] }) | null;
  /** The account's Riot SSO cookies, only for the consent-gated yoshik.xyz/val upload (CLAUDE.md rule 4). */
  ssoCookies(id: string): Promise<ValCookie[]>;
  /** The cookie jar Riot's purchase-history page uses for this account's saved sign-in. */
  jarFor(id: string): string;
  stop(): void;
}
