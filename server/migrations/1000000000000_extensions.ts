import type { MigrationBuilder } from 'node-pg-migrate';

export const shorthands = undefined;

/**
 * Extensions and the two helper functions every later migration relies on.
 *
 * `immutable_unaccent` exists because `unaccent()` is STABLE, not IMMUTABLE,
 * so it cannot be used in a generated column or a functional index directly —
 * and the title-dedup step needs exactly that.
 *
 * Every name in its body is schema-qualified on purpose. Generated columns and
 * expression indexes are evaluated with a restricted search_path, so an
 * unqualified `'unaccent'::regdictionary` fails at index build time with
 * `text search dictionary "unaccent" does not exist` — even though the same
 * call works fine in an ordinary query.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`CREATE EXTENSION IF NOT EXISTS vector`);
  pgm.sql(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
  pgm.sql(`CREATE EXTENSION IF NOT EXISTS unaccent`);

  pgm.sql(`
    CREATE FUNCTION immutable_unaccent(text) RETURNS text
      LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
      AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$
  `);

  pgm.sql(`
    CREATE FUNCTION set_updated_at() RETURNS trigger
      LANGUAGE plpgsql
      AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP FUNCTION IF EXISTS set_updated_at()`);
  pgm.sql(`DROP FUNCTION IF EXISTS immutable_unaccent(text)`);
  pgm.sql(`DROP EXTENSION IF EXISTS unaccent`);
  pgm.sql(`DROP EXTENSION IF EXISTS pg_trgm`);
  pgm.sql(`DROP EXTENSION IF EXISTS vector`);
}
