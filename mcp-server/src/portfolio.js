// มุมมองข้อมูลพอร์ตสำหรับ AI คำนวณด้วยสูตรเดียวกับเว็บแอป (shared/ สร้างจาก lib/*.ts)
import { calcStats, calculatePositionTimeline } from './shared/calculations.js';
import { ASSET_TYPE, PLATFORM_TRADE, PORT_TYPE, RISK_CATEGORY, STOCK_COUNTRY, STOCK_STATUS } from './shared/types.js';
import { UserError, todayTH } from './store.js';

const UNSET_RISK = '⚪ ไม่ระบุ';
const round = digits => v => {
  const f = 10 ** digits;
  return Math.round((Number(v) || 0) * f) / f;
};
const money = round(2), pct = round(2), price = round(4), qty = round(6);
const sum = (list, fn) => list.reduce((acc, item) => acc + fn(item), 0);
const share = (part, whole) => (whole > 0 ? (part / whole) * 100 : 0);
const day = v => String(v ?? '').slice(0, 10);
const newestFirst = (a, b) => b.date.localeCompare(a.date) || String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
const oldestFirst = (a, b) => -newestFirst(a, b);
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

export const withStats = stocks => stocks.map(s => calcStats(s, s.buy_rounds ?? [], s.realized_trades ?? [], s.dividend_payments ?? []));

/* ---------- ตัวเลือกและการตรวจอินพุต ---------- */
export function options(stocks) {
  const merge = (base, values) => [...new Set([...base, ...values.map(v => String(v ?? '').trim()).filter(Boolean)])];
  return {
    ports: merge(PORT_TYPE, stocks.map(s => s.port_type)),
    statuses: merge(STOCK_STATUS, stocks.map(s => s.status)),
    asset_types: merge(ASSET_TYPE, stocks.map(s => s.asset_type)),
    countries: merge(STOCK_COUNTRY, stocks.map(s => s.country)),
    platforms: merge(PLATFORM_TRADE, stocks.map(s => s.platform_trade)),
    risk_categories: [...RISK_CATEGORY, UNSET_RISK],
    sectors: merge([], stocks.map(s => s.sector)).sort(),
    today: todayTH()
  };
}

// คืนค่าที่สะกดตรงกับในระบบ (ไม่สนตัวพิมพ์เล็กใหญ่) หรือแจ้งค่าที่ใช้ได้
export function pick(value, allowed, label) {
  if (value === undefined || value === null || value === '') return undefined;
  const hit = allowed.find(v => same(v, value));
  if (!hit) throw new UserError(`ไม่รู้จัก ${label} "${value}" ใช้ได้: ${allowed.join(', ')}`);
  return hit;
}

export function checkDate(value, label) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(new Date(value + 'T00:00:00Z'))) {
    throw new UserError(`${label} "${value}" ไม่ถูกต้อง ใช้รูปแบบ YYYY-MM-DD`);
  }
  return value;
}

const inRange = (date, from, to) => (!from || date >= from) && (!to || date <= to);
const stockUrl = (webAppUrl, id) => new URL(`stocks/${encodeURIComponent(id)}`, webAppUrl).href;

/* ---------- หุ้น ---------- */
export function stockRow(s, webAppUrl) {
  const holding = s.active_shares > 0;
  const priced = holding && Number(s.current_price) > 0;
  return {
    id: s.id,
    symbol: s.symbol,
    name: s.name || null,
    port: s.port_type,
    country: s.country,
    asset_type: s.asset_type,
    sector: s.sector || null,
    status: s.status,
    platform: s.platform_trade || null,
    risk_category: s.risk_category || null,
    active_shares: qty(s.active_shares),
    avg_cost: price(s.avg_cost),
    current_investment: money(s.total_invested),
    current_price: price(s.current_price),
    market_value: priced ? money(s.current_value) : null,
    unrealized_profit: priced ? money(s.unrealized_profit) : null,
    unrealized_profit_pct: priced ? pct(s.unrealized_profit_pct) : null,
    target_price: price(s.target_price),
    expected_profit: money(s.expected_profit),
    expected_profit_pct: pct(s.expected_profit_pct),
    expected_dividend_per_year: money(s.expected_dividend),
    realized_profit: money(s.total_realized_profit),
    received_dividends: money(s.total_received_dividend),
    total_return: money(s.total_actual_return),
    total_return_pct: pct(s.actual_return_pct),
    url: stockUrl(webAppUrl, s.id)
  };
}

