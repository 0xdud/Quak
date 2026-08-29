/**
 * Market layer. One `MarketConfig` per country, plus the registry.
 *
 * `core/` never imports this — a market is passed in as an argument.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MarketConfig, MarketId } from '@bvb/shared';

/**
 * Scans every subdirectory here and loads its `index` module's default
 * export as a `MarketConfig`. Adding `markets/xx/index.ts` with a default
 * export is the entire integration for a new market — nothing in this file
 * changes. Exported (not just run once at import time) so a test can add a
 * stub folder and re-scan within the same process.
 */
export function loadMarkets(): Record<string, MarketConfig> {
  const registry: Record<string, MarketConfig> = {};

  for (const entry of fs.readdirSync(__dirname, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // eslint-disable-next-line @typescript-eslint/no-var-requires -- dynamic plugin loading is the point
    const loaded = require(path.join(__dirname, entry.name));
    const config: MarketConfig = loaded.default ?? loaded;
    registry[config.id] = config;
  }

  return registry;
}

export const markets: Record<string, MarketConfig> = loadMarkets();

export function getMarket(id: MarketId): MarketConfig {
  const market = markets[id];
  if (!market) throw new Error(`unknown market: ${id}`);
  return market;
}
