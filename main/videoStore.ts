// Skin videos on disk. They are 1080p H.264, 3-147 MB (median ~22 MB), and many keep their index
// (moov) at the end, so a first play makes a few requests. Fetching that end first, or cancelling and resuming the
// stream around it, was measured on the real CDN (2026-12-22): no faster, and it stalled at times.
//
// Before 3.0 a clip was saved only when the player happened to read one response from the first byte to the last: a
// hover preview was never saved, and closing the detail view early threw the file away. Now one download per clip fills
// a .part file from byte 0, and everyone watching reads from it as it grows: the preview, the detail view it opens
// into, and a replay share that one transfer. Seeking past what has arrived asks the CDN for just that range, while
// the download goes on. When nobody is watching any more it finishes in the background, at most DETACHED_MAX at a time,
// so sweeping the pointer over a grid can't fetch every clip.
//
// Rules: never buffer a whole file; never promote an incomplete one; a disk problem never stops playback.
import { createReadStream, createWriteStream, promises as fs, type WriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseRange } from '../shared/range';
import type { DiskCache } from './services/diskCache';
import { log } from './log';

/** Clips finishing with nobody watching. */
const DETACHED_MAX = 2;
/** Previews streamed straight through (saving off) at once. */
const PREVIEW_MAX = 2;
/** A preview has to be watched this long before its clip is finished in the background. */
const LINGER_MS = 1200;
/** A clip nobody watches steps aside for one somebody waits for, but not so long that the CDN hangs up. */
const YIELD_MS = 15_000;
/** Between a preview closing and the detail view it opened asking for the same clip. */
const HANDOFF_MS = 1500;
/** A read this far past what has arrived waits for the download; further is a seek and gets its own request. */
const NEAR = 3 * 1024 * 1024;
const CHUNK = 256 * 1024;

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>;

export interface VideoStoreOptions {
  dir: string;
  /** Keep what is watched (the setting, unless Data saver is on). */
  saving: () => boolean;
  /** Clips may be finished with nobody watching (not while Valorant runs). */
  background?: () => boolean;
  /** The video half of the cache limit. */
  maxBytes: () => number;
  fetch: Fetch;
  index?: DiskCache;
  lingerMs?: number;
  handoffMs?: number;
}

export interface VideoRequest {
  range: string | null;
  /** A muted hover preview. */
  preview?: boolean;
  /** Retry after a playback error: the saved copy is suspect. */
  fresh?: boolean;
  signal?: AbortSignal | null;
}

export const videoFile = (dir: string, href: string) => path.join(dir, crypto.createHash('sha1').update(href).digest('hex') + '.mp4');

const TYPE = 'video/mp4';
const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Upstream GET with retries for network errors / 5xx / 429 before the first byte. */
async function upstream(get: Fetch, url: string, range: string | null, signal: AbortSignal): Promise<Response> {
  let last: unknown = new Error('no attempt');
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    try {
      const res = await get(url, { headers: range ? { Range: range } : {}, signal });
      if (res.status < 500 && res.status !== 429) return res;
      last = new Error(`HTTP ${res.status}`);
      await res.body?.cancel().catch(() => undefined);
    } catch (e) {
      if (isAbort(e) || signal.aborted) throw new DOMException('aborted', 'AbortError');
      last = e;
    }
    await wait(300 * (attempt + 1) ** 2);
  }
  throw last;
}

/** Whole size from a 200 or a 206 that starts at byte 0; 0 when the answer isn't the whole file from the start. */
function wholeSize(res: Response): number {
  if (res.status === 200) return Number(res.headers.get('content-length')) || 0;
  const cr = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
  return cr && Number(cr[1]) === 0 && Number(cr[2]) === Number(cr[3]) - 1 ? Number(cr[3]) : 0;
}

/** An MP4 starts with a box named ftyp: an error page answered with 200 must never become a saved clip. */
const looksLikeMp4 = (b: Uint8Array) => b.length >= 8 && String.fromCharCode(b[4], b[5], b[6], b[7]) === 'ftyp';

class Download {
  total = 0;
  received = 0;
  state: 'starting' | 'running' | 'done' | 'failed' = 'starting';
  readers = 0;
  /** Opened in the detail view, or a preview watched long enough: worth finishing. */
  wanted = false;
  firstReaderAt = 0;
  detachedAt = 0;
  /** Where the bytes are: the .part file, then the finished one. */
  file: string;
  readonly ac = new AbortController();
  readonly ready: Promise<boolean>;
  private ws: WriteStream | null = null;
  private listeners = new Set<() => void>();

