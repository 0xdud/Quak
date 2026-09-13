import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClusterClassificationResult, Item, MarketConfig } from '@bvb/shared';
import type { ClassificationCacheRepository, ClusterAnalyst } from '../../core/ports';
import { MemoryLogger } from '../../core/test-support';
import { CachingAnalyst } from './caching-analyst';

const RO_MARKET: MarketConfig = {
  id: 'RO',
  name: 'Romania',
  locale: 'ro',
  timezone: 'Europe/Bucharest',
  currency: 'RON',
  macroSymbol: 'RO_MACRO',
  sectorImpactCap: 6,
  sources: [],
  issuerSeed: [],
  taxonomy: ['energy'],
  tradingCalendar: { tradingDays: [1, 2, 3, 4, 5], sessionStart: '10:00', sessionEnd: '17:30' },
};

const analysis: ClusterClassificationResult = {
  category: 'energy',
  impact: 7,
  summary: 'summary',
  lang: 'ro',
  sentiment: 'neutral',
  headline: 'headline',
  pushSummary: 'push',
  detail: { whatHappened: 'x', whyItMatters: 'y', whatToWatch: null },
  tags: [{ symbol: 'SNG', link: 'direct', impact: 7, category: 'energy', confidence: 0.9 }],
};

function item(overrides: Partial<Item> = {}): Item {
  return { id: 'item-1', url: 'https://zf.ro/a', title: 'Romgaz semneaza un contract', body: 'text', source: 'zf-companii', publishedAt: new Date(), fetchedAt: new Date(), ...overrides };
}

class CountingAnalyst implements ClusterAnalyst {
  calls = 0;
  async analyze(): Promise<ClusterClassificationResult> {
    this.calls++;
    return analysis;
  }
}

class MemoryCache implements ClassificationCacheRepository {
  store = new Map<string, ClusterClassificationResult>();
  async get(contentHash: string) {
    return this.store.get(contentHash) ?? null;
  }
  async set(contentHash: string, result: ClusterClassificationResult) {
    this.store.set(contentHash, result);
  }
}

test('CachingAnalyst: a cache miss calls the inner analyst and stores the result', async () => {
  const inner = new CountingAnalyst();
  const cache = new MemoryCache();
  const analyst = new CachingAnalyst(inner, cache, new MemoryLogger());

  const result = await analyst.analyze({ items: [item()], issuers: [] }, RO_MARKET);

  assert.equal(inner.calls, 1);
  assert.equal(cache.store.size, 1);
  assert.deepEqual(result, analysis);
});

test('CachingAnalyst: identical content on a second call is a cache hit — the inner analyst is never called again', async () => {
  const inner = new CountingAnalyst();
  const cache = new MemoryCache();
  const analyst = new CachingAnalyst(inner, cache, new MemoryLogger());

  await analyst.analyze({ items: [item()], issuers: [] }, RO_MARKET);
  const second = await analyst.analyze({ items: [item()], issuers: [] }, RO_MARKET);

  assert.equal(inner.calls, 1, 'the second call must be served entirely from cache');
  assert.deepEqual(second, analysis);
});

test('CachingAnalyst: different content is a cache miss even for the same cluster field values otherwise', async () => {
  const inner = new CountingAnalyst();
  const cache = new MemoryCache();
  const analyst = new CachingAnalyst(inner, cache, new MemoryLogger());

  await analyst.analyze({ items: [item()], issuers: [] }, RO_MARKET);
  await analyst.analyze({ items: [item({ title: 'A different headline entirely' })], issuers: [] }, RO_MARKET);

  assert.equal(inner.calls, 2);
});
