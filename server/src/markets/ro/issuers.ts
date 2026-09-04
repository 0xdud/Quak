import type { Issuer } from '@bvb/shared';

/**
 * The BET-20 core, not the full ~380-issuer universe already flowing through
 * `bvb-reports` (T1.4) — that scraper already covers every listed company;
 * this list is what the app's watchlist and the classifier's "known issuer"
 * prompt actually need curated.
 *
 * Symbol, legal name, and ISIN were fetched live from each issuer's own BVB
 * page (`FinancialInstrumentsDetails.aspx?s=<symbol>`) and checked against
 * the page's own title and ISIN string on 2026-09-03 — not reconstructed
 * from memory, since a wrong ISIN is a real data-quality problem, not a
 * cosmetic one. `stateControlled` and `aliases` are lower-stakes and less
 * mechanically verifiable; treat them as a reviewable first pass, not a
 * source of truth to build compliance logic on unchecked.
 *
 * `RO_MACRO` isn't listed here: `db/seed.ts` derives every market's macro
 * pseudo-ticker from `MarketConfig.macroSymbol` directly, so it isn't
 * duplicated in this array too.
 */
export const roIssuers: Issuer[] = [
  {
    symbol: 'TLV',
    name: 'Banca Transilvania S.A.',
    sector: 'banking',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROTLVAACNOR1',
    aliases: ['Banca Transilvania', 'BT', 'banca clujeană'],
  },
  {
    symbol: 'SNP',
    name: 'OMV Petrom S.A.',
    sector: 'energy',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROSNPPACNOR9',
    aliases: ['Petrom', 'OMV Petrom'],
  },
  {
    symbol: 'SNG',
    name: 'S.N.G.N. Romgaz S.A.',
    sector: 'energy',
    stateControlled: true,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROSNGNACNOR3',
    aliases: ['Romgaz', 'SNGN Romgaz'],
  },
  {
    symbol: 'H2O',
    name: 'S.P.E.E.H. Hidroelectrica S.A.',
    sector: 'energy',
    stateControlled: true,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'RO4Q0Z5RO1B6',
    /**
     * No bare "Hidroelectrica" — confirmed live (2026-09-03): diacritic
     * folding makes it identical to "hidroelectrică" (the ordinary Romanian
     * adjective, as in "centrală hidroelectrică" — an everyday phrase in
     * energy journalism, not a company reference). "SPEEH Hidroelectrica"
     * is specific enough to keep; nobody writes that string generically.
     */
    aliases: ['SPEEH Hidroelectrica'],
  },
  {
    symbol: 'TGN',
    name: 'S.N.T.G.N. Transgaz S.A.',
    sector: 'energy',
    stateControlled: true,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROTGNTACNOR8',
    aliases: ['Transgaz', 'SNTGN Transgaz'],
  },
  {
    symbol: 'BRD',
    name: 'BRD - Groupe Societe Generale S.A.',
    sector: 'banking',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROBRDBACNOR2',
    aliases: ['BRD', 'BRD-SocGen', 'BRD Societe Generale'],
  },
  {
    symbol: 'DIGI',
    name: 'Digi Communications N.V.',
    sector: 'telecom',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'NL0012294474',
    aliases: ['Digi', 'RCS RDS', 'Digi Communications'],
  },
  {
    symbol: 'EL',
    name: 'Societatea Energetica Electrica S.A.',
    sector: 'energy',
    stateControlled: true,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROELECACNOR5',
    /**
     * No bare "Electrica" alias — confirmed live (2026-09-03): diacritic
     * folding makes it identical to "electrică" (the ordinary Romanian
     * adjective, as in "energie electrică") — matched roughly a third of
     * real energy-sector headlines in a live smoke test, none of which were
     * actually about this company. The full legal name (`name`, checked
     * separately at higher confidence) is specific enough to trust instead.
     */
    aliases: [],
  },
  {
    symbol: 'M',
    name: 'MedLife S.A.',
    sector: 'healthcare',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROMEDLACNOR6',
    aliases: ['MedLife'],
  },
  {
    symbol: 'SNN',
    name: 'S.N. Nuclearelectrica S.A.',
    sector: 'energy',
    stateControlled: true,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROSNNEACNOR8',
    aliases: ['Nuclearelectrica', 'SN Nuclearelectrica'],
  },
  {
    symbol: 'TEL',
    name: 'C.N.T.E.E. Transelectrica S.A.',
    sector: 'energy',
    stateControlled: true,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROTSELACNOR9',
    aliases: ['Transelectrica', 'CNTEE Transelectrica'],
  },
  {
    symbol: 'FP',
    name: 'Fondul Proprietatea',
    sector: 'financial_services',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROFPTAACNOR5',
    aliases: ['Fondul Proprietatea'],
  },
  {
    symbol: 'ONE',
    name: 'One United Properties',
    sector: 'real_estate',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROJ8YZPDHWW8',
    aliases: ['One United Properties', 'One United'],
  },
  {
    symbol: 'WINE',
    name: 'Purcari Wineries Public Company Limited',
    sector: 'consumer',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'CY0107600716',
    aliases: ['Purcari', 'Purcari Wineries', 'Crama Purcari'],
  },
  {
    symbol: 'TTS',
    name: 'TTS (Transport Trade Services) S.A.',
    sector: 'transport',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROYCRRK66RD8',
    aliases: ['TTS', 'Transport Trade Services'],
  },
  {
    symbol: 'ATB',
    name: 'Antibiotice S.A.',
    sector: 'pharma',
    stateControlled: true,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROATBIACNOR9',
    aliases: ['Antibiotice', 'Antibiotice Iași'],
  },
  {
    symbol: 'AQ',
    name: 'Aquila Part Prod Com S.A.',
    sector: 'distribution',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'RO7066ZEA1R9',
    aliases: ['Aquila', 'Aquila Part Prod Com'],
  },
  {
    symbol: 'SFG',
    name: 'Sphera Franchise Group S.A.',
    sector: 'consumer',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROSFGPACNOR4',
    aliases: ['Sphera', 'Sphera Franchise Group', 'KFC Romania'],
  },
  {
    symbol: 'COTE',
    name: 'Conpet S.A.',
    sector: 'energy',
    stateControlled: true,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROCOTEACNOR7',
    aliases: ['Conpet', 'Conpet Ploiești'],
  },
  {
    symbol: 'PE',
    name: 'Premier Energy PLC',
    sector: 'energy',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'CY0200900914',
    aliases: ['Premier Energy'],
  },
  {
    symbol: 'BVB',
    name: 'Bursa de Valori Bucuresti S.A.',
    sector: 'financial_services',
    stateControlled: false,
    market: 'RO',
    isMacro: false,
    active: true,
    isin: 'ROBVBAACNOR0',
    /**
     * Deliberately no aliases. Confirmed live against real feed items
     * (2026-09-03): "Bursa" and "Bursa de Valori București" are also just the
     * generic Romanian phrases for "the stock exchange"/"the market", so
     * either one as an alias matched roughly half of every unrelated
     * market-wrap headline in a live smoke test — a structural ambiguity
     * unique to the exchange operator being self-listed, not a phrasing
     * that can be fixed by picking a narrower alias. Only the formal legal
     * name ("Bursa de Valori Bucuresti S.A.") is specific enough to trust,
     * and that's already checked via `name` at higher confidence anyway.
     */
    aliases: [],
  },
];
