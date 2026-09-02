/**
 * The plan's own acceptance test: compose every decorator around `HttpFetcher`
 * and confirm a second fetch of unchanged content comes back as a 304 — no
 * caller-side bookkeeping, no re-parsing. `ConditionalFetcher` sits between
 * `RobotsAwareFetcher` and `RateLimitedFetcher` (see the doc comment on the
 * `Fetcher` port for why it can't be dropped from this line).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryLogger } from '../memory';
import { ConditionalFetcher } from './conditional-fetcher';
import { HttpFetcher } from './http-fetcher';
import { RateLimitedFetcher } from './rate-limited-fetcher';
import { RetryingFetcher } from './retrying-fetcher';
import { RobotsAwareFetcher } from './robots-aware-fetcher';
import { startServer } from './test-support';

test('full stack: a second fetch of unchanged content returns 304 without the caller tracking anything', async () => {
  const userAgent = 'test-agent/1.0';
  let requestsToArticle = 0;

  const server = await startServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.end('User-agent: *\nAllow: /');
      return;
    }
    requestsToArticle++;
    if (req.headers['if-none-match'] === '"v1"') {
      res.statusCode = 304;
      res.end();
      return;
    }
    res.setHeader('etag', '"v1"');
    res.end('the actual article content');
  });

  try {
    const logger = new MemoryLogger();
    const fetcher = new RetryingFetcher(
      new RateLimitedFetcher(
        new ConditionalFetcher(new RobotsAwareFetcher(new HttpFetcher(userAgent), userAgent, logger)),
        /* capacity */ 5,
        /* refillIntervalMs */ 10,
      ),
      logger,
    );

    const first = await fetcher.fetch({ url: `${server.url}/article`, sourceId: 'test-source' });
    assert.equal(first.notModified, false);
    assert.equal(first.body, 'the actual article content');

    const second = await fetcher.fetch({ url: `${server.url}/article`, sourceId: 'test-source' });
    assert.equal(second.notModified, true, 'unchanged content must come back as a 304');
    assert.equal(second.body, '', 'a 304 must carry no body to (re-)parse');
    assert.equal(requestsToArticle, 2, 'both fetches must have actually reached the server, not been cached client-side');
  } finally {
    await server.close();
  }
});
