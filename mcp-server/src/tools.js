// เครื่องมือที่ AI ใช้ได้: อ่านอย่างเดียว ไม่มีเครื่องมือสร้าง แก้ หรือลบข้อมูล
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { UserError } from './store.js';
import {
  STOCK_SORTS, checkDate, listCash, listDividends, listStocks, listTrades, options, pick,
  resolveStock, searchLibrary, stockDetail, summary, withStats
} from './portfolio.js';

const INSTRUCTIONS = `My Port is the user's personal stock portfolio tracker. The web app shows all amounts in baht (฿).
Each stock belongs to one port (port_type, e.g. "Private" or "Business"). Each Google account sees only its own portfolio.
Terms, matching the labels on the web app dashboard:
- current_investment = เงินลงทุนปัจจุบัน: cost of the shares still held (average-cost method, fees included).
- cash_balance = เงินคงเหลือในพอร์ต: deposits − withdrawals − current_investment + realized_profit + received_dividends.
- expected_dividend_per_year = เงินปันผลคาดการณ์/ปี. received_dividends = ปันผลที่ได้รับจริง (net of tax).
- expected_profit = กำไรสุทธิคาดการณ์: (target_price − avg_cost) × shares held + expected dividend per year.
- realized_profit = กำไรที่ทำได้จริง: profit of sells, recalculated in date order with the average-cost method.
- market_value and unrealized_profit use current_price typed in by the user. It is not a live quote and may be out of date; say so when you use it.
Call get_options first to learn valid ports, statuses, asset types, countries, platforms and today's date (Asia/Bangkok). Use the exact values.
These tools are read-only. Nothing can be created, changed or deleted here; tell the user to do that in the web app.
Every stock has "url", a link that opens it in the web app. Give it when talking about one stock.
Dates are YYYY-MM-DD. Reply to the user in Thai unless they write in another language.`;

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

// ห่อผลลัพธ์: ข้อความ JSON สำหรับ AI + structuredContent
const run = fn => async args => {
  try {
    const out = await fn(args || {});
    return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
  } catch (e) {
    if (e instanceof UserError) return { isError: true, content: [{ type: 'text', text: e.message }] };
    throw e;
  }
};

const port = z.string().optional().describe('Port exactly as in get_options, e.g. "Private" or "Business". Omit for all ports');
const from = z.string().optional().describe('Start date YYYY-MM-DD (inclusive)');
const to = z.string().optional().describe('End date YYYY-MM-DD (inclusive)');
const limit = max => z.number().int().min(1).max(max).optional();

