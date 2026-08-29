import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * `issuers` keeps `symbol` as a global primary key rather than a composite
 * (market_code, symbol). Symbols on BVB are unique, macro pseudo-tickers are
 * already namespaced (`RO_MACRO`, `HU_MACRO`), and a single-column key keeps
 * `watchlist` and `cluster_tags` joins to one column each. `market_code` still
 * carries the country dimension, so per-market queries never need a rewrite.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE issuers (
      symbol            text        PRIMARY KEY,
      market_code       char(2)     NOT NULL REFERENCES markets (code) ON UPDATE CASCADE,
      name              text        NOT NULL,
      sector            text        NOT NULL,
      state_controlled  boolean     NOT NULL DEFAULT false,
      /* Pseudo-tickers such as RO_MACRO are not tradeable but are subscribable. */
      is_macro          boolean     NOT NULL DEFAULT false,
      /* Accent-folded name for issuer search in the app. Generated rather than
         an expression index, so the query and the index cannot drift apart. */
      name_norm         text        GENERATED ALWAYS AS (immutable_unaccent(lower(name))) STORED,
      active            boolean     NOT NULL DEFAULT true,
      created_at        timestamptz NOT NULL DEFAULT now(),
      updated_at        timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX issuers_market_code_idx ON issuers (market_code) WHERE active`);
  pgm.sql(`CREATE INDEX issuers_sector_idx ON issuers (market_code, sector)`);
  /* Issuer search in the app: trigram match on the accent-folded name. */
  pgm.sql(`
    CREATE INDEX issuers_name_trgm_idx ON issuers
      USING gin (name_norm gin_trgm_ops)
  `);
  pgm.sql(`
    CREATE TRIGGER issuers_set_updated_at BEFORE UPDATE ON issuers
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  /**
   * One row per entry in sources.json. The fetch-state columns (etag,
   * last_modified, failure counters) live here so the 5-minute loop can send
   * conditional requests and back off a dead source without a code change.
   */
  pgm.sql(`
    CREATE TABLE sources (
      id                    text        PRIMARY KEY,
      market_code           char(2)     NOT NULL REFERENCES markets (code) ON UPDATE CASCADE,
      name                  text        NOT NULL,
      type                  text        NOT NULL CHECK (type IN ('rss', 'html', 'api')),
      url                   text        NOT NULL,
      /* cheerio selector; required for type = 'html', unused otherwise */
      selector              text,
      /* RO / EU — coverage region, which is not the same as the market it feeds */
      region                text        NOT NULL,
      enabled               boolean     NOT NULL DEFAULT true,
      poll_interval_seconds integer     NOT NULL DEFAULT 300
        CHECK (poll_interval_seconds > 0),
      etag                  text,
      last_modified         text,
      last_fetched_at       timestamptz,
      last_success_at       timestamptz,
      last_error            text,
      consecutive_failures  integer     NOT NULL DEFAULT 0,
      created_at            timestamptz NOT NULL DEFAULT now(),
      updated_at            timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT sources_html_needs_selector
        CHECK (type <> 'html' OR selector IS NOT NULL)
    )
  `);
  pgm.sql(`CREATE INDEX sources_due_idx ON sources (last_fetched_at NULLS FIRST) WHERE enabled`);
  pgm.sql(`CREATE INDEX sources_market_code_idx ON sources (market_code)`);
  pgm.sql(`
    CREATE TRIGGER sources_set_updated_at BEFORE UPDATE ON sources
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE sources`);
  pgm.sql(`DROP TABLE issuers`);
}
