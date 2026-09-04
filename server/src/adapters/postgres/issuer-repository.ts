import type { Issuer, MarketId } from '@bvb/shared';
import type { Pool } from 'pg';
import type { IssuerRepository } from '../../core/ports';

interface IssuerRow {
  symbol: string;
  market_code: string;
  name: string;
  sector: string;
  state_controlled: boolean;
  is_macro: boolean;
  active: boolean;
  isin: string | null;
  aliases: string[];
}

function toIssuer(row: IssuerRow): Issuer {
  return {
    symbol: row.symbol,
    name: row.name,
    sector: row.sector,
    stateControlled: row.state_controlled,
    market: row.market_code,
    isMacro: row.is_macro,
    active: row.active,
    isin: row.isin,
    aliases: row.aliases,
  };
}

const SELECT_COLUMNS = 'symbol, market_code, name, sector, state_controlled, is_macro, active, isin, aliases';

export class PostgresIssuerRepository implements IssuerRepository {
  constructor(private readonly db: Pool) {}

  async findBySymbol(symbol: string): Promise<Issuer | null> {
    const { rows } = await this.db.query<IssuerRow>(
      `SELECT ${SELECT_COLUMNS} FROM issuers WHERE symbol = $1`,
      [symbol],
    );
    return rows[0] ? toIssuer(rows[0]) : null;
  }

  async listByMarket(marketCode: MarketId): Promise<Issuer[]> {
    const { rows } = await this.db.query<IssuerRow>(
      `SELECT ${SELECT_COLUMNS} FROM issuers WHERE market_code = $1 AND active ORDER BY symbol`,
      [marketCode],
    );
    return rows.map(toIssuer);
  }

  /**
   * `%` is pg_trgm's similarity operator — it uses the `issuers_name_trgm_idx`
   * GIN index and respects the session's `pg_trgm.similarity_threshold`
   * (default 0.3), so a typo in the search box still finds "Banca
   * Transilvania" without a second normalization step in JS.
   */
  async search(marketCode: MarketId, query: string, limit: number): Promise<Issuer[]> {
    const { rows } = await this.db.query<IssuerRow>(
      `SELECT ${SELECT_COLUMNS} FROM issuers
       WHERE market_code = $1 AND active AND name_norm % immutable_unaccent(lower($2))
       ORDER BY similarity(name_norm, immutable_unaccent(lower($2))) DESC
       LIMIT $3`,
      [marketCode, query, limit],
    );
    return rows.map(toIssuer);
  }

  /**
   * Conditional append in one round trip, not read-then-write — avoids a
   * race between two reviewers confirming the same phrasing at once.
   * `immutable_unaccent(lower(...))` (the same normalization `name_norm`
   * already uses) is what decides "already present", not JS's
   * `normalizeText` — this method never leaves SQL, so there's no reason to
   * cross into the other normalizer just to match it.
   */
  async addAlias(symbol: string, alias: string): Promise<void> {
    await this.db.query(
      `UPDATE issuers
       SET aliases = aliases || $2::text
       WHERE symbol = $1
         AND NOT EXISTS (
           SELECT 1 FROM unnest(aliases) AS existing
           WHERE immutable_unaccent(lower(existing)) = immutable_unaccent(lower($2))
         )`,
      [symbol, alias],
    );
  }
}
