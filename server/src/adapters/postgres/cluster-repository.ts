import type { ClusterClassificationResult, ClusterRecord, ClusterTag, EntityMatch, Item, MarketId, SourcePriority } from '@bvb/shared';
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
  sentiment: ClusterRecord['sentiment'];
  headline: string | null;
  push_summary: string | null;
  detail_what_happened: string | null;
  detail_why_it_matters: string | null;
  detail_what_to_watch: string | null;
  status: ClusterRecord['status'];
  drop_reason: string | null;
  item_count: number;
  first_seen_at: Date;
  last_seen_at: Date;
  classified_at: Date | null;
  representative_source_priority: SourcePriority;
}

interface ItemRow {
  id: string;
  source_id: string;
  market_code: string;
  url: string;
  title: string;
  body: string;
  published_at: Date;
  fetched_at: Date;
}

function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    source: row.source_id,
    url: row.url,
    title: row.title,
    body: row.body,
    publishedAt: row.published_at,
    fetchedAt: row.fetched_at,
  };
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
    sentiment: row.sentiment,
    headline: row.headline,
    pushSummary: row.push_summary,
    detail:
      row.detail_what_happened === null && row.detail_why_it_matters === null && row.detail_what_to_watch === null
        ? null
        : { whatHappened: row.detail_what_happened!, whyItMatters: row.detail_why_it_matters!, whatToWatch: row.detail_what_to_watch },
    status: row.status,
    dropReason: row.drop_reason,
    itemCount: row.item_count,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    classifiedAt: row.classified_at,
    representativeSourcePriority: row.representative_source_priority,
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
  'id, market_code, representative_item_id, title, category, impact, summary, lang, sentiment, headline, push_summary, detail_what_happened, detail_why_it_matters, detail_what_to_watch, status, drop_reason, item_count, first_seen_at, last_seen_at, classified_at, representative_source_priority';

/** pgvector's text input format is a plain bracketed list — this is also exactly what `JSON.stringify` on a `number[]` produces. */
function toVectorLiteral(embedding: number[]): string {
  return JSON.stringify(embedding);
}

export class PostgresClusterRepository implements ClusterRepository {
  constructor(private readonly db: Pool) {}

