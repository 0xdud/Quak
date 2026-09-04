import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DiscoveredSourceConfig } from '@bvb/shared';
import { PermanentError } from '../../core/errors';
import { MemoryLogger, StubFetcher } from '../../core/test-support';
import { PdfEnrichingAdapter } from './pdf-enriching-adapter';
import { ReadabilityEnrichingAdapter } from './readability-enriching-adapter';
import { createSourceAdapter } from './source-factory';

const fetcher = new StubFetcher(() => ({ status: 200, body: '', notModified: false }));
const logger = new MemoryLogger();
const itemRepository = { filterUnseenUrls: async (urls: string[]) => new Set(urls) };
const deps = { fetcher, logger, itemRepository };

test('createSourceAdapter: "rss" builds an RssSourceAdapter wrapped in ReadabilityEnrichingAdapter, using the config id/url', () => {
  const config: DiscoveredSourceConfig = {
    id: 'zf-burse',
    name: 'ZF',
    type: 'rss',
    url: 'https://www.zf.ro/rss/burse',
    region: 'RO',
    discovered: true,
    priority: 'press',
  };
  const adapter = createSourceAdapter(config, deps);
  assert.ok(adapter instanceof ReadabilityEnrichingAdapter);
  assert.equal(adapter.id, 'zf-burse');
});

test('createSourceAdapter: "html" builds an HtmlSourceAdapter wrapped in PdfEnrichingAdapter, using the JSON-decoded selector', () => {
  const config: DiscoveredSourceConfig = {
    id: 'bvb-reports',
    name: 'BVB',
    type: 'html',
    url: 'https://bvb.ro/x',
    region: 'RO',
    discovered: true,
    priority: 'official',
    selector: JSON.stringify({
      row: '#gvv tbody tr',
      symbol: 'td:nth-child(1) a',
      company: 'td:nth-child(2)',
      description: 'td:nth-child(3)',
      date: 'td:nth-child(4)',
      docType: 'td:nth-child(5)',
      links: 'td:nth-child(6) a.aLinks',
    }),
  };
  const adapter = createSourceAdapter(config, deps);
  assert.ok(adapter instanceof PdfEnrichingAdapter);
  assert.equal(adapter.id, 'bvb-reports');
});

test('createSourceAdapter: "html" without a selector throws PermanentError rather than constructing a broken adapter', () => {
  const config: DiscoveredSourceConfig = {
    id: 'bad-html',
    name: 'Bad',
    type: 'html',
    url: 'https://example.test/x',
    region: 'RO',
    discovered: true,
    priority: 'official',
  };
  assert.throws(() => createSourceAdapter(config, deps), PermanentError);
});

test('createSourceAdapter: "api" is not implemented yet and throws PermanentError, not a crash', () => {
  const config: DiscoveredSourceConfig = {
    id: 'some-api',
    name: 'Some API',
    type: 'api',
    url: 'https://example.test/api',
    region: 'RO',
    discovered: true,
    priority: 'press',
  };
  assert.throws(() => createSourceAdapter(config, deps), PermanentError);
});
