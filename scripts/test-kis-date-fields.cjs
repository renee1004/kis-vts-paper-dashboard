const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLoader } = require('./lib/load-source.cjs');
const RealDate = Date, realFetch = global.fetch;
// 2026-11-26 10:00 KST: domestic date 20261126, New York date 20261125.
const now = RealDate.parse('2026-11-26T01:00:00Z');
global.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } };
global.fetch = async () => { throw Error('NETWORK_FORBIDDEN_IN_TEST'); };
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kis-date-fields-test-'));
process.env.DATA_DIR = testDir;
process.env.KIS_APP_KEY = 'test-key-not-real';
process.env.KIS_APP_SECRET = 'test-secret-not-real';
process.env.KIS_ACCOUNT_NO = '00000000';
process.env.KIS_ACCOUNT_PRODUCT_CODE = '01';
process.env.KIS_BASE_URL = 'https://openapivts.koreainvestment.com:29443';
process.env.TRADING_MODE = 'DEMO';
process.env.ORDER_EXECUTION_MODE = 'VTS_MOCK';
process.env.ALLOW_REAL_DOMESTIC_ORDER = 'false';
process.env.ALLOW_REAL_OVERSEAS_ORDER = 'false';
process.env.KIS_ALLOW_REAL_FALLBACK = 'false';
delete global.__vtsPaperState;
let checks = 0;
const check = async (name, run) => { await run(); checks++; console.log('PASS', name); };
const load = createLoader();
const { parseYmd, parseOrderNo } = load('src/lib/kis-fields.ts');
const { completedBars, analyzeTrend } = load('src/lib/strategy.ts');
const { redactSensitiveText } = load('src/lib/redact.ts');
const { sameKisOrderNo } = load('src/lib/ownership.ts');
const { KisVtsClient } = load('src/lib/kis-vts-client.ts');

const ymd = (date) => date.toISOString().slice(0, 10).replaceAll('-', '');
// `count` consecutive calendar days ending at `end` (YYYYMMDD), newest first like the KIS API.
const datesEndingAt = (end, count) => {
  const base = RealDate.UTC(+end.slice(0, 4), +end.slice(4, 6) - 1, +end.slice(6, 8));
  return Array.from({ length: count }, (_, i) => ymd(new RealDate(base - i * 86400000)));
};

