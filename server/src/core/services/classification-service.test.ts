import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClusterAnalysisInput, ClusterClassificationResult, ClusterRecord, Issuer, Item, MarketConfig } from '@bvb/shared';
import { MemoryLogger } from '../test-support';
import type { ClusterAnalyst, ClusterRepository, IssuerRepository } from '../ports';
import { ClassificationService } from './classification-service';

const RO_MARKET: MarketConfig = {
  id: 'RO',
  name: 'Romania',
  locale: 'ro',
  timezone: 'Europe/Bucharest',
  currency: 'RON',
  macroSymbol: 'RO_MACRO',
  sectorImpactCap: 6,
  sources: [],
  issuerSeed: [],
  taxonomy: ['energy', 'other'],
  tradingCalendar: { tradingDays: [1, 2, 3, 4, 5], sessionStart: '10:00', sessionEnd: '17:30' },
};

function cluster(overrides: Partial<ClusterRecord> = {}): ClusterRecord {
  return {
    id: 'cluster-1',
    marketCode: 'RO',
    representativeItemId: 'item-1',
    title: 'Romgaz semneaza un contract',
    category: null,
    impact: null,
    summary: null,
    lang: null,
    sentiment: null,
    headline: null,
    pushSummary: null,
    detail: null,
    status: 'new',
    dropReason: null,
    itemCount: 1,
    firstSeenAt: new Date(),
    lastSeenAt: new Date(),
    classifiedAt: null,
    representativeSourcePriority: 'press',
    ...overrides,
  };
}

const analysis: ClusterClassificationResult = {
  category: 'energy',
  impact: 7,
  summary: 'Romgaz a semnat un contract nou.',
  lang: 'ro',
  sentiment: 'neutral',
  headline: 'Romgaz semneaza contract nou',
  pushSummary: 'Romgaz a semnat un contract nou.',
  detail: { whatHappened: 'Romgaz a anuntat un contract.', whyItMatters: 'Consolideaza portofoliul.', whatToWatch: null },
  tags: [{ symbol: 'SNG', link: 'direct', impact: 7, category: 'energy', confidence: 0.95 }],
};

const irrelevant: ClusterClassificationResult = { ...analysis, tags: [] };

class FakeAnalyst implements ClusterAnalyst {
  calls: ClusterAnalysisInput[] = [];
  constructor(private readonly result: ClusterClassificationResult | ((input: ClusterAnalysisInput) => ClusterClassificationResult)) {}
  async analyze(input: ClusterAnalysisInput): Promise<ClusterClassificationResult> {
    this.calls.push(input);
    return typeof this.result === 'function' ? this.result(input) : this.result;
  }
}

class ThrowingAnalyst implements ClusterAnalyst {
  async analyze(): Promise<ClusterClassificationResult> {
    throw new Error('model unavailable');
  }
}

class FailFirstThenSucceedAnalyst implements ClusterAnalyst {
  private calls = 0;
  async analyze(): Promise<ClusterClassificationResult> {
    this.calls++;
    if (this.calls === 1) throw new Error('model unavailable');
    return analysis;
  }
}

class FakeClusterRepository implements Pick<ClusterRepository, 'findPendingClassification' | 'itemsForCluster' | 'recordClassification' | 'markDropped'> {
  pending: ClusterRecord[] = [];
  items = new Map<string, Item[]>();
  recorded: Array<{ clusterId: string; result: ClusterClassificationResult }> = [];
  dropped: Array<{ clusterId: string; reason: string }> = [];
  lastSettleMinutes: number | undefined;

  async findPendingClassification(_limit: number, settleMinutes: number): Promise<ClusterRecord[]> {
    this.lastSettleMinutes = settleMinutes;
    return this.pending;
  }
  async itemsForCluster(clusterId: string): Promise<Item[]> {
    return this.items.get(clusterId) ?? [];
  }
  async recordClassification(clusterId: string, result: ClusterClassificationResult): Promise<void> {
    this.recorded.push({ clusterId, result });
  }
  async markDropped(clusterId: string, reason: string): Promise<void> {
    this.dropped.push({ clusterId, reason });
  }
}

const issuers: Issuer[] = [{ symbol: 'SNG', name: 'Romgaz', sector: 'energy', stateControlled: true, market: 'RO', isMacro: false, active: true, isin: 'ROSNGNACNOR3', aliases: ['Romgaz'] }];

class FakeIssuerRepository implements Pick<IssuerRepository, 'listByMarket'> {
  async listByMarket(): Promise<Issuer[]> {
    return issuers;
  }
}

function item(overrides: Partial<Item> = {}): Item {
  return { id: 'item-1', url: 'https://zf.ro/a', title: 'Romgaz semneaza un contract', body: 'text', source: 'zf-companii', publishedAt: new Date(), fetchedAt: new Date(), ...overrides };
}