  /**
   * Two inserts that must land together: a cluster with no representative row
   * in `item_cluster` is a state `clusters_representative_item_idx` and the
   * rest of the pipeline both assume can't happen. `pool.connect()` here
   * rather than `db.query()` so both statements run on the same session.
   */
  async createForItem(
    item: Item,
    marketCode: MarketId,
    embedding: number[],
    sourcePriority: SourcePriority,
  ): Promise<ClusterRecord> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<ClusterRow>(
        `INSERT INTO clusters (market_code, representative_item_id, title, embedding, representative_source_priority)
         VALUES ($1, $2, $3, $4::vector, $5)
         RETURNING ${SELECT_COLUMNS}`,
        [marketCode, item.id, item.title, toVectorLiteral(embedding), sourcePriority],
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

  /**
   * `<=>` is pgvector's cosine distance (0 = identical, 2 = opposite); the
   * embeddings from `XenovaEmbedder` are already normalized, so
   * `1 - distance` is the cosine similarity directly, no extra magnitude
   * division needed. The `ORDER BY ... LIMIT 1` is what the HNSW index
   * (`clusters_embedding_hnsw_idx`) actually accelerates — filtering by
   * threshold in the WHERE clause too, rather than fetching top-N and
   * filtering in JS, keeps this a single index-backed query.
   */
  async findSimilarCluster(
    embedding: number[],
    marketCode: MarketId,
    windowHours: number,
    threshold: number,
  ): Promise<{ cluster: ClusterRecord; similarity: number } | null> {
    const { rows } = await this.db.query<ClusterRow & { similarity: number }>(
      `SELECT ${SELECT_COLUMNS}, 1 - (embedding <=> $1::vector) AS similarity
       FROM clusters
       WHERE market_code = $2
         AND status != 'dropped'
         AND last_seen_at > now() - make_interval(hours => $3)
         AND 1 - (embedding <=> $1::vector) >= $4
       ORDER BY embedding <=> $1::vector
       LIMIT 1`,
      [toVectorLiteral(embedding), marketCode, windowHours, threshold],
    );
    if (!rows[0]) return null;
    return { cluster: toClusterRecord(rows[0]), similarity: rows[0].similarity };
  }

  /**
   * `FOR UPDATE` locks the cluster row for the duration of the transaction —
   * two items landing in the same cluster at nearly the same time (real,
   * given the scheduler runs sources concurrently) must not both see the
   * pre-promotion state and race on whether to promote.
   */
  async addItemToCluster(
    clusterId: string,
    item: Item,
    embedding: number[],
    similarity: number,
    sourcePriority: SourcePriority,
  ): Promise<ClusterRecord> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const { rows: currentRows } = await client.query<{ representative_source_priority: SourcePriority }>(
        `SELECT representative_source_priority FROM clusters WHERE id = $1 FOR UPDATE`,
        [clusterId],
      );
      if (!currentRows[0]) throw new Error(`unknown cluster: ${clusterId}`);
      const currentPriority = currentRows[0].representative_source_priority;
      const shouldPromote = sourcePriority === 'official' && currentPriority === 'press';

      let updated: ClusterRow;
      if (shouldPromote) {
        await client.query(
          `UPDATE item_cluster SET is_representative = false WHERE cluster_id = $1 AND is_representative`,
          [clusterId],
        );
        const { rows } = await client.query<ClusterRow>(
          `UPDATE clusters
           SET representative_item_id = $2, title = $3, representative_source_priority = $4,
               embedding = $5::vector, item_count = item_count + 1, last_seen_at = now()
           WHERE id = $1
           RETURNING ${SELECT_COLUMNS}`,
          [clusterId, item.id, item.title, sourcePriority, toVectorLiteral(embedding)],
        );
        updated = rows[0];
      } else {
        const { rows } = await client.query<ClusterRow>(
          `UPDATE clusters SET item_count = item_count + 1, last_seen_at = now()
           WHERE id = $1
           RETURNING ${SELECT_COLUMNS}`,
          [clusterId],
        );
        updated = rows[0];
      }

      await client.query(
        `INSERT INTO item_cluster (item_id, cluster_id, similarity, is_representative)
         VALUES ($1, $2, $3, $4)`,
        [item.id, clusterId, similarity, shouldPromote],
      );
      await client.query('COMMIT');
      return toClusterRecord(updated);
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

  async findPendingClassification(limit: number, settleMinutes: number): Promise<ClusterRecord[]> {
    const { rows } = await this.db.query<ClusterRow>(
      `SELECT ${SELECT_COLUMNS} FROM clusters
       WHERE status = 'new' AND first_seen_at <= now() - make_interval(mins => $2)
       ORDER BY first_seen_at LIMIT $1`,
      [limit, settleMinutes],
    );
    return rows.map(toClusterRecord);
  }

  async itemsForCluster(clusterId: string): Promise<Item[]> {
    const { rows } = await this.db.query<ItemRow>(
      `SELECT r.id, r.source_id, r.market_code, r.url, r.title, r.body, r.published_at, r.fetched_at
       FROM item_cluster ic JOIN raw_items r ON r.id = ic.item_id
       WHERE ic.cluster_id = $1
       ORDER BY ic.added_at`,
      [clusterId],
    );
    return rows.map(toItem);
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
         SET status = 'classified', category = $2, impact = $3, summary = $4, lang = $5,
             sentiment = $6, headline = $7, push_summary = $8,
             detail_what_happened = $9, detail_why_it_matters = $10, detail_what_to_watch = $11,
             classified_at = now()
         WHERE id = $1`,
        [
          clusterId,
          result.category,
          result.impact,
          result.summary,
          result.lang,
          result.sentiment,
          result.headline,
          result.pushSummary,
          result.detail.whatHappened,
          result.detail.whyItMatters,
          result.detail.whatToWatch,
        ],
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

  /** One multi-row insert via `unnest()`, not one round trip per match — every row is known up front. */
  async recordEntityMatches(clusterId: string, matches: EntityMatch[]): Promise<void> {
    if (matches.length === 0) return;
    await this.db.query(
      `INSERT INTO cluster_entities (cluster_id, symbol, confidence, matched_alias)
       SELECT $1, symbol, confidence, matched_alias
       FROM unnest($2::text[], $3::real[], $4::text[]) AS t(symbol, confidence, matched_alias)
       ON CONFLICT (cluster_id, symbol) DO UPDATE SET
         confidence = EXCLUDED.confidence, matched_alias = EXCLUDED.matched_alias`,
      [clusterId, matches.map((match) => match.symbol), matches.map((match) => match.confidence), matches.map((match) => match.matchedAlias)],
    );
  }

  async entitiesForCluster(clusterId: string): Promise<EntityMatch[]> {
    const { rows } = await this.db.query<{ symbol: string; confidence: number; matched_alias: string }>(
      `SELECT symbol, confidence, matched_alias FROM cluster_entities WHERE cluster_id = $1`,
      [clusterId],
    );
    return rows.map((row) => ({ symbol: row.symbol, confidence: row.confidence, matchedAlias: row.matched_alias }));
  }
}