(async () => {
  await check('parseYmd keeps a YYYYMMDD date and trims it', () => {
    assert.equal(parseYmd('20261125'), '20261125');
    assert.equal(parseYmd(' 20261125 '), '20261125');
    assert.equal(parseYmd(20261125), '20261125');
  });
  await check('parseYmd rejects anything that is not exactly 8 digits', () => {
    for (const bad of ['', '2026-11-25', '2026112', '202611251', '[REDACTED]', 'abcdefgh', null, undefined, {}, 1.5])
      assert.equal(parseYmd(bad), '', String(bad));
  });
  await check('parseOrderNo keeps zero-padded digits and rejects text', () => {
    assert.equal(parseOrderNo('0000123456'), '0000123456');
    assert.equal(parseOrderNo(' 38733 '), '38733');
    for (const bad of ['', '[REDACTED]', '12-34', null, undefined]) assert.equal(parseOrderNo(bad), '');
  });
  await check('why the bug happened: redactSensitiveText masks dates and order numbers', () => {
    assert.equal(redactSensitiveText('20261125'), '[REDACTED]');
    assert.equal(redactSensitiveText('0000123456'), '[REDACTED]');
  });
  await check('account-like text in error messages is still masked', () => {
    assert.equal(redactSensitiveText('계좌 12345678-01 오류'), '계좌 [REDACTED] 오류');
    assert.equal(redactSensitiveText('acct 12345678'), 'acct [REDACTED]');
    assert.equal(redactSensitiveText('no 1234567890 here'), 'no [REDACTED] here');
  });
  await check('completedBars keeps 20261125 bars (completed before 20261126)', () => {
    const bars = datesEndingAt('20261125', 80).map((date, i) => ({ date: parseYmd(date), close: 100 - i * .1 }));
    assert.equal(bars[0].date, '20261125');
    const kept = completedBars(bars, '20261126');
    assert.equal(kept.length, 80);
    assert.equal(kept.at(-1).date, '20261125');
    assert.notEqual(analyzeTrend(kept).reason, '완료된 일봉 65개 필요');
  });
  await check('masked dates are the failure mode: completedBars drops every bar', () => {
    const wiped = datesEndingAt('20261125', 80).map((date) => ({ date: redactSensitiveText(date), close: 100 }));
    assert.equal(completedBars(wiped, '20261126').length, 0);
  });

  const client = new KisVtsClient();
  await check('getDailyBars (domestic) parses stck_bsop_date and yields >= 65 completed bars', async () => {
    const rows = datesEndingAt('20261126', 90).map((d, i) => ({ stck_bsop_date: d, stck_clpr: String(100000 - i * 10), stck_lwpr: '99000' }));
    client.get = async () => ({ rt_cd: '0', output2: rows });
    const bars = await client.getDailyBars('005930');
    assert.ok(bars.length >= 65, `bars=${bars.length}`);
    assert.equal(bars.at(-1).date, '20261125'); // today (20261126) is not a completed bar
    assert.equal(bars.at(-1).close, 100000 - 1 * 10);
    assert.notEqual(analyzeTrend(bars).reason, '완료된 일봉 65개 필요');
  });
  await check('getOverseasDailyBars parses xymd and yields >= 65 completed bars', async () => {
    const rows = datesEndingAt('20261125', 90).map((d, i) => ({ xymd: d, clos: String(300 - i * .1) }));
    client.get = async () => ({ rt_cd: '0', output2: rows });
    const bars = await client.getOverseasDailyBars('AAPL');
    assert.ok(bars.length >= 65, `bars=${bars.length}`);
    assert.equal(bars.at(-1).date, '20261124'); // NY date is 20261125, still in session
  });
  await check('getInvestorFlows keeps dated rows and reports asOf', async () => {
    const rows = datesEndingAt('20261126', 8).map((d) => ({ stck_bsop_date: d, frgn_ntby_tr_pbmn: '100', orgn_ntby_tr_pbmn: '-50' }));
    client.get = async () => ({ rt_cd: '0', output: rows });
    const flows = await client.getInvestorFlows('005930');
    assert.equal(flows.days, 5);
    assert.equal(flows.asOf, '20261125');
    assert.equal(flows.foreignNetKrw, 5 * 100 * 1e6);
    assert.equal(flows.institutionNetKrw, -5 * 50 * 1e6);
  });
  await check('getTodayExecutions keeps ord_dt and the 10-digit order number so fills reconcile', async () => {
    client.get = async () => ({ rt_cd: '0', output1: [{ ord_dt: '20261125', odno: '0000123456', ord_gno_brno: '91252', pdno: '005930', tot_ccld_qty: '3', avg_prvs: '175400' }] });
    const [fill] = await client.getTodayExecutions('20261125');
    assert.equal(fill.orderDate, '20261125');
    assert.equal(fill.orderNo, '0000123456');
    assert.equal(fill.stockCode, '005930');
    assert.ok(sameKisOrderNo(fill.orderNo, '123456'));
  });
  await check('getOverseasTodayExecutions keeps ord_dt and order number', async () => {
    client.get = async () => ({ rt_cd: '0', output: [{ ord_dt: '20261125', odno: '0000038733', ord_gno_brno: '01234', pdno: 'AAPL', ft_ccld_qty: '1', ft_ccld_unpr3: '355.58' }] });
    const [fill] = await client.getOverseasTodayExecutions('20261125');
    assert.equal(fill.orderDate, '20261125');
    assert.equal(fill.orderNo, '0000038733');
    assert.equal(fill.stockCode, 'AAPL');
  });
  await check('execution date falls back to the requested date when ord_dt is missing', async () => {
    client.get = async () => ({ rt_cd: '0', output1: [{ odno: '0000123456', pdno: '005930', tot_ccld_qty: '1', avg_prvs: '1' }] });
    const [fill] = await client.getTodayExecutions('20261125');
    assert.equal(fill.orderDate, '20261125');
  });
  await check('source: structured date/order-number fields no longer use safeText', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src/lib/kis-vts-client.ts'), 'utf8');
    for (const field of ['stck_bsop_date', 'xymd', 'ord_dt', 'ODNO', 'odno'])
      assert.equal(new RegExp(`safeText\\([^)]*\\b${field}\\b`).test(source), false, field);
    assert.ok(source.includes('parseYmd(row.stck_bsop_date)'));
    assert.ok(source.includes('parseYmd(row.xymd)'));
  });
  console.log(`${checks} date-field checks passed`);
})().catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => { global.Date = RealDate; global.fetch = realFetch; fs.rmSync(testDir, { recursive: true, force: true }); });
