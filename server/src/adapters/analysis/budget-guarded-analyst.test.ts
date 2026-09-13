import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClusterClassificationResult, MarketConfig } from '@bvb/shared';
import type { ClusterAnalyst, UsageTracker } from '../../core/ports';
import { BudgetGuardedAnalyst, DailyBudgetExceededError } from './budget-guarded-analyst';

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

class CountingAnalyst implements ClusterAnalyst {
  calls = 0;
  async analyze(): Promise<ClusterClassificationResult> {
    this.calls++;
    return analysis;
  }
}

function usageTrackerAt(tokens: number): Pick<UsageTracker, 'todayUsage'> {
  return { todayUsage: async () => tokens };
}

test('BudgetGuardedAnalyst: under budget, delegates to the inner analyst', async () => {
  const inner = new CountingAnalyst();
  const analyst = new BudgetGuardedAnalyst(inner, usageTrackerAt(1000), 500_000);

  const result = await analyst.analyze({ items: [], issuers: [] }, RO_MARKET);
  assert.deepEqual(result, analysis);
  assert.equal(inner.calls, 1);
});

test('BudgetGuardedAnalyst: at or over budget, refuses without calling the inner analyst at all', async () => {
  const inner = new CountingAnalyst();
  const analyst = new BudgetGuardedAnalyst(inner, usageTrackerAt(500_000), 500_000);

  await assert.rejects(() => analyst.analyze({ items: [], issuers: [] }, RO_MARKET), DailyBudgetExceededError);
  assert.equal(inner.calls, 0, 'a budget-exceeded state must never reach the model');
});

test('BudgetGuardedAnalyst: the error message reports both the used and the budgeted amount', async () => {
  const analyst = new BudgetGuardedAnalyst(new CountingAnalyst(), usageTrackerAt(750_000), 500_000);

  await assert.rejects(() => analyst.analyze({ items: [], issuers: [] }, RO_MARKET), /750000\/500000/);
});
