import assert from 'node:assert/strict';
import { test } from 'node:test';
import type Anthropic from '@anthropic-ai/sdk';
import type { ClusterAnalysisInput, Issuer, Item, MarketConfig } from '@bvb/shared';
import { AnthropicAnalyst, type AnthropicMessagesClient } from './anthropic-analyst';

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
  taxonomy: ['energy', 'regulatory', 'other'],
  tradingCalendar: { tradingDays: [1, 2, 3, 4, 5], sessionStart: '10:00', sessionEnd: '17:30' },
};

const ISSUERS: Issuer[] = [
  { symbol: 'SNG', name: 'Romgaz', sector: 'energy', stateControlled: true, market: 'RO', isMacro: false, active: true, isin: 'ROSNGNACNOR3', aliases: ['Romgaz'] },
  { symbol: 'TGN', name: 'Transgaz', sector: 'energy', stateControlled: true, market: 'RO', isMacro: false, active: true, isin: 'ROTGNACNOR1', aliases: ['Transgaz'] },
];

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: 'item-1',
    url: 'https://zf.ro/a',
    title: 'Romgaz semneaza un contract',
    body: 'text',
    source: 'zf-companii',
    publishedAt: new Date(),
    fetchedAt: new Date(),
    ...overrides,
  };
}

function input(overrides: Partial<ClusterAnalysisInput> = {}): ClusterAnalysisInput {
  return { items: [item()], issuers: ISSUERS, ...overrides };
}

/** Fills every field `Anthropic.Message` requires with a placeholder — only `content` matters to `AnthropicAnalyst`. */
function fakeMessage(text: string): Anthropic.Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-4-5-20251001',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    stop_details: null,
    container: null,
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null, server_tool_use: null, service_tier: null, cache_creation: null },
  } as unknown as Anthropic.Message;
}

function stubClient(responses: string[]): AnthropicMessagesClient & { calls: Anthropic.MessageCreateParamsNonStreaming[] } {
  const calls: Anthropic.MessageCreateParamsNonStreaming[] = [];
  let i = 0;
  return {
    calls,
    messages: {
      async create(params) {
        calls.push(params);
        const text = responses[Math.min(i, responses.length - 1)];
        i++;
        return fakeMessage(text);
      },
    },
  };
}

const VALID_RESPONSE = JSON.stringify({
  category: 'energy',
  sentiment: 'neutral',
  impact: 7,
  headline: 'Romgaz semneaza contract nou',
  pushSummary: 'Romgaz a semnat un contract nou.',
  cardSummary: 'Romgaz a semnat un contract nou de furnizare.',
  detail: { whatHappened: 'Romgaz a anuntat un contract.', whyItMatters: 'Consolideaza portofoliul.', whatToWatch: null },
  tickers: [{ symbol: 'SNG', link: 'direct', confidence: 0.95 }],
});

test('AnthropicAnalyst: parses a valid response into a ClusterClassificationResult', async () => {
  const client = stubClient([VALID_RESPONSE]);
  const analyst = new AnthropicAnalyst(client);

  const result = await analyst.analyze(input(), RO_MARKET);

  assert.equal(result.category, 'energy');
  assert.equal(result.sentiment, 'neutral');
  assert.equal(result.headline, 'Romgaz semneaza contract nou');
  assert.equal(result.summary, 'Romgaz a semnat un contract nou de furnizare.');
  assert.equal(result.lang, 'ro');
  assert.deepEqual(result.tags, [{ symbol: 'SNG', link: 'direct', impact: 7, category: 'energy', confidence: 0.95 }]);
  assert.equal(client.calls.length, 1);
});

test('AnthropicAnalyst: caps sector-linked impact at market.sectorImpactCap, direct links are unaffected', async () => {
  const response = JSON.stringify({
    ...JSON.parse(VALID_RESPONSE),
    impact: 9,
    tickers: [
      { symbol: 'SNG', link: 'direct', confidence: 0.9 },
      { symbol: 'TGN', link: 'sector', confidence: 0.5 },
    ],
  });
  const analyst = new AnthropicAnalyst(stubClient([response]));

  const result = await analyst.analyze(input(), RO_MARKET);

  const direct = result.tags.find((t) => t.symbol === 'SNG')!;
  const sector = result.tags.find((t) => t.symbol === 'TGN')!;
  assert.equal(direct.impact, 9, 'a direct link keeps the full cluster-level impact');
  assert.equal(sector.impact, 6, 'a sector link is capped at sectorImpactCap regardless of what the model said');
});

