import { Pool } from 'pg';
import { env } from '../../env';

/**
 * The connection pool every Postgres repository queries through.
 *
 * Repositories take a `Queryable` (see `types.ts`), not this `Pool` directly,
 * so tests can hand them a single `Client` (for transaction-scoped tests) or
 * a stub without touching the pool at all.
 */
export const pool = new Pool({ connectionString: env.DATABASE_URL });
