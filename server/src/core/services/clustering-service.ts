import type { ClusterRecord, Item, MarketId, SourcePriority } from '@bvb/shared';
import type { ClusterRepository, Embedder } from '../ports';

export interface ClusteringPolicy {
  /** Cosine similarity at/above which two items are treated as the same story. */
  similarityThreshold: number;
  /** How far back to search for a matching cluster. */
  windowHours: number;
}

/**
 * Calibrated against real Romanian financial headlines (2026-09-03) with
 * `XenovaEmbedder`, not taken from the plan's own suggested 0.85 starting
 * point. At 0.85, two *different* companies in the same sector — a Romgaz
 * gas-supply contract vs. a Hidroelectrica power-supply contract, both
 * generic "company signs supply contract" stories — scored 0.8893, which
 * would have merged them into one cluster. Genuine same-story pairs (same
 * event, different outlets or phrasing) scored 0.92–0.94 in the same test.
 * 0.90 sits in the gap: comfortably above the same-sector false-merge risk,
 * comfortably below true same-story pairs.
 */
export const DEFAULT_CLUSTERING_POLICY: ClusteringPolicy = {
  similarityThreshold: 0.9,
  windowHours: 48,
};

export interface ClusterItemResult {
  cluster: ClusterRecord;
  isNew: boolean;
}

/**
 * T3.2: decides whether a newly-ingested item is a story already being
 * tracked (attach it to the existing cluster) or a new one (start a
 * cluster). T3.3's canonicalization — does this item's source outrank the
 * cluster's current representative? — is `ClusterRepository`'s job inside
 * `addItemToCluster`/`createForItem`; this service only ever passes the
 * item's `sourcePriority` through, it doesn't decide promotion itself.
 */
export class ClusteringService {
  constructor(
    private readonly embedder: Embedder,
    private readonly clusterRepository: ClusterRepository,
    private readonly policy: ClusteringPolicy = DEFAULT_CLUSTERING_POLICY,
  ) {}

  async clusterItem(item: Item, marketCode: MarketId, sourcePriority: SourcePriority): Promise<ClusterItemResult> {
    const [embedding] = await this.embedder.embed([textFor(item)]);
    return this.clusterEmbeddedItem(item, embedding, marketCode, sourcePriority);
  }

  /**
   * Embeds every item from one source poll in a single batched call, instead
   * of the one-call-per-item cost `clusterItem` alone would incur across a
   * whole batch — a source can return dozens of items in one run, and
   * `embed()` already accepts a batch. Pair each returned embedding with its
   * item (same order as `items`) and pass it to `clusterEmbeddedItem`
   * individually, one at a time, so a failure on one item still leaves the
   * others to clear on their own — exactly like calling `clusterItem` in a
   * loop, just without the redundant embedding calls.
   */
  async embedItems(items: Item[]): Promise<number[][]> {
    if (items.length === 0) return [];
    return this.embedder.embed(items.map(textFor));
  }

  async clusterEmbeddedItem(
    item: Item,
    embedding: number[],
    marketCode: MarketId,
    sourcePriority: SourcePriority,
  ): Promise<ClusterItemResult> {
    const match = await this.clusterRepository.findSimilarCluster(
      embedding,
      marketCode,
      this.policy.windowHours,
      this.policy.similarityThreshold,
    );

    if (match) {
      // The return value, not `match.cluster` — that's a snapshot from
      // before this call, and a promotion changes representativeItemId/
      // title right here. Returning the stale snapshot instead was a real
      // bug, only caught once this ran against Postgres: the in-memory fake
      // originally mutated the same object `findSimilarCluster` had handed
      // out, which happened to make the bug invisible there.
      const updated = await this.clusterRepository.addItemToCluster(
        match.cluster.id,
        item,
        embedding,
        match.similarity,
        sourcePriority,
      );
      return { cluster: updated, isNew: false };
    }

    const cluster = await this.clusterRepository.createForItem(item, marketCode, embedding, sourcePriority);
    return { cluster, isNew: true };
  }
}

function textFor(item: Item): string {
  return `${item.title}\n${item.body}`.trim();
}
