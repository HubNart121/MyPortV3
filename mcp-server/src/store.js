// อ่าน Firestore ของผู้ใช้ในรูปแบบเดียวกับเว็บแอป (users/{uid}/...) อ่านอย่างเดียว ไม่มีการเขียน
import { normalizeStockCountry } from './shared/stock-country.js';

// ข้อผิดพลาดที่ส่งกลับให้ AI อ่านได้ (ไม่ใช่บั๊กของเซิร์ฟเวอร์)
export class UserError extends Error {}

export const todayTH = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());

const rows = snap => snap.docs.map(doc => ({ ...doc.data(), id: doc.id }));
const num = v => Number(v ?? 0) || 0;

// แปลงตัวเลขให้เป็น number เหมือน completeBackupData() ของเว็บแอป
const buyRound = (r, stockId) => ({ ...r, stock_id: stockId, price: num(r.price), shares: num(r.shares), buy_fee: num(r.buy_fee) });
const sale = (t, stock) => ({
  ...t, stock_id: stock.id, shares: num(t.shares), sell_price: num(t.sell_price), sell_fee: num(t.sell_fee),
  avg_cost_at_sell: num(t.avg_cost_at_sell), profit: num(t.profit), port_type: t.port_type || stock.port_type
});
const dividend = (d, stockId) => ({
  ...d, stock_id: stockId, dividend_per_share: num(d.dividend_per_share), shares_held: num(d.shares_held),
  tax_pct: num(d.tax_pct), gross_amount: num(d.gross_amount), net_amount: num(d.net_amount)
});

export function createStore(db) {
  const user = uid => db.collection('users').doc(uid);

  async function bundle(doc) {
    const stock = { ...doc.data(), id: doc.id };
    stock.country = normalizeStockCountry(stock.country);
    const [buys, sells, dividends] = await Promise.all(
      ['buy_rounds', 'realized_trades', 'dividend_payments'].map(name => doc.ref.collection(name).get())
    );
    return {
      ...stock,
      buy_rounds: rows(buys).map(r => buyRound(r, stock.id)),
      realized_trades: rows(sells).map(t => sale(t, stock)),
      dividend_payments: rows(dividends).map(d => dividend(d, stock.id))
    };
  }

  return {
    async portfolio(uid) {
      const snap = await user(uid).collection('stocks').get();
      return Promise.all(snap.docs.map(bundle));
    },
    // เฉพาะข้อมูลหัวหุ้น ไม่อ่านรอบซื้อ/ขาย/ปันผล (ใช้หา id จาก symbol)
    async stockHeaders(uid) {
      return rows(await user(uid).collection('stocks').get()).map(s => ({ ...s, country: normalizeStockCountry(s.country) }));
    },
    async stock(uid, id) {
      const doc = await user(uid).collection('stocks').doc(String(id)).get();
      if (!doc.exists) throw new UserError(`ไม่พบหุ้น id "${id}" ใช้ list_stocks เพื่อดู id ที่มี`);
      return bundle(doc);
    },
    async cashTransactions(uid) {
      return rows(await user(uid).collection('cash_transactions').get()).map(t => ({ ...t, amount: num(t.amount) }));
    },
    async bankAccounts(uid) {
      return rows(await user(uid).collection('bank_accounts').get()).map(a => ({ ...a, balance: num(a.balance) }));
    },
    async files(uid) {
      return rows(await user(uid).collection('files').get());
    },
    async informations(uid) {
      return rows(await user(uid).collection('informations').get());
    }
  };
}
