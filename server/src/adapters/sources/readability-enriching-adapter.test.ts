import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RawItem } from '@bvb/shared';
import type { ItemRepository, SourceAdapter } from '../../core/ports';
import { MemoryLogger, StubFetcher } from '../../core/test-support';
import { ReadabilityEnrichingAdapter } from './readability-enriching-adapter';

/** Reports every URL as unseen — the common case for these tests, which exercise extraction, not dedup. */
const allUnseen: Pick<ItemRepository, 'filterUnseenUrls'> = {
  filterUnseenUrls: async (urls) => new Set(urls),
};

const PUBLISHED = new Date('2026-09-02T15:00:00Z');
const LONG_ARTICLE = 'A'.repeat(250);

function item(overrides: Partial<RawItem> = {}): RawItem {
  return {
    url: 'https://www.zf.ro/companii/romgaz-contract-nou',
    title: 'Romgaz semneaza un contract nou',
    body: 'Romgaz a anuntat astazi semnarea unui contract.',
    source: 'zf-companii',
    publishedAt: PUBLISHED,
    ...overrides,
  };
}

class StubSourceAdapter implements SourceAdapter {
  constructor(
    readonly id: string,
    private readonly items: RawItem[],
  ) {}

  async fetch(): Promise<RawItem[]> {
    return this.items;
  }
}

test('ReadabilityEnrichingAdapter: replaces body with the extracted article text', async () => {
  const inner = new StubSourceAdapter('zf-companii', [item()]);
  const fetcher = new StubFetcher(() => ({ status: 200, body: '<html><body>ignored by the stub extractor</body></html>', notModified: false }));
  const extractArticle = () => ({ textContent: LONG_ARTICLE });
  const adapter = new ReadabilityEnrichingAdapter(inner, fetcher, new MemoryLogger(), allUnseen, extractArticle);

  const [result] = await adapter.fetch();
  assert.equal(result.body, LONG_ARTICLE);
  assert.equal(fetcher.calls.length, 1);
  assert.equal(fetcher.calls[0].url, item().url);
});

test('ReadabilityEnrichingAdapter: an extraction shorter than the feed snippet threshold keeps the original body', async () => {
  const inner = new StubSourceAdapter('zf-companii', [item()]);
  const fetcher = new StubFetcher(() => ({ status: 200, body: '<html></html>', notModified: false }));
  const extractArticle = () => ({ textContent: 'too short' });
  const logger = new MemoryLogger();
  const adapter = new ReadabilityEnrichingAdapter(inner, fetcher, logger, allUnseen, extractArticle);

  const [result] = await adapter.fetch();
  assert.equal(result.body, item().body);
  assert.ok(logger.getEntries().some((e) => e.level === 'warn' && e.message.includes('too little text')));
});

test('ReadabilityEnrichingAdapter: Readability finding no article at all (null parse) keeps the original body', async () => {
  const inner = new StubSourceAdapter('zf-companii', [item()]);
  const fetcher = new StubFetcher(() => ({ status: 200, body: '<html></html>', notModified: false }));
  const extractArticle = () => null;
  const adapter = new ReadabilityEnrichingAdapter(inner, fetcher, new MemoryLogger(), allUnseen, extractArticle);

  const [result] = await adapter.fetch();
  assert.equal(result.body, item().body);
});

test('ReadabilityEnrichingAdapter: a fetch failure keeps the original body and logs a warning, without failing the whole batch', async () => {
  const items = [item({ url: 'https://www.zf.ro/a' }), item({ url: 'https://www.zf.ro/b', body: 'second item body' })];
  const inner = new StubSourceAdapter('zf-companii', items);
  const fetcher = new StubFetcher((request) => {
    if (request.url.endsWith('/a')) throw new Error('connection reset');
    return { status: 200, body: '<html></html>', notModified: false };
  });
  const extractArticle = () => ({ textContent: LONG_ARTICLE });
  const logger = new MemoryLogger();
  const adapter = new ReadabilityEnrichingAdapter(inner, fetcher, logger, allUnseen, extractArticle);

  const results = await adapter.fetch();
  assert.equal(results[0].body, items[0].body, 'the failed item keeps its original body');
  assert.equal(results[1].body, LONG_ARTICLE);
  assert.ok(logger.getEntries().some((e) => e.level === 'warn' && e.message.includes('failed')));
});

test('ReadabilityEnrichingAdapter: notModified (304) keeps the original body without attempting extraction', async () => {
  const inner = new StubSourceAdapter('zf-companii', [item()]);
  const fetcher = new StubFetcher(() => ({ status: 304, body: '', notModified: true }));
  let extractCalls = 0;
  const extractArticle = () => {
    extractCalls++;
    return { textContent: LONG_ARTICLE };
  };
  const adapter = new ReadabilityEnrichingAdapter(inner, fetcher, new MemoryLogger(), allUnseen, extractArticle);

  const [result] = await adapter.fetch();
  assert.equal(result.body, item().body);
  assert.equal(extractCalls, 0);
});

test('ReadabilityEnrichingAdapter: URLs already known to the item repository are skipped without fetching', async () => {
  const items = [item({ url: 'https://www.zf.ro/known', body: 'known body' }), item({ url: 'https://www.zf.ro/new', body: 'new item original body' })];
  const inner = new StubSourceAdapter('zf-companii', items);
  const fetcher = new StubFetcher((request) => {
    if (request.url.endsWith('/known')) throw new Error('must not be called for an already-seen URL');
    return { status: 200, body: '<html></html>', notModified: false };
  });
  const extractArticle = () => ({ textContent: LONG_ARTICLE });
  const itemRepository: Pick<ItemRepository, 'filterUnseenUrls'> = {
    filterUnseenUrls: async (urls) => new Set(urls.filter((url) => url.endsWith('/new'))),
  };
  const adapter = new ReadabilityEnrichingAdapter(inner, fetcher, new MemoryLogger(), itemRepository, extractArticle);

  const results = await adapter.fetch();
  assert.equal(results[0].body, 'known body', 'already-seen item is passed through unchanged');
  assert.equal(results[1].body, LONG_ARTICLE);
  assert.equal(fetcher.calls.length, 1);
  assert.equal(fetcher.calls[0].url, 'https://www.zf.ro/new');
});

test('ReadabilityEnrichingAdapter: preserves the id of the wrapped adapter', () => {
  const inner = new StubSourceAdapter('zf-companii', []);
  const adapter = new ReadabilityEnrichingAdapter(inner, new StubFetcher(() => ({ status: 200, body: '', notModified: false })), new MemoryLogger(), allUnseen);
  assert.equal(adapter.id, 'zf-companii');
});