const SORTS = {
  investment: (a, b) => b.total_invested - a.total_invested,
  expected_profit: (a, b) => b.expected_profit - a.expected_profit,
  expected_profit_pct: (a, b) => b.expected_profit_pct - a.expected_profit_pct,
  realized_profit: (a, b) => b.total_realized_profit - a.total_realized_profit,
  received_dividends: (a, b) => b.total_received_dividend - a.total_received_dividend,
  total_return: (a, b) => b.total_actual_return - a.total_actual_return,
  symbol: (a, b) => a.symbol.localeCompare(b.symbol),
  newest: (a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))
};
export const STOCK_SORTS = Object.keys(SORTS);

export function listStocks(stats, f, webAppUrl) {
  const q = String(f.query ?? '').trim().toLowerCase();
  const hits = stats.filter(s =>
    (!q || [s.symbol, s.name, s.sector, s.note].join(' ').toLowerCase().includes(q))
    && (!f.port || s.port_type === f.port)
    && (!f.status || s.status === f.status)
    && (!f.asset_type || s.asset_type === f.asset_type)
    && (!f.country || s.country === f.country)
    && (!f.platform || same(s.platform_trade, f.platform))
    && (!f.risk_category || (s.risk_category || UNSET_RISK) === f.risk_category)
    && (!f.sector || same(s.sector, f.sector))
    && (!f.holding_only || s.active_shares > 0)
  ).sort(SORTS[f.sort || 'investment']);
  return { total: hits.length, stocks: hits.slice(0, f.limit ?? 50).map(s => stockRow(s, webAppUrl)) };
}

// หาหุ้นจาก symbol ถ้ามีหลาย Port/ประเทศ ให้ระบุเพิ่ม
export function resolveStock(stocks, { symbol, port, country }) {
  const hits = stocks.filter(s => same(s.symbol, symbol) && (!port || s.port_type === port) && (!country || s.country === country));
  if (!hits.length) throw new UserError(`ไม่พบหุ้น ${symbol}${port ? ` ใน Port ${port}` : ''} ใช้ list_stocks เพื่อค้นหา`);
  if (hits.length > 1) {
    const choices = hits.map(s => `${s.symbol} (Port ${s.port_type}, ${s.country}, stock_id ${s.id})`).join('; ');
    throw new UserError(`มีหุ้น ${symbol} หลายรายการ ระบุ port, country หรือ stock_id: ${choices}`);
  }
  return hits[0];
}

export function stockDetail(s, webAppUrl) {
  const { buyAverageById } = calculatePositionTimeline(s.buy_rounds, s.realized_trades);
  return {
    ...stockRow(s, webAppUrl),
    dividend_per_share: price(s.dividend_per_share),
    note: s.note || null,
    graph_url: s.graph_url || null,
    link_url: s.link_url || null,
    created_at: s.created_at || null,
    updated_at: s.updated_at || null,
    buy_rounds: s.buy_rounds.map(b => ({
      id: b.id, date: day(b.buy_date), created_at: b.created_at, shares: qty(b.shares), price: price(b.price), fee: money(b.buy_fee),
      amount: money(b.shares * b.price + b.buy_fee), avg_cost_after: price(buyAverageById[b.id]),
      note: b.note || null, link_url: b.link_url || null
    })).sort(oldestFirst).map(({ created_at, ...b }) => b),
    sells: s.realized_trades.map(t => ({
      id: t.id, date: day(t.sell_date), created_at: t.created_at, shares: qty(t.shares), price: price(t.sell_price), fee: money(t.sell_fee),
      proceeds: money(t.shares * t.sell_price - t.sell_fee), avg_cost_at_sell: price(t.avg_cost_at_sell),
      profit: money(t.profit), profit_pct: pct(share(t.profit, t.avg_cost_at_sell * t.shares))
    })).sort(oldestFirst).map(({ created_at, ...t }) => t),
    dividends: s.dividend_payments.map(d => dividendRow(s, d)).sort(newestFirst).map(({ created_at, ...d }) => d)
  };
}

/* ---------- สรุปพอร์ต (ตรงกับหน้า Dashboard) ---------- */
function allocation(list, key) {
  const invested = list.filter(s => s.total_invested > 0);
  const total = sum(invested, s => s.total_invested);
  const map = new Map();
  invested.forEach(s => map.set(key(s), (map.get(key(s)) ?? 0) + s.total_invested));
  return [...map].sort((a, b) => b[1] - a[1])
    .map(([name, value]) => ({ name, current_investment: money(value), pct: pct(share(value, total)) }));
}

