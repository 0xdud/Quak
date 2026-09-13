import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClusterClassificationResult, MarketConfig } from '@bvb/shared';
import { PermanentError, TransientError } from '../../core/errors';
import type { ClusterAnalyst } from '../../core/ports';
import { MemoryLogger } from '../../core/test-support';
import { RetryingAnalyst } from './retrying-analyst';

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
  impact: 5,
  summary: 's',
  lang: 'ro',
  sentiment: 'neutral',
  headline: 'h',
  pushSummary: 'p',
  detail: { whatHappened: 'x', whyItMatters: 'y', whatToWatch: null },
  tags: [],
};

test('RetryingAnalyst: retries a TransientError and returns the eventual success', async () => {
  let callIndex = 0;
  const inner: ClusterAnalyst = {
    async analyze() {
      if (callIndex++ < 2) throw new TransientError('temporary blip');
      return analysis;
    },
  };
  const analyst = new RetryingAnalyst(inner, new MemoryLogger(), 5, 1);

  const result = await analyst.analyze({ items: [], issuers: [] }, RO_MARKET);
  assert.deepEqual(result, analysis);
  assert.equal(callIndex, 3);
});

test('RetryingAnalyst: gives up after maxAttempts', async () => {
  let calls = 0;
  const inner: ClusterAnalyst = {
    async analyze() {
      calls++;
      throw new TransientError('always fails');
    },
  };
  const analyst = new RetryingAnalyst(inner, new MemoryLogger(), 3, 1);

  await assert.rejects(() => analyst.analyze({ items: [], issuers: [] }, RO_MARKET), TransientError);
  assert.equal(calls, 3);
});

test('RetryingAnalyst: a PermanentError is never retried', async () => {
  let calls = 0;
  const inner: ClusterAnalyst = {
    async analyze() {
      calls++;
      throw new PermanentError('bad request');
    },
  };
  const analyst = new RetryingAnalyst(inner, new MemoryLogger(), 5, 1);

  await assert.rejects(() => analyst.analyze({ items: [], issuers: [] }, RO_MARKET), PermanentError);
  assert.equal(calls, 1, 'a permanent error must not be retried');
});

test('RetryingAnalyst: a non-taxonomy error (e.g. a bug) is never retried either', async () => {
  let calls = 0;
  const inner: ClusterAnalyst = {
    async analyze() {
      calls++;
      throw new Error('unexpected');
    },
  };
  const analyst = new RetryingAnalyst(inner, new MemoryLogger(), 5, 1);

  await assert.rejects(() => analyst.analyze({ items: [], issuers: [] }, RO_MARKET), /unexpected/);
  assert.equal(calls, 1);
});
