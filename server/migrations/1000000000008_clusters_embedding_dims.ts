import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * `clusters.embedding` was sized for voyage-3/text-embedding-3-large (1024
 * dims) back in migration 1000000000004, written before T3.1 settled on an
 * actual embedder. `Xenova/multilingual-e5-small` — the model T3.1 actually
 * uses (in-process, free, handles Romanian) — produces 384-dim vectors,
 * confirmed by running it, not assumed from the model name. pgvector ties a
 * column's dimension to its declared type, so this is a new migration with a
 * rebuilt index, exactly as that migration's own comment anticipated.
 *
 * Safe as a destructive `DROP`/re-`ADD` rather than an in-place conversion:
 * nothing has ever written a real row to `clusters` (clustering isn't wired
 * into the live pipeline yet), so there is no embedding data to preserve.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  const EMBEDDING_DIMS = 384;

  pgm.sql(`DROP INDEX IF EXISTS clusters_embedding_hnsw_idx`);
  pgm.sql(`ALTER TABLE clusters DROP COLUMN embedding`);
  pgm.sql(`ALTER TABLE clusters ADD COLUMN embedding vector(${EMBEDDING_DIMS})`);
  pgm.sql(`
    CREATE INDEX clusters_embedding_hnsw_idx ON clusters
      USING hnsw (embedding vector_cosine_ops)
      WITH (m = 16, ef_construction = 64)
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  const EMBEDDING_DIMS = 1024;

  pgm.sql(`DROP INDEX IF EXISTS clusters_embedding_hnsw_idx`);
  pgm.sql(`ALTER TABLE clusters DROP COLUMN embedding`);
  pgm.sql(`ALTER TABLE clusters ADD COLUMN embedding vector(${EMBEDDING_DIMS})`);
  pgm.sql(`
    CREATE INDEX clusters_embedding_hnsw_idx ON clusters
      USING hnsw (embedding vector_cosine_ops)
      WITH (m = 16, ef_construction = 64)
  `);
}
