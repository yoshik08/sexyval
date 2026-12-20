/**
 * tracker.gg profile link for a Riot ID. SexyVal only opens this page in the browser; it never
 * fetches anything from tracker.gg. Null for anything that isn't a plausible Riot ID.
 */
export function trackerUrl(name: string | undefined, tag: string | undefined): string | null {
  const n = (name ?? '').trim();
  const t = (tag ?? '').trim();
  if (!n || !t || n.length > 32 || t.length > 16 || n.includes('#') || t.includes('#')) return null;
  return `https://tracker.gg/valorant/profile/riot/${encodeURIComponent(`${n}#${t}`)}/overview`;
}

export function recentTrackerEstimate(matches: readonly { trs?: number }[]): number | undefined {
  const scores = matches.flatMap(m => m.trs == null ? [] : [m.trs]);
  return scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : undefined;
}
