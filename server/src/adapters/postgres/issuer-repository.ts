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
  };
}

const SELECT_COLUMNS = 'symbol, market_code, name, sector, state_controlled, is_macro, active';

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
}
