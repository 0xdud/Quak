import robotsParser from 'robots-parser';
import type { Fetcher, FetchRequest, FetchResult, Logger } from '../../core/ports';
import { PermanentError } from '../../core/errors';

interface CacheEntry {
  robots: ReturnType<typeof robotsParser> | null;
  fetchedAt: number;
}

/**
 * Checks `robots.txt` before delegating, throwing `PermanentError` (never
 * retried) when a URL is disallowed for our user-agent — this is the
 * politeness layer that keeps the plan's "single biggest operational risk"
 * from happening.
 *
 * A missing `robots.txt` (404) means no restrictions, which is standard. A
 * `robots.txt` that fails to fetch for any other reason (timeout, 5xx) also
 * fails *open* here rather than blocking real fetches on an infra hiccup —
 * stricter crawlers fail closed in that case, but for a low-volume personal
 * bot, silently never fetching a source because its robots.txt endpoint is
 * flaky is the worse failure mode. It's logged as a warning either way, so
 * it's visible if it becomes a pattern worth tightening.
 */
export class RobotsAwareFetcher implements Fetcher {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly inner: Fetcher,
    private readonly userAgent: string,
    private readonly logger: Logger,
    private readonly ttlMs = 24 * 60 * 60 * 1000,
  ) {}

  async fetch(request: FetchRequest): Promise<FetchResult> {
    const robots = await this.getRobots(request.url);
    if (robots?.isDisallowed(request.url, this.userAgent)) {
      throw new PermanentError(`robots.txt disallows ${request.url} for "${this.userAgent}"`);
    }
    return this.inner.fetch(request);
  }

  private async getRobots(url: string): Promise<ReturnType<typeof robotsParser> | null> {
    const origin = new URL(url).origin;
    const cached = this.cache.get(origin);
    if (cached && Date.now() - cached.fetchedAt < this.ttlMs) return cached.robots;

    const robotsUrl = `${origin}/robots.txt`;
    let robots: ReturnType<typeof robotsParser> | null;
    try {
      const result = await this.inner.fetch({ url: robotsUrl, sourceId: 'robots-txt' });
      robots = robotsParser(robotsUrl, result.notModified ? '' : result.body);
    } catch (error) {
      this.logger.warn('robots.txt fetch failed — treating as no restrictions', {
        origin,
        error: (error as Error).message,
      });
      robots = null;
    }

    this.cache.set(origin, { robots, fetchedAt: Date.now() });
    return robots;
  }
}
