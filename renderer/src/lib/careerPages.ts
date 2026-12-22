// How far down Career was loaded, kept across restarts: match ids and Riot's cursor only. The rows come back from this
// PC (profile:known), so a long list is there again without asking Riot for it. Keys start with the account.
const KEY = 'career-pages-v1';
const MAX_PLAYERS = 6;
/** Beyond this the list simply loads on from here. */
const MAX_IDS = 200;

export interface Pages {
  ids: string[];
  cursor: { nextIndex: number; done: boolean };
}

function read(): Record<string, Pages> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function pagesOf(key: string): Pages | undefined {
  const p = read()[key];
  return p && Array.isArray(p.ids) && Number.isInteger(p.cursor?.nextIndex) ? p : undefined;
}

export function rememberPages(key: string, ids: string[], cursor: Pages['cursor']): void {
  if (ids.length > MAX_IDS) return; // the last remembered depth stays
  const { [key]: _old, ...rest } = read();
  const all = { [key]: { ids, cursor }, ...rest };
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(0, MAX_PLAYERS))));
  } catch {
    // storage full: the list loads page by page again
  }
}

export function forgetPages(): void {
  localStorage.removeItem(KEY);
}
