/**
 * The OCP test the plan calls out by name: "adding a stub markets/xx/ folder
 * makes it appear in the registry with no other code change." This automates
 * that check instead of leaving it as a one-off manual step — it writes a
 * throwaway market folder next to the real ones, re-scans, and asserts it
 * shows up, then deletes the folder again.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadMarkets, markets } from './index';

test('markets registry: RO loads from markets/ro at import time', () => {
  assert.ok(markets.RO, 'the real RO market must already be registered');
  assert.equal(markets.RO.timezone, 'Europe/Bucharest');
});

test('markets registry: a new markets/xx/index.ts folder appears with zero other code changes', () => {
  const stubDir = path.join(__dirname, '__ocp_test_stub__');
  const stubFile = path.join(stubDir, 'index.ts');
  fs.mkdirSync(stubDir, { recursive: true });
  fs.writeFileSync(
    stubFile,
    `import type { MarketConfig } from '@bvb/shared';
     const config: MarketConfig = {
       id: 'XX',
       name: 'Stub Market',
       locale: 'xx',
       timezone: 'UTC',
       currency: 'XXX',
       macroSymbol: 'XX_MACRO',
       sectorImpactCap: 6,
       sources: [],
       issuerSeed: [],
       taxonomy: ['other'],
       tradingCalendar: { tradingDays: [1, 2, 3, 4, 5], sessionStart: '09:00', sessionEnd: '17:00' },
     };
     export default config;`,
  );

  try {
    const reloaded = loadMarkets();
    assert.ok(reloaded.XX, 'the stub market must appear after re-scanning — no import or registry edit was made');
    assert.equal(reloaded.XX.name, 'Stub Market');
    assert.ok(reloaded.RO, 'the real market must still be there alongside the stub');
  } finally {
    fs.rmSync(stubDir, { recursive: true, force: true });
  }
});
