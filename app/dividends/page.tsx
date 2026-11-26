'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { fetchPortfolio, selectAllDividends } from '@/lib/services/portfolioService';
import { formatCurrency, formatNumber, formatThaiDate, formatThaiYear } from '@/lib/calculations';
import { CountryBadge, PortBadge } from '@/components/Badges';

type DividendRow = ReturnType<typeof selectAllDividends>[number];
type View = 'payments' | 'stocks';

interface Totals {
  gross: number;
  tax: number;
  net: number;
}

interface StockDividendSummary extends Totals {
  stockId: string;
  symbol: string;
  portType: string;
  country: string;
  payments: number;
  lastPayDate: string;
}

const ALL = 'all';
const DEFAULT_PORT = 'Private';

function amountsOf(row: DividendRow): Totals {
  const gross = Number(row.gross_amount) || 0;
  const net = Number(row.net_amount) || 0;
  return { gross, net, tax: gross - net };
}

function sumAmounts(rows: DividendRow[]): Totals {
  return rows.reduce<Totals>((total, row) => {
    const amounts = amountsOf(row);
    total.gross += amounts.gross;
    total.tax += amounts.tax;
    total.net += amounts.net;
    return total;
  }, { gross: 0, tax: 0, net: 0 });
}

function summarizeByStock(rows: DividendRow[]): StockDividendSummary[] {
  const map = new Map<string, StockDividendSummary>();
  rows.forEach((row) => {
    const amounts = amountsOf(row);
    const current = map.get(row.stocks.id) ?? {
      stockId: row.stocks.id,
      symbol: row.symbol,
      portType: row.port_type || DEFAULT_PORT,
      country: row.country,
      payments: 0,
      gross: 0,
      tax: 0,
      net: 0,
      lastPayDate: '',
    };
    current.payments += 1;
    current.gross += amounts.gross;
    current.tax += amounts.tax;
    current.net += amounts.net;
    if (row.pay_date > current.lastPayDate) current.lastPayDate = row.pay_date;
    map.set(row.stocks.id, current);
  });
  return Array.from(map.values()).sort((a, b) => b.net - a.net || a.symbol.localeCompare(b.symbol));
}

function StockLink({ stockId, symbol }: { stockId: string; symbol: string }) {
  return (
    <Link href={`/stocks/${stockId}`} className="mono dividend-symbol">
      {symbol}
    </Link>
  );
}