export function buildMcpServer({ store, uid, config }) {
  const server = new McpServer({ name: 'my-port', title: 'My Port', version: '1.0.0' }, { instructions: INSTRUCTIONS });
  const loadStats = async () => withStats(await store.portfolio(uid));
  const portOf = (value, stocks) => pick(value, options(stocks).ports, 'Port');

  server.registerTool('get_options', {
    title: 'ตัวเลือกที่ใช้ได้',
    description: 'Valid ports, statuses, asset types, countries, platforms, risk categories and sectors in this portfolio, plus today\'s date. Call this before filtering.',
    annotations: READ
  }, run(async () => options(await store.stockHeaders(uid))));

  server.registerTool('get_portfolio_summary', {
    title: 'สรุปพอร์ต',
    description: 'Dashboard summary for all ports or one port: current investment, cash balance in the port, expected and received dividends, expected and realized profit, win/loss stats of closed sells, market value from user-entered prices, allocation by port/sector/country/asset type/risk, and top holdings.',
    inputSchema: { port },
    annotations: READ
  }, run(async args => {
    const [stats, cash] = await Promise.all([loadStats(), store.cashTransactions(uid)]);
    return summary(stats, cash, portOf(args.port, stats));
  }));

  server.registerTool('list_stocks', {
    title: 'รายการหุ้น',
    description: 'Search and filter stocks with their position and profit figures. Text search covers symbol, name, sector and note.',
    inputSchema: {
      query: z.string().optional().describe('Search text'),
      port,
      status: z.string().optional().describe('Status as in get_options, e.g. "Hold", "Sold Off", "Plan-buy"'),
      asset_type: z.string().optional(),
      country: z.string().optional().describe('e.g. "THAI" or "USA"'),
      platform: z.string().optional().describe('Trading platform, e.g. "streaming"'),
      risk_category: z.string().optional(),
      sector: z.string().optional(),
      holding_only: z.boolean().optional().describe('Only stocks with shares still held'),
      sort: z.enum(STOCK_SORTS).optional().describe('Default "investment" (largest current investment first)'),
      limit: limit(200).describe('Max results (default 50)')
    },
    annotations: READ
  }, run(async args => {
    const stats = await loadStats(), opt = options(stats);
    return listStocks(stats, {
      ...args,
      port: pick(args.port, opt.ports, 'Port'),
      status: pick(args.status, opt.statuses, 'status'),
      asset_type: pick(args.asset_type, opt.asset_types, 'asset_type'),
      country: pick(args.country, opt.countries, 'country'),
      risk_category: pick(args.risk_category, opt.risk_categories, 'risk_category')
    }, config.webAppUrl);
  }));

  server.registerTool('get_stock', {
    title: 'ดูหุ้น',
    description: 'Full detail of one stock: position, profit figures, every buy round (with average cost after it), every sell (profit recalculated in date order) and every dividend. Give stock_id, or symbol (plus port/country when the same symbol is in several ports).',
    inputSchema: {
      stock_id: z.string().optional().describe('Stock id from list_stocks'),
      symbol: z.string().optional().describe('Stock symbol, e.g. "PTT"'),
      port,
      country: z.string().optional()
    },
    annotations: READ
  }, run(async args => {
    let id = args.stock_id;
    if (!id) {
      if (!args.symbol) throw new UserError('ระบุ stock_id หรือ symbol');
      const headers = await store.stockHeaders(uid), opt = options(headers);
      id = resolveStock(headers, {
        symbol: args.symbol, port: pick(args.port, opt.ports, 'Port'), country: pick(args.country, opt.countries, 'country')
      }).id;
    }
    const [stats] = withStats([await store.stock(uid, id)]);
    return stockDetail(stats, config.webAppUrl);
  }));

  server.registerTool('list_trades', {
    title: 'ประวัติซื้อขาย',
    description: 'Buy rounds and sells across all stocks, newest first, like the History page. Sells include realized profit. Totals cover every match, not only the returned rows.',
    inputSchema: {
      type: z.enum(['all', 'buy', 'sell']).optional().describe('Default "all"'),
      from, to, port,
      symbol: z.string().optional(),
      platform: z.string().optional(),
      outcome: z.enum(['win', 'loss']).optional().describe('Only profitable or losing sells'),
      limit: limit(500).describe('Max rows (default 100)')
    },
    annotations: READ
  }, run(async args => {
    const stats = await loadStats();
    return listTrades(stats, {
      ...args, type: args.type || 'all', port: portOf(args.port, stats),
      from: checkDate(args.from, 'from'), to: checkDate(args.to, 'to')
    });
  }));

  server.registerTool('list_dividends', {
    title: 'เงินปันผลที่ได้รับ',
    description: 'Dividends received, newest first, with gross, tax and net amounts, plus totals and a per-year breakdown of every match.',
    inputSchema: {
      from, to, port,
      year: z.number().int().min(1900).max(2600).optional().describe('Calendar year (ค.ศ.), e.g. 2026'),
      symbol: z.string().optional(),
      limit: limit(500).describe('Max rows (default 100)')
    },
    annotations: READ
  }, run(async args => {
    const stats = await loadStats();
    return listDividends(stats, { ...args, port: portOf(args.port, stats), from: checkDate(args.from, 'from'), to: checkDate(args.to, 'to') });
  }));

  server.registerTool('list_cash', {
    title: 'ฝาก/ถอน และบัญชีเงินฝาก',
    description: 'Bank account balances (account numbers show only the last 4 digits) and deposit/withdrawal transactions into the ports, newest first, with totals.',
    inputSchema: {
      from, to, port,
      type: z.enum(['deposit', 'withdrawal']).optional(),
      limit: limit(500).describe('Max rows (default 100)')
    },
    annotations: READ
  }, run(async args => {
    const [headers, transactions, accounts] = await Promise.all([store.stockHeaders(uid), store.cashTransactions(uid), store.bankAccounts(uid)]);
    return listCash(transactions, accounts, {
      ...args, port: portOf(args.port, headers), from: checkDate(args.from, 'from'), to: checkDate(args.to, 'to')
    });
  }));

  server.registerTool('list_files', {
    title: 'ไฟล์',
    description: 'The user\'s saved file links (name, detail, link), newest first. Optional text search.',
    inputSchema: { query: z.string().optional(), limit: limit(200).describe('Max results (default 50)') },
    annotations: READ
  }, run(async args => {
    const { total, hits } = searchLibrary(await store.files(uid), args, ['name', 'detail', 'original_name']);
    return { total, files: hits.map(f => ({ id: f.id, name: f.name, detail: f.detail || null, link: f.link || null, created_at: f.created_at || null })) };
  }));

  server.registerTool('list_infos', {
    title: 'คลังความรู้',
    description: 'The user\'s knowledge notes (title, detail, link), newest first. Optional text search.',
    inputSchema: { query: z.string().optional(), limit: limit(200).describe('Max results (default 50)') },
    annotations: READ
  }, run(async args => {
    const { total, hits } = searchLibrary(await store.informations(uid), args, ['title', 'detail']);
    return { total, infos: hits.map(i => ({ id: i.id, title: i.title, detail: i.detail || null, link: i.link || null, created_at: i.created_at || null })) };
  }));

  return server;
}
