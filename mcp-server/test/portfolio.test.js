// ทดสอบตัวเลขที่ AI ได้รับ ให้ตรงกับสูตรของเว็บแอป (ไม่ต้องใช้ emulator)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkDate, listCash, listDividends, listStocks, listTrades, maskAccount, options, pick,
  resolveStock, stockDetail, summary, withStats
} from '../src/portfolio.js';
import { UserError } from '../src/store.js';
import { BANK, CASH, bundles } from './fixture.js';

const WEB = 'https://example.test/app/';
const stats = () => withStats(bundles());

test('summary for all ports matches the dashboard formulas', () => {
  const s = summary(stats(), CASH);
  assert.equal(s.port, 'All');
  assert.equal(s.stocks, 4);
  assert.equal(s.holdings, 1);
  assert.equal(s.current_investment, 4665);
  assert.equal(s.realized_profit, 140, 'PTT +240 recalculated (stored 999 ignored), AAPL -100');
  assert.equal(s.received_dividends, 135);
  assert.equal(s.expected_dividend_per_year, 300);
  assert.equal(s.expected_dividend_yield_pct, 6.43);
  assert.equal(s.expected_profit, 1635);
  assert.equal(s.cash_balance, 9610, '15000 - 1000 - 4665 + 140 + 135');
  assert.deepEqual(s.trade_stats, { wins: 1, losses: 1, closed: 2, win_rate_pct: 50, max_gain_pct: 15.43, max_loss_pct: -10 });
  assert.deepEqual(s.market, {
    priced_holdings: 1, unpriced_holdings: 0, market_value: 5250, cost_of_priced_holdings: 4665, unrealized_profit: 585, unrealized_profit_pct: 12.54
  });
  assert.deepEqual(s.allocation.by_port, [{ name: 'Private', current_investment: 4665, pct: 100 }]);
  assert.deepEqual(s.top_holdings, [{ symbol: 'PTT', port: 'Private', current_investment: 4665, pct: 100 }]);
});

test('summary per port scopes stocks, trades and cash', () => {
  const priv = summary(stats(), CASH, 'Private');
  assert.equal(priv.stocks, 2);
  assert.equal(priv.cash_balance, 4710, '9000 - 4665 + 240 + 135');
  assert.deepEqual([priv.trade_stats.wins, priv.trade_stats.losses], [1, 0]);
  const biz = summary(stats(), CASH, 'Business');
  assert.equal(biz.cash_balance, 4900, '5000 - 0 - 100 + 0');
  assert.equal(biz.realized_profit, -100);
  assert.equal(biz.holdings, 0);
});

test('stock detail recalculates sells and shows average cost after each buy', () => {
  const ptt = stats().find(s => s.id === 's1');
  const d = stockDetail(ptt, WEB);
  assert.equal(d.url, 'https://example.test/app/stocks/s1');
  assert.equal(d.active_shares, 150);
  assert.equal(d.avg_cost, 31.1);
  assert.equal(d.unrealized_profit, 585);
  assert.deepEqual(d.buy_rounds.map(b => [b.id, b.amount, b.avg_cost_after]), [['b1', 3010, 30.1], ['b2', 3210, 31.1]]);
  assert.deepEqual(d.sells.map(t => [t.id, t.avg_cost_at_sell, t.profit, t.profit_pct, t.proceeds]), [['t1', 31.1, 240, 15.43, 1795]]);
  assert.deepEqual(d.dividends.map(x => [x.id, x.gross, x.tax, x.net]), [['d1', 150, 15, 135]]);
  const aapl = stockDetail(stats().find(s => s.id === 's2'), WEB);
  assert.equal(aapl.status, 'Sold Off', 'status follows remaining shares like the web app');
  assert.equal(aapl.market_value, null, 'no market value without a held position and price');
});

