import type { ClusterAnalysisInput, ClusterClassificationResult, MarketConfig } from '@bvb/shared';
import type { ClusterAnalyst, UsageTracker } from '../../core/ports';

/**
 * Thrown when the daily token budget is already spent — deliberately not
 * `TransientError`/`PermanentError`: it isn't worth retrying within this
 * process (the budget won't refill in the next second), but it also isn't
 * permanent in the pipeline-wide sense (it resolves on its own once the
 * day rolls over). `ClassificationService` catches it like any other
 * failure and leaves the cluster `'new'` for the next sweep — which, once
 * the date changes, succeeds without any special-casing.
 */
export class DailyBudgetExceededError extends Error {
  constructor(usedTokens: number, dailyBudget: number) {
    super(`daily token budget exceeded: ${usedTokens}/${dailyBudget} tokens already used today`);
    this.name = 'DailyBudgetExceededError';
  }
}

/**
 * T4.3's circuit breaker: checks `UsageTracker.todayUsage()` before every
 * call and refuses outright once the budget is spent, rather than making
 * the call and finding out after the fact. Sits outside `RetryingAnalyst`
 * in the standard composition — a budget-exceeded state isn't worth
 * retrying, so there's no reason to spend the retry budget on it.
 */
export class BudgetGuardedAnalyst implements ClusterAnalyst {
  constructor(
    private readonly inner: ClusterAnalyst,
    private readonly usageTracker: Pick<UsageTracker, 'todayUsage'>,
    private readonly dailyTokenBudget: number,
  ) {}

  async analyze(input: ClusterAnalysisInput, market: MarketConfig): Promise<ClusterClassificationResult> {
    const usedTokens = await this.usageTracker.todayUsage();
    if (usedTokens >= this.dailyTokenBudget) {
      throw new DailyBudgetExceededError(usedTokens, this.dailyTokenBudget);
    }
    return this.inner.analyze(input, market);
  }
}
