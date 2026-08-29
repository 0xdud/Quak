import type { ClusterClassificationResult, ClusterRecord, ClusterTag, Item, MarketId } from '@bvb/shared';
import type { Pool } from 'pg';
import type { ClusterRepository } from '../../core/ports';

interface ClusterRow {
  id: string;
  market_code: string;
  representative_item_id: string;
  title: string;
  category: ClusterRecord['category'];
  impact: number | null;
  summary: string | null;
  lang: string | null;
  status: ClusterRecord['status'];
  drop_reason: string | null;
  item_count: number;
  first_seen_at: Date;
  last_seen_at: Date;
  classified_at: Date | null;
}

interface ClusterTagRow {
  cluster_id: string;
  symbol: string;
  market_code: string;
  link: ClusterTag['link'];
  impact: number;
  category: ClusterTag['category'];
  confidence: number | null;
}

function toClusterRecord(row: ClusterRow): ClusterRecord {
  return {
    id: row.id,
    marketCode: row.market_code,
    representativeItemId: row.representative_item_id,
    title: row.title,
    category: row.category,
    impact: row.impact,
    summary: row.summary,
    lang: row.lang,
    status: row.status,
    dropReason: row.drop_reason,
    itemCount: row.item_count,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    classifiedAt: row.classified_at,
  };
}

function toClusterTag(row: ClusterTagRow): ClusterTag {
  return {
    clusterId: row.cluster_id,
    symbol: row.symbol,
    marketCode: row.market_code,
    link: row.link,
    impact: row.impact,
    category: row.category,
    confidence: row.confidence,
  };
}

const SELECT_COLUMNS =
  'id, market_code, representative_item_id, title, category, impact, summary, lang, status, drop_reason, item_count, first_seen_at, last_seen_at, classified_at';

export class PostgresClusterRepository implements ClusterRepository {
  constructor(private readonly db: Pool) {}

  /**
   * Two inserts that must land together: a cluster with no representative row
   * in `item_cluster` is a state `clusters_representative_item_idx` and the
   * rest of the pipeline both assume can't happen. `pool.connect()` here
   * rather than `db.query()` so both statements run on the same session.
   */
  async createForItem(item: Item, marketCode: MarketId): Promise<ClusterRecord> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<ClusterRow>(
        `INSERT INTO clusters (market_code, representative_item_id, title)
         VALUES ($1, $2, $3)
         RETURNING ${SELECT_COLUMNS}`,
        [marketCode, item.id, item.title],
      );
      const cluster = rows[0];
      await client.query(
        `INSERT INTO item_cluster (item_id, cluster_id, similarity, is_representative)
         VALUES ($1, $2, 1, true)`,
        [item.id, cluster.id],
      );
      await client.query('COMMIT');
      return toClusterRecord(cluster);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async findById(id: string): Promise<ClusterRecord | null> {
    const { rows } = await this.db.query<ClusterRow>(`SELECT ${SELECT_COLUMNS} FROM clusters WHERE id = $1`, [id]);
    return rows[0] ? toClusterRecord(rows[0]) : null;
  }

  async findPendingClassification(limit: number): Promise<ClusterRecord[]> {
    const { rows } = await this.db.query<ClusterRow>(
      `SELECT ${SELECT_COLUMNS} FROM clusters WHERE status = 'new' ORDER BY first_seen_at LIMIT $1`,
      [limit],
    );
    return rows.map(toClusterRecord);
  }

  /**
   * Cluster row and every tag land in one transaction — a cluster marked
   * `classified` with no tags (or tags with no classified cluster) is exactly
   * the inconsistency `clusters_classified_has_output` and this method exist
   * to rule out.
   */
  async recordClassification(clusterId: string, result: ClusterClassificationResult): Promise<void> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE clusters
         SET status = 'classified', category = $2, impact = $3, summary = $4, lang = $5, classified_at = now()
         WHERE id = $1`,
        [clusterId, result.category, result.impact, result.summary, result.lang],
      );
      for (const tag of result.tags) {
        await client.query(
          `INSERT INTO cluster_tags (cluster_id, symbol, market_code, link, impact, category, confidence)
           SELECT $1, $2, market_code, $3, $4, $5, $6 FROM clusters WHERE id = $1
           ON CONFLICT (cluster_id, symbol) DO UPDATE SET
             link = EXCLUDED.link, impact = EXCLUDED.impact, category = EXCLUDED.category, confidence = EXCLUDED.confidence`,
          [clusterId, tag.symbol, tag.link, tag.impact, tag.category, tag.confidence ?? null],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async markDropped(clusterId: string, reason: string): Promise<void> {
    await this.db.query(`UPDATE clusters SET status = 'dropped', drop_reason = $2 WHERE id = $1`, [
      clusterId,
      reason,
    ]);
  }

  async tagsForCluster(clusterId: string): Promise<ClusterTag[]> {
    const { rows } = await this.db.query<ClusterTagRow>(
      `SELECT cluster_id, symbol, market_code, link, impact, category, confidence
       FROM cluster_tags WHERE cluster_id = $1`,
      [clusterId],
    );
    return rows.map(toClusterTag);
  }
}
