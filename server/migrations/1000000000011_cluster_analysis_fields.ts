import type { MigrationBuilder } from 'node-pg-migrate';

/**
 * T4.1's `ClusterAnalyst` output is richer than the `category`/`impact`/
 * `summary`/`lang` columns migration 1000000000004 shipped with: the plan's
 * single classify-and-synthesize call also produces a model-written
 * headline, a push-notification-length summary, a sentiment read, and a
 * three-part detail section for the cluster screen. `summary` itself is kept
 * as-is (it already is the plan's `cardSummary` — same length, same
 * purpose), so this is additive, not a rename.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    ALTER TABLE clusters
      ADD COLUMN sentiment text CHECK (sentiment IN ('positive', 'neutral', 'negative')),
      ADD COLUMN headline text,
      ADD COLUMN push_summary text,
      ADD COLUMN detail_what_happened text,
      ADD COLUMN detail_why_it_matters text,
      ADD COLUMN detail_what_to_watch text
  `);

  /* `detail_what_to_watch` is deliberately left out here — the plan marks it
     optional ("next catalyst, AGA date, filing due"), the only one of the
     six new fields a genuinely complete classification can still omit. */
  pgm.sql(`ALTER TABLE clusters DROP CONSTRAINT clusters_classified_has_output`);
  pgm.sql(`
    ALTER TABLE clusters ADD CONSTRAINT clusters_classified_has_output
      CHECK (status <> 'classified' OR (
        category IS NOT NULL AND impact IS NOT NULL AND summary IS NOT NULL AND
        sentiment IS NOT NULL AND headline IS NOT NULL AND push_summary IS NOT NULL AND
        detail_what_happened IS NOT NULL AND detail_why_it_matters IS NOT NULL
      ))
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE clusters DROP CONSTRAINT clusters_classified_has_output`);
  pgm.sql(`
    ALTER TABLE clusters ADD CONSTRAINT clusters_classified_has_output
      CHECK (status <> 'classified' OR (category IS NOT NULL AND impact IS NOT NULL))
  `);
  pgm.sql(`
    ALTER TABLE clusters
      DROP COLUMN sentiment,
      DROP COLUMN headline,
      DROP COLUMN push_summary,
      DROP COLUMN detail_what_happened,
      DROP COLUMN detail_why_it_matters,
      DROP COLUMN detail_what_to_watch
  `);
}
