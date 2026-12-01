// Recognises Riot's placeholder art by its bytes (shared/skinArt.ts PLACEHOLDER_ART) and picks, from a skin's
// candidate pictures, the first one that is a real image. Used by the image protocols (never show a placeholder)
// and by the web store snapshot (never uploads one). Where the bytes come from is the shell's business (ArtBytes).
import { PLACEHOLDER_ART, mayBePlaceholderArt } from '../shared/skinArt';
import { sha256Hex } from '../shared/sha256';

/** true when these bytes are one of Riot's placeholder images. */
export function isPlaceholderArt(data: Uint8Array): boolean {
  if (!mayBePlaceholderArt(data.byteLength)) return false;
  const sha = sha256Hex(data);
  return PLACEHOLDER_ART.some((p) => p.bytes === data.byteLength && p.sha256 === sha);
}

/** What a picture turned out to be: a real image, a placeholder, or unknown (offline, 404, timeout). */
export type ArtVerdict = 'real' | 'placeholder' | 'unknown';

/** Reads the bytes for a URL: disk cache first (the app has usually shown it already), then the network. */
export type ArtBytes = (url: string) => Promise<Uint8Array | null>;

/** Real image, placeholder, or unknown. Only an image that arrived and isn't a placeholder counts as real. */
export async function artVerdict(url: string, bytes: ArtBytes): Promise<ArtVerdict> {
  const data = await bytes(url).catch(() => null);
  if (!data || data.byteLength === 0) return 'unknown';
  return isPlaceholderArt(data) ? 'placeholder' : 'real';
}

/**
 * The first candidate that is a real image. Unknown ones (offline) are skipped while a later candidate proves
 * real; if none can be checked, the first candidate that is not a known placeholder is kept (never a placeholder,
 * never nothing just because the network blinked). Returns undefined only when every candidate is a placeholder.
 */
export async function pickRealArt(candidates: (string | undefined)[], bytes: ArtBytes): Promise<string | undefined> {
  const list = candidates.filter((u, i): u is string => !!u && candidates.indexOf(u) === i);
  let firstUnknown: string | undefined;
  for (const u of list) {
    const v = await artVerdict(u, bytes);
    if (v === 'real') return u;
    if (v === 'unknown') firstUnknown ??= u;
  }
  return firstUnknown;
}
