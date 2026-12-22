/** Parses Retry-After (seconds or HTTP date) into ms. Null if absent/invalid. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (value == null) return null;
  const v = String(value).trim();
  if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.max(0, Math.round(Number(v) * 1000));
  const t = Date.parse(v);
  if (Number.isNaN(t)) return null;
  return Math.max(0, t - now);
}

export interface LimiterOptions {
  concurrency: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Concurrency-limited queue with a shared pause (set from Retry-After).
 * Tasks wait for both a free slot and for the pause window to end. A waiting task with a higher
 * priority takes the next free slot first (FIFO within one priority), so a cheap rank read queued
 * behind a roster's worth of match details still goes out next.
 */
export class RateLimiter {
  private active = 0;
  private queue: { run: () => void; priority: number; key?: string }[] = [];
  private pausedUntil = 0;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: LimiterOptions) {
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? defaultSleep;
  }

  get running(): number {
    return this.active;
  }

  get pending(): number {
    return this.queue.length;
  }

  get pauseRemaining(): number {
    return Math.max(0, this.pausedUntil - this.now());
  }

  pause(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + ms);
  }

  /** Sorted insert: after every item with the same or a higher priority. */
  private enqueue(item: { run: () => void; priority: number; key?: string }): void {
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1].priority < item.priority) i--;
    this.queue.splice(i, 0, item);
  }

  /** Background work asked for this first and it still waits; now someone is looking at it: move it up. */
  raise(key: string, priority: number): void {
    const i = this.queue.findIndex((q) => q.key === key && q.priority < priority);
    if (i >= 0) this.enqueue({ ...this.queue.splice(i, 1)[0], priority });
  }

  async schedule<T>(fn: () => Promise<T>, priority = 0, key?: string): Promise<T> {
    if (this.active >= this.opts.concurrency) {
      await new Promise<void>((resolve) => this.enqueue({ run: resolve, priority, key }));
    } else {
      this.active++;
    }
    try {
      let wait = this.pauseRemaining;
      while (wait > 0) {
        await this.sleep(wait);
        wait = this.pauseRemaining;
      }
      return await fn();
    } finally {
      // Transfer ownership before waking a waiter. Otherwise a new microtask
      // can take its slot before the suspended schedule() resumes.
      const next = this.queue.shift();
      if (next) next.run();
      else this.active--;
    }
  }
}

export interface RetryableResponse {
  status: number;
  headers: { get(name: string): string | null };
}

export interface RetryOptions {
  limiter?: RateLimiter;
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Limiter priority for every attempt of this request (higher goes first). */
  priority?: number;
  /** Names the request while it waits, for `RateLimiter.raise`. */
  key?: string;
}

/** Runs a request, retrying on 429 (honoring Retry-After) and 5xx (exp backoff). */
export async function withRetry<R extends RetryableResponse>(doRequest: () => Promise<R>, opts: RetryOptions = {}): Promise<R> {
  const max = opts.maxRetries ?? 3;
  const base = opts.baseDelayMs ?? 500;
  const sleep = opts.sleep ?? defaultSleep;
  let attempt = 0;
  for (;;) {
    const run = async () => {
      const response = await doRequest();
      // Set the shared pause before releasing this slot to the next request,
      // including when this caller has no retries left.
      if (response.status === 429 && opts.limiter) {
        opts.limiter.pause(parseRetryAfter(response.headers.get('retry-after')) ?? base * 2 ** attempt);
      }
      return response;
    };
    const res = opts.limiter ? await opts.limiter.schedule(run, opts.priority ?? 0, opts.key) : await run();
    if (res.status === 429 && attempt < max) {
      const ra = parseRetryAfter(res.headers.get('retry-after')) ?? base * 2 ** attempt;
      if (!opts.limiter) await sleep(ra);
      attempt++;
      continue;
    }
    if (res.status >= 500 && res.status <= 599 && attempt < max) {
      await sleep(base * 2 ** attempt);
      attempt++;
      continue;
    }
    return res;
  }
}