export default function DividendsPage() {
  const [view, setView] = useState<View>('payments');
  const [year, setYear] = useState(ALL);
  const [port, setPort] = useState(ALL);
  const [search, setSearch] = useState('');

  const { data: dividends = [], isLoading, error } = useQuery({
    queryKey: ['portfolio'],
    queryFn: fetchPortfolio,
    select: selectAllDividends,
  });

  const years = useMemo(
    () => Array.from(new Set(dividends.map((row) => (row.pay_date ?? '').slice(0, 4)).filter(Boolean)))
      .sort((a, b) => b.localeCompare(a)),
    [dividends],
  );
  const ports = useMemo(
    () => Array.from(new Set(dividends.map((row) => row.port_type || DEFAULT_PORT))).sort(),
    [dividends],
  );

  const filtered = useMemo(() => {
    const keyword = search.trim().toUpperCase();
    return dividends
      .filter((row) => year === ALL || (row.pay_date ?? '').startsWith(year))
      .filter((row) => port === ALL || (row.port_type || DEFAULT_PORT) === port)
      .filter((row) => !keyword || row.symbol.toUpperCase().includes(keyword))
      .sort((a, b) => b.pay_date.localeCompare(a.pay_date) || a.symbol.localeCompare(b.symbol));
  }, [dividends, year, port, search]);

  const totals = useMemo(() => sumAmounts(filtered), [filtered]);
  const byStock = useMemo(() => summarizeByStock(filtered), [filtered]);
  const isFiltered = year !== ALL || port !== ALL || search.trim() !== '';

  const downloadExcel = async () => {
    const { downloadDividendExcel } = await import('@/lib/dividendExcel');
    const filterLabel = [
      year === ALL ? 'ทุกปี' : `ปี พ.ศ. ${formatThaiYear(year)}`,
      port === ALL ? 'ทุกพอร์ต' : port,
      search.trim() ? `ค้นหา "${search.trim()}"` : '',
    ].filter(Boolean).join(' · ');
    downloadDividendExcel({
      filterLabel,
      payments: filtered.map((row) => ({
        ...amountsOf(row),
        pay_date: row.pay_date,
        symbol: row.symbol,
        port_type: row.port_type || DEFAULT_PORT,
        country: row.country,
        dividend_per_share: Number(row.dividend_per_share) || 0,
        shares_held: Number(row.shares_held) || 0,
        tax_pct: Number(row.tax_pct) || 0,
      })),
      stocks: byStock.map((row) => ({
        symbol: row.symbol,
        port_type: row.portType,
        country: row.country,
        payments: row.payments,
        last_pay_date: row.lastPayDate,
        gross: row.gross,
        tax: row.tax,
        net: row.net,
      })),
    });
  };

  if (isLoading) {
    return (
      <div style={{ padding: '60px', textAlign: 'center', color: 'var(--text-muted)' }}>
        <div className="mono" style={{ fontSize: '12px' }}>LOADING DIVIDENDS...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <div style={{ color: 'var(--red)', fontSize: '13px' }}>⚠ Error: {(error as Error).message}</div>
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <div className="page-title">DIVIDEND</div>
          <div className="page-subtitle">เงินปันผลที่ได้รับจริงจากทุกหุ้น รวมไว้ในที่เดียว</div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={downloadExcel}
          disabled={filtered.length === 0}
          title="ดาวน์โหลดตามตัวกรองที่เลือกอยู่"
        >
          ⇩ Report Excel
        </button>
      </div>

      {dividends.length === 0 ? (
        <div className="panel">
          <div className="empty-state">
            <div className="empty-state-icon">💰</div>
            <div className="empty-state-title">ยังไม่มีประวัติการรับเงินปันผล</div>
            <div className="empty-state-desc">
              บันทึกปันผลที่ได้รับจริงในหน้ารายละเอียดหุ้นแต่ละตัว แล้วรายการจะมารวมที่เมนูนี้อัตโนมัติ
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-label">รับจริง (Net)</div>
              <div className="stat-value green">{formatCurrency(totals.net)}</div>
              <div className="stat-sub">หลังหักภาษี ณ ที่จ่าย</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">ยอดก่อนภาษี (Gross)</div>
              <div className="stat-value">{formatCurrency(totals.gross)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">ภาษีหัก ณ ที่จ่าย</div>
              <div className="stat-value red">-{formatCurrency(totals.tax)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">จำนวนรายการ</div>
              <div className="stat-value amber">{formatNumber(filtered.length, 0)}</div>
              <div className="stat-sub">จาก {formatNumber(byStock.length, 0)} หุ้น</div>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: '20px' }}>
            <div className="panel-body dividend-toolbar">
              <div className="dividend-toolbar-group">
                <button
                  type="button"
                  className={`filter-chip ${view === 'payments' ? 'active' : ''}`}
                  onClick={() => setView('payments')}
                >
                  รายการรับปันผล
                </button>
                <button
                  type="button"
                  className={`filter-chip ${view === 'stocks' ? 'active' : ''}`}
                  onClick={() => setView('stocks')}
                >
                  สรุปตามหุ้น
                </button>
              </div>

              <div className="dividend-toolbar-group">
                <button
                  type="button"
                  className={`filter-chip ${port === ALL ? 'active' : ''}`}
                  onClick={() => setPort(ALL)}
                >
                  ทุกพอร์ต
                </button>
                {ports.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`filter-chip ${port === item ? 'active' : ''}`}
                    onClick={() => setPort(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>

              <div className="dividend-toolbar-group dividend-toolbar-inputs">
                <select
                  className="form-select"
                  aria-label="กรองตามปี"
                  value={year}
                  onChange={(event) => setYear(event.target.value)}
                >
                  <option value={ALL}>ทุกปี</option>
                  {years.map((item) => (
                    <option key={item} value={item}>ปี พ.ศ. {formatThaiYear(item)}</option>
                  ))}
                </select>
                <input
                  className="form-input mono"
                  aria-label="ค้นหาหุ้น"
                  placeholder="ค้นหาหุ้น เช่น PTT"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {isFiltered && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => { setYear(ALL); setPort(ALL); setSearch(''); }}
                  >
                    ✕ ล้างตัวกรอง
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <div className="panel-title">
                {view === 'payments'
                  ? `รายการรับปันผลจริง (${formatNumber(filtered.length, 0)} รายการ)`
                  : `สรุปปันผลตามหุ้น (${formatNumber(byStock.length, 0)} หุ้น)`}
              </div>
              <div className="mono green" style={{ fontSize: '18px', fontWeight: 700 }}>
                {formatCurrency(totals.net)}
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="empty-state">
                <div className="empty-state-title">ไม่พบรายการตามตัวกรองที่เลือก</div>
              </div>
            ) : view === 'payments' ? (
              <div className="dividend-table-scroll">
                <table className="data-table dividend-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>วันที่รับ</th>
                      <th>หุ้น</th>
                      <th>พอร์ต</th>
                      <th style={{ textAlign: 'right' }}>ปันผล/หุ้น</th>
                      <th style={{ textAlign: 'right' }}>หุ้นที่ถือ</th>
                      <th style={{ textAlign: 'right' }}>ยอดก่อนภาษี</th>
                      <th style={{ textAlign: 'right' }}>ภาษี</th>
                      <th style={{ textAlign: 'right' }}>รับจริง (Net)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((row, index) => {
                      const amounts = amountsOf(row);
                      return (
                        <tr key={`${row.stocks.id}-${row.id}`}>
                          <td className="mono" style={{ color: 'var(--text-muted)', width: '48px' }}>{index + 1}</td>
                          <td className="mono" style={{ color: 'var(--text-secondary)' }}>{formatThaiDate(row.pay_date)}</td>
                          <td><StockLink stockId={row.stocks.id} symbol={row.symbol} /></td>
                          <td>
                            <div style={{ display: 'flex', gap: '4px' }}>
                              <PortBadge portType={row.port_type || DEFAULT_PORT} />
                              {row.country === 'USA' && <CountryBadge country={row.country} />}
                            </div>
                          </td>
                          <td className="mono" style={{ textAlign: 'right' }}>฿{formatNumber(Number(row.dividend_per_share) || 0, 4)}</td>
                          <td className="mono" style={{ textAlign: 'right' }}>{formatNumber(Number(row.shares_held) || 0, 0)}</td>
                          <td className="mono" style={{ textAlign: 'right', color: 'var(--text-muted)' }}>{formatCurrency(amounts.gross)}</td>
                          <td className="mono" style={{ textAlign: 'right', color: 'var(--red)', fontSize: '13px' }}>
                            {Number(row.tax_pct) || 0}% (-{formatCurrency(amounts.tax)})
                          </td>
                          <td className="mono green" style={{ textAlign: 'right', fontWeight: 700 }}>{formatCurrency(amounts.net)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="dividend-total-row">
                      <td colSpan={6}>รวม {formatNumber(filtered.length, 0)} รายการ</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{formatCurrency(totals.gross)}</td>
                      <td className="mono red" style={{ textAlign: 'right' }}>-{formatCurrency(totals.tax)}</td>
                      <td className="mono green" style={{ textAlign: 'right' }}>{formatCurrency(totals.net)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <div className="dividend-table-scroll">
                <table className="data-table dividend-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>หุ้น</th>
                      <th>พอร์ต</th>
                      <th style={{ textAlign: 'right' }}>จำนวนครั้ง</th>
                      <th>รับล่าสุด</th>
                      <th style={{ textAlign: 'right' }}>ยอดก่อนภาษี</th>
                      <th style={{ textAlign: 'right' }}>ภาษี</th>
                      <th style={{ textAlign: 'right' }}>รับจริง (Net)</th>
                      <th style={{ textAlign: 'right' }}>สัดส่วน</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byStock.map((row, index) => (
                      <tr key={row.stockId}>
                        <td className="mono" style={{ color: 'var(--text-muted)', width: '48px' }}>{index + 1}</td>
                        <td><StockLink stockId={row.stockId} symbol={row.symbol} /></td>
                        <td>
                          <div style={{ display: 'flex', gap: '4px' }}>
                            <PortBadge portType={row.portType} />
                            {row.country === 'USA' && <CountryBadge country={row.country} />}
                          </div>
                        </td>
                        <td className="mono" style={{ textAlign: 'right' }}>{formatNumber(row.payments, 0)}</td>
                        <td className="mono" style={{ color: 'var(--text-secondary)' }}>{formatThaiDate(row.lastPayDate)}</td>
                        <td className="mono" style={{ textAlign: 'right', color: 'var(--text-muted)' }}>{formatCurrency(row.gross)}</td>
                        <td className="mono red" style={{ textAlign: 'right', fontSize: '13px' }}>-{formatCurrency(row.tax)}</td>
                        <td className="mono green" style={{ textAlign: 'right', fontWeight: 700 }}>{formatCurrency(row.net)}</td>
                        <td className="mono" style={{ textAlign: 'right', color: 'var(--amber)' }}>
                          {totals.net > 0 ? `${formatNumber((row.net / totals.net) * 100, 1)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="dividend-total-row">
                      <td colSpan={3}>รวม {formatNumber(byStock.length, 0)} หุ้น</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{formatNumber(filtered.length, 0)}</td>
                      <td />
                      <td className="mono" style={{ textAlign: 'right' }}>{formatCurrency(totals.gross)}</td>
                      <td className="mono red" style={{ textAlign: 'right' }}>-{formatCurrency(totals.tax)}</td>
                      <td className="mono green" style={{ textAlign: 'right' }}>{formatCurrency(totals.net)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>100%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
