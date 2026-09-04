import type { Issuer, MarketId } from '@bvb/shared';
import type { IssuerRepository } from '../../core/ports';

/**
 * Mirrors the Postgres adapter's `immutable_unaccent(lower(...))` dedup key
 * exactly — diacritic-fold and lowercase only, no punctuation stripping.
 * Using `@bvb/shared`'s `normalizeText` here (which also strips punctuation)
 * would make this fake silently accept "SNGN, Romgaz." as a duplicate of
 * "SNGN Romgaz" while the real database appends it as a new alias.
 */
function foldDiacritics(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export class MemoryIssuerRepository implements IssuerRepository {
  private readonly bySymbol = new Map<string, Issuer>();

  constructor(seed: Issuer[] = []) {
    for (const issuer of seed) this.bySymbol.set(issuer.symbol, issuer);
  }

  /** Test/seed helper — the Postgres repository has no equivalent since real issuers are loaded via SQL, not this port. */
  add(issuer: Issuer): void {
    this.bySymbol.set(issuer.symbol, issuer);
  }

  async findBySymbol(symbol: string): Promise<Issuer | null> {
    return this.bySymbol.get(symbol) ?? null;
  }

  async listByMarket(marketCode: MarketId): Promise<Issuer[]> {
    return [...this.bySymbol.values()]
      .filter((issuer) => issuer.market === marketCode && issuer.active)
      .sort((a, b) => a.symbol.localeCompare(b.symbol));
  }

  /** Plain substring match — the Postgres adapter's trigram fuzziness isn't worth reimplementing for a test fake. */
  async search(marketCode: MarketId, query: string, limit: number): Promise<Issuer[]> {
    const needle = query.toLowerCase();
    return [...this.bySymbol.values()]
      .filter(
        (issuer) => issuer.market === marketCode && issuer.active && issuer.name.toLowerCase().includes(needle),
      )
      .slice(0, limit);
  }

  async addAlias(symbol: string, alias: string): Promise<void> {
    const issuer = this.bySymbol.get(symbol);
    if (!issuer) return;
    const normalizedAlias = foldDiacritics(alias);
    if (issuer.aliases.some((existing) => foldDiacritics(existing) === normalizedAlias)) return;
    issuer.aliases = [...issuer.aliases, alias];
  }
}
