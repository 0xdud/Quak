import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FetchError, ParseError } from '../errors';
import { MemoryLogger, StubFetcher } from '../test-support';
import { BaseSourceAdapter, type ParsedItem } from './base-source-adapter';

const PUBLISHED = new Date('2026-08-30T08:00:00Z');

/** A minimal concrete adapter — overrides `parse()` only, exactly as the plan intends. */
class TestSourceAdapter extends BaseSourceAdapter {
  constructor(fetcher: StubFetcher, logger: MemoryLogger, private readonly items: ParsedItem[]) {
    super('test-source', 'https://example.test/feed', fetcher, logger);
  }

  protected parse(): ParsedItem[] {
    return this.items;
  }
}

test('BaseSourceAdapter: normalizes, resolves relative URLs, and tags items with the source id', async () => {
  const fetcher = new StubFetcher(() => ({ status: 200, body: 'irrelevant', notModified: false }));
  const adapter = new TestSourceAdapter(fetcher, new MemoryLogger(), [
    { url: '/articles/1', title: '  Romgaz semneaza un contract  ', body: 'text', publishedAt: PUBLISHED },
  ]);

  const [item] = await adapter.fetch();
  assert.equal(item.url, 'https://example.test/articles/1');
  assert.equal(item.title, 'Romgaz semneaza un contract');
  assert.equal(item.source, 'test-source');
  assert.equal(item.publishedAt, PUBLISHED);
});

test('BaseSourceAdapter: a 304 (notModified) short-circuits before parse() ever runs', async () => {
  const fetcher = new StubFetcher(() => ({ status: 304, body: '', notModified: true }));
  let parseCalls = 0;
  class ShortCircuitAdapter extends BaseSourceAdapter {
    protected parse(): ParsedItem[] {
      parseCalls++;
      return [];
    }
  }
  const adapter = new ShortCircuitAdapter('test-source', 'https://example.test/feed', fetcher, new MemoryLogger());

  const items = await adapter.fetch();
  assert.deepEqual(items, []);
  assert.equal(parseCalls, 0, 'parse() must not run when the fetch says nothing changed');
});

test('BaseSourceAdapter: drops items with no title or an unresolvable URL, and logs why', async () => {
  const fetcher = new StubFetcher(() => ({ status: 200, body: '', notModified: false }));
  const logger = new MemoryLogger();
  const adapter = new TestSourceAdapter(fetcher, logger, [
    { url: '/ok', title: 'Real headline', body: '', publishedAt: PUBLISHED },
    { url: '/no-title', title: '   ', body: '', publishedAt: PUBLISHED },
  ]);

  const items = await adapter.fetch();
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://example.test/ok');
  assert.ok(
    logger.getEntries().some((e) => e.level === 'warn' && e.message.includes('dropping item')),
    'a dropped item must be logged, not silently discarded',
  );
});

test('BaseSourceAdapter: deduplicates items sharing a URL within the same fetch', async () => {
  const fetcher = new StubFetcher(() => ({ status: 200, body: '', notModified: false }));
  const adapter = new TestSourceAdapter(fetcher, new MemoryLogger(), [
    { url: '/same', title: 'First copy', body: '', publishedAt: PUBLISHED },
    { url: '/same', title: 'Second copy, same URL', body: '', publishedAt: PUBLISHED },
  ]);

  const items = await adapter.fetch();
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'First copy', 'the first occurrence wins');
});

test('BaseSourceAdapter: wraps a parse() failure in ParseError with the original error as cause', async () => {
  const fetcher = new StubFetcher(() => ({ status: 200, body: 'malformed', notModified: false }));
  class BrokenAdapter extends BaseSourceAdapter {
    protected parse(): ParsedItem[] {
      throw new Error('unexpected token');
    }
  }
  const adapter = new BrokenAdapter('test-source', 'https://example.test/feed', fetcher, new MemoryLogger());

  await assert.rejects(() => adapter.fetch(), (error: unknown) => {
    assert.ok(error instanceof ParseError);
    assert.ok((error as ParseError).message.includes('unexpected token'));
    assert.ok((error as ParseError).cause instanceof Error);
    return true;
  });
});

test('BaseSourceAdapter: a ParseError thrown directly by parse() is not double-wrapped', async () => {
  const original = new ParseError('selector matched nothing', 'test-source');
  const fetcher = new StubFetcher(() => ({ status: 200, body: '', notModified: false }));
  class BrokenAdapter extends BaseSourceAdapter {
    protected parse(): ParsedItem[] {
      throw original;
    }
  }
  const adapter = new BrokenAdapter('test-source', 'https://example.test/feed', fetcher, new MemoryLogger());

  await assert.rejects(() => adapter.fetch(), (error: unknown) => error === original);
});

test('BaseSourceAdapter: a fetch-stage error propagates untouched, without reaching parse()', async () => {
  const fetcher = new StubFetcher(() => {
    throw new FetchError('network error', 'test-source');
  });
  let parseCalls = 0;
  class CountingAdapter extends BaseSourceAdapter {
    protected parse(): ParsedItem[] {
      parseCalls++;
      return [];
    }
  }
  const adapter = new CountingAdapter('test-source', 'https://example.test/feed', fetcher, new MemoryLogger());

  await assert.rejects(() => adapter.fetch(), FetchError);
  assert.equal(parseCalls, 0);
});
