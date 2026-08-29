import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * Users, their watchlist, and the delivery ledger.
 *
 * `market_code` on `users` is the home market: it decides summary locale and
 * the timezone quiet hours are evaluated in, so a Hungarian user gets Hungarian
 * quiet hours without a second code path.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE users (
      id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      push_token   text        UNIQUE,
      market_code  char(2)     NOT NULL REFERENCES markets (code) ON UPDATE CASCADE,
      locale       text,
      timezone     text,
      min_impact   smallint    NOT NULL DEFAULT 5 CHECK (min_impact BETWEEN 0 AND 10),
      /* Local time in the user's timezone; both NULL means no quiet hours.
         quiet_start > quiet_end is legal and means the window wraps midnight. */
      quiet_start  time,
      quiet_end    time,
      daily_cap    smallint    CHECK (daily_cap > 0),
      created_at   timestamptz NOT NULL DEFAULT now(),
      updated_at   timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz,
      CONSTRAINT users_quiet_hours_both_or_neither
        CHECK ((quiet_start IS NULL) = (quiet_end IS NULL))
    )
  `);
  pgm.sql(`CREATE INDEX users_market_code_idx ON users (market_code)`);
  pgm.sql(`
    CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  pgm.sql(`
    CREATE TABLE watchlist (
      user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      /* Delisting normally means issuers.active = false, but if a row is ever
         really deleted, the watchlist entries pointing at it are junk. */
      symbol     text        NOT NULL REFERENCES issuers (symbol)
                             ON UPDATE CASCADE ON DELETE CASCADE,
      /* Per-symbol override of users.min_impact; NULL falls back to it. */
      min_impact smallint    CHECK (min_impact BETWEEN 0 AND 10),
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, symbol)
    )
  `);
  pgm.sql(`CREATE INDEX watchlist_symbol_idx ON watchlist (symbol)`);

  /**
   * One row per (user, cluster) — the UNIQUE constraint is the grouping
   * guarantee. Four energy names on one EU story can only ever produce one
   * delivery row, with the symbols in an array on it.
   *
   * Suppressions are recorded rather than dropped silently, so "why did I not
   * get this?" is answerable from the table.
   */
  pgm.sql(`
    CREATE TABLE deliveries (
      id               bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id          uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      cluster_id       bigint      NOT NULL REFERENCES clusters (id) ON DELETE CASCADE,
      market_code      char(2)     NOT NULL REFERENCES markets (code) ON UPDATE CASCADE,
      symbols          text[]      NOT NULL CHECK (cardinality(symbols) > 0),
      channel          text        NOT NULL DEFAULT 'push'
        CHECK (channel IN ('push', 'digest')),
      impact           smallint    NOT NULL CHECK (impact BETWEEN 0 AND 10),
      status           text        NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sent', 'failed', 'suppressed')),
      /* quiet_hours | daily_cap | below_threshold | grounding_failed */
      suppressed_reason text,
      push_receipt_id  text,
      error            text,
      created_at       timestamptz NOT NULL DEFAULT now(),
      sent_at          timestamptz,
      CONSTRAINT deliveries_one_per_user_per_cluster UNIQUE (user_id, cluster_id),
      CONSTRAINT deliveries_suppressed_has_reason
        CHECK (status <> 'suppressed' OR suppressed_reason IS NOT NULL),
      CONSTRAINT deliveries_sent_has_timestamp
        CHECK (status <> 'sent' OR sent_at IS NOT NULL)
    )
  `);
  /* The push pass: everything still owed, oldest first. */
  pgm.sql(`
    CREATE INDEX deliveries_pending_idx ON deliveries (created_at)
      WHERE status = 'pending'
  `);
  /* Daily-cap counting and the user's own feed. */
  pgm.sql(`CREATE INDEX deliveries_user_sent_idx ON deliveries (user_id, sent_at DESC)`);
  pgm.sql(`CREATE INDEX deliveries_cluster_id_idx ON deliveries (cluster_id)`);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE deliveries`);
  pgm.sql(`DROP TABLE watchlist`);
  pgm.sql(`DROP TABLE users`);
}
