// A player's match list kept on the device, beyond Riot's history window (Android 3.0). Riot's match history keeps
// only recent games; every page SexyVal reads is recorded here, so Career can keep scrolling past Riot's end with
// matches whose details are already saved, without asking Riot for the list again. Ids, start times and queues only.

export interface ArchivedMatch {
  id: string;
  t: number;
  q: string;
}

/** Newest first; enough for years of play at a few hundred bytes per thousand matches. */
export const ARCHIVE_MAX = 5000;

/** Adds the matches in one Riot history answer (`History[]`) to what's kept. Newest first, no duplicates. */
export function recordHistory(kept: readonly ArchivedMatch[], history: any): ArchivedMatch[] {
  const list: any[] = Array.isArray(history?.History) ? history.History : [];
  const by = new Map(kept.map((m) => [m.id, m]));
  let changed = false;
  for (const h of list) {
    if (!h || typeof h.MatchID !== 'string' || !h.MatchID) continue;
    const t = Number(h.GameStartTime) || 0;
    const q = typeof h.QueueID === 'string' ? h.QueueID : '';
    const old = by.get(h.MatchID);
    if (old && old.t === t && old.q === q) continue;
    by.set(h.MatchID, { id: h.MatchID, t: t || old?.t || 0, q: q || old?.q || '' });
    changed = true;
  }
  if (!changed) return kept as ArchivedMatch[];
  return [...by.values()].sort((a, b) => b.t - a.t).slice(0, ARCHIVE_MAX);
}

/**
 * One page of kept matches older than `before` (the oldest match Riot still returned), in the given queue ('' = all).
 * `offset` counts kept matches already shown past Riot's end.
 */
export function archivePage(kept: readonly ArchivedMatch[], opts: { before: number; queue?: string; offset: number; size: number }): { ids: string[]; done: boolean } {
  const q = (opts.queue ?? '').toLowerCase();
  const older = kept.filter((m) => m.t > 0 && m.t < opts.before && (!q || m.q.toLowerCase() === q));
  const ids = older.slice(opts.offset, opts.offset + opts.size).map((m) => m.id);
  return { ids, done: opts.offset + ids.length >= older.length };
}

/** The oldest start time in a Riot history answer, or undefined when it has none. */
export function oldestIn(history: any): number | undefined {
  const list: any[] = Array.isArray(history?.History) ? history.History : [];
  const ts = list.map((h) => Number(h?.GameStartTime)).filter((t) => Number.isFinite(t) && t > 0);
  return ts.length ? Math.min(...ts) : undefined;
}

/**
 * Where Riot's list ended when only its length is known: the start time of the `index`-th newest kept match in the
 * queue (everything Riot returned is kept), so what follows it is older than anything already shown.
 */
export function endFromKept(kept: readonly ArchivedMatch[], queue: string | undefined, index: number): number {
  const q = (queue ?? '').toLowerCase();
  const list = kept.filter((m) => m.t > 0 && (!q || m.q.toLowerCase() === q));
  return index <= 0 ? Number.MAX_SAFE_INTEGER : list[index - 1]?.t ?? 0;
}