function tradeStats(trades) {
  let wins = 0, losses = 0, maxGain = 0, maxLoss = 0;
  trades.forEach(t => {
    if (t.profit > 0) wins++;
    else if (t.profit < 0) losses++;
    const cost = t.avg_cost_at_sell > 0 ? t.shares * t.avg_cost_at_sell : (t.sell_price * t.shares) - (t.sell_fee ?? 0) - t.profit;
    const p = share(t.profit, cost);
    if (p > maxGain) maxGain = p;
    if (p < maxLoss) maxLoss = p;
  });
  const closed = wins + losses;
  return { wins, losses, closed, win_rate_pct: pct(share(wins, closed)), max_gain_pct: pct(maxGain), max_loss_pct: pct(maxLoss) };
}

export function summary(stats, cash, port) {
  const list = port ? stats.filter(s => s.port_type === port) : stats;
  const tx = port ? cash.filter(t => t.port_type === port) : cash;
  const trades = stats.flatMap(s => s.realized_trades).filter(t => !port || (t.port_type || 'Private') === port);

  const invested = sum(list, s => s.total_invested);
  const realized = sum(list, s => s.total_realized_profit);
  const received = sum(list, s => s.total_received_dividend);
  const expectedDividend = sum(list, s => s.expected_dividend);
  const deposits = sum(tx.filter(t => t.type === 'deposit'), t => t.amount);
  const withdrawals = sum(tx.filter(t => t.type === 'withdrawal'), t => t.amount);

  const holdings = list.filter(s => s.active_shares > 0);
  const priced = holdings.filter(s => Number(s.current_price) > 0);
  const pricedCost = sum(priced, s => s.total_invested), marketValue = sum(priced, s => s.current_value);

  return {
    port: port || 'All',
    as_of: todayTH(),
    stocks: list.length,
    holdings: holdings.length,
    current_investment: money(invested),
    cash_balance: money(deposits - withdrawals - invested + realized + received),
    deposits: money(deposits),
    withdrawals: money(withdrawals),
    expected_dividend_per_year: money(expectedDividend),
    expected_dividend_yield_pct: pct(share(expectedDividend, invested)),
    received_dividends: money(received),
    expected_profit: money(sum(list, s => s.expected_profit)),
    realized_profit: money(realized),
    trade_stats: tradeStats(trades),
    market: {
      priced_holdings: priced.length,
      unpriced_holdings: holdings.length - priced.length,
      market_value: money(marketValue),
      cost_of_priced_holdings: money(pricedCost),
      unrealized_profit: money(marketValue - pricedCost),
      unrealized_profit_pct: pct(share(marketValue - pricedCost, pricedCost))
    },
    allocation: {
      by_port: allocation(list, s => s.port_type),
      by_sector: allocation(list, s => s.sector || 'Other'),
      by_country: allocation(list, s => s.country),
      by_asset_type: allocation(list, s => s.asset_type),
      by_risk: allocation(list, s => s.risk_category || UNSET_RISK)
    },
    top_holdings: [...holdings].sort(SORTS.investment).slice(0, 10)
      .map(s => ({ symbol: s.symbol, port: s.port_type, current_investment: money(s.total_invested), pct: pct(share(s.total_invested, invested)) }))
  };
}

/* ---------- ประวัติซื้อขาย (ตรงกับหน้า History) ---------- */
export function listTrades(stats, f) {
  const out = [];
  for (const s of stats) {
    if (f.symbol && !same(s.symbol, f.symbol)) continue;
    if (f.platform && !same(s.platform_trade, f.platform)) continue;
    const base = { symbol: s.symbol, stock_id: s.id, platform: s.platform_trade || null };
    if (f.type !== 'sell' && !f.outcome) {
      s.buy_rounds.forEach(b => out.push({
        type: 'buy', date: day(b.buy_date), created_at: b.created_at, ...base, port: s.port_type,
        shares: qty(b.shares), price: price(b.price), fee: money(b.buy_fee), amount: b.shares * b.price + b.buy_fee
      }));
    }
    if (f.type !== 'buy') {
      s.realized_trades.forEach(t => out.push({
        type: 'sell', date: day(t.sell_date), created_at: t.created_at, ...base, port: t.port_type || s.port_type,
        shares: qty(t.shares), price: price(t.sell_price), fee: money(t.sell_fee), amount: t.shares * t.sell_price - t.sell_fee,
        avg_cost_at_sell: price(t.avg_cost_at_sell), profit: t.profit, profit_pct: pct(share(t.profit, t.avg_cost_at_sell * t.shares))
      }));
    }
  }
  const hits = out.filter(t => (!f.port || t.port === f.port) && inRange(t.date, f.from, f.to)
    && (!f.outcome || (f.outcome === 'win' ? t.profit > 0 : t.profit < 0))).sort(newestFirst);
  const buys = hits.filter(t => t.type === 'buy'), sells = hits.filter(t => t.type === 'sell');
  return {
    total: hits.length,
    totals: {
      buys: buys.length, buy_amount: money(sum(buys, t => t.amount)),
      sells: sells.length, sell_amount: money(sum(sells, t => t.amount)),
      realized_profit: money(sum(sells, t => t.profit)),
      wins: sells.filter(t => t.profit > 0).length, losses: sells.filter(t => t.profit < 0).length
    },
    trades: hits.slice(0, f.limit ?? 100).map(({ created_at, ...t }) => ({
      ...t, amount: money(t.amount), ...(t.type === 'sell' ? { profit: money(t.profit) } : {})
    }))
  };
}

