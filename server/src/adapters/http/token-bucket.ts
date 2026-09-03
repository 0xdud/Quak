import { sleep } from './sleep';

/**
 * A standard token bucket: up to `capacity` requests can go through back to
 * back, then callers wait for the bucket to refill at one token per
 * `refillIntervalMs`. Used per-domain by `RateLimitedFetcher` so a burst of
 * items from the same source doesn't read as a hammering of someone's site.
 */
export class TokenBucket {
  private tokens: number;
  private lastRefill: number;

  constructor(
    private readonly capacity: number,
    private readonly refillIntervalMs: number,
  ) {
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }

  /** Resolves once a token is available, having consumed it. */
  async take(): Promise<void> {
    for (;;) {
      this.refill();
      if (this.tokens > 0) {
        this.tokens -= 1;
        return;
      }
      const waitMs = this.refillIntervalMs - (Date.now() - this.lastRefill);
      await sleep(Math.max(waitMs, 0));
    }
  }

  private refill(): void {
    const elapsed = Date.now() - this.lastRefill;
    const refillCount = Math.floor(elapsed / this.refillIntervalMs);
    if (refillCount > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + refillCount);
      this.lastRefill += refillCount * this.refillIntervalMs;
    }
  }
}
