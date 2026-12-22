import { net, protocol } from 'electron';
import path from 'node:path';
import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import { httpBinary } from './riot/http';
import { log } from './log';
import { assetCacheFile, isPlaceholderArt } from './artGuard';
import type { VideoStore } from './videoStore';
import type { DiskCache } from './services/diskCache';
import { writeFileAtomic } from './paths';

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' svasset: svlocal: data:",
  "media-src 'self' svvideo:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
    { scheme: 'svasset', privileges: { standard: true, secure: true, supportFetchAPI: true } },
    { scheme: 'svvideo', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
    { scheme: 'svlocal', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
};

/** app://sexyval/... serves the built renderer with a strict CSP header. */
export function handleApp(rendererDir: string): void {
  protocol.handle('app', async (req) => {
    const url = new URL(req.url);
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.normalize(path.join(rendererDir, rel));
    // Separator included: a bare prefix check would also admit a sibling folder like "renderer-old".
    if (!file.startsWith(path.normalize(rendererDir) + path.sep)) return new Response('forbidden', { status: 403 });
    try {
      const data = await fs.readFile(file);
      return new Response(data, {
        headers: { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': CSP },
      });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
}

const inflight = new Map<string, Promise<{ data: Buffer; type: string } | 'placeholder' | null>>();
/** Placeholder URLs already logged this run (one line per URL, not one per tile). */
const placeholderLogged = new Set<string>();

/**
 * Riot's placeholder art (shared/skinArt.ts) is answered with 404 and no image, never cached: <Img> then moves on
 * to the skin's next candidate picture instead of showing a grey X.
 */
function placeholderResponse(remote: URL): Response {
  if (!placeholderLogged.has(remote.pathname)) {
    placeholderLogged.add(remote.pathname);
    log.info('asset image is Riot’s placeholder art, not shown', remote.pathname);
  }
  return new Response('placeholder art', { status: 404, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
}

/** svasset://img/<base64url> -> media.valorant-api.com image, cached on disk. */
export function handleAssets(cacheDir: string, index?: DiskCache): void {
  protocol.handle('svasset', (req) => serveAsset(req, cacheDir, index));
}

/** The svasset:// handler (exported for tests). */
export async function serveAsset(req: Request, cacheDir: string, index?: DiskCache): Promise<Response> {
  let remote: URL;
  try {
    const id = new URL(req.url).pathname.slice(1);
    remote = new URL(Buffer.from(id, 'base64url').toString('utf8'));
  } catch {
    return new Response('bad', { status: 400 });
  }
  // valorant-api.com game art; blitz-cdn.blitz.gg for lineup thumbnails and map layouts (Lineups screen).
  if (remote.protocol !== 'https:' || !(remote.hostname === 'valorant-api.com' || remote.hostname.endsWith('.valorant-api.com') || remote.hostname === 'blitz-cdn.blitz.gg')) {
    return new Response('forbidden host', { status: 403 });
  }
  const key = crypto.createHash('sha1').update(remote.href).digest('hex');
  const ext = path.extname(remote.pathname) || '.bin';
  const file = assetCacheFile(cacheDir, remote);
  const type = MIME[ext] ?? 'image/png';
  const cached = await fs.readFile(file).catch(() => null);
  // An empty file is a save cut short: downloaded again below.
  if (cached?.length) {
    index?.touch(file);
    if (!isPlaceholderArt(cached)) return new Response(cached, { headers: { 'Content-Type': type, 'Cache-Control': 'max-age=31536000' } });
    await fs.rm(file, { force: true }).catch(() => undefined); // cached before 2.4.2: drop it
    index?.gone(file);
    return placeholderResponse(remote);
  }
  let p = inflight.get(key);
  if (!p) {
    p = (async () => {
      // One retry: the CDN occasionally resets a connection under a burst of grid thumbnails.
      let r = await httpBinary(remote.href).catch(() => null);
      if (!r || r.status >= 500) r = await httpBinary(remote.href);
      if (r.status !== 200) return null;
      if (isPlaceholderArt(r.data)) return 'placeholder' as const;
      // Saved behind the answer: a full disk or a locked file must never cost the picture.
      const { data } = r;
      void writeFileAtomic(file, data).then(() => index?.wrote(file, data.length), (e) => log.warn('asset image not saved', (e as NodeJS.ErrnoException).code ?? e));
      return { data, type: r.type };
    })()
      .catch((e) => {
        log.warn('asset image failed', remote.pathname, e);
        return null;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  const got = await p;
  if (got === 'placeholder') return placeholderResponse(remote);
  if (!got) return new Response('unavailable', { status: 502 });
  return new Response(got.data, { headers: { 'Content-Type': got.type, 'Cache-Control': 'max-age=31536000' } });
}

// ---------- videos (main/videoStore.ts) ----------

export const MB = 1024 * 1024;
// streamedVideo URLs from valorant-api.com point at Riot's CDN.
// blitz-cdn-videos.blitz.gg: community lineup clips (Lineups screen).
const videoHostOk = (h: string) => h === 'valorant.dyn.riotcdn.net' || h === 'valorant-api.com' || h.endsWith('.valorant-api.com') || h === 'blitz-cdn-videos.blitz.gg';

/** Chromium's own HTTP cache is skipped: it would keep a second copy of every clip outside the cache limit. */
export const fetchVideo = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => net.fetch(url, { ...init, cache: 'no-store' } as RequestInit);

/** svvideo://v/<base64url>[?p=1][&r=1] -> the clip, saved or streamed; ?p=1 marks a hover preview, r=1 a retry after a playback error. */
export function handleVideos(store: VideoStore): void {
  protocol.handle('svvideo', async (req) => {
    let remote: URL;
    let query: URLSearchParams;
    try {
      const u = new URL(req.url);
      query = u.searchParams;
      remote = new URL(Buffer.from(u.pathname.slice(1), 'base64url').toString('utf8'));
    } catch {
      return new Response('bad', { status: 400 });
    }
    if (remote.protocol !== 'https:' || !videoHostOk(remote.hostname)) return new Response('forbidden host', { status: 403 });
    return store.serve(remote.href, { range: req.headers.get('range'), preview: query.get('p') === '1', fresh: query.get('r') === '1', signal: req.signal });
  });
}

/** svlocal://img/<file> -> user-added lineup images in one folder only. */
export function handleLocal(dir: string): void {
  protocol.handle('svlocal', async (req) => {
    const name = path.basename(decodeURIComponent(new URL(req.url).pathname));
    if (!/^[a-z0-9-]+\.(png|jpe?g|gif|webp)$/i.test(name)) return new Response('bad', { status: 400 });
    try {
      const data = await fs.readFile(path.join(dir, name));
      const ext = path.extname(name).toLowerCase();
      const type = ext === '.png' ? 'image/png' : ext === '.gif' ? 'image/gif' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return new Response(data, { headers: { 'Content-Type': type } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
}