test('ClassificationService: a confidently classified cluster is recorded, not dropped', async () => {
  const repo = new FakeClusterRepository();
  repo.pending = [cluster()];
  repo.items.set('cluster-1', [item()]);
  const analyst = new FakeAnalyst(analysis);

  const service = new ClassificationService(analyst, repo, new FakeIssuerRepository(), RO_MARKET, new MemoryLogger());
  const result = await service.classifyPending();

  assert.deepEqual(result, { classified: 1, dropped: 0, failed: 0 });
  assert.equal(repo.recorded.length, 1);
  assert.equal(repo.recorded[0].clusterId, 'cluster-1');
  assert.equal(repo.dropped.length, 0);
});

test('ClassificationService: an empty-tickers analysis drops the cluster instead of recording it', async () => {
  const repo = new FakeClusterRepository();
  repo.pending = [cluster()];
  repo.items.set('cluster-1', [item()]);
  const analyst = new FakeAnalyst(irrelevant);

  const service = new ClassificationService(analyst, repo, new FakeIssuerRepository(), RO_MARKET, new MemoryLogger());
  const result = await service.classifyPending();

  assert.deepEqual(result, { classified: 0, dropped: 1, failed: 0 });
  assert.equal(repo.recorded.length, 0);
  assert.equal(repo.dropped[0].clusterId, 'cluster-1');
});

test('ClassificationService: passes every item attached to the cluster to the analyst, not just the representative', async () => {
  const repo = new FakeClusterRepository();
  repo.pending = [cluster()];
  const items = [item({ id: 'item-1', source: 'zf-companii' }), item({ id: 'item-2', source: 'bvb-reports', title: 'Raport curent' })];
  repo.items.set('cluster-1', items);
  const analyst = new FakeAnalyst(analysis);

  const service = new ClassificationService(analyst, repo, new FakeIssuerRepository(), RO_MARKET, new MemoryLogger());
  await service.classifyPending();

  assert.equal(analyst.calls.length, 1);
  assert.deepEqual(
    analyst.calls[0].items.map((i) => i.id),
    ['item-1', 'item-2'],
  );
  assert.deepEqual(
    analyst.calls[0].issuers.map((i) => i.symbol),
    ['SNG'],
  );
});

test('ClassificationService: an analyst failure on one cluster is logged and does not stop the rest of the batch', async () => {
  const repo = new FakeClusterRepository();
  repo.pending = [cluster({ id: 'cluster-fails' }), cluster({ id: 'cluster-ok' })];
  repo.items.set('cluster-fails', [item()]);
  repo.items.set('cluster-ok', [item()]);

  const logger = new MemoryLogger();
  const service = new ClassificationService(new FailFirstThenSucceedAnalyst(), repo, new FakeIssuerRepository(), RO_MARKET, logger);
  const result = await service.classifyPending();

  assert.equal(result.failed, 1);
  assert.equal(result.classified, 1);
  assert.equal(repo.recorded[0].clusterId, 'cluster-ok', 'the first cluster failed; only the second was recorded');
  assert.ok(logger.getEntries().some((e) => e.level === 'error' && e.message.includes('classification failed')));
});

test('ClassificationService: a fully-failing analyst never calls recordClassification/markDropped', async () => {
  const repo = new FakeClusterRepository();
  repo.pending = [cluster()];
  repo.items.set('cluster-1', [item()]);

  const service = new ClassificationService(new ThrowingAnalyst(), repo, new FakeIssuerRepository(), RO_MARKET, new MemoryLogger());
  const result = await service.classifyPending();

  assert.deepEqual(result, { classified: 0, dropped: 0, failed: 1 });
  assert.equal(repo.recorded.length, 0);
  assert.equal(repo.dropped.length, 0);
});

test('ClassificationService: an empty pending queue does not fetch issuers or call the analyst at all', async () => {
  const repo = new FakeClusterRepository();
  repo.pending = [];
  const issuerRepo = new FakeIssuerRepository();
  let issuerCalls = 0;
  issuerRepo.listByMarket = async () => {
    issuerCalls++;
    return issuers;
  };
  const analyst = new FakeAnalyst(analysis);

  const service = new ClassificationService(analyst, repo, issuerRepo, RO_MARKET, new MemoryLogger());
  const result = await service.classifyPending();

  assert.deepEqual(result, { classified: 0, dropped: 0, failed: 0 });
  assert.equal(issuerCalls, 0);
  assert.equal(analyst.calls.length, 0);
});

test('ClassificationService: passes the policy\'s settleMinutes through to findPendingClassification', async () => {
  const repo = new FakeClusterRepository();
  repo.pending = [];
  const service = new ClassificationService(new FakeAnalyst(analysis), repo, new FakeIssuerRepository(), RO_MARKET, new MemoryLogger(), {
    batchSize: 5,
    settleMinutes: 42,
  });
  await service.classifyPending();
  assert.equal(repo.lastSettleMinutes, 42);
});
