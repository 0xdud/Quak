import type { Item, MarketId, RawItem } from '@bvb/shared';
import type { ItemRepository } from '../../core/ports';
import { normalizeTitle, trigramSimilarity } from './trigram';

interface StoredItem extends Item {
  marketCode: MarketId;
}

export class MemoryItemRepository implements ItemRepository {
  private readonly byUrl = new Map<string, StoredItem>();
  private nextId = 1;

  async insertNew(items: RawItem[], marketCode: MarketId): Promise<Item[]> {
    const inserted: Item[] = [];
    for (const item of items) {
      if (this.byUrl.has(item.url)) continue;
      const stored: StoredItem = { ...item, id: String(this.nextId++), fetchedAt: new Date(), marketCode };
      this.byUrl.set(item.url, stored);
      inserted.push(stored);
    }
    return inserted;
  }

  async filterUnseenUrls(urls: string[]): Promise<Set<string>> {
    return new Set(urls.filter((url) => !this.byUrl.has(url)));
  }

  async purgeStaleBodies(hours: number): Promise<number> {
    const cutoff = Date.now() - hours * 60 * 60 * 1000;
    let purged = 0;
    for (const item of this.byUrl.values()) {
      if (item.body === '' || item.fetchedAt.getTime() >= cutoff) continue;
      item.body = '';
      purged++;
    }
    return purged;
  }

  async hasSimilarTitle(marketCode: MarketId, title: string, hours: number): Promise<boolean> {
    const cutoff = Date.now() - hours * 60 * 60 * 1000;
    const needle = normalizeTitle(title);
    for (const item of this.byUrl.values()) {
      if (item.marketCode !== marketCode) continue;
      if (item.fetchedAt.getTime() <= cutoff) continue;
      if (trigramSimilarity(normalizeTitle(item.title), needle) > 0.6) return true;
    }
    return false;
  }

  async findById(id: string): Promise<Item | null> {
    for (const item of this.byUrl.values()) if (item.id === id) return item;
    return null;
  }
}
