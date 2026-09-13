import type { ClusterClassificationResult } from '@bvb/shared';
import type { ClassificationCacheRepository } from '../../core/ports';

export class MemoryClassificationCacheRepository implements ClassificationCacheRepository {
  private readonly cache = new Map<string, ClusterClassificationResult>();

  async get(contentHash: string): Promise<ClusterClassificationResult | null> {
    return this.cache.get(contentHash) ?? null;
  }

  async set(contentHash: string, result: ClusterClassificationResult): Promise<void> {
    this.cache.set(contentHash, result);
  }
}
