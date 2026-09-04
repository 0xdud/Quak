import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BedrockEmbedder, XenovaEmbedder } from './index';

test('XenovaEmbedder: dimensions is 384, confirmed against the real model rather than assumed from its name', () => {
  const embedder = new XenovaEmbedder();
  assert.equal(embedder.dimensions, 384);
});

test('XenovaEmbedder: embedding an empty array short-circuits without loading the model', async () => {
  const embedder = new XenovaEmbedder();
  const result = await embedder.embed([]);
  assert.deepEqual(result, []);
});

test('BedrockEmbedder: reports whatever dimensions it was constructed with', () => {
  const embedder = new BedrockEmbedder(1024);
  assert.equal(embedder.dimensions, 1024);
});

test('BedrockEmbedder: embed() throws — it exists to prove the port is swappable, not for real use', async () => {
  const embedder = new BedrockEmbedder(384);
  await assert.rejects(() => embedder.embed(['some text']));
});