  constructor(readonly href: string, readonly final: string, private readonly store: VideoStore, private readonly o: VideoStoreOptions) {
    this.file = final + '.part';
    this.ready = this.start().catch((e) => {
      if (!isAbort(e)) log.warn('clip download failed', path.basename(this.final), (e as Error).message);
      this.fail();
      return false;
    });
  }

  changed(): Promise<void> {
    return new Promise((r) => {
      const fn = () => (this.listeners.delete(fn), r());
      this.listeners.add(fn);
    });
  }
  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }

  /** False: this clip can't be saved (unknown or too large size, not an MP4, no disk); play it straight through. */
  private async start(): Promise<boolean> {
    const res = await upstream(this.o.fetch, this.href, 'bytes=0-', this.ac.signal);
    const total = res.ok ? wholeSize(res) : 0;
    if (!res.body || !total || total > this.o.maxBytes()) {
      await res.body?.cancel().catch(() => undefined);
      this.fail();
      return false;
    }
    this.total = total;
    const reader = res.body.getReader();
    const first = await reader.read();
    if (first.done || !looksLikeMp4(first.value)) {
      await reader.cancel().catch(() => undefined);
      this.fail();
      return false;
    }
    await fs.mkdir(this.o.dir, { recursive: true });
    const ws = createWriteStream(this.file);
    this.ws = ws;
    let broken: Error | null = null;
    ws.on('error', (e) => {
      broken = e;
      this.notify();
    });
    const put = (chunk: Uint8Array) =>
      new Promise<void>((ok, no) => {
        if (broken) return no(broken);
        ws.write(chunk, (e) => (e ? no(e) : ok()));
      });
    await put(first.value);
    this.received = first.value.byteLength;
    this.state = 'running';
    void (async () => {
      try {
        for (;;) {
          // Not reading makes the CDN pause, so the clip under the pointer gets the whole connection.
          for (const from = Date.now(); !this.readers && this.store.someoneWaits(this) && Date.now() - from < YIELD_MS && !this.ac.signal.aborted; ) await wait(100);
          const { done, value } = await reader.read();
          if (done) break;
          await put(value);
          this.received += value.byteLength;
          this.notify();
        }
        await new Promise<void>((ok, no) => ws.end((e?: Error | null) => (e ? no(e) : ok())));
        if (this.received !== this.total) throw new Error(`got ${this.received} of ${this.total} bytes`);
        await this.promote();
      } catch (e) {
        await reader.cancel().catch(() => undefined);
        if (!isAbort(e) && !this.ac.signal.aborted) log.warn('clip not saved', path.basename(this.final), (e as NodeJS.ErrnoException).code ?? (e as Error).message);
        this.fail();
      }
    })();
    return true;
  }

  /** Every byte is there: the .part becomes the clip. Windows may refuse for a moment while someone reads it. */
  private async promote(): Promise<void> {
    for (let i = 0; ; i++) {
      try {
        await fs.rename(this.file, this.final);
        break;
      } catch (e) {
        if (i >= 20) throw e;
        await wait(100 * (i + 1));
      }
    }
    this.file = this.final;
    this.state = 'done';
    this.store.finished(this);
    this.notify();
  }

  fail(): void {
    if (this.state === 'done' || this.state === 'failed') return;
    this.state = 'failed';
    this.ac.abort();
    const part = this.final + '.part';
    const gone = () => fs.rm(part, { force: true }).catch(() => undefined);
    if (this.ws && !this.ws.closed) {
      this.ws.once('close', () => void gone());
      this.ws.destroy();
    }
    this.store.finished(this);
    this.notify();
  }
}

export class VideoStore {
  private downloads = new Map<string, Download>();
  private previews = new Map<AbortController, string>();

  constructor(private readonly o: VideoStoreOptions) {}

  /** Transfers running now (tests, diagnostics). */
  get active(): number {
    return this.downloads.size;
  }

  /** Another clip is being watched and still arriving. */
  someoneWaits(d: Download): boolean {
    for (const x of this.downloads.values()) if (x !== d && x.readers && x.state !== 'done') return true;
    return false;
  }

