/**
 * How many requests one address may make in a window of time, counted in memory: a restart forgets
 * the counts, which costs at most one more window's worth of requests.
 */

interface Window {
  /** When the window began, ms. */
  start: number;
  /** Requests taken in it. */
  count: number;
}

/** Calls between two sweeps of the windows that are over. */
const SWEEP_EVERY = 1000;

/**
 * Fixed windows, one per key: the first request opens one of `windowMs`, and at most `limit` are
 * taken before it ends. A refused request takes nothing.
 */
export class RateLimiter {
  private readonly windows = new Map<string, Window>();
  private calls = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  take(key: string): { ok: true } | { ok: false; retryAfter: number } {
    const now = this.now();
    // Every address that ever asked has a window; those that are over go now and then, so that a
    // stream of new addresses cannot grow the map without bound.
    if (++this.calls % SWEEP_EVERY === 0) {
      for (const [other, window] of this.windows) if (this.over(window, now)) this.windows.delete(other);
    }
    let window = this.windows.get(key);
    if (!window || this.over(window, now)) {
      window = { start: now, count: 0 };
      this.windows.set(key, window);
    }
    if (window.count >= this.limit) {
      // Whole seconds, as Retry-After takes them, rounded up so that a retry then is never early.
      return { ok: false, retryAfter: Math.max(1, Math.ceil((window.start + this.windowMs - now) / 1000)) };
    }
    window.count++;
    return { ok: true };
  }

  /** Keys with a window, over or not. */
  get size(): number {
    return this.windows.size;
  }

  /** A clock set back counts as a window over, so that no key waits longer than one window. */
  private over(window: Window, now: number): boolean {
    return now - window.start >= this.windowMs || now < window.start;
  }
}
