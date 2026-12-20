/** Small in-memory limiter for failed login attempts, keyed by client address. */
export class FailureLimiter {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly maxFailures = 5,
    private readonly windowMs = 15 * 60_000,
    /** Upper bound on tracked keys, so a flood of new addresses can't grow memory without end. */
    private readonly maxKeys = 10_000,
  ) {}

  /** Milliseconds until the key may try again, or 0 if it is not blocked. */
  retryAfter(key: string, now = Date.now()): number {
    const entry = this.attempts.get(key);
    if (!entry || entry.resetAt <= now) return 0;
    return entry.count >= this.maxFailures ? entry.resetAt - now : 0;
  }

  fail(key: string, now = Date.now()): void {
    const entry = this.attempts.get(key);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }
    this.attempts.delete(key);
    if (this.attempts.size >= this.maxKeys) this.prune(now);
    this.attempts.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }

  get size(): number {
    return this.attempts.size;
  }

  /** Drops expired entries, then the oldest ones if the map is still full. */
  private prune(now: number): void {
    for (const [key, entry] of this.attempts) {
      if (entry.resetAt <= now) this.attempts.delete(key);
    }
    // Maps iterate in insertion order, so the first keys are the oldest windows.
    for (const key of this.attempts.keys()) {
      if (this.attempts.size < this.maxKeys) break;
      this.attempts.delete(key);
    }
  }
}
