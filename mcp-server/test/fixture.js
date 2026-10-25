// ข้อมูลทดสอบในรูปแบบเดียวกับที่เว็บแอปเขียนลง Firestore (users/{uid}/...)
// ตัวเลขที่คาดไว้ใน test คิดมือจากชุดนี้:
//   PTT (Private): ซื้อ 100@30+10 และ 100@32+10 → ต้นทุนเฉลี่ย 31.1 ขาย 50@36-5 → กำไร 240 (profit ที่เก็บไว้ 999 เป็นค่าเก่า)
//                  เหลือ 150 หุ้น ต้นทุน 4,665 ปันผลรับ 135 คาดการณ์ปันผล 2×150 = 300 เป้า 40 → กำไรคาดการณ์ 1,635
//   AAPL (Business): ซื้อ 10@100 ขาย 10@90 → ขาดทุน 100 ขายหมด
//   KBANK (Private) ยังไม่มีรายการ, PTT (Business) ซ้ำ symbol แต่ยังไม่มีรายการ
const stock = (id, fields) => ({
  id, name: null, sector: null, status: 'Hold', asset_type: 'StockThai', port_type: 'Private', country: 'THAI',
  platform_trade: 'streaming', risk_category: null, dividend_per_share: 0, expected_dividend_per_year: 0,
  current_price: 0, target_price: 0, graph_url: null, link_url: null, note: null,
  created_at: `2026-01-0${id.slice(1)}T00:00:00.000Z`, updated_at: '2026-06-01T00:00:00.000Z', ...fields
});

export const STOCKS = [
  stock('s1', {
    symbol: 'PTT', name: 'ปตท.', sector: 'Energy', risk_category: '🟢 Income / Dividend',
    expected_dividend_per_year: 2, current_price: 35, target_price: 40,
    buy_rounds: [
      { id: 'b1', buy_date: '2026-01-10', price: 30, shares: 100, buy_fee: 10, note: 'รอบแรก', link_url: null, created_at: '2026-01-10T03:00:00.000Z' },
      { id: 'b2', buy_date: '2026-02-10', price: 32, shares: 100, buy_fee: 10, note: null, link_url: null, created_at: '2026-02-10T03:00:00.000Z' }
    ],
    realized_trades: [
      { id: 't1', sell_date: '2026-03-01', shares: 50, sell_price: 36, sell_fee: 5, avg_cost_at_sell: 0, profit: 999, port_type: 'Private', created_at: '2026-03-01T03:00:00.000Z' }
    ],
    dividend_payments: [
      { id: 'd1', pay_date: '2026-04-20', dividend_per_share: 1, shares_held: 150, tax_pct: 10, gross_amount: 150, net_amount: 135, created_at: '2026-04-20T03:00:00.000Z' }
    ]
  }),
  stock('s2', {
    symbol: 'AAPL', name: 'Apple', sector: 'Technology', asset_type: 'DR', port_type: 'Business', country: 'usa', platform_trade: 'Dime',
    buy_rounds: [{ id: 'b3', buy_date: '2026-05-01', price: 100, shares: 10, buy_fee: 0, note: null, link_url: null, created_at: '2026-05-01T03:00:00.000Z' }],
    realized_trades: [{ id: 't2', sell_date: '2026-06-01', shares: 10, sell_price: 90, sell_fee: 0, avg_cost_at_sell: 100, profit: -100, port_type: 'Business', created_at: '2026-06-01T03:00:00.000Z' }]
  }),
  stock('s3', { symbol: 'KBANK', name: 'กสิกรไทย', sector: 'Bank', status: 'Plan-buy' }),
  stock('s4', { symbol: 'PTT', port_type: 'Business', status: 'Choice' })
];

export const CASH = [
  { id: 'c1', transaction_date: '2026-01-01', type: 'deposit', amount: 10000, port_type: 'Private', note: 'เงินตั้งต้น', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' },
  { id: 'c2', transaction_date: '2026-06-01', type: 'withdrawal', amount: 1000, port_type: 'Private', note: null, created_at: '2026-06-01T00:00:00.000Z', updated_at: '2026-06-01T00:00:00.000Z' },
  { id: 'c3', transaction_date: '2026-04-01', type: 'deposit', amount: 5000, port_type: 'Business', note: null, created_at: '2026-04-01T00:00:00.000Z', updated_at: '2026-04-01T00:00:00.000Z' }
];

export const BANK = [
  { id: 'a1', account_number: '123-4-56789-0', account_type: 'Private', balance: 1234.5, note: 'KBank', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' },
  { id: 'a2', account_number: null, account_type: 'Business', balance: 4000, note: null, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' }
];

export const FILES = [
  { id: 'f1', name: 'สรุปงบ 2569', detail: 'งบการเงิน', link: 'https://example.test/f1', storage_kind: 'link', created_at: '2026-05-01T00:00:00.000Z' },
  { id: 'f2', name: 'สัญญา', detail: null, link: 'https://example.test/f2', storage_kind: 'link', created_at: '2026-06-01T00:00:00.000Z' }
];

export const INFOS = [
  { id: 'i1', title: 'กลยุทธ์ปันผล', detail: 'ถือยาว', link: null, created_at: '2026-03-01T00:00:00.000Z' }
];

// รูปแบบเดียวกับที่ store.portfolio() คืนมา
export function bundles() {
  return STOCKS.map(({ buy_rounds = [], realized_trades = [], dividend_payments = [], ...s }) => ({
    ...s,
    country: String(s.country).toUpperCase(),
    buy_rounds: buy_rounds.map(r => ({ ...r, stock_id: s.id })),
    realized_trades: realized_trades.map(t => ({ ...t, stock_id: s.id })),
    dividend_payments: dividend_payments.map(d => ({ ...d, stock_id: s.id }))
  }));
}
