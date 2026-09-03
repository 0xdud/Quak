import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryLogger, StubFetcher } from '../../core/test-support';
import { RssSourceAdapter } from './rss-source-adapter';

const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Bursa</title>
    <link>https://www.bursa.ro</link>
    <item>
      <title><![CDATA[Romgaz semneaza un contract nou]]></title>
      <link>https://www.bursa.ro/romgaz-contract-nou.html</link>
      <pubDate>Sun, 30 Aug 2026 08:00:00 +0300</pubDate>
      <description><![CDATA[Romgaz a semnat un contract de furnizare pe termen lung.]]></description>
    </item>
    <item>
      <title><![CDATA[BNR mentine dobanda de referinta]]></title>
      <link>https://www.bursa.ro/bnr-dobanda.html</link>
      <pubDate>Sun, 30 Aug 2026 09:00:00 +0300</pubDate>
      <description><![CDATA[Banca Nationala a Romaniei a decis mentinerea dobanzii.]]></description>
    </item>
  </channel>
</rss>`;

test('RssSourceAdapter: parses a well-formed feed into RawItems, one class, config-driven by url/id', async () => {
  const fetcher = new StubFetcher(() => ({ status: 200, body: FEED, notModified: false }));
  const adapter = new RssSourceAdapter('bursa', 'https://www.bursa.ro/rss', fetcher, new MemoryLogger());

  const items = await adapter.fetch();
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Romgaz semneaza un contract nou');
  assert.equal(items[0].url, 'https://www.bursa.ro/romgaz-contract-nou.html');
  assert.equal(items[0].source, 'bursa');
  assert.equal(items[0].body, 'Romgaz a semnat un contract de furnizare pe termen lung.');
  assert.equal(items[0].publishedAt.toISOString(), new Date('2026-08-30T05:00:00Z').toISOString());
});

test('RssSourceAdapter: the same class handles a second, differently-configured feed — no subclass needed', async () => {
  const otherFeed = FEED.replace(/bursa\.ro/g, 'zf.ro');
  const fetcher = new StubFetcher(() => ({ status: 200, body: otherFeed, notModified: false }));
  const adapter = new RssSourceAdapter('zf-burse', 'https://www.zf.ro/rss/burse', fetcher, new MemoryLogger());

  const items = await adapter.fetch();
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'zf-burse');
  assert.equal(items[0].url, 'https://www.zf.ro/romgaz-contract-nou.html');
});

test('RssSourceAdapter: drops entries missing a link, title, or parseable date', async () => {
  const feed = `<?xml version="1.0"?>
    <rss version="2.0"><channel>
      <item><title>Has everything</title><link>https://x.test/a</link><pubDate>Sun, 30 Aug 2026 08:00:00 +0300</pubDate></item>
      <item><title>No link</title><pubDate>Sun, 30 Aug 2026 08:00:00 +0300</pubDate></item>
      <item><link>https://x.test/no-title</link><pubDate>Sun, 30 Aug 2026 08:00:00 +0300</pubDate></item>
      <item><title>No date</title><link>https://x.test/no-date</link></item>
    </channel></rss>`;
  const fetcher = new StubFetcher(() => ({ status: 200, body: feed, notModified: false }));
  const logger = new MemoryLogger();
  const adapter = new RssSourceAdapter('test', 'https://x.test/rss', fetcher, logger);

  const items = await adapter.fetch();
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Has everything');
  assert.equal(
    logger.getEntries().filter((e) => e.level === 'warn').length,
    3,
    'each of the three malformed entries should be logged',
  );
});

test('RssSourceAdapter: a 304 short-circuits before the XML is ever parsed', async () => {
  const fetcher = new StubFetcher(() => ({ status: 304, body: '', notModified: true }));
  const adapter = new RssSourceAdapter('bursa', 'https://www.bursa.ro/rss', fetcher, new MemoryLogger());

  const items = await adapter.fetch();
  assert.deepEqual(items, []);
});

test('RssSourceAdapter: malformed XML surfaces as a ParseError, not a raw parser exception', async () => {
  const fetcher = new StubFetcher(() => ({ status: 200, body: 'not xml at all <<<', notModified: false }));
  const adapter = new RssSourceAdapter('bursa', 'https://www.bursa.ro/rss', fetcher, new MemoryLogger());

  await assert.rejects(() => adapter.fetch(), (error: unknown) => {
    assert.equal((error as Error).constructor.name, 'ParseError');
    return true;
  });
});
