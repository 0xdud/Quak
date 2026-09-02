/**
 * Interface-conformance tests for the repository fakes: proof that
 * `Memory*Repository` actually satisfies the port contracts in
 * `core/ports.ts` without touching Postgres. The Postgres implementations are
 * verified separately, against a real database — see the project's PGlite
 * verification notes; there is no substitute for running the actual SQL.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Issuer, Item, RawItem } from '@bvb/shared';
import {
  MemoryClusterRepository,
  MemoryDeliveryRepository,
  MemoryIssuerRepository,
  MemoryItemRepository,
  MemoryUserRepository,
} from './memory';

const RO = 'RO';

function issuer(overrides: Partial<Issuer> = {}): Issuer {
  return {
    symbol: 'SNG',
    name: 'Romgaz',
    sector: 'energy',
    stateControlled: true,
    market: RO,
    isMacro: false,
    active: true,
    ...overrides,
  };
}

function rawItem(overrides: Partial<RawItem> = {}): RawItem {
  return {
    url: 'https://bursa.ro/example',
    title: 'Romgaz anunta un nou contract',
    body: 'text',
    source: 'bursa',
    publishedAt: new Date('2026-08-30T08:00:00Z'),
    ...overrides,
  };
}

test('MemoryIssuerRepository: lookup, market filter, and search', async () => {
  const repo = new MemoryIssuerRepository();
  repo.add(issuer());
  repo.add(issuer({ symbol: 'TLV', name: 'Banca Transilvania', sector: 'banking', stateControlled: false }));
  repo.add(issuer({ symbol: 'OLD', name: 'Delisted SA', active: false }));

  assert.equal((await repo.findBySymbol('SNG'))?.name, 'Romgaz');
  assert.equal(await repo.findBySymbol('NOPE'), null);

  const listed = await repo.listByMarket(RO);
  assert.deepEqual(
    listed.map((i) => i.symbol),
    ['SNG', 'TLV'],
  );

  const found = await repo.search(RO, 'transilvania', 10);
  assert.deepEqual(
    found.map((i) => i.symbol),
    ['TLV'],
  );
});

test('MemoryItemRepository: url dedup, near-duplicate titles, findById', async () => {
  const repo = new MemoryItemRepository();

  const [first] = await repo.insertNew([rawItem()], RO);
  assert.ok(first);

  const dupeUrl = await repo.insertNew([rawItem()], RO);
  assert.equal(dupeUrl.length, 0, 'same URL must not insert twice');

  const unseen = await repo.filterUnseenUrls([rawItem().url, 'https://bursa.ro/other']);
  assert.deepEqual([...unseen], ['https://bursa.ro/other']);

  assert.equal(await repo.hasSimilarTitle(RO, 'Romgaz anunta un nou contract', 24), true);
  assert.equal(await repo.hasSimilarTitle(RO, 'ANRE modifica tariful la gaze', 24), false);
  assert.equal(
    await repo.hasSimilarTitle('HU', 'Romgaz anunta un nou contract', 24),
    false,
    'must not cross markets',
  );

  const found = await repo.findById(first.id);
  assert.equal(found?.url, first.url);
});

test('MemoryClusterRepository: create, classify, drop', async () => {
  const repo = new MemoryClusterRepository();
  const item: Item = { ...rawItem(), id: 'item-1', fetchedAt: new Date() };

  const cluster = await repo.createForItem(item, RO);
  assert.equal(cluster.status, 'new');

  const pendingBefore = await repo.findPendingClassification(10);
  assert.deepEqual(
    pendingBefore.map((c) => c.id),
    [cluster.id],
  );

  await repo.recordClassification(cluster.id, {
    category: 'energy',
    impact: 7,
    summary: 'Romgaz semneaza un contract nou.',
    lang: 'ro',
    tags: [{ symbol: 'SNG', link: 'direct', impact: 7, category: 'energy', confidence: 0.9 }],
  });

  const reclassified = await repo.findById(cluster.id);
  assert.equal(reclassified?.status, 'classified');
  assert.equal(reclassified?.impact, 7);

  const tags = await repo.tagsForCluster(cluster.id);
  assert.deepEqual(
    tags.map((t) => t.symbol),
    ['SNG'],
  );

  const pendingAfter = await repo.findPendingClassification(10);
  assert.equal(pendingAfter.length, 0, 'classified cluster must leave the pending queue');

  const other = await repo.createForItem({ ...item, id: 'item-2' }, RO);
  await repo.markDropped(other.id, 'no tickers');
  assert.equal((await repo.findById(other.id))?.status, 'dropped');
});

test('MemoryUserRepository: identity by push token, settings, watchlist', async () => {
  const repo = new MemoryUserRepository();

  const created = await repo.upsertByPushToken({ pushToken: 'expo-1', marketCode: RO, locale: 'ro' });
  const again = await repo.upsertByPushToken({ pushToken: 'expo-1', marketCode: RO, timezone: 'Europe/Bucharest' });
  assert.equal(created.id, again.id, 'same push token must resolve to the same user');
  assert.equal(again.locale, 'ro', 'omitted field on second call must not clear the first');
  assert.equal(again.timezone, 'Europe/Bucharest');

  await repo.updateSettings(created.id, { minImpact: 8, quietStart: '22:00' });
  const updated = await repo.findById(created.id);
  assert.equal(updated?.minImpact, 8);
  assert.equal(updated?.quietStart, '22:00');
  assert.equal(updated?.quietEnd, null, 'untouched field must stay as it was');

  await repo.upsertWatchlistEntry(created.id, 'SNG', 6);
  await repo.upsertWatchlistEntry(created.id, 'TLV', null);
  assert.equal((await repo.listWatchlist(created.id)).length, 2);

  const watchers = await repo.findWatchersOfSymbol('SNG');
  assert.equal(watchers.length, 1);
  assert.equal(watchers[0].watchlistMinImpact, 6);

  await repo.removeWatchlistEntry(created.id, 'SNG');
  assert.equal((await repo.findWatchersOfSymbol('SNG')).length, 0);
});

test('MemoryDeliveryRepository: one delivery per user per cluster, status transitions', async () => {
  const repo = new MemoryDeliveryRepository();
  const input = { userId: 'user-1', clusterId: 'cluster-1', marketCode: RO, symbols: ['SNG', 'H2O'], impact: 7 };

  const created = await repo.createPending(input);
  assert.ok(created);
  assert.equal(created?.status, 'pending');

  const duplicate = await repo.createPending(input);
  assert.equal(duplicate, null, 'a second story for the same cluster/user must not double-send');

  const pending = await repo.listPending(10);
  assert.equal(pending.length, 1);

  await repo.markSent(created!.id, 'receipt-1');
  assert.equal((await repo.listPending(10)).length, 0);
  assert.equal(await repo.countSentToday('user-1', 'Europe/Bucharest'), 1);

  const other = await repo.createPending({ ...input, clusterId: 'cluster-2' });
  await repo.markSuppressed(other!.id, 'quiet_hours');
  assert.equal(await repo.countSentToday('user-1', 'Europe/Bucharest'), 1, 'suppressed delivery must not count as sent');
});