test('list_stocks filters and sorts', () => {
  assert.deepEqual(listStocks(stats(), {}, WEB).stocks.map(s => s.id), ['s1', 's2', 's3', 's4']);
  assert.deepEqual(listStocks(stats(), { holding_only: true }, WEB).stocks.map(s => s.symbol), ['PTT']);
  assert.deepEqual(listStocks(stats(), { query: 'bank' }, WEB).stocks.map(s => s.symbol), ['KBANK']);
  // เหมือนหน้า Portfolio: หุ้นที่ไม่มีหุ้นคงเหลือ (รวม Plan-buy/Choice ที่ยังไม่เคยซื้อ) แสดงเป็น Sold Off
  assert.deepEqual(listStocks(stats(), { status: 'Sold Off' }, WEB).stocks.map(s => s.id), ['s2', 's3', 's4']);
  assert.deepEqual(listStocks(stats(), { port: 'Business', sort: 'symbol' }, WEB).stocks.map(s => s.symbol), ['AAPL', 'PTT']);
  const limited = listStocks(stats(), { limit: 1 }, WEB);
  assert.equal(limited.total, 4);
  assert.equal(limited.stocks.length, 1);
});

test('list_trades unifies buys and sells newest first with totals over all matches', () => {
  const all = listTrades(stats(), { type: 'all', limit: 2 });
  assert.equal(all.total, 5);
  assert.deepEqual(all.trades.map(t => [t.type, t.symbol, t.date]), [['sell', 'AAPL', '2026-06-01'], ['buy', 'AAPL', '2026-05-01']]);
  assert.deepEqual(all.totals, { buys: 3, buy_amount: 7220, sells: 2, sell_amount: 2695, realized_profit: 140, wins: 1, losses: 1 });
  assert.deepEqual(listTrades(stats(), { type: 'all', outcome: 'loss' }).trades.map(t => t.symbol), ['AAPL']);
  assert.deepEqual(listTrades(stats(), { type: 'all', from: '2026-02-01', to: '2026-03-31' }).trades.map(t => t.date), ['2026-03-01', '2026-02-10']);
  assert.equal(listTrades(stats(), { type: 'sell', port: 'Private' }).trades[0].profit, 240);
});

test('list_dividends totals and groups by year', () => {
  const d = listDividends(stats(), {});
  assert.deepEqual(d.totals, { gross: 150, net: 135, tax: 15 });
  assert.deepEqual(d.by_year, [{ year: '2026', gross: 150, net: 135, payments: 1 }]);
  assert.equal(listDividends(stats(), { year: 2025 }).total, 0);
});

test('list_cash masks account numbers and totals deposits and withdrawals', () => {
  assert.equal(maskAccount('123-4-56789-0'), '•••-•-••789-0');
  assert.equal(maskAccount(null), null);
  const c = listCash(CASH, BANK, {});
  assert.deepEqual(c.totals, { deposits: 15000, withdrawals: 1000, net: 14000 });
  assert.deepEqual(c.transactions.map(t => t.id), ['c2', 'c3', 'c1']);
  const priv = listCash(CASH, BANK, { port: 'Private' });
  assert.deepEqual(priv.bank_accounts, [{ account_type: 'Private', account_number: '•••-•-••789-0', balance: 1234.5, note: 'KBank' }]);
  assert.equal(priv.total, 2);
});

test('inputs: exact values, dates and ambiguous symbols give readable errors', () => {
  const opt = options(bundles());
  assert.deepEqual(opt.ports, ['Private', 'Business']);
  assert.ok(opt.countries.includes('USA'));
  assert.equal(pick('private', opt.ports, 'Port'), 'Private');
  assert.throws(() => pick('Crypto', opt.ports, 'Port'), e => e instanceof UserError && /Private, Business/.test(e.message));
  assert.throws(() => checkDate('25/10/2026', 'from'), UserError);
  assert.equal(checkDate(undefined, 'from'), undefined);
  assert.throws(() => resolveStock(bundles(), { symbol: 'ptt' }), e => e instanceof UserError && /s1/.test(e.message) && /s4/.test(e.message));
  assert.equal(resolveStock(bundles(), { symbol: 'ptt', port: 'Private' }).id, 's1');
  assert.throws(() => resolveStock(bundles(), { symbol: 'XYZ' }), UserError);
});
