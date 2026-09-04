import type { EntityMatch, MarketId, ReviewQueueEntry, ReviewReason, ReviewStatus } from '@bvb/shared';
import type { Pool } from 'pg';
import type { ReviewQueueRepository } from '../../core/ports';

interface ReviewRow {
  id: string;
  item_id: string;
  market_code: string;
  candidates: EntityMatch[];
  reason: ReviewReason;
  status: ReviewStatus;
  confirmed_symbols: string[] | null;
  reviewed_at: Date | null;
  created_at: Date;
}

function toEntry(row: ReviewRow): ReviewQueueEntry {
  return {
    id: row.id,
    itemId: row.item_id,
    marketCode: row.market_code,
    candidates: row.candidates,
    reason: row.reason,
    status: row.status,
    confirmedSymbols: row.confirmed_symbols,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
  };
}

const SELECT_COLUMNS =
  'id, item_id, market_code, candidates, reason, status, confirmed_symbols, reviewed_at, created_at';

export class PostgresReviewQueueRepository implements ReviewQueueRepository {
  constructor(private readonly db: Pool) {}

  async enqueue(input: {
    itemId: string;
    marketCode: MarketId;
    candidates: EntityMatch[];
    reason: ReviewReason;
  }): Promise<ReviewQueueEntry> {
    const { rows } = await this.db.query<ReviewRow>(
      `INSERT INTO entity_resolution_reviews (item_id, market_code, candidates, reason)
       VALUES ($1, $2, $3, $4)
       RETURNING ${SELECT_COLUMNS}`,
      [input.itemId, input.marketCode, JSON.stringify(input.candidates), input.reason],
    );
    return toEntry(rows[0]);
  }

  async listPending(limit: number): Promise<ReviewQueueEntry[]> {
    const { rows } = await this.db.query<ReviewRow>(
      `SELECT ${SELECT_COLUMNS} FROM entity_resolution_reviews WHERE status = 'pending' ORDER BY created_at LIMIT $1`,
      [limit],
    );
    return rows.map(toEntry);
  }

  async confirm(id: string, confirmedSymbols: string[]): Promise<void> {
    await this.db.query(
      `UPDATE entity_resolution_reviews
       SET status = 'confirmed', confirmed_symbols = $2, reviewed_at = now()
       WHERE id = $1`,
      [id, confirmedSymbols],
    );
  }

  async reject(id: string): Promise<void> {
    await this.db.query(
      `UPDATE entity_resolution_reviews SET status = 'rejected', reviewed_at = now() WHERE id = $1`,
      [id],
    );
  }
}
