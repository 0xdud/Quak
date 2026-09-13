import type { ClusterAnalysisInput, ClusterClassificationResult, MarketConfig } from '@bvb/shared';
import type { ClassificationCacheRepository, ClusterAnalyst, Logger } from '../../core/ports';
import { hashClusterContent } from './content-hash';

/**
 * T4.3's response cache: outermost in the standard composition, so a cache
 * hit skips the budget check and retry logic entirely — a hit costs nothing
 * and shouldn't be blocked by either. Keyed on `hashClusterContent`, not the
 * cluster id (see that function's doc for why identical content across two
 * different calls is a real, not hypothetical, case).
 */
export class CachingAnalyst implements ClusterAnalyst {
  constructor(
    private readonly inner: ClusterAnalyst,
    private readonly cache: ClassificationCacheRepository,
    private readonly logger: Logger,
  ) {}

  async analyze(input: ClusterAnalysisInput, market: MarketConfig): Promise<ClusterClassificationResult> {
    const contentHash = hashClusterContent(input.items);
    const cached = await this.cache.get(contentHash);
    if (cached) {
      this.logger.info('classification cache hit — skipped the model call', { contentHash });
      return cached;
    }

    const result = await this.inner.analyze(input, market);
    await this.cache.set(contentHash, result);
    return result;
  }
}