/* ---------- เงินปันผล ---------- */
function dividendRow(s, d) {
  return {
    id: d.id, date: day(d.pay_date), created_at: d.created_at, symbol: s.symbol, stock_id: s.id, port: s.port_type,
    dividend_per_share: price(d.dividend_per_share), shares_held: qty(d.shares_held), tax_pct: pct(d.tax_pct),
    gross: money(d.gross_amount), net: money(d.net_amount), tax: money(d.gross_amount - d.net_amount)
  };
}

export function listDividends(stats, f) {
  const hits = stats
    .filter(s => (!f.symbol || same(s.symbol, f.symbol)) && (!f.port || s.port_type === f.port))
    .flatMap(s => s.dividend_payments.map(d => dividendRow(s, d)))
    .filter(d => inRange(d.date, f.from, f.to) && (!f.year || d.date.startsWith(String(f.year))))
    .sort(newestFirst);
  const years = new Map();
  hits.forEach(d => {
    const y = years.get(d.date.slice(0, 4)) ?? { gross: 0, net: 0, payments: 0 };
    y.gross += d.gross; y.net += d.net; y.payments++;
    years.set(d.date.slice(0, 4), y);
  });
  return {
    total: hits.length,
    totals: { gross: money(sum(hits, d => d.gross)), net: money(sum(hits, d => d.net)), tax: money(sum(hits, d => d.tax)) },
    by_year: [...years].sort((a, b) => b[0].localeCompare(a[0]))
      .map(([year, y]) => ({ year, gross: money(y.gross), net: money(y.net), payments: y.payments })),
    dividends: hits.slice(0, f.limit ?? 100).map(({ created_at, ...d }) => d)
  };
}

/* ---------- ฝาก/ถอน และบัญชีเงินฝาก ---------- */
// แสดงเฉพาะ 4 หลักท้ายของเลขบัญชี
export const maskAccount = v => (v ? String(v).replace(/\d(?=(?:\D*\d){4})/g, '•') : null);

export function listCash(transactions, accounts, f) {
  const hits = transactions
    .map(t => ({ id: t.id, date: day(t.transaction_date), created_at: t.created_at, type: t.type, port: t.port_type, amount: t.amount, note: t.note || null }))
    .filter(t => (!f.port || t.port === f.port) && (!f.type || t.type === f.type) && inRange(t.date, f.from, f.to))
    .sort(newestFirst);
  const deposits = sum(hits.filter(t => t.type === 'deposit'), t => t.amount);
  const withdrawals = sum(hits.filter(t => t.type === 'withdrawal'), t => t.amount);
  return {
    bank_accounts: accounts
      .filter(a => !f.port || a.account_type === f.port)
      .map(a => ({ account_type: a.account_type, account_number: maskAccount(a.account_number), balance: money(a.balance), note: a.note || null })),
    total: hits.length,
    totals: { deposits: money(deposits), withdrawals: money(withdrawals), net: money(deposits - withdrawals) },
    transactions: hits.slice(0, f.limit ?? 100).map(({ created_at, ...t }) => ({ ...t, amount: money(t.amount) }))
  };
}

/* ---------- ไฟล์และคลังความรู้ ---------- */
export function searchLibrary(items, { query, limit }, fields) {
  const q = String(query ?? '').trim().toLowerCase();
  const hits = items
    .filter(item => !q || fields.map(k => item[k]).join(' ').toLowerCase().includes(q))
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  return { total: hits.length, hits: hits.slice(0, limit ?? 50) };
}
