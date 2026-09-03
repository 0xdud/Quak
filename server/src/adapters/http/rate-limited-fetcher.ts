import type { Fetcher, FetchRequest, FetchResult } from '../../core/ports';
import { TokenBucket } from './token-bucket';

/**
 * One token bucket per hostname, created lazily. Two sources on the same
 * domain (the three ZF feeds, for instance) share a bucket, since it's the
 * domain that gets rate-limited or blocked, not the individual feed.
 */
export class RateLimitedFetcher implements Fetcher {
  private readonly buckets = new Map<string, TokenBucket>();

  constructor(
    private readonly inner: Fetcher,
    private readonly capacity = 1,
    private readonly refillIntervalMs = 2_000,
  ) {}

  async fetch(request: FetchRequest): Promise<FetchResult> {
    const hostname = new URL(request.url).hostname;
    let bucket = this.buckets.get(hostname);
    if (!bucket) {
      bucket = new TokenBucket(this.capacity, this.refillIntervalMs);
      this.buckets.set(hostname, bucket);
    }
    await bucket.take();
    return this.inner.fetch(request);
  }
}
