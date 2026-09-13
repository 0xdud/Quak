import type { ClusterClassificationResult } from '@bvb/shared';
import type { Pool } from 'pg';
import type { ClassificationCacheRepository } from '../../core/ports';

export class PostgresClassificationCacheRepository implements ClassificationCacheRepository {
  constructor(private readonly db: Pool) {}

  async get(contentHash: string): Promise<ClusterClassificationResult | null> {
    const { rows } = await this.db.query<{ result: ClusterClassificationResult }>(
      `SELECT result FROM classification_cache WHERE content_hash = $1`,
      [contentHash],
    );
    return rows[0]?.result ?? null;
  }

  async set(contentHash: string, result: ClusterClassificationResult): Promise<void> {
    await this.db.query(
      `INSERT INTO classification_cache (content_hash, result)
       VALUES ($1, $2)
       ON CONFLICT (content_hash) DO UPDATE SET result = EXCLUDED.result, created_at = now()`,
      [contentHash, JSON.stringify(result)],
    );
  }
}
