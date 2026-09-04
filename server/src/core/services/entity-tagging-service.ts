import type { Issuer, Item, MarketId } from '@bvb/shared';
import type { ClusterRepository, EntityResolver, ReviewQueueRepository } from '../ports';
import { classifyMatches, DEFAULT_AMBIGUITY_POLICY, type AmbiguityPolicy } from './classify-matches';

/**
 * Runs the resolver against one cluster's representative item and persists
 * the result: confident matches go to `cluster_entities`
 * (`ClusterRepository.recordEntityMatches`), everything quarantined goes to
 * the review queue. Ties T2.3/T2.4 together into the one thing a caller
 * actually needs to do once a cluster's representative text is known.
 */
export class EntityTaggingService {
  constructor(
    private readonly entityResolver: EntityResolver,
    private readonly clusterRepository: Pick<ClusterRepository, 'recordEntityMatches'>,
    private readonly reviewQueueRepository: ReviewQueueRepository,
    private readonly ambiguityPolicy: AmbiguityPolicy = DEFAULT_AMBIGUITY_POLICY,
  ) {}

  async tagCluster(clusterId: string, item: Item, marketCode: MarketId, issuers: Issuer[]): Promise<void> {
    const text = `${item.title}\n${item.body}`;
    const matches = this.entityResolver.resolve(text, issuers);
    const { accepted, review } = classifyMatches(matches, this.ambiguityPolicy);

    if (accepted.length > 0) {
      await this.clusterRepository.recordEntityMatches(clusterId, accepted);
    }

    for (const entry of review) {
      await this.reviewQueueRepository.enqueue({
        itemId: item.id,
        marketCode,
        candidates: entry.matches,
        reason: entry.reason,
      });
    }
  }
}