  /** The pointer is on another skin now: previews nobody lingered on stop at once instead of after the handoff. */
  private dropSkimmed(href: string): void {
    for (const d of [...this.downloads.values()]) if (d.href !== href && !d.readers && !d.wanted) d.fail();
    for (const [ac, h] of [...this.previews]) {
      if (h === href) continue;
      this.previews.delete(ac);
      ac.abort();
    }
  }

  finished(d: Download): void {
    if (this.downloads.get(d.href) === d) this.downloads.delete(d.href);
    if (d.state === 'done') this.o.index?.wrote(d.final, d.total);
  }

  async serve(href: string, r: VideoRequest): Promise<Response> {
    const file = videoFile(this.o.dir, href);
    if (r.preview) this.dropSkimmed(href);
    if (r.fresh) return this.replace(href, file, r);
    const saved = await this.saved(file, r.range);
    if (saved) return saved;
    let d = this.downloads.get(href);
    if (!d && this.o.saving() && (!r.range || /^bytes=0-/.test(r.range))) {
      d = new Download(href, file, this, this.o);
      this.downloads.set(href, d);
      this.sweep();
    }
    if (d) {
      if (!r.preview) d.wanted = true;
      const release = this.attach(d);
      if (await d.ready) {
        const want = r.range ? parseRange(r.range, d.total) : { start: 0, end: d.total - 1 };
        if (!want) {
          release();
          return new Response('range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${d.total}` } });
        }
        if (d.state === 'done' || want.start <= d.received + NEAR) return this.follow(d, want, !!r.range, release);
        // A seek ahead of the download: just that part, while the clip keeps arriving.
        return this.direct(href, r, release);
      }
      release();
    }
    return this.direct(href, r);
  }

  private async saved(file: string, range: string | null): Promise<Response | null> {
    const st = await fs.stat(file).catch(() => null);
    if (!st) return null;
    const known = this.o.index?.size(file);
    if (!st.size || (known != null && known !== st.size)) {
      // Cut short outside the app (a crash while the disk was full): not a clip.
      await fs.rm(file, { force: true }).catch(() => undefined);
      return null;
    }
    this.o.index?.touch(file);
    const now = new Date();
    void fs.utimes(file, now, now).catch(() => undefined); // the index is rebuilt from this if it's lost
    const want = range ? parseRange(range, st.size) : { start: 0, end: st.size - 1 };
    if (!want) return new Response('range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
    const release = this.o.index?.hold(file);
    const rs = createReadStream(file, want);
    rs.once('close', () => release?.());
    return this.answer(Readable.toWeb(rs) as unknown as ReadableStream<Uint8Array>, want, st.size, !!range);
  }

  private answer(body: ReadableStream<Uint8Array>, r: { start: number; end: number }, size: number, partial: boolean): Response {
    const headers: Record<string, string> = { 'Content-Type': TYPE, 'Content-Length': String(r.end - r.start + 1), 'Accept-Ranges': 'bytes' };
    if (partial) headers['Content-Range'] = `bytes ${r.start}-${r.end}/${size}`;
    return new Response(body, { status: partial ? 206 : 200, headers });
  }

  private attach(d: Download): () => void {
    d.readers++;
    d.firstReaderAt ||= Date.now();
    d.detachedAt = 0;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--d.readers) return;
      if (Date.now() - d.firstReaderAt >= (this.o.lingerMs ?? LINGER_MS)) d.wanted = true;
      d.detachedAt = Date.now();
      setTimeout(() => {
        if (!d.readers && (!d.wanted || this.o.background?.() === false)) d.fail();
        this.sweep();
      }, this.o.handoffMs ?? HANDOFF_MS).unref?.();
      this.sweep();
    };
  }

  /** Too many clips finishing unseen: the ones left longest ago stop. */
  private sweep(): void {
    const idle = [...this.downloads.values()].filter((d) => !d.readers && d.detachedAt && d.state !== 'done').sort((a, b) => a.detachedAt - b.detachedAt);
    for (const d of idle.slice(0, Math.max(0, idle.length - DETACHED_MAX))) d.fail();
  }

