import type { Settings } from '../../../shared/types';

// Remote art/video URLs -> the platform's media paths (CSP allows only these). Desktop: the main-process
// protocols. Android: the native shell's intercepted /_sv/ paths, set once by mobile/ before the first render.
function b64url(s: string): string {
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let base = { img: 'svasset://img/', video: 'svvideo://v/' };
export function setMediaBase(b: { img: string; video: string }): void {
  base = b;
}

export function img(url?: string | null): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('svasset:') || url.startsWith('svlocal:') || url.startsWith(base.img)) return url;
  return `${base.img}${b64url(url)}`;
}

/**
 * `preview: true` marks a hover preview: the main process finishes and keeps its clip only once it has been watched
 * for a moment (main/videoStore.ts), so skimming a grid cannot flood the connection. `fresh`: a retry after a playback
 * error, so the saved copy is suspect.
 * On Android a hold (350 ms) is deliberate too: given settings, it may populate the cache like the sheet.
 */
export function video(url?: string | null, opts: { preview?: boolean; fresh?: boolean; settings?: Pick<Settings, 'cacheVideos' | 'videoCacheMaxMb' | 'dataSaver'> | null } = {}): string | undefined {
  if (!url) return undefined;
  const path = `${base.video}${b64url(url)}`;
  // MainActivity forwards path segments only. Only a deliberate play (with settings) may populate the native cache.
  const s = opts.settings;
  if (base.video === '/_sv/video/' && s) {
    const cached = `${path}/${s.dataSaver || !s.cacheVideos ? 0 : s.videoCacheMaxMb}`;
    return opts.preview ? `${cached}?p=1` : cached;
  }
  return opts.preview ? `${path}?p=1` : opts.fresh && base.video !== '/_sv/video/' ? `${path}?r=1` : path;
}

export function warmVideo(src: string, settings: Pick<Settings, 'dataSaver'> | null): void {
  if (!settings || settings.dataSaver || base.video !== '/_sv/video/') return;
  // The native handler shares this small initial range with the hold preview and the sheet.
  void fetch(`${video(src)}/warm`, { headers: { Range: 'bytes=0-65535' } })
    .then((r) => r.body?.cancel())
    .catch(() => undefined);
}

/** Only one video plays at a time across the app. */
let current: HTMLVideoElement | null = null;
const playbackSubs = new Set<() => void>();
/** Conservative on purpose (claimed, not necessarily mid-frame): the auto-updater treats "maybe playing" as "don't interrupt". */
export function isVideoPlaying(): boolean {
  return current !== null;
}
export function onPlaybackChange(fn: () => void): () => void {
  playbackSubs.add(fn);
  return () => playbackSubs.delete(fn);
}
export function claimPlayback(el: HTMLVideoElement): void {
  if (current && current !== el) current.pause();
  current = el;
  playbackSubs.forEach((s) => s());
}
export function releasePlayback(el: HTMLVideoElement): void {
  if (current === el) {
    current = null;
    playbackSubs.forEach((s) => s());
  }
}

/** Stops a <video> and drops its connection. Pausing alone leaves the download running. */
export function unloadVideo(el: HTMLVideoElement | null): void {
  if (!el) return;
  el.pause();
  el.removeAttribute('src');
  el.load();
  releasePlayback(el);
}
