// The last few players looked up by Name#TAG, per signed-in account (Career on both apps).
const key = (owner?: string) => 'sv:recentLookups:' + owner;

export function recentLookups(owner?: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key(owner)) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function addLookup(owner: string | undefined, label: string): string[] {
  const next = [label, ...recentLookups(owner).filter((x) => x.toLowerCase() !== label.toLowerCase())].slice(0, 6);
  try {
    localStorage.setItem(key(owner), JSON.stringify(next));
  } catch {
    // storage full: the list is a convenience
  }
  return next;
}
