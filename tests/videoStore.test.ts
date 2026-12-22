// main/videoStore.ts: one transfer per clip, saved whole or not at all, and playback that survives a bad disk.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { videoFile, VideoStore, type Fetch } from '../main/videoStore';

const SIZE = 900_000;
const CLIP = new Uint8Array(SIZE).map((_, i) => (i * 31) % 251);
CLIP.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]); // …ftyp
const url = (n: number | string) => `https://valorant.dyn.riotcdn.net/x/${n}.mp4`;

interface Hit { url: string; range: string }
let dir: string;
let hits: Hit[];
/** ms between chunks, and what the CDN does with a request. */
let pace: number;
let behave: (h: Hit) => 'ok' | 'cut' | 'html' | 'down' | 404;

const cdn: Fetch = async (u, { headers, signal }) => {
  const hit = { url: u, range: headers.Range ?? '' };
  hits.push(hit);
  const mode = behave(hit);
  if (mode === 'down') throw new Error('offline');
  if (mode === 404) return new Response('no', { status: 404 });
  if (mode === 'html') return new Response('<html>captive portal</html>'.repeat(20), { status: 200, headers: { 'content-length': String(27 * 20) } });
  const m = /bytes=(\d+)-(\d*)/.exec(hit.range);
  const start = m ? Number(m[1]) : 0;
  const end = m?.[2] ? Number(m[2]) : SIZE - 1;
  let at = start;
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      if (pace) await new Promise((r) => setTimeout(r, pace));
      if (signal.aborted) return c.error(new DOMException('aborted', 'AbortError'));
      if (mode === 'cut' && at - start >= SIZE / 2) return c.close();
      if (at > end) return c.close();
      const next = Math.min(end + 1, at + 60_000);
      c.enqueue(CLIP.slice(at, next));
      at = next;
    },
  });
  return new Response(body, { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${SIZE}`, 'content-length': String(end - start + 1), 'content-type': 'video/mp4' } });
};

const store = (o: Partial<ConstructorParameters<typeof VideoStore>[0]> = {}) => new VideoStore({ dir, saving: () => true, maxBytes: () => 1e9, fetch: cdn, lingerMs: 60, handoffMs: 60, ...o });
const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer());
const same = (a: Uint8Array, from = 0) => Buffer.from(a).equals(Buffer.from(CLIP.slice(from, from + a.length)));
const files = async () => (await fs.readdir(dir).catch(() => [])).sort();

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sv-video-'));
  hits = [];
  pace = 0;
  behave = () => 'ok';
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe('VideoStore', () => {
  it('a range request plays and leaves the whole clip on disk; the next play asks the CDN for nothing', async () => {
    const s = store();
    const r = await s.serve(url(1), { range: 'bytes=0-' });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe(`bytes 0-${SIZE - 1}/${SIZE}`);
    const got = await bytes(r);
    expect(got.length).toBe(SIZE);
    expect(same(got)).toBe(true);
    await vi.waitFor(async () => expect(await files()).toEqual([path.basename(videoFile(dir, url(1)))]));
    // A new process, no network at all.
    hits = [];
    behave = () => 'down';
    const again = await store().serve(url(1), { range: 'bytes=0-', preview: true });
    expect(same(await bytes(again))).toBe(true);
    const seek = await store().serve(url(1), { range: 'bytes=500000-500099' });
    expect(seek.status).toBe(206);
    expect(same(await bytes(seek), 500_000)).toBe(true);
    expect(hits).toEqual([]);
  });

  it('a preview and the detail view it opens share one transfer', async () => {
    pace = 5;
    const s = store();
    const ac = new AbortController();
    const preview = await s.serve(url(1), { range: 'bytes=0-', preview: true, signal: ac.signal });
    const pr = preview.body!.getReader();
    await pr.read();
    const detail = await s.serve(url(1), { range: 'bytes=0-' });
    await pr.cancel();
    expect(same(await bytes(detail))).toBe(true);
    expect(hits).toHaveLength(1);
  });

  it('sweeping over a grid saves nothing and leaves no transfer running', async () => {
    pace = 20;
    // A busy machine can hold a tile past the usual 60 ms, which would count as watching it.
    const s = store({ lingerMs: 5000 });
    for (let i = 0; i < 12; i++) {
      const r = await s.serve(url(i), { range: 'bytes=0-', preview: true });
      const rd = r.body!.getReader();
      await rd.read();
      await rd.cancel();
      expect(s.active).toBeLessThanOrEqual(3); // the one on screen and at most two in handoff
    }
    await vi.waitFor(() => expect(s.active).toBe(0));
    await vi.waitFor(async () => expect(await files()).toEqual([]));
  });

  it('a preview watched for a moment is finished in the background, at most two at a time', async () => {
    pace = 25;
    const s = store();
    for (let i = 0; i < 4; i++) {
      const rd = (await s.serve(url(i), { range: 'bytes=0-', preview: true })).body!.getReader();
      await rd.read();
      await new Promise((r) => setTimeout(r, 80));
      await rd.cancel();
      expect(s.active).toBeLessThanOrEqual(2);
    }
    await vi.waitFor(async () => expect((await files()).filter((f) => f.endsWith('.mp4'))).toHaveLength(2), 3000);
    expect((await files()).filter((f) => f.endsWith('.part'))).toEqual([]);
  });

  it('seeking past what has arrived gets just that range while the clip keeps downloading', async () => {
    pace = 10;
    const big = 8 * 1024 * 1024;
    const whole = new Uint8Array(big);
    whole.set(CLIP.slice(0, 8));
    const fetch: Fetch = async (_u, { headers }) => {
      hits.push({ url: _u, range: headers.Range });
      const [, a, b] = /bytes=(\d+)-(\d*)/.exec(headers.Range)!;
      const start = Number(a);
      const end = b ? Number(b) : big - 1;
      let at = start;
      return new Response(new ReadableStream({ async pull(c) { await new Promise((r) => setTimeout(r, 5)); if (at > end) return c.close(); const n = Math.min(end + 1, at + 200_000); c.enqueue(whole.slice(at, n)); at = n; } }), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${big}` } });
    };
    const s = store({ fetch });
    const first = await s.serve(url(1), { range: 'bytes=0-' });
    const seek = await s.serve(url(1), { range: 'bytes=7000000-7000999' });
    expect((await bytes(seek)).length).toBe(1000);
    expect(hits.map((h) => h.range)).toEqual(['bytes=0-', 'bytes=7000000-7000999']);
    expect((await bytes(first)).length).toBe(big);
    await vi.waitFor(async () => expect(await files()).toEqual([path.basename(videoFile(dir, url(1)))]));
  });

  it('a transfer cut short is never promoted, and the viewer still gets every byte', async () => {
    behave = (h) => (h.range === 'bytes=0-' ? 'cut' : 'ok');
    const s = store();
    expect(same(await bytes(await s.serve(url(1), { range: 'bytes=0-' })))).toBe(true);
    expect(hits[1].range).toMatch(/^bytes=\d{6}-/); // continued from where it broke
    await vi.waitFor(async () => expect(await files()).toEqual([]));
  });

  it('an error page answered with 200 is never kept as a clip', async () => {
    behave = () => 'html';
    await (await store().serve(url(1), { range: 'bytes=0-' })).arrayBuffer();
    expect(await files()).toEqual([]);
  });

  it('no disk: the clip plays from the CDN', async () => {
    await fs.rm(dir, { recursive: true });
    await fs.writeFile(dir, 'a file where the folder should be');
    expect(same(await bytes(await store().serve(url(1), { range: 'bytes=0-' })))).toBe(true);
  });

  it('a retry replaces a suspect copy; a missing clip is a 404', async () => {
    const f = videoFile(dir, url(1));
    await fs.writeFile(f, 'damaged');
    const s = store();
    expect(same(await bytes(await s.serve(url(1), { range: 'bytes=0-', fresh: true })))).toBe(true);
    await vi.waitFor(async () => expect((await fs.stat(f).catch(() => null))?.size ?? SIZE).toBe(SIZE));
    behave = () => 404;
    expect((await s.serve(url(2), { range: 'bytes=0-' })).status).toBe(404);
  });

  it('saving off: streams, keeps nothing', async () => {
    const s = store({ saving: () => false });
    expect(same(await bytes(await s.serve(url(1), { range: 'bytes=0-' })))).toBe(true);
    expect(await files()).toEqual([]);
  });

  it('quitting mid-download takes the .part with it', async () => {
    pace = 30;
    const s = store();
    const rd = (await s.serve(url(1), { range: 'bytes=0-' })).body!.getReader();
    await rd.read();
    s.stop();
    await rd.cancel();
    await vi.waitFor(async () => expect(await files()).toEqual([]));
  });
});
