import type { Delivery, DeliveryChannel, MarketId } from '@bvb/shared';
import type { Pool } from 'pg';
import type { DeliveryRepository } from '../../core/ports';

interface DeliveryRow {
  id: string;
  user_id: string;
  cluster_id: string;
  market_code: string;
  symbols: string[];
  channel: DeliveryChannel;
  impact: number;
  status: Delivery['status'];
  suppressed_reason: string | null;
  push_receipt_id: string | null;
  error: string | null;
  created_at: Date;
  sent_at: Date | null;
}

function toDelivery(row: DeliveryRow): Delivery {
  return {
    id: row.id,
    userId: row.user_id,
    clusterId: row.cluster_id,
    marketCode: row.market_code,
    symbols: row.symbols,
    channel: row.channel,
    impact: row.impact,
    status: row.status,
    suppressedReason: row.suppressed_reason,
    pushReceiptId: row.push_receipt_id,
    error: row.error,
    createdAt: row.created_at,
    sentAt: row.sent_at,
  };
}

const SELECT_COLUMNS =
  'id, user_id, cluster_id, market_code, symbols, channel, impact, status, suppressed_reason, push_receipt_id, error, created_at, sent_at';

export class PostgresDeliveryRepository implements DeliveryRepository {
  constructor(private readonly db: Pool) {}

  async createPending(input: {
    userId: string;
    clusterId: string;
    marketCode: MarketId;
    symbols: string[];
    impact: number;
    channel?: DeliveryChannel;
  }): Promise<Delivery | null> {
    const { rows } = await this.db.query<DeliveryRow>(
      `INSERT INTO deliveries (user_id, cluster_id, market_code, symbols, impact, channel)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, cluster_id) DO NOTHING
       RETURNING ${SELECT_COLUMNS}`,
      [input.userId, input.clusterId, input.marketCode, input.symbols, input.impact, input.channel ?? 'push'],
    );
    return rows[0] ? toDelivery(rows[0]) : null;
  }

  async listPending(limit: number): Promise<Delivery[]> {
    const { rows } = await this.db.query<DeliveryRow>(
      `SELECT ${SELECT_COLUMNS} FROM deliveries WHERE status = 'pending' ORDER BY created_at LIMIT $1`,
      [limit],
    );
    return rows.map(toDelivery);
  }

  async markSent(id: string, pushReceiptId: string | null): Promise<void> {
    await this.db.query(`UPDATE deliveries SET status = 'sent', sent_at = now(), push_receipt_id = $2 WHERE id = $1`, [
      id,
      pushReceiptId,
    ]);
  }

  async markFailed(id: string, error: string): Promise<void> {
    await this.db.query(`UPDATE deliveries SET status = 'failed', error = $2 WHERE id = $1`, [id, error]);
  }

  async markSuppressed(id: string, reason: string): Promise<void> {
    await this.db.query(`UPDATE deliveries SET status = 'suppressed', suppressed_reason = $2 WHERE id = $1`, [
      id,
      reason,
    ]);
  }

  /**
   * "Today" is evaluated by shifting both sides into the market's local
   * timezone before truncating to a date — a delivery sent at 23:50 local and
   * one at 00:10 local are different days even though they're 20 minutes
   * apart in UTC.
   */
  async countSentToday(userId: string, marketTimezone: string): Promise<number> {
    const { rows } = await this.db.query<{ count: string }>(
      `SELECT count(*) FROM deliveries
       WHERE user_id = $1 AND status = 'sent'
         AND (sent_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date`,
      [userId, marketTimezone],
    );
    return Number(rows[0].count);
  }
}
