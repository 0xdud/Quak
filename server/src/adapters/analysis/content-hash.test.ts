import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item } from '@bvb/shared';
import { hashClusterContent } from './content-hash';

function item(overrides: Partial<Item> = {}): Item {
  return { id: 'item-1', url: 'https://zf.ro/a', title: 'Romgaz semneaza un contract', body: 'text', source: 'zf-companii', publishedAt: new Date(), fetchedAt: new Date(), ...overrides };
}

test('hashClusterContent: identical items (ignoring id/url/dates) hash identically', () => {
  const a = hashClusterContent([item({ id: 'x', url: 'https://a.test/1' })]);
  const b = hashClusterContent([item({ id: 'y', url: 'https://a.test/2' })]);
  assert.equal(a, b, 'the hash is content-based — id and url must not affect it');
});

test('hashClusterContent: a different title changes the hash', () => {
  const a = hashClusterContent([item()]);
  const b = hashClusterContent([item({ title: 'A different story entirely' })]);
  assert.notEqual(a, b);
});

test('hashClusterContent: item order matters — it mirrors the prompt, which is order-sensitive', () => {
  const first = item({ id: '1', source: 'zf-companii', title: 'Press: Romgaz ar putea semna' });
  const second = item({ id: '2', source: 'bvb-reports', title: 'Raport curent: Romgaz a semnat' });
  const a = hashClusterContent([first, second]);
  const b = hashClusterContent([second, first]);
  assert.notEqual(a, b);
});

test('hashClusterContent: is a stable hex sha256 (64 hex chars), not just "some string"', () => {
  const hash = hashClusterContent([item()]);
  assert.match(hash, /^[0-9a-f]{64}$/);
});

test('hashClusterContent: an empty item list is well-defined and deterministic', () => {
  assert.equal(hashClusterContent([]), hashClusterContent([]));
});