  /** Reads the growing file. If saving breaks (disk full), the rest comes from the CDN and the player never notices. */
  private follow(d: Download, want: { start: number; end: number }, partial: boolean, release: () => void): Response {
    let at = want.start;
    let rest: ReadableStreamDefaultReader<Uint8Array> | null = null;
    const ac = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      pull: async (ctrl) => {
        try {
          while (!ac.signal.aborted) {
            if (at > want.end) {
              ctrl.close();
              release();
              return;
            }
            if (rest) {
              const { done, value } = await rest.read();
              if (done) throw new Error('clip ended early');
              at += value.byteLength;
              ctrl.enqueue(value);
              return;
            }
            const ready = Math.min(d.received, want.end + 1) - at;
            if (ready > 0 && d.state !== 'failed') {
              const buf = await this.slice(d, at, Math.min(CHUNK, ready)).catch(() => null);
              if (ac.signal.aborted) return;
              if (buf?.length) {
                at += buf.length;
                ctrl.enqueue(buf);
                return;
              }
            }
            if (d.state === 'failed' || (d.state === 'done' && ready > 0)) {
              const res = await upstream(this.o.fetch, d.href, `bytes=${at}-${want.end}`, ac.signal);
              if (!res.body || (res.status !== 206 && at > 0)) throw new Error(`HTTP ${res.status}`);
              rest = res.body.getReader();
              continue;
            }
            await d.changed();
          }
        } catch (e) {
          release();
          if (!ac.signal.aborted) ctrl.error(e);
        }
      },
      cancel: () => {
        ac.abort();
        release();
        return rest?.cancel().catch(() => undefined);
      },
    });
    return this.answer(body, want, d.total, partial);
  }

  /** Opened per read: a handle kept open would stop Windows renaming the finished file. */
  private async slice(d: Download, at: number, n: number): Promise<Uint8Array> {
    const fh = await fs.open(d.file, 'r').catch(() => fs.open(d.final, 'r'));
    try {
      const { bytesRead, buffer } = await fh.read(new Uint8Array(n), 0, n, at);
      return buffer.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  /** Straight through: saving is off, the clip is too big to keep, or a seek past the download. */
  private async direct(href: string, r: VideoRequest, release?: () => void): Promise<Response> {
    const ac = new AbortController();
    const stop = () => ac.abort();
    r.signal?.addEventListener('abort', stop, { once: true });
    if (r.preview && !release) {
      // A preview the user already hovered away from must not hog the connection.
      while (this.previews.size >= PREVIEW_MAX) {
        const oldest = this.previews.keys().next().value as AbortController;
        this.previews.delete(oldest);
        oldest.abort();
      }
      this.previews.set(ac, href);
    }
    const end = () => {
      this.previews.delete(ac);
      r.signal?.removeEventListener('abort', stop);
      release?.();
    };
    try {
      const up = await upstream(this.o.fetch, href, r.range, ac.signal);
      if (!up.ok || !up.body) {
        end();
        await up.body?.cancel().catch(() => undefined);
        return new Response('unavailable', { status: up.status === 404 ? 404 : 502 });
      }
      const headers: Record<string, string> = { 'Content-Type': up.headers.get('content-type') ?? TYPE, 'Accept-Ranges': 'bytes' };
      for (const h of ['content-length', 'content-range']) {
        const v = up.headers.get(h);
        if (v) headers[h] = v;
      }
      const reader = up.body.getReader();
      const body = new ReadableStream<Uint8Array>({
        async pull(ctrl) {
          try {
            const { done, value } = await reader.read();
            if (done) {
              end();
              ctrl.close();
            } else ctrl.enqueue(value);
          } catch (e) {
            end();
            ctrl.error(e);
          }
        },
        cancel() {
          ac.abort();
          end();
          return reader.cancel().catch(() => undefined);
        },
      });
      return new Response(body, { status: up.status, headers });
    } catch (e) {
      end();
      if (isAbort(e)) return new Response('aborted', { status: 499 });
      log.warn('video stream failed', path.basename(href), e);
      return new Response('unavailable', { status: 502 });
    }
  }

  /** Retry: a new copy from the CDN; the saved one goes only once the CDN has answered. */
  private async replace(href: string, file: string, r: VideoRequest): Promise<Response> {
    const res = await this.direct(href, r);
    if (!res.ok) return (await this.saved(file, r.range)) ?? res;
    await fs.rm(file, { force: true }).then(() => this.o.index?.gone(file), () => undefined);
    return res;
  }

  /** Clear cache, quit: unfinished downloads stop and take their .part with them. */
  stop(): void {
    for (const d of [...this.downloads.values()]) d.fail();
  }
}
