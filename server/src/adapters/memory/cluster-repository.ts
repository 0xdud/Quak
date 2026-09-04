import type { ClusterClassificationResult, ClusterRecord, ClusterTag, EntityMatch, Item, MarketId, SourcePriority } from '@bvb/shared';
import type { ClusterRepository } from '../../core/ports';

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export class MemoryClusterRepository implements ClusterRepository {
  private readonly clusters = new Map<string, ClusterRecord>();
  private readonly embeddings = new Map<string, number[]>();
  private readonly tags = new Map<string, ClusterTag[]>();
  private readonly entities = new Map<string, Map<string, EntityMatch>>();
  private readonly items = new Map<string, Item[]>();
  private nextId = 1;

  async createForItem(
    item: Item,
    marketCode: MarketId,
    embedding: number[],
    sourcePriority: SourcePriority,
  ): Promise<ClusterRecord> {
    const now = new Date();
    const cluster: ClusterRecord = {
      id: String(this.nextId++),
      marketCode,
      representativeItemId: item.id,
      title: item.title,
      category: null,
      impact: null,
      summary: null,
      lang: null,
      sentiment: null,
      headline: null,
      pushSummary: null,
      detail: null,
      status: 'new',
      dropReason: null,
      itemCount: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      classifiedAt: null,
      representativeSourcePriority: sourcePriority,
    };
    this.clusters.set(cluster.id, cluster);
    this.embeddings.set(cluster.id, embedding);
    this.items.set(cluster.id, [item]);
    return cluster;
  }

  async findSimilarCluster(
    embedding: number[],
    marketCode: MarketId,
    windowHours: number,
    threshold: number,
  ): Promise<{ cluster: ClusterRecord; similarity: number } | null> {
    const cutoff = Date.now() - windowHours * 60 * 60 * 1000;
    let best: { cluster: ClusterRecord; similarity: number } | null = null;

    for (const cluster of this.clusters.values()) {
      if (cluster.marketCode !== marketCode) continue;
      if (cluster.status === 'dropped') continue;
      if (cluster.lastSeenAt.getTime() <= cutoff) continue;

      const clusterEmbedding = this.embeddings.get(cluster.id);
      if (!clusterEmbedding) continue;

      const similarity = cosineSimilarity(embedding, clusterEmbedding);
      if (similarity < threshold) continue;
      // A copy, not the live Map entry — a caller holding this across a
      // later `addItemToCluster` call must not see that mutation leak
      // backward into what's meant to be a point-in-time snapshot.
      if (!best || similarity > best.similarity) best = { cluster: { ...cluster }, similarity };
    }

    return best;
  }

  async addItemToCluster(
    clusterId: string,
    item: Item,
    embedding: number[],
    _similarity: number,
    sourcePriority: SourcePriority,
  ): Promise<ClusterRecord> {
    const cluster = this.mustFind(clusterId);
    const shouldPromote = sourcePriority === 'official' && cluster.representativeSourcePriority === 'press';

    if (shouldPromote) {
      cluster.representativeItemId = item.id;
      cluster.title = item.title;
      cluster.representativeSourcePriority = sourcePriority;
      this.embeddings.set(clusterId, embedding);
    }
    cluster.itemCount += 1;
    cluster.lastSeenAt = new Date();
    this.items.get(clusterId)!.push(item);
    // A fresh copy, not the same reference `findSimilarCluster` handed out
    // earlier — mutating that shared object in place would silently mask
    // exactly the staleness bug this return value exists to prevent (found
    // for real against Postgres, where every query returns a disconnected
    // row, not a live reference).
    return { ...cluster };
  }

  async findById(id: string): Promise<ClusterRecord | null> {
    return this.clusters.get(id) ?? null;
  }

  async findPendingClassification(limit: number, settleMinutes: number): Promise<ClusterRecord[]> {
    const cutoff = Date.now() - settleMinutes * 60 * 1000;
    return [...this.clusters.values()]
      .filter((cluster) => cluster.status === 'new' && cluster.firstSeenAt.getTime() <= cutoff)
      .sort((a, b) => a.firstSeenAt.getTime() - b.firstSeenAt.getTime())
      .slice(0, limit);
  }

  async itemsForCluster(clusterId: string): Promise<Item[]> {
    return [...(this.items.get(clusterId) ?? [])];
  }

  async recordClassification(clusterId: string, result: ClusterClassificationResult): Promise<void> {
    const cluster = this.mustFind(clusterId);
    cluster.status = 'classified';
    cluster.category = result.category;
    cluster.impact = result.impact;
    cluster.summary = result.summary;
    cluster.lang = result.lang;
    cluster.sentiment = result.sentiment;
    cluster.headline = result.headline;
    cluster.pushSummary = result.pushSummary;
    cluster.detail = result.detail;
    cluster.classifiedAt = new Date();
    this.tags.set(
      clusterId,
      result.tags.map((tag) => ({ ...tag, clusterId, marketCode: cluster.marketCode })),
    );
  }

  async markDropped(clusterId: string, reason: string): Promise<void> {
    const cluster = this.mustFind(clusterId);
    cluster.status = 'dropped';
    cluster.dropReason = reason;
  }

  async tagsForCluster(clusterId: string): Promise<ClusterTag[]> {
    return this.tags.get(clusterId) ?? [];
  }

  async recordEntityMatches(clusterId: string, matches: EntityMatch[]): Promise<void> {
    if (!this.entities.has(clusterId)) this.entities.set(clusterId, new Map());
    const bySymbol = this.entities.get(clusterId)!;
    for (const match of matches) bySymbol.set(match.symbol, match);
  }

  async entitiesForCluster(clusterId: string): Promise<EntityMatch[]> {
    return [...(this.entities.get(clusterId)?.values() ?? [])];
  }

  private mustFind(clusterId: string): ClusterRecord {
    const cluster = this.clusters.get(clusterId);
    if (!cluster) throw new Error(`unknown cluster: ${clusterId}`);
    return cluster;
  }
}
