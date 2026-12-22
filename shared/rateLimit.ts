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
  /**
   * Adaptive: a 429 halves the slots (never under two) and every answered burst gives one back, up to this many. Left
   * out: always `concurrency`.
   */
  boost?: number;
  /** Tasks with a priority below 0 (nobody is waiting for them) take at most this many slots. */
  background?: number;
  /**
   * A request the server has left unanswered this long gives its slot back (it still runs, up to its own timeout), so
   * a few hanging calls can't stop everything behind them. At most `concurrency` of them at once.
   */
  stuckMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface Waiting {
  run: () => void;
  drop: () => void;
  priority: number;
  key?: string;
  /** Took a background slot. */
  behind?: boolean;
  /** Unanswered for so long that its slot went to someone else. */
  stuck?: boolean;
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
  private behind = 0;
  private stuck = 0;
  private limit: number;
  private answered = 0;
  private queue: Waiting[] = [];
  private pausedUntil = 0;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: LimiterOptions) {
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? defaultSleep;
    this.limit = opts.concurrency;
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
    // One 429 in a burst is one signal: its siblings arrive while the pause is already running.
    if (this.opts.boost && !this.pauseRemaining) this.limit = Math.max(2, Math.floor(this.limit / 2));
    this.answered = 0;
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + ms);
  }

  /** Sorted insert: after every item with the same or a higher priority. */
  private enqueue(item: Waiting): void {
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1].priority < item.priority) i--;
    this.queue.splice(i, 0, item);
  }

  /** Background work asked for this first and it still waits; now someone is looking at it: move it up. */
  raise(key: string, priority: number): void {
    const i = this.queue.findIndex((q) => q.key === key && q.priority < priority);
    if (i < 0) return;
    const item = this.queue.splice(i, 1)[0];
    item.priority = priority;
    this.enqueue(item);
    this.next();
  }

  /** Nobody wants this any more. Only one still waiting is dropped (it rejects); a request already sent runs on. */
  cancel(key: string): boolean {
    const i = this.queue.findIndex((q) => q.key === key);
    if (i < 0) return false;
    this.queue.splice(i, 1)[0].drop();
    return true;
  }

  private free(priority: number): boolean {
    return this.active < this.limit && (priority >= 0 || this.behind < (this.opts.background ?? Infinity));
  }

  /** Slots are taken here, before a waiter wakes: a task arriving in between can't slip into one. */
  private take(item: Waiting): void {
    this.active++;
    item.behind = item.priority < 0;
    if (item.behind) this.behind++;
  }

  private release(item: Waiting): void {
    this.active--;
    if (item.behind) this.behind--;
    this.next();
  }

  private next(): void {
    for (let i = this.queue.findIndex((q) => this.free(q.priority)); i >= 0; i = this.queue.findIndex((q) => this.free(q.priority))) {
      const [item] = this.queue.splice(i, 1);
      this.take(item);
      item.run();
    }
  }

  async schedule<T>(fn: () => Promise<T>, priority = 0, key?: string): Promise<T> {
    const item: Waiting = { priority, key, run: () => undefined, drop: () => undefined };
    if (this.free(priority)) this.take(item);
    else
      await new Promise<void>((resolve, reject) => {
        item.run = resolve;
        item.drop = () => reject(new CancelledError());
        this.enqueue(item);
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      let wait = this.pauseRemaining;
      while (wait > 0) {
        await this.sleep(wait);
        wait = this.pauseRemaining;
      }
      if (this.opts.stuckMs)
        timer = setTimeout(() => {
          if (this.stuck >= this.opts.concurrency) return;
          this.stuck++;
          item.stuck = true;
          this.release(item);
        }, this.opts.stuckMs);
      const out = await fn();
      if (this.opts.boost && !this.pauseRemaining && this.limit < this.opts.boost && ++this.answered >= this.limit * 2) {
        this.answered = 0;
        this.limit++;
      }
      return out;
    } finally {
      clearTimeout(timer);
      if (item.stuck) this.stuck--;
      else this.release(item);
    }
  }
}

/** A queued request nobody needs any more (RateLimiter.cancel). */
export class CancelledError extends Error {
  constructor() {
    super('No longer needed.');
    this.name = 'CancelledError';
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
