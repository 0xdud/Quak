import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * `raw_items` is the ingestion landing table — one row per fetched article,
 * stored before any classification happens.
 *
 * Two dedup layers:
 *   1. `url UNIQUE` — free, exact, handles re-polling the same feed.
 *   2. `title_norm` + trigram GIN index — catches the same story republished
 *      under a different URL, which is the common case across RO press.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE raw_items (
      id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      source_id    text        NOT NULL REFERENCES sources (id) ON UPDATE CASCADE,
      market_code  char(2)     NOT NULL REFERENCES markets (code) ON UPDATE CASCADE,
      url          text        NOT NULL UNIQUE,
      title        text        NOT NULL,
      body         text        NOT NULL DEFAULT '',
      lang         text,
      /* Accent-folded, lowercased title. Generated, so the dedup query and the
         index can never drift apart. */
      title_norm   text        GENERATED ALWAYS AS (immutable_unaccent(lower(title))) STORED,
      /* Hash of title || body, to spot an article edited in place. */
      content_hash text,
      published_at timestamptz NOT NULL,
      fetched_at   timestamptz NOT NULL DEFAULT now()
    )
  `);

  pgm.sql(`CREATE INDEX raw_items_published_at_idx ON raw_items (published_at DESC)`);
  pgm.sql(`CREATE INDEX raw_items_source_id_idx ON raw_items (source_id, published_at DESC)`);
  pgm.sql(`CREATE INDEX raw_items_market_code_idx ON raw_items (market_code, published_at DESC)`);
  pgm.sql(`
    CREATE INDEX raw_items_title_norm_trgm_idx ON raw_items
      USING gin (title_norm gin_trgm_ops)
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE raw_items`);
}
