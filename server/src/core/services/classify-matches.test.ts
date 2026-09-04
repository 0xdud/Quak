import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EntityMatch } from '@bvb/shared';
import { classifyMatches, DEFAULT_AMBIGUITY_POLICY } from './classify-matches';

function match(overrides: Partial<EntityMatch> = {}): EntityMatch {
  return { symbol: 'SNP', confidence: 0.9, matchedAlias: 'Petrom', ...overrides };
}

test('classifyMatches: no matches -> nothing accepted, nothing to review', () => {
  assert.deepEqual(classifyMatches([]), { accepted: [], review: [] });
});

test('classifyMatches: a single high-confidence match is auto-accepted', () => {
  const result = classifyMatches([match({ confidence: 1.0 })]);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.review.length, 0);
});

test('classifyMatches: a match below minConfidence is quarantined, not accepted', () => {
  const low = match({ symbol: 'EL', confidence: 0.75, matchedAlias: 'Electricii' });
  const result = classifyMatches([low]);
  assert.deepEqual(result.accepted, []);
  assert.equal(result.review.length, 1);
  assert.equal(result.review[0].reason, 'low_confidence');
  assert.deepEqual(result.review[0].matches, [low]);
});

test('classifyMatches: mixed confidence splits into accepted and review within the same call', () => {
  const high = match({ symbol: 'SNP', confidence: 0.9 });
  const low = match({ symbol: 'EL', confidence: 0.75 });
  const result = classifyMatches([high, low]);
  assert.deepEqual(result.accepted, [high]);
  assert.equal(result.review.length, 1);
  assert.deepEqual(result.review[0].matches, [low]);
});

test('classifyMatches: more distinct matches than maxAutoAcceptMatches quarantines the whole set, even if every individual match is high-confidence', () => {
  const matches = [
    match({ symbol: 'SNP', confidence: 1.0 }),
    match({ symbol: 'SNN', confidence: 1.0 }),
    match({ symbol: 'ATB', confidence: 1.0 }),
    match({ symbol: 'H2O', confidence: 1.0 }),
  ];
  const result = classifyMatches(matches);
  assert.deepEqual(result.accepted, []);
  assert.equal(result.review.length, 1);
  assert.equal(result.review[0].reason, 'too_many_matches');
  assert.deepEqual(result.review[0].matches, matches);
});

test('classifyMatches: exactly maxAutoAcceptMatches distinct issuers is still fine to auto-accept', () => {
  const matches = [
    match({ symbol: 'SNP', confidence: 1.0 }),
    match({ symbol: 'SNN', confidence: 1.0 }),
    match({ symbol: 'ATB', confidence: 1.0 }),
  ];
  const result = classifyMatches(matches);
  assert.equal(result.accepted.length, 3);
  assert.equal(result.review.length, 0);
});

test('classifyMatches: a custom policy is respected over the default', () => {
  const strict = { minConfidence: 0.95, maxAutoAcceptMatches: 1 };
  const result = classifyMatches([match({ confidence: 0.9 })], strict);
  assert.deepEqual(result.accepted, []);
  assert.equal(result.review[0].reason, 'low_confidence');
});

test('DEFAULT_AMBIGUITY_POLICY quarantines the loosest confidence tier (aliasInflected, 0.75) but trusts nameInflected (0.85)', () => {
  assert.ok(0.75 < DEFAULT_AMBIGUITY_POLICY.minConfidence);
  assert.ok(0.85 >= DEFAULT_AMBIGUITY_POLICY.minConfidence);
});
