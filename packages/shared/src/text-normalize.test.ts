import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeText } from './text-normalize';

test('normalizeText: folds diacritics on ă, â, î', () => {
  assert.equal(normalizeText('Bălțatu'), 'baltatu');
  assert.equal(normalizeText('Câmpia Română'), 'campia romana');
  assert.equal(normalizeText('România'), 'romania');
});

test('normalizeText: the comma-below vs cedilla trap — "ș"/"ț" (U+0219/U+021B) and "ş"/"ţ" (U+015F/U+0163) must normalize identically', () => {
  const commaBelow = 'Ștefan cel Mare și Sfânt, Președinte';
  const cedilla = 'Ştefan cel Mare şi Sfânt, Preşedinte';
  assert.equal(normalizeText(commaBelow), normalizeText(cedilla));
  assert.equal(normalizeText(commaBelow), 'stefan cel mare si sfant presedinte');
});

test('normalizeText: case-folds', () => {
  assert.equal(normalizeText('BANCA TRANSILVANIA'), normalizeText('banca transilvania'));
  assert.equal(normalizeText('Banca Transilvania'), 'banca transilvania');
});

test('normalizeText: strips punctuation but keeps it as a word boundary, not a fusion point', () => {
  assert.equal(normalizeText('S.N.G.N. Romgaz S.A.'), 's n g n romgaz s a');
  assert.equal(normalizeText('BRD-Groupe Societe Generale'), 'brd groupe societe generale');
});

test('normalizeText: collapses repeated/irregular whitespace and trims', () => {
  assert.equal(normalizeText('  Banca   Transilvania  '), 'banca transilvania');
  assert.equal(normalizeText('Banca\tTransilvania\n'), 'banca transilvania');
});

test('normalizeText: idempotent — normalizing already-normalized text is a no-op', () => {
  const once = normalizeText('Ștefan cel Mare, S.A.');
  assert.equal(normalizeText(once), once);
});

test('normalizeText: empty and whitespace-only input normalize to an empty string', () => {
  assert.equal(normalizeText(''), '');
  assert.equal(normalizeText('   '), '');
});
