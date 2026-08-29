import { randomUUID } from 'node:crypto';
import type { MarketId, User, WatchlistEntry } from '@bvb/shared';
import type { UserRepository } from '../../core/ports';

export class MemoryUserRepository implements UserRepository {
  private readonly byId = new Map<string, User>();
  /** userId -> symbol -> per-symbol min_impact override */
  private readonly watchlist = new Map<string, Map<string, number | null>>();

  async findById(id: string): Promise<User | null> {
    return this.byId.get(id) ?? null;
  }

  async findByPushToken(pushToken: string): Promise<User | null> {
    for (const user of this.byId.values()) if (user.pushToken === pushToken) return user;
    return null;
  }

  async upsertByPushToken(input: {
    pushToken: string;
    marketCode: MarketId;
    locale?: string;
    timezone?: string;
  }): Promise<User> {
    const existing = await this.findByPushToken(input.pushToken);
    if (existing) {
      existing.marketCode = input.marketCode;
      existing.locale = input.locale ?? existing.locale;
      existing.timezone = input.timezone ?? existing.timezone;
      existing.lastSeenAt = new Date();
      return existing;
    }
    const now = new Date();
    const user: User = {
      id: randomUUID(),
      pushToken: input.pushToken,
      marketCode: input.marketCode,
      locale: input.locale ?? null,
      timezone: input.timezone ?? null,
      minImpact: 5,
      quietStart: null,
      quietEnd: null,
      dailyCap: null,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: null,
    };
    this.byId.set(user.id, user);
    return user;
  }

  async updateSettings(
    id: string,
    settings: Partial<Pick<User, 'minImpact' | 'quietStart' | 'quietEnd' | 'dailyCap' | 'locale' | 'timezone'>>,
  ): Promise<void> {
    const user = this.byId.get(id);
    if (!user) throw new Error(`unknown user: ${id}`);
    for (const [key, value] of Object.entries(settings)) {
      if (value !== undefined) (user as unknown as Record<string, unknown>)[key] = value;
    }
    user.updatedAt = new Date();
  }

  async listWatchlist(userId: string): Promise<WatchlistEntry[]> {
    const entries = this.watchlist.get(userId);
    if (!entries) return [];
    return [...entries.entries()].map(([symbol, minImpact]) => ({ userId, symbol, minImpact }));
  }

  async upsertWatchlistEntry(userId: string, symbol: string, minImpact?: number | null): Promise<void> {
    if (!this.watchlist.has(userId)) this.watchlist.set(userId, new Map());
    this.watchlist.get(userId)!.set(symbol, minImpact ?? null);
  }

  async removeWatchlistEntry(userId: string, symbol: string): Promise<void> {
    this.watchlist.get(userId)?.delete(symbol);
  }

  async findWatchersOfSymbol(symbol: string): Promise<Array<{ user: User; watchlistMinImpact: number | null }>> {
    const result: Array<{ user: User; watchlistMinImpact: number | null }> = [];
    for (const [userId, entries] of this.watchlist.entries()) {
      if (!entries.has(symbol)) continue;
      const user = this.byId.get(userId);
      if (user) result.push({ user, watchlistMinImpact: entries.get(symbol) ?? null });
    }
    return result;
  }
}
