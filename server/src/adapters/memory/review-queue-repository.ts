import type { EntityMatch, MarketId, ReviewQueueEntry, ReviewReason } from '@bvb/shared';
import type { ReviewQueueRepository } from '../../core/ports';

export class MemoryReviewQueueRepository implements ReviewQueueRepository {
  private readonly entries = new Map<string, ReviewQueueEntry>();
  private nextId = 1;

  async enqueue(input: {
    itemId: string;
    marketCode: MarketId;
    candidates: EntityMatch[];
    reason: ReviewReason;
  }): Promise<ReviewQueueEntry> {
    const entry: ReviewQueueEntry = {
      id: String(this.nextId++),
      itemId: input.itemId,
      marketCode: input.marketCode,
      candidates: input.candidates,
      reason: input.reason,
      status: 'pending',
      confirmedSymbols: null,
      reviewedAt: null,
      createdAt: new Date(),
    };
    this.entries.set(entry.id, entry);
    return entry;
  }

  async listPending(limit: number): Promise<ReviewQueueEntry[]> {
    return [...this.entries.values()]
      .filter((entry) => entry.status === 'pending')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
  }

  async confirm(id: string, confirmedSymbols: string[]): Promise<void> {
    const entry = this.mustFind(id);
    entry.status = 'confirmed';
    entry.confirmedSymbols = confirmedSymbols;
    entry.reviewedAt = new Date();
  }

  async reject(id: string): Promise<void> {
    const entry = this.mustFind(id);
    entry.status = 'rejected';
    entry.reviewedAt = new Date();
  }

  private mustFind(id: string): ReviewQueueEntry {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`unknown review queue entry: ${id}`);
    return entry;
  }
}
