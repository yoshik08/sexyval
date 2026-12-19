/** A missing token alone does not mean a first install. */
export function accountScreen(recovery: boolean, accounts: readonly unknown[]) {
  return recovery && accounts.length === 0 ? 'welcome' : 'accounts';
}
