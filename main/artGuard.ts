// Recognises Riot's placeholder art by its bytes (shared/skinArt.ts PLACEHOLDER_ART) and picks, from a skin's
// candidate pictures, the first one that is a real image. Used by the svasset:// image protocol (never shows a
// placeholder) and by the web store snapshot (never uploads one).
import crypto from 'node:crypto';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { httpBinary } from './riot/http';

// The byte rules are shared with Android (core/artGuard.ts); the disk cache below is the desktop's svasset:// one.
export { artVerdict, isPlaceholderArt, pickRealArt, type ArtBytes, type ArtVerdict } from '../core/artGuard';
import type { ArtBytes } from '../core/artGuard';

/** Where svasset:// keeps an image on disk: one file per URL (sha1 of the URL + its extension). */
export function assetCacheFile(cacheDir: string, remote: URL): string {
  const key = crypto.createHash('sha1').update(remote.href).digest('hex');
  return path.join(cacheDir, key + (path.extname(remote.pathname) || '.bin'));
}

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

