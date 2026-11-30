// Which valorant-api.com image shows a skin, and how SexyVal recognises Riot's placeholder art. Pure, no network:
// used by the store (main/services/assets.ts), the catalog (main/services/catalog.ts), the image protocol
// (main/protocol.ts) and the web store snapshot (main/services/valWebSync.ts), and meant to be copied as-is by the
// yoshik.xyz/val Worker wherever it resolves a skin's image itself (its own store refresh).
//
// Riot gives some skins a grey "X" placeholder as their own `displayIcon`: Luxe Knife, Prime Guardian, Sovereign
// Guardian and Sovereign Marshal on 30 Nov 2026, plus Luxe Knife's base chroma `displayIcon`. It is the same
// 512x512 PNG every time, so it is recognised by its bytes wherever it turns up. The base level's `displayIcon`
// and the base chroma's `fullRender` were the real gun for all 1,396 store skins; the skin's own `displayIcon` is
// only the last resort (for Luxe Judge it is even a different, red render while the skin is blue).

/** The parts of a valorant-api.com /v1/weapons/skins entry this reads. */
export interface RawSkinArt {
  displayIcon?: string | null;
  levels?: { displayIcon?: string | null }[] | null;
  chromas?: { fullRender?: string | null }[] | null;
}

/** Every picture of the skin's base look, best first, no repeats: base level icon, base chroma render, skin icon. */
export function skinArtCandidates(s: RawSkinArt | null | undefined): string[] {
  const out: string[] = [];
  for (const u of [s?.levels?.[0]?.displayIcon, s?.chromas?.[0]?.fullRender, s?.displayIcon]) {
    if (typeof u === 'string' && u && !out.includes(u)) out.push(u);
  }
  return out;
}

/** The skin as it looks at its base level (the first candidate). */
export function skinArt(s: RawSkinArt | null | undefined): string | undefined {
  return skinArtCandidates(s)[0];
}

/**
 * A catalog skin's base-look pictures, best first: its icon, then its base level icon and base variant render
 * (in catalogs cached by any version, so an old icon still has fallbacks). What the screens hand to <Img alts>.
 */
export function catalogSkinArt(s: { icon?: string; levels?: { icon?: string }[]; chromas?: { render?: string }[] } | null | undefined): string[] {
  const out: string[] = [];
  for (const u of [s?.icon, s?.levels?.[0]?.icon, s?.chromas?.[0]?.render]) {
    if (typeof u === 'string' && u && !out.includes(u)) out.push(u);
  }
  return out;
}

/** The first source that is set and hasn't failed yet (404, refused placeholder, broken file); undefined when none is left. */
export function firstWorking(sources: (string | null | undefined)[], failed: ReadonlySet<string>): string | undefined {
  return sources.find((u): u is string => typeof u === 'string' && u !== '' && !failed.has(u));
}

/**
 * Images Riot ships in place of real art, by exact size and SHA-256 (hex). Never shown, never uploaded: the image
 * protocol answers 404 for them so the next candidate is used. Add an entry if Riot starts using another one.
 */
export const PLACEHOLDER_ART: readonly { bytes: number; sha256: string; what: string }[] = [
  { bytes: 14515, sha256: '6e236924d463ed12aba89c6b5c3dec87f35aeb57aac8b9068fe96377d113de8f', what: 'grey X on dark grey, 512x512' },
];

/** Cheap first check (no hashing): only files of a placeholder's exact size can be one. */
export const mayBePlaceholderArt = (bytes: number): boolean => PLACEHOLDER_ART.some((p) => p.bytes === bytes);
