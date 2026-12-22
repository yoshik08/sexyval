// What a desktop screen looked like when you left it (filters, loaded pages, its own scroll position), so coming back
// or stepping back paints it as it was. Memory only, for this run; keys start with the account they belong to, and
// "Clear cache" and an account switch empty it (lib/rpcMemory.ts clearMemory).
const MAX = 40;
const kept = new Map<string, unknown>();

export function recall<T>(key: string): T | undefined {
  return kept.get(key) as T | undefined;
}

export function keep(key: string, value: unknown): void {
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > MAX) kept.delete(kept.keys().next().value!);
}

export function clearScreens(): void {
  kept.clear();
}
