import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * `isin` and `aliases`, for T2.1's real issuer seed and T2.3's alias-match
 * entity resolver. Added as a follow-up migration rather than folded into
 * `1000000000002_issuers_and_sources` — that one's already applied against
 * real data by the time this need showed up, and rewriting an applied
 * migration is exactly what `node-pg-migrate`'s model exists to avoid.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    ALTER TABLE issuers
      /* Null for pseudo-tickers (RO_MACRO) — they aren't real securities. */
      ADD COLUMN isin text UNIQUE
        CHECK (isin IS NULL OR isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
      /* Colloquial forms beyond the legal name in "name" — "BT", "Petrom".
         What the resolver actually matches article text against. */
      ADD COLUMN aliases text[] NOT NULL DEFAULT '{}'
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE issuers DROP COLUMN aliases, DROP COLUMN isin`);
}
