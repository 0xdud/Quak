/**
 * Interface-conformance tests for the repository fakes: proof that
 * `Memory*Repository` actually satisfies the port contracts in
 * `core/ports.ts` without touching Postgres. The Postgres implementations are
 * verified separately, against a real database — see the project's PGlite
 * verification notes; there is no substitute for running the actual SQL.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClusterClassificationResult, Issuer, Item, RawItem } from '@bvb/shared';
import {
  MemoryClassificationCacheRepository,
  MemoryClusterRepository,
  MemoryDeliveryRepository,
  MemoryIssuerRepository,
  MemoryItemRepository,
  MemoryReviewQueueRepository,
  MemoryUsageTracker,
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
    isin: 'ROSNGNACNOR3',
    aliases: ['Romgaz'],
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

test('MemoryIssuerRepository: addAlias appends once, is diacritic/case-insensitive about duplicates, and is a no-op for an unknown symbol', async () => {
  const repo = new MemoryIssuerRepository();
  repo.add(issuer());

  await repo.addAlias('SNG', 'SNGN Romgaz');
  assert.deepEqual((await repo.findBySymbol('SNG'))?.aliases, ['Romgaz', 'SNGN Romgaz']);

  await repo.addAlias('SNG', 'sngn romgaz'); // same phrasing, different case
  assert.deepEqual(
    (await repo.findBySymbol('SNG'))?.aliases,
    ['Romgaz', 'SNGN Romgaz'],
    'a case-insensitive duplicate must not be appended again',
  );

  await repo.addAlias('SNG', 'SNGN, Romgaz.'); // same phrasing plus punctuation — must NOT dedup
  assert.deepEqual(
    (await repo.findBySymbol('SNG'))?.aliases,
    ['Romgaz', 'SNGN Romgaz', 'SNGN, Romgaz.'],
    'dedup must match the Postgres adapter’s immutable_unaccent(lower()) key, which does not strip punctuation',
  );

  await repo.addAlias('NOPE', 'irrelevant');
  assert.equal(await repo.findBySymbol('NOPE'), null, 'addAlias on an unknown symbol must not throw or create one');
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

test('MemoryItemRepository: purgeStaleBodies blanks bodies past the retention window, leaves recent ones and empty ones alone', async () => {
  const repo = new MemoryItemRepository();
  const [old] = await repo.insertNew([rawItem({ url: 'https://bursa.ro/old' })], RO);
  const [recent] = await repo.insertNew([rawItem({ url: 'https://bursa.ro/recent' })], RO);
  const [alreadyEmpty] = await repo.insertNew([rawItem({ url: 'https://bursa.ro/empty', body: '' })], RO);

  // Reach past the port's public API to backdate fetchedAt — insertNew always stamps "now",
  // and there's no setter; this is the one place a test needs to simulate elapsed time.
  (old as { fetchedAt: Date }).fetchedAt = new Date(Date.now() - 72 * 60 * 60 * 1000);

  const purged = await repo.purgeStaleBodies(48);
  assert.equal(purged, 1);
  assert.equal((await repo.findById(old.id))?.body, '');
  assert.equal((await repo.findById(recent.id))?.body, rawItem().body);
  assert.equal((await repo.findById(alreadyEmpty.id))?.body, '');

  assert.equal(await repo.purgeStaleBodies(48), 0, 'a second run finds nothing left to purge');
});

test('MemoryClusterRepository: create, classify, drop', async () => {
  const repo = new MemoryClusterRepository();
  const item: Item = { ...rawItem(), id: 'item-1', fetchedAt: new Date() };

  const cluster = await repo.createForItem(item, RO, [1, 0, 0], 'press');
  assert.equal(cluster.status, 'new');
  assert.equal(cluster.representativeSourcePriority, 'press');

  const pendingBefore = await repo.findPendingClassification(10, 0);
  assert.deepEqual(
    pendingBefore.map((c) => c.id),
    [cluster.id],
  );
  assert.equal((await repo.findPendingClassification(10, 60)).length, 0, 'a cluster younger than the settle window is not yet pending');

  await repo.recordClassification(cluster.id, {
    category: 'energy',
    impact: 7,
    summary: 'Romgaz semneaza un contract nou.',
    lang: 'ro',
    sentiment: 'neutral',
    headline: 'Romgaz semneaza contract nou de furnizare',
    pushSummary: 'Romgaz a semnat un contract nou de furnizare a gazelor naturale.',
    detail: {
      whatHappened: 'Romgaz a anuntat semnarea unui contract nou.',
      whyItMatters: 'Contractul consolideaza portofoliul companiei de stat.',
      whatToWatch: null,
    },
    tags: [{ symbol: 'SNG', link: 'direct', impact: 7, category: 'energy', confidence: 0.9 }],
  });

  const reclassified = await repo.findById(cluster.id);
  assert.equal(reclassified?.status, 'classified');
  assert.equal(reclassified?.impact, 7);
  assert.equal(reclassified?.headline, 'Romgaz semneaza contract nou de furnizare');
  assert.equal(reclassified?.detail?.whatHappened, 'Romgaz a anuntat semnarea unui contract nou.');

  const tags = await repo.tagsForCluster(cluster.id);
  assert.deepEqual(
    tags.map((t) => t.symbol),
    ['SNG'],
  );

  const pendingAfter = await repo.findPendingClassification(10, 0);
  assert.equal(pendingAfter.length, 0, 'classified cluster must leave the pending queue');

  const other = await repo.createForItem({ ...item, id: 'item-2' }, RO, [0, 1, 0], 'press');
  await repo.markDropped(other.id, 'no tickers');
  assert.equal((await repo.findById(other.id))?.status, 'dropped');
});

test('MemoryClusterRepository: findSimilarCluster respects threshold, time window, market, and dropped status', async () => {
  const repo = new MemoryClusterRepository();
  const item: Item = { ...rawItem(), id: 'item-1', fetchedAt: new Date() };
  const cluster = await repo.createForItem(item, RO, [1, 0, 0], 'press');

  const closeMatch = await repo.findSimilarCluster([0.99, 0.01, 0], RO, 48, 0.9);
  assert.equal(closeMatch?.cluster.id, cluster.id);
  assert.ok(closeMatch!.similarity > 0.9);

  const farVector = await repo.findSimilarCluster([0, 0, 1], RO, 48, 0.9);
  assert.equal(farVector, null, 'an unrelated embedding must not match');

  const wrongMarket = await repo.findSimilarCluster([1, 0, 0], 'HU', 48, 0.9);
  assert.equal(wrongMarket, null, 'must not cross markets');

  await repo.markDropped(cluster.id, 'no tickers');
  const afterDrop = await repo.findSimilarCluster([1, 0, 0], RO, 48, 0.9);
  assert.equal(afterDrop, null, 'a dropped cluster must never be matched into again');
});

test('MemoryClusterRepository: addItemToCluster promotes an official source over an existing press representative, but never demotes back', async () => {
  const repo = new MemoryClusterRepository();
  const pressItem: Item = { ...rawItem(), id: 'item-press', fetchedAt: new Date() };
  const cluster = await repo.createForItem(pressItem, RO, [1, 0, 0], 'press');

  const officialItem: Item = { ...rawItem(), id: 'item-official', title: 'Raport curent oficial', fetchedAt: new Date() };
  const afterOfficial = await repo.addItemToCluster(cluster.id, officialItem, [0, 1, 0], 0.95, 'official');

  // Asserted on the return value directly, not a follow-up findById — a
  // stale caller-held snapshot post-promotion was a real bug (see
  // ClusteringService's history), and this is exactly the guarantee that
  // fixed it: addItemToCluster's own return reflects the promotion.
  assert.equal(afterOfficial.representativeItemId, 'item-official', 'an official filing must become the representative');
  assert.equal(afterOfficial.title, 'Raport curent oficial');
  assert.equal(afterOfficial.representativeSourcePriority, 'official');
  assert.equal(afterOfficial.itemCount, 2);

  // A promotion must also refresh the cluster's stored embedding to the new
  // representative's — otherwise later matching keeps comparing against the
  // original (now stale) founding item's vector.
  const matchAgainstNewEmbedding = await repo.findSimilarCluster([0, 1, 0], RO, 48, 0.9);
  assert.equal(matchAgainstNewEmbedding?.cluster.id, cluster.id, 'the cluster must now match on the promoted embedding');
  const matchAgainstOldEmbedding = await repo.findSimilarCluster([1, 0, 0], RO, 48, 0.9);
  assert.equal(matchAgainstOldEmbedding, null, 'the stale founding embedding must no longer match after promotion');

  const laterPressItem: Item = { ...rawItem(), id: 'item-press-2', title: 'Press writeup afterward', fetchedAt: new Date() };
  const afterLaterPress = await repo.addItemToCluster(cluster.id, laterPressItem, [0, 0.9, 0.1], 0.92, 'press');

  assert.equal(
    afterLaterPress.representativeItemId,
    'item-official',
    'press coverage arriving after an official filing must never demote it',
  );
  assert.equal(afterLaterPress.itemCount, 3);

  const items = await repo.itemsForCluster(cluster.id);
  assert.deepEqual(
    items.map((i) => i.id),
    ['item-press', 'item-official', 'item-press-2'],
    'itemsForCluster must return every attached item, in attach order — what the analyst synthesizes across',
  );
});

test('MemoryClusterRepository: recordEntityMatches upserts per symbol, distinct from cluster_tags', async () => {
  const repo = new MemoryClusterRepository();
  const item: Item = { ...rawItem(), id: 'item-1', fetchedAt: new Date() };
  const cluster = await repo.createForItem(item, RO, [1, 0, 0], 'press');

  await repo.recordEntityMatches(cluster.id, [{ symbol: 'SNG', confidence: 0.9, matchedAlias: 'Romgaz' }]);
  assert.deepEqual(await repo.entitiesForCluster(cluster.id), [
    { symbol: 'SNG', confidence: 0.9, matchedAlias: 'Romgaz' },
  ]);

  // Re-resolving (e.g. after the representative is promoted) upserts, not duplicates.
  await repo.recordEntityMatches(cluster.id, [{ symbol: 'SNG', confidence: 1.0, matchedAlias: 'S.N.G.N. Romgaz S.A.' }]);
  const entities = await repo.entitiesForCluster(cluster.id);
  assert.equal(entities.length, 1, 'a second resolution for the same symbol must overwrite, not add a row');
  assert.equal(entities[0].confidence, 1.0);

  assert.deepEqual(await repo.tagsForCluster(cluster.id), [], 'cluster_entities and cluster_tags are separate stores');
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

test('MemoryReviewQueueRepository: enqueue, list pending, confirm/reject', async () => {
  const repo = new MemoryReviewQueueRepository();
  const candidates = [{ symbol: 'EL', confidence: 0.75, matchedAlias: 'Electricii' }];

  const entry = await repo.enqueue({ itemId: 'item-1', marketCode: RO, candidates, reason: 'low_confidence' });
  assert.equal(entry.status, 'pending');
  assert.equal(entry.reviewedAt, null);

  const second = await repo.enqueue({ itemId: 'item-2', marketCode: RO, candidates, reason: 'too_many_matches' });

  assert.equal((await repo.listPending(10)).length, 2);

  await repo.confirm(entry.id, ['EL']);
  const pendingAfterConfirm = await repo.listPending(10);
  assert.equal(pendingAfterConfirm.length, 1);
  assert.equal(pendingAfterConfirm[0].id, second.id);

  await repo.reject(second.id);
  assert.equal((await repo.listPending(10)).length, 0);
});

test('MemoryUsageTracker: accumulates tokens within a day', async () => {
  const tracker = new MemoryUsageTracker();
  assert.equal(await tracker.todayUsage(), 0);

  await tracker.recordUsage(1500);
  await tracker.recordUsage(300);
  assert.equal(await tracker.todayUsage(), 1800);
});

const classification: ClusterClassificationResult = {
  category: 'energy',
  impact: 7,
  summary: 'summary',
  lang: 'ro',
  sentiment: 'neutral',
  headline: 'headline',
  pushSummary: 'push',
  detail: { whatHappened: 'x', whyItMatters: 'y', whatToWatch: null },
  tags: [{ symbol: 'SNG', link: 'direct', impact: 7, category: 'energy', confidence: 0.9 }],
};

test('MemoryClassificationCacheRepository: a miss returns null, a set makes it a hit', async () => {
  const cache = new MemoryClassificationCacheRepository();
  assert.equal(await cache.get('some-hash'), null);

  await cache.set('some-hash', classification);
  assert.deepEqual(await cache.get('some-hash'), classification);
  assert.equal(await cache.get('other-hash'), null, 'a different key must not hit');
});
