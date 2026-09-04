import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClusterClassificationResult, ClusterRecord, ClusterTag, EntityMatch, Item, MarketId, SourcePriority } from '@bvb/shared';
import type { ClusterRepository, Embedder } from '../ports';
import { ClusteringService, DEFAULT_CLUSTERING_POLICY } from './clustering-service';

const RO = 'RO';

/**
 * Local to this test file on purpose: `core/` tests must not import
 * `adapters/` (the same `no-restricted-imports` rule the production code is
 * held to), so this doesn't reuse `MemoryClusterRepository` — that's a real
 * adapter, not a generic test double like `core/test-support.ts`'s. It only
 * implements the two methods `ClusteringService` actually calls.
 */
class FakeClusterRepository implements ClusterRepository {
  private readonly clusters = new Map<string, ClusterRecord>();
  private readonly embeddings = new Map<string, number[]>();
  private nextId = 1;

  async createForItem(item: Item, marketCode: MarketId, embedding: number[], sourcePriority: SourcePriority): Promise<ClusterRecord> {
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
    return cluster;
  }

  async findSimilarCluster(embedding: number[], marketCode: MarketId, _windowHours: number, threshold: number) {
    let best: { cluster: ClusterRecord; similarity: number } | null = null;
    for (const cluster of this.clusters.values()) {
      if (cluster.marketCode !== marketCode) continue;
      const clusterEmbedding = this.embeddings.get(cluster.id)!;
      const similarity = cosineSimilarity(embedding, clusterEmbedding);
      if (similarity < threshold) continue;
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
    const cluster = this.clusters.get(clusterId)!;
    if (sourcePriority === 'official' && cluster.representativeSourcePriority === 'press') {
      cluster.representativeItemId = item.id;
      cluster.title = item.title;
      cluster.representativeSourcePriority = sourcePriority;
      this.embeddings.set(clusterId, embedding);
    }
    cluster.itemCount += 1;
    return { ...cluster };
  }

  async findById(id: string) {
    return this.clusters.get(id) ?? null;
  }

  async findPendingClassification() {
    return [] as ClusterRecord[];
  }

  async itemsForCluster() {
    return [] as Item[];
  }

  async recordClassification(_clusterId: string, _result: ClusterClassificationResult) {}

  async markDropped() {}

  async tagsForCluster() {
    return [] as ClusterTag[];
  }

  async recordEntityMatches() {}

  async entitiesForCluster() {
    return [] as EntityMatch[];
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Deterministic stub embedder: same text -> same vector, so tests don't depend on a real model. */
class StubEmbedder implements Embedder {
  readonly dimensions = 3;
  constructor(private readonly vectors: Record<string, number[]>) {}

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const vector = this.vectors[text];
      if (!vector) throw new Error(`StubEmbedder has no vector configured for: ${text}`);
      return vector;
    });
  }
}

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: 'item-1',
    url: 'https://zf.ro/a',
    title: 'Romgaz anunta un contract',
    body: 'text',
    source: 'zf-companii',
    publishedAt: new Date(),
    fetchedAt: new Date(),
    ...overrides,
  };
}

test('ClusteringService: a genuinely new story creates a new cluster', async () => {
  const embedder = new StubEmbedder({ 'Romgaz anunta un contract\ntext': [1, 0, 0] });
  const repo = new FakeClusterRepository();
  const service = new ClusteringService(embedder, repo);

  const result = await service.clusterItem(item(), RO, 'press');
  assert.equal(result.isNew, true);
  assert.equal(result.cluster.itemCount, 1);
});

test('ClusteringService: a near-duplicate story attaches to the existing cluster instead of creating a new one', async () => {
  const first = item({ id: 'item-1', title: 'Romgaz semneaza un contract nou', source: 'zf-companii' });
  const second = item({ id: 'item-2', title: 'SNGN Romgaz a semnat un contract', url: 'https://profit.ro/b', source: 'profit' });

  const embedder = new StubEmbedder({
    [`${first.title}\n${first.body}`]: [1, 0, 0],
    [`${second.title}\n${second.body}`]: [0.99, 0.05, 0],
  });
  const repo = new FakeClusterRepository();
  const service = new ClusteringService(embedder, repo);

  const firstResult = await service.clusterItem(first, RO, 'press');
  const secondResult = await service.clusterItem(second, RO, 'press');

  assert.equal(secondResult.isNew, false);
  assert.equal(secondResult.cluster.id, firstResult.cluster.id);
  assert.equal(secondResult.cluster.itemCount, 2);
});

test('ClusteringService: an unrelated story does not attach, and creates its own cluster', async () => {
  const first = item({ id: 'item-1', title: 'Romgaz anunta un contract', source: 'zf-companii' });
  const unrelated = item({ id: 'item-2', title: 'MedLife deschide o clinica noua', url: 'https://profit.ro/c', source: 'profit' });

  const embedder = new StubEmbedder({
    [`${first.title}\n${first.body}`]: [1, 0, 0],
    [`${unrelated.title}\n${unrelated.body}`]: [0, 1, 0],
  });
  const repo = new FakeClusterRepository();
  const service = new ClusteringService(embedder, repo);

  const firstResult = await service.clusterItem(first, RO, 'press');
  const secondResult = await service.clusterItem(unrelated, RO, 'press');

  assert.equal(secondResult.isNew, true);
  assert.notEqual(secondResult.cluster.id, firstResult.cluster.id);
});

test('ClusteringService: an official filing joining a press-led cluster becomes its canonical representative (T3.3)', async () => {
  const pressItem = item({ id: 'item-1', title: 'ZF: Romgaz ar putea semna un contract mare', source: 'zf-companii' });
  const officialItem = item({
    id: 'item-2',
    title: 'Raport curent: Romgaz semneaza contract',
    url: 'https://bvb.ro/reports/romgaz.pdf',
    source: 'bvb-reports',
  });

  const embedder = new StubEmbedder({
    [`${pressItem.title}\n${pressItem.body}`]: [1, 0, 0],
    [`${officialItem.title}\n${officialItem.body}`]: [0.99, 0.05, 0],
  });
  const repo = new FakeClusterRepository();
  const service = new ClusteringService(embedder, repo);

  await service.clusterItem(pressItem, RO, 'press');
  const officialResult = await service.clusterItem(officialItem, RO, 'official');

  assert.equal(officialResult.isNew, false, 'still the same story, so it must attach, not create a new cluster');
  assert.equal(officialResult.cluster.representativeItemId, 'item-2');
  assert.equal(officialResult.cluster.title, 'Raport curent: Romgaz semneaza contract');
  assert.equal(officialResult.cluster.representativeSourcePriority, 'official');
});

test('DEFAULT_CLUSTERING_POLICY matches the calibrated values, not the plan\'s uncalibrated 0.85 suggestion', () => {
  assert.equal(DEFAULT_CLUSTERING_POLICY.similarityThreshold, 0.9);
  assert.equal(DEFAULT_CLUSTERING_POLICY.windowHours, 48);
});
