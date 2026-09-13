import type { ClusterAnalysisInput, ClusterClassificationResult, MarketConfig } from '@bvb/shared';
import { TransientError } from '../../core/errors';
import type { ClusterAnalyst, Logger } from '../../core/ports';
import { sleep } from '../http/sleep';

/**
 * Retries only `TransientError` (network blip, rate limit, a 5xx from the
 * model provider) — a `PermanentError` (bad request, auth failure) or a
 * model-output-validation failure (already retried once, internally, by
 * `AnthropicAnalyst` itself — a separate concern from an API-call failure)
 * propagates immediately. Deliberately provider-agnostic, mirroring
 * `RetryingFetcher`: it only knows the shared `TransientError`/`PermanentError`
 * taxonomy, not any Anthropic-specific error type, so a future `BedrockAnalyst`
 * gets the same retry behavior for free as long as it translates its own
 * provider errors into that taxonomy at its boundary.
 */
export class RetryingAnalyst implements ClusterAnalyst {
  constructor(
    private readonly inner: ClusterAnalyst,
    private readonly logger: Logger,
    private readonly maxAttempts = 3,
    private readonly baseDelayMs = 1000,
  ) {}

  async analyze(input: ClusterAnalysisInput, market: MarketConfig): Promise<ClusterClassificationResult> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.inner.analyze(input, market);
      } catch (error) {
        if (!(error instanceof TransientError) || attempt >= this.maxAttempts) throw error;
        const delayMs = this.baseDelayMs * 2 ** (attempt - 1);
        this.logger.warn('retrying cluster analysis after a transient error', {
          attempt,
          delayMs,
          error: (error as Error).message,
        });
        await sleep(delayMs);
      }
    }
  }
}
