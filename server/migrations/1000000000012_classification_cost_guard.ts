import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * T4.3: a daily token budget (circuit breaker) and a response cache keyed on
 * cluster content, so the same story never pays for a second Haiku call.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE api_usage_daily (
      usage_date  date        PRIMARY KEY,
      tokens_used bigint      NOT NULL DEFAULT 0 CHECK (tokens_used >= 0)
    )
  `);

  /**
   * `result` is a pure cache payload (a `ClusterClassificationResult`), never
   * queried by field — jsonb rather than columns is the right call here,
   * unlike `clusters`/`cluster_tags`, which are relational and genuinely
   * queried by category/impact/symbol.
   */
  pgm.sql(`
    CREATE TABLE classification_cache (
      content_hash text        PRIMARY KEY,
      result       jsonb       NOT NULL,
      created_at   timestamptz NOT NULL DEFAULT now()
    )
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE classification_cache`);
  pgm.sql(`DROP TABLE api_usage_daily`);
}
