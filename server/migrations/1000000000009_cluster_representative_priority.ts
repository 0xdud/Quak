import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * T3.3's canonicalization signal, tracked directly on the cluster rather
 * than derived by joining back to `raw_items`/`sources` on every write — an
 * issuer's own filing must always win the representative slot over press
 * coverage, and checking that needs to be one atomic UPDATE (see
 * `addItemToCluster`), not a read-then-decide-then-write round trip that
 * could race with a concurrent item landing in the same cluster.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    ALTER TABLE clusters
      ADD COLUMN representative_source_priority text NOT NULL DEFAULT 'press'
        CHECK (representative_source_priority IN ('official', 'press'))
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE clusters DROP COLUMN representative_source_priority`);
}
