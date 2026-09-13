import type { Pool } from 'pg';
import type { UsageTracker } from '../../core/ports';

/** "Today" is Postgres's own `CURRENT_DATE` — the DB's configured timezone (UTC by default), not any market's local time. This is a cost-control bucket, not a user-facing one. */
export class PostgresUsageTracker implements UsageTracker {
  constructor(private readonly db: Pool) {}

  async recordUsage(tokens: number): Promise<void> {
    await this.db.query(
      `INSERT INTO api_usage_daily (usage_date, tokens_used)
       VALUES (CURRENT_DATE, $1)
       ON CONFLICT (usage_date) DO UPDATE SET tokens_used = api_usage_daily.tokens_used + EXCLUDED.tokens_used`,
      [tokens],
    );
  }

  async todayUsage(): Promise<number> {
    const { rows } = await this.db.query<{ tokens_used: string }>(
      `SELECT tokens_used FROM api_usage_daily WHERE usage_date = CURRENT_DATE`,
    );
    return rows[0] ? Number(rows[0].tokens_used) : 0;
  }
}
