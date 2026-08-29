import type { ClusterClassificationResult, ClusterRecord, ClusterTag, Item, MarketId } from '@bvb/shared';
import type { ClusterRepository } from '../../core/ports';

export class MemoryClusterRepository implements ClusterRepository {
  private readonly clusters = new Map<string, ClusterRecord>();
  private readonly tags = new Map<string, ClusterTag[]>();
  private nextId = 1;

  async createForItem(item: Item, marketCode: MarketId): Promise<ClusterRecord> {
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
      status: 'new',
      dropReason: null,
      itemCount: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      classifiedAt: null,
    };
    this.clusters.set(cluster.id, cluster);
    return cluster;
  }

  async findById(id: string): Promise<ClusterRecord | null> {
    return this.clusters.get(id) ?? null;
  }

  async findPendingClassification(limit: number): Promise<ClusterRecord[]> {
    return [...this.clusters.values()]
      .filter((cluster) => cluster.status === 'new')
      .sort((a, b) => a.firstSeenAt.getTime() - b.firstSeenAt.getTime())
      .slice(0, limit);
  }

  async recordClassification(clusterId: string, result: ClusterClassificationResult): Promise<void> {
    const cluster = this.mustFind(clusterId);
    cluster.status = 'classified';
    cluster.category = result.category;
    cluster.impact = result.impact;
    cluster.summary = result.summary;
    cluster.lang = result.lang;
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

  private mustFind(clusterId: string): ClusterRecord {
    const cluster = this.clusters.get(clusterId);
    if (!cluster) throw new Error(`unknown cluster: ${clusterId}`);
    return cluster;
  }
}
