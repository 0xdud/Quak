import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PermanentError, TransientError } from '../../core/errors';
import { StubFetcher } from '../../core/test-support';
import { MemoryLogger } from '../memory';
import { ConditionalFetcher } from './conditional-fetcher';
import { RateLimitedFetcher } from './rate-limited-fetcher';
import { RetryingFetcher } from './retrying-fetcher';
import { RobotsAwareFetcher } from './robots-aware-fetcher';

test('RateLimitedFetcher: spaces requests to the same domain, one token capacity', async () => {
  const inner = new StubFetcher(() => ({ status: 200, body: 'ok', notModified: false }));
  const fetcher = new RateLimitedFetcher(inner, 1, 50);
  const url = 'https://same-host.test/a';

  const start = Date.now();
  await fetcher.fetch({ url, sourceId: 's' });
  await fetcher.fetch({ url, sourceId: 's' });
  await fetcher.fetch({ url, sourceId: 's' });
  const elapsed = Date.now() - start;

  assert.ok(elapsed >= 90, `three requests with a 1-token/50ms bucket should take >=~100ms, took ${elapsed}ms`);
});

test('RateLimitedFetcher: different domains do not share a bucket', async () => {
  const inner = new StubFetcher(() => ({ status: 200, body: 'ok', notModified: false }));
  const fetcher = new RateLimitedFetcher(inner, 1, 10_000);

  const start = Date.now();
  await fetcher.fetch({ url: 'https://host-a.test/x', sourceId: 's' });
  await fetcher.fetch({ url: 'https://host-b.test/x', sourceId: 's' });
  const elapsed = Date.now() - start;

  assert.ok(elapsed < 500, `unrelated hosts must not wait on each other's bucket, took ${elapsed}ms`);
});

test('ConditionalFetcher: remembers etag/lastModified and sends them on the next fetch to the same URL', async () => {
  const inner = new StubFetcher((request, callIndex) => {
    if (callIndex === 0) return { status: 200, body: 'v1', notModified: false, etag: '"v1"' };
    return { status: 304, body: '', notModified: request.etag === '"v1"' };
  });
  const fetcher = new ConditionalFetcher(inner);
  const url = 'https://x.test/feed';

  const first = await fetcher.fetch({ url, sourceId: 's' });
  assert.equal(first.notModified, false);

  const second = await fetcher.fetch({ url, sourceId: 's' });
  assert.equal(inner.calls[1].etag, '"v1"', 'the cached etag must be sent on the second request');
  assert.equal(second.notModified, true);
});

test('ConditionalFetcher: an explicit etag on the request overrides the cache', async () => {
  const inner = new StubFetcher(() => ({ status: 304, body: '', notModified: true }));
  const fetcher = new ConditionalFetcher(inner);
  await fetcher.fetch({ url: 'https://x.test/feed', sourceId: 's', etag: '"explicit"' });
  assert.equal(inner.calls[0].etag, '"explicit"');
});

test('RobotsAwareFetcher: disallowed path throws PermanentError without reaching the real fetch', async () => {
  const inner = new StubFetcher((request) => {
    if (request.url.endsWith('/robots.txt')) {
      return { status: 200, body: 'User-agent: *\nDisallow: /private', notModified: false };
    }
    return { status: 200, body: 'should not be reached', notModified: false };
  });
  const fetcher = new RobotsAwareFetcher(inner, 'test-agent', new MemoryLogger());

  await assert.rejects(
    () => fetcher.fetch({ url: 'https://x.test/private/page', sourceId: 's' }),
    PermanentError,
  );
});

test('RobotsAwareFetcher: allowed path passes through, and robots.txt is cached across calls', async () => {
  const inner = new StubFetcher((request) => {
    if (request.url.endsWith('/robots.txt')) {
      return { status: 200, body: 'User-agent: *\nDisallow: /private', notModified: false };
    }
    return { status: 200, body: 'ok', notModified: false };
  });
  const fetcher = new RobotsAwareFetcher(inner, 'test-agent', new MemoryLogger());

  const first = await fetcher.fetch({ url: 'https://x.test/public/a', sourceId: 's' });
  const second = await fetcher.fetch({ url: 'https://x.test/public/b', sourceId: 's' });
  assert.equal(first.body, 'ok');
  assert.equal(second.body, 'ok');

  const robotsCalls = inner.calls.filter((c) => c.url.endsWith('/robots.txt'));
  assert.equal(robotsCalls.length, 1, 'robots.txt must be cached, not re-fetched on every call');
});

test('RobotsAwareFetcher: a robots.txt fetch failure fails open (allows the real fetch) and logs a warning', async () => {
  const inner = new StubFetcher((request) => {
    if (request.url.endsWith('/robots.txt')) throw new PermanentError('404 fetching robots.txt');
    return { status: 200, body: 'ok', notModified: false };
  });
  const logger = new MemoryLogger();
  const fetcher = new RobotsAwareFetcher(inner, 'test-agent', logger);

  const result = await fetcher.fetch({ url: 'https://x.test/page', sourceId: 's' });
  assert.equal(result.body, 'ok');
  assert.ok(logger.getEntries().some((e) => e.level === 'warn'), 'a robots.txt fetch failure should log a warning');
});

test('RetryingFetcher: retries a TransientError and returns the eventual success', async () => {
  const inner = new StubFetcher((_request, callIndex) => {
    if (callIndex < 2) throw new TransientError('temporary blip');
    return { status: 200, body: 'ok', notModified: false };
  });
  const fetcher = new RetryingFetcher(inner, new MemoryLogger(), 5, 1);

  const result = await fetcher.fetch({ url: 'https://x.test/a', sourceId: 's' });
  assert.equal(result.body, 'ok');
  assert.equal(inner.calls.length, 3);
});

test('RetryingFetcher: gives up after maxAttempts', async () => {
  const inner = new StubFetcher(() => {
    throw new TransientError('always fails');
  });
  const fetcher = new RetryingFetcher(inner, new MemoryLogger(), 3, 1);

  await assert.rejects(() => fetcher.fetch({ url: 'https://x.test/a', sourceId: 's' }), TransientError);
  assert.equal(inner.calls.length, 3);
});

test('RetryingFetcher: a PermanentError is never retried', async () => {
  const inner = new StubFetcher(() => {
    throw new PermanentError('robots disallow');
  });
  const fetcher = new RetryingFetcher(inner, new MemoryLogger(), 5, 1);

  await assert.rejects(() => fetcher.fetch({ url: 'https://x.test/a', sourceId: 's' }), PermanentError);
  assert.equal(inner.calls.length, 1, 'a permanent error must not be retried');
});
