import type { MarketId, User, WatchlistEntry } from '@bvb/shared';
import type { Pool } from 'pg';
import type { UserRepository } from '../../core/ports';

interface UserRow {
  id: string;
  push_token: string | null;
  market_code: string;
  locale: string | null;
  timezone: string | null;
  min_impact: number;
  quiet_start: string | null;
  quiet_end: string | null;
  daily_cap: number | null;
  created_at: Date;
  updated_at: Date;
  last_seen_at: Date | null;
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    pushToken: row.push_token,
    marketCode: row.market_code,
    locale: row.locale,
    timezone: row.timezone,
    minImpact: row.min_impact,
    quietStart: row.quiet_start,
    quietEnd: row.quiet_end,
    dailyCap: row.daily_cap,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastSeenAt: row.last_seen_at,
  };
}

const SELECT_COLUMNS =
  'id, push_token, market_code, locale, timezone, min_impact, quiet_start, quiet_end, daily_cap, created_at, updated_at, last_seen_at';

/** Maps `UserRepository.updateSettings` keys to their real column names — never interpolate a caller-provided string here. */
const SETTINGS_COLUMNS = {
  minImpact: 'min_impact',
  quietStart: 'quiet_start',
  quietEnd: 'quiet_end',
  dailyCap: 'daily_cap',
  locale: 'locale',
  timezone: 'timezone',
} as const;

export class PostgresUserRepository implements UserRepository {
  constructor(private readonly db: Pool) {}

  async findById(id: string): Promise<User | null> {
    const { rows } = await this.db.query<UserRow>(`SELECT ${SELECT_COLUMNS} FROM users WHERE id = $1`, [id]);
    return rows[0] ? toUser(rows[0]) : null;
  }

  async findByPushToken(pushToken: string): Promise<User | null> {
    const { rows } = await this.db.query<UserRow>(`SELECT ${SELECT_COLUMNS} FROM users WHERE push_token = $1`, [
      pushToken,
    ]);
    return rows[0] ? toUser(rows[0]) : null;
  }

  async upsertByPushToken(input: {
    pushToken: string;
    marketCode: MarketId;
    locale?: string;
    timezone?: string;
  }): Promise<User> {
    const { rows } = await this.db.query<UserRow>(
      `INSERT INTO users (push_token, market_code, locale, timezone)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (push_token) DO UPDATE SET
         market_code = EXCLUDED.market_code,
         locale = COALESCE(EXCLUDED.locale, users.locale),
         timezone = COALESCE(EXCLUDED.timezone, users.timezone),
         last_seen_at = now()
       RETURNING ${SELECT_COLUMNS}`,
      [input.pushToken, input.marketCode, input.locale ?? null, input.timezone ?? null],
    );
    return toUser(rows[0]);
  }

  /**
   * Builds the `SET` clause from whichever keys are present in `settings` —
   * an omitted key leaves the column untouched, a key present with `null`
   * clears it (e.g. turning off quiet hours). Column names come only from the
   * `SETTINGS_COLUMNS` whitelist above, never from the caller.
   */
  async updateSettings(
    id: string,
    settings: Partial<Pick<User, 'minImpact' | 'quietStart' | 'quietEnd' | 'dailyCap' | 'locale' | 'timezone'>>,
  ): Promise<void> {
    const entries = (Object.keys(settings) as Array<keyof typeof SETTINGS_COLUMNS>).filter(
      (key) => settings[key] !== undefined,
    );
    if (entries.length === 0) return;
    const setClause = entries.map((key, i) => `${SETTINGS_COLUMNS[key]} = $${i + 2}`).join(', ');
    const values = entries.map((key) => settings[key]);
    await this.db.query(`UPDATE users SET ${setClause} WHERE id = $1`, [id, ...values]);
  }

  async listWatchlist(userId: string): Promise<WatchlistEntry[]> {
    const { rows } = await this.db.query<{ user_id: string; symbol: string; min_impact: number | null }>(
      `SELECT user_id, symbol, min_impact FROM watchlist WHERE user_id = $1`,
      [userId],
    );
    return rows.map((row) => ({ userId: row.user_id, symbol: row.symbol, minImpact: row.min_impact }));
  }

  async upsertWatchlistEntry(userId: string, symbol: string, minImpact?: number | null): Promise<void> {
    await this.db.query(
      `INSERT INTO watchlist (user_id, symbol, min_impact)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, symbol) DO UPDATE SET min_impact = EXCLUDED.min_impact`,
      [userId, symbol, minImpact ?? null],
    );
  }

  async removeWatchlistEntry(userId: string, symbol: string): Promise<void> {
    await this.db.query(`DELETE FROM watchlist WHERE user_id = $1 AND symbol = $2`, [userId, symbol]);
  }

  async findWatchersOfSymbol(symbol: string): Promise<Array<{ user: User; watchlistMinImpact: number | null }>> {
    const { rows } = await this.db.query<UserRow & { watchlist_min_impact: number | null }>(
      `SELECT u.id, u.push_token, u.market_code, u.locale, u.timezone, u.min_impact,
              u.quiet_start, u.quiet_end, u.daily_cap, u.created_at, u.updated_at, u.last_seen_at,
              w.min_impact AS watchlist_min_impact
       FROM watchlist w
       JOIN users u ON u.id = w.user_id
       WHERE w.symbol = $1`,
      [symbol],
    );
    return rows.map((row) => ({ user: toUser(row), watchlistMinImpact: row.watchlist_min_impact }));
  }
}
