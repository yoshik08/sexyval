// Which valorant-api.com image shows a skin. Pure, no network: used by the store (main/services/assets.ts),
// the catalog (main/services/catalog.ts) and so the web store snapshot, and meant to be mirrored as-is by the
// yoshik.xyz/val Worker wherever it resolves a skin's image itself (its own store refresh).
//
// Riot gives some skins a grey "X" placeholder as their own `displayIcon`. Luxe Knife, for example: its
// weaponskins/…/displayicon.png is a 512x512 X, and so is its base chroma's `displayIcon`. The base level's
// `displayIcon` and the base chroma's `fullRender` are the real gun. So the skin's own `displayIcon` is only
// the last resort, never the first pick.

/** The parts of a valorant-api.com /v1/weapons/skins entry this reads. */
export interface RawSkinArt {
  displayIcon?: string | null;
  levels?: { displayIcon?: string | null }[] | null;
  chromas?: { fullRender?: string | null }[] | null;
}

const url = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The skin as it looks at its base level: base level icon, then base chroma render, then the skin's own icon. */
export function skinArt(s: RawSkinArt | null | undefined): string | undefined {
  if (!s) return undefined;
  return url(s.levels?.[0]?.displayIcon) ?? url(s.chromas?.[0]?.fullRender) ?? url(s.displayIcon);
}
