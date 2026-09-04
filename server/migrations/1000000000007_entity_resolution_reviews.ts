import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * T2.4's review queue: where a low-confidence or overly-broad entity
 * resolution lands for a human to confirm or reject, rather than being
 * auto-tagged or silently dropped. Keyed to `raw_items` — clustering (T3.x)
 * doesn't exist in the live pipeline yet, and resolution conceptually
 * happens on one item's text regardless of which cluster it ends up in.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE entity_resolution_reviews (
      id                 bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      item_id            bigint      NOT NULL REFERENCES raw_items (id) ON DELETE CASCADE,
      market_code        char(2)     NOT NULL REFERENCES markets (code) ON UPDATE CASCADE,
      /* The quarantined EntityMatch[] verbatim — symbol, confidence, matchedAlias per candidate. */
      candidates         jsonb       NOT NULL,
      reason             text        NOT NULL CHECK (reason IN ('low_confidence', 'too_many_matches')),
      status             text        NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'confirmed', 'rejected')),
      /* Which symbol(s) a reviewer confirmed as correct; null while pending, and for a rejection. */
      confirmed_symbols  text[],
      reviewed_at        timestamptz,
      created_at         timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT entity_resolution_reviews_reviewed_has_timestamp
        CHECK (status = 'pending' OR reviewed_at IS NOT NULL)
    )
  `);
  /* The review queue's own work list: everything still waiting, oldest first. */
  pgm.sql(`
    CREATE INDEX entity_resolution_reviews_pending_idx ON entity_resolution_reviews (created_at)
      WHERE status = 'pending'
  `);
  pgm.sql(`CREATE INDEX entity_resolution_reviews_item_id_idx ON entity_resolution_reviews (item_id)`);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE entity_resolution_reviews`);
}
