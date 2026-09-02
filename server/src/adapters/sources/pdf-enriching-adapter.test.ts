import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RawItem } from '@bvb/shared';
import type { ItemRepository, SourceAdapter } from '../../core/ports';
import { MemoryLogger, StubFetcher } from '../../core/test-support';
import { PdfEnrichingAdapter } from './pdf-enriching-adapter';

/** Reports every URL as unseen — the common case for these tests, which exercise extraction, not dedup. */
const allUnseen: Pick<ItemRepository, 'filterUnseenUrls'> = {
  filterUnseenUrls: async (urls) => new Set(urls),
};

const PUBLISHED = new Date('2026-09-02T15:00:00Z');

function item(overrides: Partial<RawItem> = {}): RawItem {
  return {
    url: 'https://bvb.ro/info/Raportari/ANIM/report.pdf',
    title: 'ANIM - Convocare AGOA',
    body: 'STUDIOUL CINEMATOGRAFIC ANIMAFILM (AGA)',
    source: 'bvb-reports',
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

test('PdfEnrichingAdapter: replaces body with extracted text for a PDF-linked item', async () => {
  const inner = new StubSourceAdapter('bvb-reports', [item()]);
  const fetcher = new StubFetcher(() => ({
    status: 200,
    body: '',
    bodyBuffer: Buffer.from('fake pdf bytes'),
    contentType: 'application/pdf',
    notModified: false,
  }));
  const parsePdf = async () => ({ text: 'Convocare AGOA pentru data de 05.10.2026, ordinea de zi include...' });
  const adapter = new PdfEnrichingAdapter(inner, fetcher, new MemoryLogger(), allUnseen, parsePdf);

  const [result] = await adapter.fetch();
  assert.equal(result.body, 'Convocare AGOA pentru data de 05.10.2026, ordinea de zi include...');
  assert.equal(fetcher.calls.length, 1);
  assert.equal(fetcher.calls[0].url, item().url);
});

test('PdfEnrichingAdapter: non-PDF URLs pass through untouched, and the fetcher is never called for them', async () => {
  const htmlItem = item({ url: 'https://www.zf.ro/some-article', body: 'original summary' });
  const inner = new StubSourceAdapter('zf-burse', [htmlItem]);
  const fetcher = new StubFetcher(() => {
    throw new Error('must not be called for a non-PDF item');
  });
  const adapter = new PdfEnrichingAdapter(inner, fetcher, new MemoryLogger(), allUnseen);

  const [result] = await adapter.fetch();
  assert.equal(result.body, 'original summary');
  assert.equal(fetcher.calls.length, 0);
});

test('PdfEnrichingAdapter: a scanned PDF (empty/near-empty extraction) keeps the original body and logs a warning', async () => {
  const inner = new StubSourceAdapter('bvb-reports', [item()]);
  const fetcher = new StubFetcher(() => ({
    status: 200,
    body: '',
    bodyBuffer: Buffer.from('scanned pdf bytes'),
    contentType: 'application/pdf',
    notModified: false,
  }));
  const parsePdf = async () => ({ text: '\n\n\n\n\n\n\n\n\n\n' }); // real observed shape from a scanned BVB PDF
  const logger = new MemoryLogger();
  const adapter = new PdfEnrichingAdapter(inner, fetcher, logger, allUnseen, parsePdf);

  const [result] = await adapter.fetch();
  assert.equal(result.body, item().body, 'original body must survive an empty extraction');
  assert.ok(logger.getEntries().some((e) => e.level === 'warn' && e.message.includes('no meaningful text')));
});

test('PdfEnrichingAdapter: a fetch failure keeps the original body and logs a warning, without failing the whole batch', async () => {
  const items = [item({ url: 'https://bvb.ro/a.pdf' }), item({ url: 'https://bvb.ro/b.pdf', body: 'second item body' })];
  const inner = new StubSourceAdapter('bvb-reports', items);
  const fetcher = new StubFetcher((request) => {
    if (request.url.endsWith('a.pdf')) throw new Error('connection reset');
    return { status: 200, body: '', bodyBuffer: Buffer.from('x'), contentType: 'application/pdf', notModified: false };
  });
  const parsePdf = async () => ({ text: 'B document text long enough to pass the minimum length threshold check' });
  const logger = new MemoryLogger();
  const adapter = new PdfEnrichingAdapter(inner, fetcher, logger, allUnseen, parsePdf);

  const results = await adapter.fetch();
  assert.equal(results[0].body, items[0].body, 'the failed item keeps its original body');
  assert.equal(results[1].body, 'B document text long enough to pass the minimum length threshold check');
  assert.ok(logger.getEntries().some((e) => e.level === 'warn' && e.message.includes('failed')));
});

test('PdfEnrichingAdapter: content-type mismatch (URL looked like a PDF, server disagreed) keeps the original body', async () => {
  const inner = new StubSourceAdapter('bvb-reports', [item()]);
  const fetcher = new StubFetcher(() => ({
    status: 200,
    body: '<html>not actually a pdf</html>',
    bodyBuffer: Buffer.from('<html>not actually a pdf</html>'),
    contentType: 'text/html',
    notModified: false,
  }));
  const logger = new MemoryLogger();
  const adapter = new PdfEnrichingAdapter(inner, fetcher, logger, allUnseen);

  const [result] = await adapter.fetch();
  assert.equal(result.body, item().body);
  assert.ok(logger.getEntries().some((e) => e.level === 'warn' && e.message.includes('content-type disagreed')));
});

test('PdfEnrichingAdapter: notModified (304) on the PDF fetch keeps the original body without attempting extraction', async () => {
  const inner = new StubSourceAdapter('bvb-reports', [item()]);
  const fetcher = new StubFetcher(() => ({ status: 304, body: '', notModified: true }));
  let parsePdfCalls = 0;
  const parsePdf = async () => {
    parsePdfCalls++;
    return { text: 'should not be reached' };
  };
  const adapter = new PdfEnrichingAdapter(inner, fetcher, new MemoryLogger(), allUnseen, parsePdf);

  const [result] = await adapter.fetch();
  assert.equal(result.body, item().body);
  assert.equal(parsePdfCalls, 0);
});

test('PdfEnrichingAdapter: URLs already known to the item repository are skipped without fetching', async () => {
  const items = [item({ url: 'https://bvb.ro/known.pdf', body: 'known body' }), item({ url: 'https://bvb.ro/new.pdf', body: 'new item original body' })];
  const inner = new StubSourceAdapter('bvb-reports', items);
  const fetcher = new StubFetcher((request) => {
    if (request.url.endsWith('known.pdf')) throw new Error('must not be called for an already-seen URL');
    return { status: 200, body: '', bodyBuffer: Buffer.from('x'), contentType: 'application/pdf', notModified: false };
  });
  const parsePdf = async () => ({ text: 'extracted text for the new item, long enough to pass the threshold' });
  const itemRepository: Pick<ItemRepository, 'filterUnseenUrls'> = {
    filterUnseenUrls: async (urls) => new Set(urls.filter((url) => url.endsWith('new.pdf'))),
  };
  const adapter = new PdfEnrichingAdapter(inner, fetcher, new MemoryLogger(), itemRepository, parsePdf);

  const results = await adapter.fetch();
  assert.equal(results[0].body, 'known body', 'already-seen item is passed through unchanged');
  assert.equal(results[1].body, 'extracted text for the new item, long enough to pass the threshold');
  assert.equal(fetcher.calls.length, 1);
  assert.equal(fetcher.calls[0].url, 'https://bvb.ro/new.pdf');
});

test('PdfEnrichingAdapter: preserves the id of the wrapped adapter', () => {
  const inner = new StubSourceAdapter('bvb-reports', []);
  const adapter = new PdfEnrichingAdapter(inner, new StubFetcher(() => ({ status: 200, body: '', notModified: false })), new MemoryLogger(), allUnseen);
  assert.equal(adapter.id, 'bvb-reports');
});
