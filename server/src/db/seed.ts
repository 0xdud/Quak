/**
 * Seeds reference data: one row per market, plus each market's macro
 * pseudo-ticker.
 *
 * Deliberately not a migration. Migrations that insert data cannot be reverted
 * on a database that has real rows — `DELETE FROM markets` fails against any
 * issuer or item still referencing it, so `down` stops being data-independent.
 * Structure goes in migrations; reference data goes here, idempotently.
 *
 * The `MarketConfig` objects under `markets/` are the source of truth, so the
 * config the pipeline reads and the rows in the database cannot disagree.
 */
import { Client } from 'pg';
import { createLogger } from '../adapters/logging';
import { env } from '../env';
import { markets } from '../markets';

const logger = createLogger({ name: 'seed' });

async function seed(): Promise<void> {
  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();

  try {
    await client.query('BEGIN');

    for (const market of Object.values(markets)) {
      await client.query(
        `INSERT INTO markets (code, name, locale, timezone, currency, macro_symbol, sector_impact_cap)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           locale = EXCLUDED.locale,
           timezone = EXCLUDED.timezone,
           currency = EXCLUDED.currency,
           macro_symbol = EXCLUDED.macro_symbol,
           sector_impact_cap = EXCLUDED.sector_impact_cap`,
        [
          market.id,
          market.name,
          market.locale,
          market.timezone,
          market.currency,
          market.macroSymbol,
          market.sectorImpactCap,
        ],
      );

      await client.query(
        `INSERT INTO issuers (symbol, market_code, name, sector, state_controlled, is_macro)
         VALUES ($1, $2, $3, 'macro', false, true)
         ON CONFLICT (symbol) DO UPDATE SET
           market_code = EXCLUDED.market_code,
           name = EXCLUDED.name,
           is_macro = true`,
        [market.macroSymbol, market.id, `${market.name} — macro`],
      );

      for (const issuer of market.issuerSeed) {
        await client.query(
          `INSERT INTO issuers (symbol, market_code, name, sector, state_controlled, is_macro, active, isin, aliases)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (symbol) DO UPDATE SET
             market_code = EXCLUDED.market_code,
             name = EXCLUDED.name,
             sector = EXCLUDED.sector,
             state_controlled = EXCLUDED.state_controlled,
             is_macro = EXCLUDED.is_macro,
             active = EXCLUDED.active,
             isin = EXCLUDED.isin,
             aliases = EXCLUDED.aliases`,
          [
            issuer.symbol,
            issuer.market,
            issuer.name,
            issuer.sector,
            issuer.stateControlled,
            issuer.isMacro,
            issuer.active,
            issuer.isin,
            issuer.aliases,
          ],
        );
      }

      /* Only `discovered: true` sources — a planned source has no URL/type to
         insert, and the `sources_html_needs_selector` and type checks exist
         precisely to keep an unverified endpoint out of this table. */
      for (const source of market.sources) {
        if (!source.discovered) continue;
        await client.query(
          `INSERT INTO sources (id, market_code, name, type, url, selector, region, poll_interval_seconds)
           VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, 300))
           ON CONFLICT (id) DO UPDATE SET
             market_code = EXCLUDED.market_code,
             name = EXCLUDED.name,
             type = EXCLUDED.type,
             url = EXCLUDED.url,
             selector = EXCLUDED.selector,
             region = EXCLUDED.region,
             poll_interval_seconds = EXCLUDED.poll_interval_seconds`,
          [
            source.id,
            market.id,
            source.name,
            source.type,
            source.url,
            source.selector ?? null,
            source.region,
            source.pollIntervalSeconds ?? null,
          ],
        );
      }

      logger.info('seeded market', {
        market: market.id,
        macroSymbol: market.macroSymbol,
        issuers: market.issuerSeed.length,
        sourcesDiscovered: market.sources.filter((s) => s.discovered).length,
        sourcesTotal: market.sources.length,
      });
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

seed().catch((error) => {
  logger.error('seed failed', { error });
  process.exit(1);
});
