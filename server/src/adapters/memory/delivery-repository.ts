import type { Delivery, DeliveryChannel, MarketId } from '@bvb/shared';
import type { DeliveryRepository } from '../../core/ports';

export class MemoryDeliveryRepository implements DeliveryRepository {
  private readonly deliveries = new Map<string, Delivery>();
  private readonly seenUserCluster = new Set<string>();
  private nextId = 1;

  async createPending(input: {
    userId: string;
    clusterId: string;
    marketCode: MarketId;
    symbols: string[];
    impact: number;
    channel?: DeliveryChannel;
  }): Promise<Delivery | null> {
    const key = `${input.userId}:${input.clusterId}`;
    if (this.seenUserCluster.has(key)) return null;
    this.seenUserCluster.add(key);
    const delivery: Delivery = {
      id: String(this.nextId++),
      userId: input.userId,
      clusterId: input.clusterId,
      marketCode: input.marketCode,
      symbols: input.symbols,
      channel: input.channel ?? 'push',
      impact: input.impact,
      status: 'pending',
      suppressedReason: null,
      pushReceiptId: null,
      error: null,
      createdAt: new Date(),
      sentAt: null,
    };
    this.deliveries.set(delivery.id, delivery);
    return delivery;
  }

  async listPending(limit: number): Promise<Delivery[]> {
    return [...this.deliveries.values()]
      .filter((delivery) => delivery.status === 'pending')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
  }

  async markSent(id: string, pushReceiptId: string | null): Promise<void> {
    const delivery = this.mustFind(id);
    delivery.status = 'sent';
    delivery.sentAt = new Date();
    delivery.pushReceiptId = pushReceiptId;
  }

  async markFailed(id: string, error: string): Promise<void> {
    const delivery = this.mustFind(id);
    delivery.status = 'failed';
    delivery.error = error;
  }

  async markSuppressed(id: string, reason: string): Promise<void> {
    const delivery = this.mustFind(id);
    delivery.status = 'suppressed';
    delivery.suppressedReason = reason;
  }

  /** Ignores `marketTimezone` — fakes run inside single-timezone test processes, so a plain calendar-day check is enough. */
  async countSentToday(userId: string, _marketTimezone: string): Promise<number> {
    const today = new Date().toDateString();
    return [...this.deliveries.values()].filter(
      (delivery) =>
        delivery.userId === userId &&
        delivery.status === 'sent' &&
        delivery.sentAt !== null &&
        delivery.sentAt.toDateString() === today,
    ).length;
  }

  private mustFind(id: string): Delivery {
    const delivery = this.deliveries.get(id);
    if (!delivery) throw new Error(`unknown delivery: ${id}`);
    return delivery;
  }
}
