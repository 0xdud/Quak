import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * `markets` is the root of the country dimension. Every table below that can
 * vary by country carries `market_code` referencing it.
 *
 * Mirrors the `MarketConfig` port type in `@bvb/shared`.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE markets (
      code               char(2)     PRIMARY KEY,
      name               text        NOT NULL,
      locale             text        NOT NULL,
      timezone           text        NOT NULL,
      currency           char(3)     NOT NULL,
      macro_symbol       text        NOT NULL,
      sector_impact_cap  smallint    NOT NULL DEFAULT 6
        CHECK (sector_impact_cap BETWEEN 0 AND 10),
      enabled            boolean     NOT NULL DEFAULT true,
      created_at         timestamptz NOT NULL DEFAULT now(),
      updated_at         timestamptz NOT NULL DEFAULT now()
    )
  `);

  pgm.sql(`
    CREATE TRIGGER markets_set_updated_at BEFORE UPDATE ON markets
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE markets`);
}