test('AnthropicAnalyst: validates category against market.taxonomy, not a hardcoded list — a category no static union ever had is accepted', async () => {
  const marketWithGranularTaxonomy: MarketConfig = { ...RO_MARKET, taxonomy: ['AGA', 'dividend', 'capital_increase'] };
  const response = JSON.stringify({ ...JSON.parse(VALID_RESPONSE), category: 'AGA' });
  const analyst = new AnthropicAnalyst(stubClient([response]));

  const result = await analyst.analyze(input(), marketWithGranularTaxonomy);
  assert.equal(result.category, 'AGA');
  assert.equal(result.tags[0].category, 'AGA');
});

test('AnthropicAnalyst: rejects a category outside this market\'s taxonomy even if it looks plausible', async () => {
  // 'energy' is valid for RO_MARKET (the default fixture) but not for this market's taxonomy.
  const marketWithGranularTaxonomy: MarketConfig = { ...RO_MARKET, taxonomy: ['AGA', 'dividend'] };
  const analyst = new AnthropicAnalyst(stubClient([VALID_RESPONSE, VALID_RESPONSE]));

  await assert.rejects(() => analyst.analyze(input(), marketWithGranularTaxonomy), /failed validation/);
});

test('AnthropicAnalyst: an empty tickers array round-trips as an empty tags array (the drop signal)', async () => {
  const response = JSON.stringify({ ...JSON.parse(VALID_RESPONSE), tickers: [] });
  const analyst = new AnthropicAnalyst(stubClient([response]));

  const result = await analyst.analyze(input(), RO_MARKET);
  assert.deepEqual(result.tags, []);
});

test('AnthropicAnalyst: strips a markdown code fence the model wrapped the JSON in anyway', async () => {
  const fenced = '```json\n' + VALID_RESPONSE + '\n```';
  const analyst = new AnthropicAnalyst(stubClient([fenced]));

  const result = await analyst.analyze(input(), RO_MARKET);
  assert.equal(result.category, 'energy');
});

test('AnthropicAnalyst: retries once on invalid JSON, succeeds on the second attempt', async () => {
  const client = stubClient(['not json at all', VALID_RESPONSE]);
  const analyst = new AnthropicAnalyst(client);

  const result = await analyst.analyze(input(), RO_MARKET);
  assert.equal(result.category, 'energy');
  assert.equal(client.calls.length, 2);
});

test('AnthropicAnalyst: a ticker symbol not in the known issuer list fails validation (FK-violation guard) and is retried', async () => {
  const badResponse = JSON.stringify({ ...JSON.parse(VALID_RESPONSE), tickers: [{ symbol: 'MADE_UP', link: 'direct', confidence: 0.9 }] });
  const client = stubClient([badResponse, VALID_RESPONSE]);
  const analyst = new AnthropicAnalyst(client);

  const result = await analyst.analyze(input(), RO_MARKET);
  assert.deepEqual(
    result.tags.map((t) => t.symbol),
    ['SNG'],
  );
  assert.equal(client.calls.length, 2);
});

test('AnthropicAnalyst: gives up after two failed attempts and throws, never returning malformed data', async () => {
  const analyst = new AnthropicAnalyst(stubClient(['not json', 'still not json']));
  await assert.rejects(() => analyst.analyze(input(), RO_MARKET), /failed validation after 2 attempts/);
});

test('AnthropicAnalyst: puts the issuer list in its own cached system block, taxonomy/instructions in the first', async () => {
  const client = stubClient([VALID_RESPONSE]);
  const analyst = new AnthropicAnalyst(client);
  await analyst.analyze(input(), RO_MARKET);

  const system = client.calls[0].system as Anthropic.TextBlockParam[];
  assert.equal(system.length, 2);
  assert.ok(system[0].text.includes('energy, regulatory, other'), 'instructions must include the market taxonomy');
  assert.equal(system[1].cache_control?.type, 'ephemeral');
  assert.ok(system[1].text.includes('SNG: Romgaz'), 'the cacheable block must carry the issuer list');
});
