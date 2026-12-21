/** Explicit allowlist. Vault, user archives, settings, presets, spending, sign-ins and local lineups stay outside. */
export function cacheGroup(path: string): string | undefined {
  const [dir, group] = path.split('/');
  if (dir === 'views' && ['Players', 'Matches', 'Missions', 'Collection', 'Social', 'Replays', 'Lineups'].includes(group)) return group;
  if (['assets', 'catalog', 'skin-prices.json', 'offers.json', 'content-names.json', 'fx.json'].includes(dir)) return 'Catalog';
  if (dir === 'store-cache.json') return 'Store';
  if (dir === 'lineup-library') return 'Lineups';
  if (dir === 'replays') return 'Replays';
  if (['last5-index.json', 'last5-summaries-v1.json', 'rank-cache.json'].includes(dir)) return 'Players';
  return undefined;
}

export interface StoredFile { path: string; bytes: number; used: number; group: string }
export function evict(entries: StoredFile[], budget: number, clear?: string) {
  let bytes = entries.reduce((n, e) => n + e.bytes, 0);
  const drop: string[] = [];
  const sorted = entries.slice().sort((a, b) => a.used - b.used);
  for (const e of sorted) {
    if (clear === 'all' || clear === e.group) {
      drop.push(e.path);
      bytes -= e.bytes;
    }
  }
  if (bytes > budget) {
    const cleared = new Set(drop);
    for (const e of sorted) {
      if (cleared.has(e.path)) continue;
      drop.push(e.path);
      bytes -= e.bytes;
      if (bytes <= budget) break;
    }
  }
  return drop;
}
