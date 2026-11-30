// Recognises Riot's placeholder art by its bytes (shared/skinArt.ts PLACEHOLDER_ART) and picks, from a skin's
// candidate pictures, the first one that is a real image. Used by the svasset:// image protocol (never shows a
// placeholder) and by the web store snapshot (never uploads one).
import crypto from 'node:crypto';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { PLACEHOLDER_ART, mayBePlaceholderArt } from '../shared/skinArt';
import { httpBinary } from './riot/http';

/** true when these bytes are one of Riot's placeholder images. */
export function isPlaceholderArt(data: Uint8Array): boolean {
  if (!mayBePlaceholderArt(data.byteLength)) return false;
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  return PLACEHOLDER_ART.some((p) => p.bytes === data.byteLength && p.sha256 === sha);
}

/** Where svasset:// keeps an image on disk: one file per URL (sha1 of the URL + its extension). */
export function assetCacheFile(cacheDir: string, remote: URL): string {
  const key = crypto.createHash('sha1').update(remote.href).digest('hex');
  return path.join(cacheDir, key + (path.extname(remote.pathname) || '.bin'));
}

/** What a picture turned out to be: a real image, a placeholder, or unknown (offline, 404, timeout). */
export type ArtVerdict = 'real' | 'placeholder' | 'unknown';

/** Reads the bytes for a URL: disk cache first (the app has usually shown it already), then the network. */
export type ArtBytes = (url: string) => Promise<Uint8Array | null>;

export function artBytesFrom(cacheDir: string, fetchTimeoutMs = 8000): ArtBytes {
  return async (url) => {
    let remote: URL;
    try {
      remote = new URL(url);
    } catch {
      return null;
    }
    const cached = await fs.readFile(assetCacheFile(cacheDir, remote)).catch(() => null);
    if (cached) return cached;
    const r = await httpBinary(remote.href, { timeoutMs: fetchTimeoutMs }).catch(() => null);
    return r && r.status === 200 ? r.data : null;
  };
}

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
