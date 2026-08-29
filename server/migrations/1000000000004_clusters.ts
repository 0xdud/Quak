import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * Embedding width. 1024 matches voyage-3 and text-embedding-3-large truncated
 * to 1024. Changing it later is a new migration with a rebuilt HNSW index, not
 * an ALTER — pgvector dimensions are fixed per column.
 */
const EMBEDDING_DIMS = 1024;

/**
 * A cluster is one story, however many outlets carried it. Classification and
 * push both key off the cluster, never off `raw_items`, which is what keeps a
 * single EU story from firing four notifications.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE clusters (
      id                     bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      market_code            char(2)     NOT NULL REFERENCES markets (code) ON UPDATE CASCADE,
      /* The item whose title and body get sent to the classifier. */
      representative_item_id bigint      NOT NULL REFERENCES raw_items (id) ON DELETE CASCADE,
      embedding              vector(${EMBEDDING_DIMS}),
      title                  text        NOT NULL,
      /* Classification output; NULL until status = 'classified'. */
      category               text,
      impact                 smallint    CHECK (impact BETWEEN 0 AND 10),
      summary                text,
      lang                   text,
      status                 text        NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'classified', 'dropped')),
      /* Set when the classifier returns tickers: [] — kept, not deleted, so the
         same story arriving from a second outlet is not re-sent to Claude. */
      drop_reason            text,
      item_count             integer     NOT NULL DEFAULT 1 CHECK (item_count > 0),
      first_seen_at          timestamptz NOT NULL DEFAULT now(),
      last_seen_at           timestamptz NOT NULL DEFAULT now(),
      classified_at          timestamptz,
      CONSTRAINT clusters_classified_has_output
        CHECK (status <> 'classified' OR (category IS NOT NULL AND impact IS NOT NULL))
    )
  `);

  /**
   * HNSW rather than IVFFlat: no training step, so it works on an empty table
   * from day one, and recall stays good as the corpus grows. Cosine ops —
   * embeddings are normalized and only direction matters for near-duplicates.
   */
  pgm.sql(`
    CREATE INDEX clusters_embedding_hnsw_idx ON clusters
      USING hnsw (embedding vector_cosine_ops)
      WITH (m = 16, ef_construction = 64)
  `);
  pgm.sql(`CREATE INDEX clusters_pending_idx ON clusters (first_seen_at) WHERE status = 'new'`);
  pgm.sql(`CREATE INDEX clusters_market_recent_idx ON clusters (market_code, last_seen_at DESC)`);
  pgm.sql(`CREATE INDEX clusters_representative_item_idx ON clusters (representative_item_id)`);

  /** Many-to-many: an item belongs to one cluster now, but merges happen. */
  pgm.sql(`
    CREATE TABLE item_cluster (
      item_id           bigint      NOT NULL REFERENCES raw_items (id) ON DELETE CASCADE,
      cluster_id        bigint      NOT NULL REFERENCES clusters (id) ON DELETE CASCADE,
      /* Cosine similarity to the cluster centroid at assignment time. */
      similarity        real        CHECK (similarity BETWEEN -1 AND 1),
      is_representative boolean     NOT NULL DEFAULT false,
      added_at          timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (item_id, cluster_id)
    )
  `);
  pgm.sql(`CREATE INDEX item_cluster_cluster_id_idx ON item_cluster (cluster_id)`);
  /* Exactly one representative per cluster. */
  pgm.sql(`
    CREATE UNIQUE INDEX item_cluster_one_representative_idx ON item_cluster (cluster_id)
      WHERE is_representative
  `);

  /**
   * One row per (cluster, issuer) — the many-to-many the plan wants for free.
   * `link` distinguishes a company named in the article from inferred sector
   * exposure; `sector` hits are impact-capped per market.
   */
  pgm.sql(`
    CREATE TABLE cluster_tags (
      cluster_id  bigint      NOT NULL REFERENCES clusters (id) ON DELETE CASCADE,
      symbol      text        NOT NULL REFERENCES issuers (symbol) ON UPDATE CASCADE,
      market_code char(2)     NOT NULL REFERENCES markets (code) ON UPDATE CASCADE,
      link        text        NOT NULL CHECK (link IN ('direct', 'sector')),
      impact      smallint    NOT NULL CHECK (impact BETWEEN 0 AND 10),
      category    text        NOT NULL,
      confidence  real        CHECK (confidence BETWEEN 0 AND 1),
      created_at  timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (cluster_id, symbol)
    )
  `);
  pgm.sql(`CREATE INDEX cluster_tags_symbol_idx ON cluster_tags (symbol, created_at DESC)`);
  pgm.sql(`CREATE INDEX cluster_tags_market_impact_idx ON cluster_tags (market_code, impact DESC)`);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE cluster_tags`);
  pgm.sql(`DROP TABLE item_cluster`);
  pgm.sql(`DROP TABLE clusters`);
}
