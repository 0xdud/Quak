import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryLogger, StubFetcher } from '../../core/test-support';
import { HtmlSourceAdapter, type BvbReportsSelectors } from './html-source-adapter';

const SELECTORS: BvbReportsSelectors = {
  row: '#gvv tbody tr',
  symbol: 'td:nth-child(1) a',
  company: 'td:nth-child(2)',
  description: 'td:nth-child(3)',
  date: 'td:nth-child(4)',
  docType: 'td:nth-child(5)',
  links: 'td:nth-child(6) a.aLinks',
};

// Trimmed from the real page (bvb.ro/FinancialInstruments/SelectedData/CurrentReports, 2026-09-02):
// one row with a plain <span> description, one with an <input> button description
// and two attachments (RO + EN — RO comes first in the real markup).
const REAL_TABLE_FIXTURE = `
<table id="gvv"><tbody>
<tr class="odd">
  <td>
    <span data-poload="/PartialInfo/SymbolHover.aspx?s=ANIM"><a href="/FinancialInstruments/Details/FinancialInstrumentsDetails.aspx?s=ANIM"><b>
        ANIM</b></a></span>&nbsp;<p style="font-size: 11px">ROANIMACNOR9</p>
  </td><td>STUDIOUL CINEMATOGRAFIC ANIMAFILM SA BUCURESTI</td><td data-search="Convocare AGOA 05.10.2026-06.10.2026 "><span>Convocare AGOA 05.10.2026-06.10.2026 </span></td><td class="text-right">02.09.2026 18:25</td><td align="right">Adunarea Generala a Actionarilor</td><td align="right"> <a class="aLinks" title="ANIM-Convocare_AGOA_05102026.pdf" target="_blank" href="/info/Raportari/ANIM/ANIM-Convocare_AGOA_05102026.pdf">1</a> </td>
</tr><tr class="odd">
  <td>
    <span data-poload="/PartialInfo/SymbolHover.aspx?s=CC"><a href="/FinancialInstruments/Details/FinancialInstrumentsDetails.aspx?s=CC"><b>
        CC</b></a></span>&nbsp;<p style="font-size: 11px">RORQ95KPG879</p>
  </td><td>Connections Consult</td><td data-search="Contracte"><input type="submit" name="ctl00$ctl00$body$rightColumnPlaceHolder$gvv$ctl04$btnmpb7772" value="Contracte" onclick="aspnetForm.target ='_blank';" id="btnmpb7772" class="mLnkbttS"></td><td class="text-right">02.09.2026 18:05</td><td align="right">Altele</td><td align="right"> <a class="aLinks" title="CC_ro.pdf" target="_blank" href="/info/Raportari/CC/CC_ro.pdf">1</a>  <a class="aLinks" title="CC_en.pdf" target="_blank" href="/info/Raportari/CC/CC_en.pdf">2</a> </td>
</tr>
</tbody></table>
`;

test('HtmlSourceAdapter: parses BVB current-reports rows, including data-search-only descriptions', async () => {
  const fetcher = new StubFetcher(() => ({ status: 200, body: REAL_TABLE_FIXTURE, notModified: false }));
  const adapter = new HtmlSourceAdapter('bvb-reports', 'https://bvb.ro/x', SELECTORS, fetcher, new MemoryLogger());

  const items = await adapter.fetch();
  assert.equal(items.length, 2);

  const [animItem, ccItem] = items;
  assert.equal(animItem.title, 'ANIM - Convocare AGOA 05.10.2026-06.10.2026');
  assert.equal(animItem.body, 'STUDIOUL CINEMATOGRAFIC ANIMAFILM SA BUCURESTI (Adunarea Generala a Actionarilor)');
  assert.equal(animItem.url, 'https://bvb.ro/info/Raportari/ANIM/ANIM-Convocare_AGOA_05102026.pdf');
  // "02.09.2026 18:25" is Europe/Bucharest local time; Sept is EEST (+3) -> 15:25 UTC.
  assert.equal(animItem.publishedAt.toISOString(), '2026-09-02T15:25:00.000Z');

  assert.equal(ccItem.title, 'CC - Contracte', 'an <input>-rendered description must read the same as a <span> one, via data-search');
  assert.equal(ccItem.url, 'https://bvb.ro/info/Raportari/CC/CC_ro.pdf', 'the first (Romanian) attachment must win over the second (English) one');
});

test('HtmlSourceAdapter: a row with no symbol is kept, not dropped, when description/date/link are all present', async () => {
  // Real shape, trimmed: a Fidelis state-bond notice — BVB genuinely has no per-instrument
  // row for this, but the description/date/link are all real (bvb.ro, 2026-09-11).
  const noSymbolFixture = `
<table id="gvv"><tbody>
<tr><td><a href="/FinancialInstruments/Details/FinancialInstrumentsDetails.aspx?s="><b></b></a></td><td>&nbsp;</td><td data-search="Notificare BT Capital Partners - rezultate emisiuni titluri de stat program Fidelis"><span>Notificare BT Capital Partners - rezultate emisiuni titluri de stat program Fidelis</span></td><td class="text-right">11.09.2026 18:14</td><td align="right">Altele</td><td align="right"> <a class="aLinks" title="x.pdf" target="_blank" href="/infocont/infocont26/x.pdf">1</a> </td></tr>
</tbody></table>`;
  const fetcher = new StubFetcher(() => ({ status: 200, body: noSymbolFixture, notModified: false }));
  const adapter = new HtmlSourceAdapter('bvb-reports', 'https://bvb.ro/x', SELECTORS, fetcher, new MemoryLogger());

  const [item] = await adapter.fetch();
  assert.equal(item.title, 'Notificare BT Capital Partners - rezultate emisiuni titluri de stat program Fidelis', 'no "SYMBOL - " prefix when there is no symbol to attribute it to');
  assert.equal(item.body, 'Altele');
  assert.equal(item.url, 'https://bvb.ro/infocont/infocont26/x.pdf');
});

test('HtmlSourceAdapter: drops a row missing a required field and logs why', async () => {
  const brokenFixture = `
<table id="gvv"><tbody>
<tr><td><a>NOROW</a></td><td>Some Company</td><td data-search="">no description here</td><td class="text-right">not-a-date</td><td>Altele</td><td></td></tr>
</tbody></table>`;
  const fetcher = new StubFetcher(() => ({ status: 200, body: brokenFixture, notModified: false }));
  const logger = new MemoryLogger();
  const adapter = new HtmlSourceAdapter('bvb-reports', 'https://bvb.ro/x', SELECTORS, fetcher, logger);

  const items = await adapter.fetch();
  assert.equal(items.length, 0);
  assert.ok(logger.getEntries().some((e) => e.level === 'warn'));
});

test('HtmlSourceAdapter: a 304 short-circuits before cheerio ever loads the body', async () => {
  const fetcher = new StubFetcher(() => ({ status: 304, body: '', notModified: true }));
  const adapter = new HtmlSourceAdapter('bvb-reports', 'https://bvb.ro/x', SELECTORS, fetcher, new MemoryLogger());

  assert.deepEqual(await adapter.fetch(), []);
});
