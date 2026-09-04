import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * The entity resolver's own accepted output — deliberately not written into
 * `cluster_tags`. That table's `category`/`impact` columns are the
 * classifier's (T4.1, not built yet) job to fill in; forcing placeholder
 * values into them just to reuse the table would put fake data where real
 * classifier output belongs. `cluster_entities` is a smaller, honest home
 * for "the resolver is confident this cluster is about this issuer" on its
 * own — a signal T4.1 can read as context once it exists, not a substitute
 * for what it produces.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE cluster_entities (
      cluster_id     bigint      NOT NULL REFERENCES clusters (id) ON DELETE CASCADE,
      symbol         text        NOT NULL REFERENCES issuers (symbol) ON UPDATE CASCADE,
      confidence     real        NOT NULL CHECK (confidence BETWEEN 0 AND 1),
      matched_alias  text        NOT NULL,
      created_at     timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (cluster_id, symbol)
    )
  `);
  pgm.sql(`CREATE INDEX cluster_entities_symbol_idx ON cluster_entities (symbol)`);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE cluster_entities`);
}
