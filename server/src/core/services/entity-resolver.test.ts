import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Issuer } from '@bvb/shared';
import { AliasMatchResolver } from './entity-resolver';

function issuer(overrides: Partial<Issuer> = {}): Issuer {
  return {
    symbol: 'TLV',
    name: 'Banca Transilvania S.A.',
    sector: 'banking',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROTLVAACNOR1',
    aliases: ['Banca Transilvania', 'BT', 'banca clujeană'],
    ...overrides,
  };
}

const SNP = issuer({
  symbol: 'SNP',
  name: 'OMV Petrom S.A.',
  aliases: ['Petrom', 'OMV Petrom'],
  isin: 'ROSNPPACNOR9',
});
const EL = issuer({
  symbol: 'EL',
  name: 'Societatea Energetica Electrica S.A.',
  aliases: ['Electrica'],
  isin: 'ROELECACNOR5',
});
const H2O = issuer({
  symbol: 'H2O',
  name: 'S.P.E.E.H. Hidroelectrica S.A.',
  aliases: ['Hidroelectrica'],
  isin: 'RO4Q0Z5RO1B6',
});

const resolver = new AliasMatchResolver();

test('the plan\'s own example: an article about "Petrom" resolves to SNP', () => {
  const matches = resolver.resolve('Petrom a anuntat rezultatele financiare pentru trimestrul trei.', [SNP]);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].symbol, 'SNP');
  assert.equal(matches[0].matchedAlias, 'Petrom');
});

test('the plan\'s own example: an article about a person named Transilvania does not resolve to TLV', () => {
  const matches = resolver.resolve('Ion Transilvania a fost numit director la o companie locala.', [issuer()]);
  assert.deepEqual(matches, []);
});

test('word-boundary matching: "Electrica" does not false-positive inside "Hidroelectrica"', () => {
  const matches = resolver.resolve('Actiunile Hidroelectrica au crescut cu 3%.', [EL, H2O]);
  const symbols = matches.map((m) => m.symbol);
  assert.ok(symbols.includes('H2O'));
  assert.ok(!symbols.includes('EL'), 'EL must not match inside the unbroken word "Hidroelectrica"');
});

test('exact legal-name match scores the highest confidence', () => {
  const [match] = resolver.resolve('Banca Transilvania S.A. a raportat un profit record.', [issuer()]);
  assert.equal(match.confidence, 1.0);
  assert.equal(match.matchedAlias, 'Banca Transilvania S.A.');
});

test('a short alias ("BT") matches at a word boundary, case-insensitively', () => {
  const matches = resolver.resolve('BT si-a majorat capitalul social.', [issuer()]);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].matchedAlias, 'BT');
});

test('a short alias does not match embedded inside an unrelated word', () => {
  const matches = resolver.resolve('Autoritatile s-au abtinut de la orice comentariu.', [issuer()]);
  assert.deepEqual(matches, []);
});

test('Romanian inflection: a definite-article suffix added onto an intact stem still matches, at reduced confidence', () => {
  // "Petrom" + "-ul" (definite article) is pure suffixation onto a
  // consonant-ending stem — the case this resolver actually handles. Feminine
  // "-a"-ending names like "Electrica" -> "Electricii" instead replace the
  // final vowel rather than append to it, which this simple approach
  // deliberately does not attempt (see the class doc comment).
  const [match] = resolver.resolve('Petromul a raportat un profit in crestere.', [SNP]);
  assert.equal(match.symbol, 'SNP');
  assert.equal(match.confidence, 0.75); // alias + inflected suffix
  assert.ok(match.confidence < 0.9, 'an inflected match must score lower than an exact one');
});

test('Romanian inflection: a stem-replacing ending ("-a" -> "-ii") on a feminine name is NOT matched — documented limitation, not silent breakage', () => {
  const matches = resolver.resolve('Rezultatele Electricii au depasit asteptarile analistilor.', [EL]);
  assert.deepEqual(matches, [], 'stem-replacement inflection is out of scope for the simple suffix-appending approach');
});

test('diacritics: comma-below and cedilla forms of the same alias both match', () => {
  const bt = issuer({ aliases: ['Ștefan cel Mare'] });
  const commaBelow = resolver.resolve('Compania Ștefan cel Mare a fost infiintata in 2010.', [bt]);
  const cedilla = resolver.resolve('Compania Ştefan cel Mare a fost infiintata in 2010.', [bt]);
  assert.equal(commaBelow.length, 1);
  assert.equal(cedilla.length, 1);
  assert.equal(commaBelow[0].confidence, cedilla[0].confidence);
});

test('multiple issuers named in one text all resolve', () => {
  const matches = resolver.resolve('Atat Petrom cat si Hidroelectrica au raportat rezultate bune.', [SNP, H2O, EL]);
  const symbols = matches.map((m) => m.symbol).sort();
  assert.deepEqual(symbols, ['H2O', 'SNP']);
});

test('an inactive issuer is never matched, even if its name appears verbatim', () => {
  const delisted = issuer({ symbol: 'OLD', name: 'Delisted Co', aliases: ['Delisted Co'], active: false });
  const matches = resolver.resolve('Delisted Co a fost radiata de la tranzactionare.', [delisted]);
  assert.deepEqual(matches, []);
});

test('when both the name and an alias match, the higher-confidence one wins', () => {
  const issuerWithNameAlsoAsAlias = issuer({ aliases: ['Banca Transilvania S.A.', 'BT'] });
  const [match] = resolver.resolve('Banca Transilvania S.A. si BT sunt acelasi lucru.', [issuerWithNameAlsoAsAlias]);
  assert.equal(match.confidence, 1.0, 'the exact name match (1.0) must win over the exact alias match (0.9)');
});

test('no text and no issuers both return an empty array without throwing', () => {
  assert.deepEqual(resolver.resolve('', [SNP]), []);
  assert.deepEqual(resolver.resolve('Petrom a anuntat ceva.', []), []);
});
