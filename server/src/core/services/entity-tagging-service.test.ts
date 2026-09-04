import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EntityMatch, Issuer, Item, ReviewQueueEntry, ReviewReason } from '@bvb/shared';
import type { ClusterRepository, EntityResolver, ReviewQueueRepository } from '../ports';
import { EntityTaggingService } from './entity-tagging-service';

const RO = 'RO';

class FakeResolver implements EntityResolver {
  constructor(private readonly matches: EntityMatch[]) {}
  resolve(): EntityMatch[] {
    return this.matches;
  }
}

class RecordingClusterRepository implements Pick<ClusterRepository, 'recordEntityMatches'> {
  readonly recorded: Array<{ clusterId: string; matches: EntityMatch[] }> = [];
  async recordEntityMatches(clusterId: string, matches: EntityMatch[]): Promise<void> {
    this.recorded.push({ clusterId, matches });
  }
}

class RecordingReviewQueue implements ReviewQueueRepository {
  readonly enqueued: Array<{ itemId: string; candidates: EntityMatch[]; reason: ReviewReason }> = [];

  async enqueue(input: { itemId: string; marketCode: string; candidates: EntityMatch[]; reason: ReviewReason }): Promise<ReviewQueueEntry> {
    this.enqueued.push(input);
    return {
      id: String(this.enqueued.length),
      itemId: input.itemId,
      marketCode: input.marketCode,
      candidates: input.candidates,
      reason: input.reason,
      status: 'pending',
      confirmedSymbols: null,
      reviewedAt: null,
      createdAt: new Date(),
    };
  }
  async listPending(): Promise<ReviewQueueEntry[]> {
    return [];
  }
  async confirm(): Promise<void> {}
  async reject(): Promise<void> {}
}

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: 'item-1',
    url: 'https://zf.ro/a',
    title: 'Romgaz semneaza un contract',
    body: 'text',
    source: 'zf-companii',
    publishedAt: new Date(),
    fetchedAt: new Date(),
    ...overrides,
  };
}

const issuers: Issuer[] = [];

test('EntityTaggingService: a confident match is persisted via recordEntityMatches, nothing goes to review', async () => {
  const match: EntityMatch = { symbol: 'SNG', confidence: 0.9, matchedAlias: 'Romgaz' };
  const resolver = new FakeResolver([match]);
  const clusters = new RecordingClusterRepository();
  const reviews = new RecordingReviewQueue();
  const service = new EntityTaggingService(resolver, clusters, reviews);

  await service.tagCluster('cluster-1', item(), RO, issuers);

  assert.equal(clusters.recorded.length, 1);
  assert.deepEqual(clusters.recorded[0], { clusterId: 'cluster-1', matches: [match] });
  assert.equal(reviews.enqueued.length, 0);
});

test('EntityTaggingService: a low-confidence match goes to the review queue instead of being recorded', async () => {
  const match: EntityMatch = { symbol: 'EL', confidence: 0.75, matchedAlias: 'Electricii' };
  const resolver = new FakeResolver([match]);
  const clusters = new RecordingClusterRepository();
  const reviews = new RecordingReviewQueue();
  const service = new EntityTaggingService(resolver, clusters, reviews);

  await service.tagCluster('cluster-1', item({ id: 'item-9' }), RO, issuers);

  assert.equal(clusters.recorded.length, 0);
  assert.equal(reviews.enqueued.length, 1);
  assert.equal(reviews.enqueued[0].itemId, 'item-9');
  assert.equal(reviews.enqueued[0].reason, 'low_confidence');
  assert.deepEqual(reviews.enqueued[0].candidates, [match]);
});

test('EntityTaggingService: no matches at all does nothing — no empty writes on either side', async () => {
  const resolver = new FakeResolver([]);
  const clusters = new RecordingClusterRepository();
  const reviews = new RecordingReviewQueue();
  const service = new EntityTaggingService(resolver, clusters, reviews);

  await service.tagCluster('cluster-1', item(), RO, issuers);

  assert.equal(clusters.recorded.length, 0);
  assert.equal(reviews.enqueued.length, 0);
});

test('EntityTaggingService: mixed confidence within one item both records the confident match and enqueues the uncertain one', async () => {
  const confident: EntityMatch = { symbol: 'SNP', confidence: 1.0, matchedAlias: 'Petrom' };
  const uncertain: EntityMatch = { symbol: 'EL', confidence: 0.75, matchedAlias: 'Electricii' };
  const resolver = new FakeResolver([confident, uncertain]);
  const clusters = new RecordingClusterRepository();
  const reviews = new RecordingReviewQueue();
  const service = new EntityTaggingService(resolver, clusters, reviews);

  await service.tagCluster('cluster-1', item(), RO, issuers);

  assert.deepEqual(clusters.recorded[0].matches, [confident]);
  assert.deepEqual(reviews.enqueued[0].candidates, [uncertain]);
});
