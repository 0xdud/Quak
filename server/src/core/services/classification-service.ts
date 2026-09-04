import type { MarketConfig } from '@bvb/shared';
import type { ClusterAnalyst, ClusterRepository, IssuerRepository, Logger } from '../ports';

export interface ClassificationPolicy {
  /** How many `'new'` clusters to pull per sweep. */
  batchSize: number;
  /** Minutes a cluster must sit before it's eligible — see `ClusterRepository.findPendingClassification`'s doc for why. */
  settleMinutes: number;
}

/**
 * 10 minutes comfortably covers two RSS polling cycles at the default 5-minute
 * `FETCH_INTERVAL_MINUTES` — enough for a second outlet, or the official BVB
 * filing, to attach before the story is sent to the analyst. Not calibrated
 * against real multi-source arrival timing yet; revisit once there's data.
 */
export const DEFAULT_CLASSIFICATION_POLICY: ClassificationPolicy = {
  batchSize: 10,
  settleMinutes: 10,
};

export interface ClassificationRunResult {
  classified: number;
  dropped: number;
  failed: number;
}

/**
 * T4.1's orchestration: pull settled `'new'` clusters, ask the `ClusterAnalyst`
 * to classify-and-synthesize each one exactly once, then either persist the
 * result (`recordClassification`) or drop the cluster when `tickers` came back
 * empty — `tags: []` is the entire relevance engine (per the plan), so an
 * empty result is a correct, expected outcome, not a failure.
 */
export class ClassificationService {
  constructor(
    private readonly analyst: ClusterAnalyst,
    private readonly clusterRepository: Pick<ClusterRepository, 'findPendingClassification' | 'itemsForCluster' | 'recordClassification' | 'markDropped'>,
    private readonly issuerRepository: Pick<IssuerRepository, 'listByMarket'>,
    private readonly market: MarketConfig,
    private readonly logger: Logger,
    private readonly policy: ClassificationPolicy = DEFAULT_CLASSIFICATION_POLICY,
  ) {}

  async classifyPending(): Promise<ClassificationRunResult> {
    const pending = await this.clusterRepository.findPendingClassification(this.policy.batchSize, this.policy.settleMinutes);
    const result: ClassificationRunResult = { classified: 0, dropped: 0, failed: 0 };
    if (pending.length === 0) return result;

    const issuers = await this.issuerRepository.listByMarket(this.market.id);

    for (const cluster of pending) {
      try {
        const items = await this.clusterRepository.itemsForCluster(cluster.id);
        const analysis = await this.analyst.analyze({ items, issuers }, this.market);

        if (analysis.tags.length === 0) {
          await this.clusterRepository.markDropped(cluster.id, 'no issuer implicated');
          result.dropped++;
        } else {
          await this.clusterRepository.recordClassification(cluster.id, analysis);
          result.classified++;
        }
      } catch (error) {
        // Left as 'new' — it stays in `findPendingClassification`'s queue and
        // is retried on the next sweep, same as the scheduler's per-item
        // catch-and-continue for clustering/entity-tagging failures.
        result.failed++;
        this.logger.error('classification failed for a cluster, left pending for the next sweep', {
          clusterId: cluster.id,
          error: (error as Error).message,
        });
      }
    }

    return result;
  }
}
