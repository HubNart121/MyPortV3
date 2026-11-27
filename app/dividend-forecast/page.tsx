'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { fetchPortfolio, type StockBundle } from '@/lib/services/portfolioService';
import {
  calcStats,
  expectedDividendPerShare,
  formatCurrency,
  formatNumber,
  formatThaiYear,
} from '@/lib/calculations';
import { CountryBadge, PortBadge } from '@/components/Badges';
import type { DividendPayment } from '@/lib/types';

const ALL = 'all';
const DEFAULT_PORT = 'Private';
// Same rate the dividend form starts with when a stock has no payment history yet.
const DEFAULT_TAX_PCT = 10;

type SortKey = 'net' | 'yieldOnCost' | 'marketYield' | 'symbol';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'net', label: 'เรียงตาม: ปันผลสุทธิ' },
  { value: 'yieldOnCost', label: 'เรียงตาม: Yield on Cost' },
  { value: 'marketYield', label: 'เรียงตาม: Yield ราคาปัจจุบัน' },
  { value: 'symbol', label: 'เรียงตาม: ชื่อหุ้น' },
];

interface Holding {
  stockId: string;
  symbol: string;
  portType: string;
  country: string;
  shares: number;
  avgCost: number;
  invested: number;
  currentPrice: number;
  dividendPerShare: number;
  taxPct: number;
  gross: number;
  tax: number;
  net: number;
  yieldOnCost: number | null;
  marketYield: number | null;
  receivedThisYear: number;
}

function latestTaxPct(payments: DividendPayment[]): number {
  const latest = payments.reduce<DividendPayment | null>((best, payment) => {
    if (!best) return payment;
    const order = (payment.pay_date ?? '').localeCompare(best.pay_date ?? '')
      || (payment.created_at ?? '').localeCompare(best.created_at ?? '');
    return order > 0 ? payment : best;
  }, null);
  const pct = Number(latest?.tax_pct);
  return latest && Number.isFinite(pct) ? pct : DEFAULT_TAX_PCT;
}

function toHolding(stock: StockBundle, year: string): Holding | null {
  const payments = stock.dividend_payments ?? [];
  const stats = calcStats(stock, stock.buy_rounds ?? [], stock.realized_trades ?? [], payments);
  if (stats.active_shares <= 0) return null;

  const dividendPerShare = expectedDividendPerShare(stock);
  const gross = stats.expected_dividend;
  const taxPct = latestTaxPct(payments);
  const tax = gross * (taxPct / 100);
  const currentPrice = Number(stock.current_price) || 0;

  return {
    stockId: stock.id,
    symbol: stock.symbol,
    portType: stock.port_type || DEFAULT_PORT,
    country: stock.country,
    shares: stats.active_shares,
    avgCost: stats.avg_cost,
    invested: stats.total_invested,
    currentPrice,
    dividendPerShare,
    taxPct,
    gross,
    tax,
    net: gross - tax,
    yieldOnCost: stats.total_invested > 0 ? (gross / stats.total_invested) * 100 : null,
    marketYield: currentPrice > 0 ? (dividendPerShare / currentPrice) * 100 : null,
    receivedThisYear: payments
      .filter((payment) => (payment.pay_date ?? '').startsWith(year))
      .reduce((total, payment) => total + (Number(payment.net_amount) || 0), 0),
  };
}

const byYield = (pick: (row: Holding) => number | null) =>
  (a: Holding, b: Holding) => (pick(b) ?? -1) - (pick(a) ?? -1);

const SORTERS: Record<SortKey, (a: Holding, b: Holding) => number> = {
  net: (a, b) => b.net - a.net,
  yieldOnCost: byYield((row) => row.yieldOnCost),
  marketYield: byYield((row) => row.marketYield),
  symbol: () => 0,
};

function formatPct(value: number | null): string {
  return value === null ? '—' : `${formatNumber(value)}%`;
}

function StockLink({ stockId, symbol }: { stockId: string; symbol: string }) {
  return (
    <Link href={`/stocks/${stockId}`} className="mono dividend-symbol">
      {symbol}
    </Link>
  );
}

export default function DividendForecastPage() {
  const [currentYear] = useState(() => String(new Date().getFullYear()));
  const [port, setPort] = useState(ALL);
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('net');

  const { data: stocks = [], isLoading, error } = useQuery({
    queryKey: ['portfolio'],
    queryFn: fetchPortfolio,
  });

  const holdings = useMemo(
    () => stocks
      .map((stock) => toHolding(stock, currentYear))
      .filter((row): row is Holding => row !== null),
    [stocks, currentYear],
  );
  const ports = useMemo(
    () => Array.from(new Set(holdings.map((row) => row.portType))).sort(),
    [holdings],
  );

  const filtered = useMemo(() => {
    const keyword = search.trim().toUpperCase();
    return holdings
      .filter((row) => port === ALL || row.portType === port)
      .filter((row) => !keyword || row.symbol.toUpperCase().includes(keyword));
  }, [holdings, port, search]);

  const rows = useMemo(
    () => filtered
      .filter((row) => row.dividendPerShare > 0)
      .sort((a, b) => SORTERS[sortKey](a, b) || a.symbol.localeCompare(b.symbol)),
    [filtered, sortKey],
  );
  const missing = useMemo(
    () => filtered
      .filter((row) => row.dividendPerShare <= 0)
      .sort((a, b) => a.symbol.localeCompare(b.symbol)),
    [filtered],
  );

  const totals = useMemo(() => {
    const sumOf = (items: Holding[], pick: (row: Holding) => number) =>
      items.reduce((total, row) => total + pick(row), 0);
    return {
      gross: sumOf(rows, (row) => row.gross),
      tax: sumOf(rows, (row) => row.tax),
      net: sumOf(rows, (row) => row.net),
      receivedThisYear: sumOf(rows, (row) => row.receivedThisYear),
      // Every held stock counts toward the cost base, matching the Dashboard yield.
      invested: sumOf(filtered, (row) => row.invested),
    };
  }, [rows, filtered]);

  const yearLabel = formatThaiYear(currentYear);
  const yieldOnCost = totals.invested > 0 ? (totals.gross / totals.invested) * 100 : null;
  const receivedPct = totals.net > 0 ? (totals.receivedThisYear / totals.net) * 100 : null;
  const isFiltered = port !== ALL || search.trim() !== '';

  const downloadExcel = async () => {
    const { downloadDividendForecastExcel } = await import('@/lib/dividendForecastExcel');
    const filterLabel = [
      port === ALL ? 'ทุกพอร์ต' : port,
      search.trim() ? `ค้นหา "${search.trim()}"` : '',
    ].filter(Boolean).join(' · ');
    downloadDividendForecastExcel({
      filterLabel,
      yearLabel,
      rows: rows.map((row) => ({
        symbol: row.symbol,
        port_type: row.portType,
        country: row.country,
        shares: row.shares,
        avg_cost: row.avgCost,
        current_price: row.currentPrice,
        dividend_per_share: row.dividendPerShare,
        gross: row.gross,
        tax_pct: row.taxPct,
        tax: row.tax,
        net: row.net,
        yield_on_cost_pct: row.yieldOnCost,
        market_yield_pct: row.marketYield,
        received_this_year: row.receivedThisYear,
      })),
    });
  };

  if (isLoading) {
    return (
      <div style={{ padding: '60px', textAlign: 'center', color: 'var(--text-muted)' }}>
        <div className="mono" style={{ fontSize: '12px' }}>LOADING DIVIDEND FORECAST...</div>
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
          <div className="page-title">DIVIDEND FORECAST</div>
          <div className="page-subtitle">เงินปันผลคาดการณ์/ปี จากหุ้นที่ถืออยู่ตอนนี้</div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={downloadExcel}
          disabled={rows.length === 0}
          title="ดาวน์โหลดตามตัวกรองที่เลือกอยู่"
        >
          ⇩ Report Excel
        </button>
      </div>

      {holdings.length === 0 ? (
        <div className="panel">
          <div className="empty-state">
            <div className="empty-state-icon">◎</div>
            <div className="empty-state-title">ยังไม่มีหุ้นที่ถืออยู่</div>
            <div className="empty-state-desc">
              เมื่อมีหุ้นในพอร์ตและระบุ &quot;ปันผลคาดการณ์/ปี&quot; ไว้ ยอดคาดการณ์จะแสดงที่เมนูนี้อัตโนมัติ
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-label">ปันผลคาดการณ์/ปี (สุทธิ)</div>
              <div className="stat-value green">{formatCurrency(totals.net)}</div>
              <div className="stat-sub">
                ก่อนภาษี {formatCurrency(totals.gross)} · ภาษี -{formatCurrency(totals.tax)}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">เฉลี่ยต่อเดือน (สุทธิ)</div>
              <div className="stat-value violet">{formatCurrency(totals.net / 12)}</div>
              <div className="stat-sub">ยอดสุทธิต่อปี ÷ 12</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Yield on Cost</div>
              <div className="stat-value amber">{formatPct(yieldOnCost)}</div>
              <div className="stat-sub">ก่อนภาษี เทียบทุนที่ถืออยู่ {formatCurrency(totals.invested)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">รับจริงแล้ว ปี พ.ศ. {yearLabel}</div>
              <div className="stat-value">{formatCurrency(totals.receivedThisYear)}</div>
              <div className="stat-sub">
                {receivedPct === null ? 'จากหุ้นที่มีปันผลคาดการณ์' : `${formatNumber(receivedPct, 1)}% ของยอดคาดการณ์สุทธิ`}
              </div>
              {receivedPct !== null && (
                <div className="forecast-progress" aria-hidden="true">
                  <div className="forecast-progress-fill" style={{ width: `${Math.min(receivedPct, 100)}%` }} />
                </div>
              )}
            </div>
          </div>

          <div className="panel" style={{ marginBottom: '20px' }}>
            <div className="panel-body dividend-toolbar">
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
                  aria-label="เรียงลำดับ"
                  value={sortKey}
                  onChange={(event) => setSortKey(event.target.value as SortKey)}
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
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
                    onClick={() => { setPort(ALL); setSearch(''); }}
                  >
                    ✕ ล้างตัวกรอง
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: '20px' }}>
            <div className="panel-header">
              <div className="panel-title">ปันผลคาดการณ์ตามหุ้น ({formatNumber(rows.length, 0)} หุ้น)</div>
              <div className="mono green" style={{ fontSize: '18px', fontWeight: 700 }}>
                {formatCurrency(totals.net)}
              </div>
            </div>

            {rows.length === 0 ? (
              <div className="empty-state">
                <div className="empty-state-title">
                  {filtered.length === 0 ? 'ไม่พบหุ้นตามตัวกรองที่เลือก' : 'หุ้นที่ถืออยู่ยังไม่ได้ระบุปันผลคาดการณ์'}
                </div>
                {filtered.length > 0 && (
                  <div className="empty-state-desc">
                    เปิดหน้าหุ้นแต่ละตัว กดแก้ไข แล้วกรอกช่อง &quot;ปันผลคาดการณ์/ปี (฿)&quot; เป็นปันผลต่อหุ้นต่อปี
                  </div>
                )}
              </div>
            ) : (
              <div className="dividend-table-scroll">
                <table className="data-table dividend-table forecast-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>หุ้น</th>
                      <th>พอร์ต</th>
                      <th style={{ textAlign: 'right' }}>หุ้นที่ถือ</th>
                      <th style={{ textAlign: 'right' }}>ปันผล/หุ้น/ปี</th>
                      <th style={{ textAlign: 'right' }}>ก่อนภาษี</th>
                      <th style={{ textAlign: 'right' }}>ภาษี</th>
                      <th style={{ textAlign: 'right' }}>สุทธิคาดการณ์</th>
                      <th style={{ textAlign: 'right' }}>Yield on Cost</th>
                      <th style={{ textAlign: 'right' }}>Yield ราคาปัจจุบัน</th>
                      <th style={{ textAlign: 'right' }}>รับจริงปี {yearLabel}</th>
                      <th style={{ textAlign: 'right' }}>สัดส่วน</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => (
                      <tr key={row.stockId}>
                        <td className="mono" style={{ color: 'var(--text-muted)', width: '48px' }}>{index + 1}</td>
                        <td><StockLink stockId={row.stockId} symbol={row.symbol} /></td>
                        <td>
                          <div style={{ display: 'flex', gap: '4px' }}>
                            <PortBadge portType={row.portType} />
                            {row.country === 'USA' && <CountryBadge country={row.country} />}
                          </div>
                        </td>
                        <td className="mono" style={{ textAlign: 'right' }}>{formatNumber(row.shares, 0)}</td>
                        <td className="mono" style={{ textAlign: 'right' }}>฿{formatNumber(row.dividendPerShare, 4)}</td>
                        <td className="mono" style={{ textAlign: 'right', color: 'var(--text-muted)' }}>{formatCurrency(row.gross)}</td>
                        <td className="mono" style={{ textAlign: 'right', color: 'var(--red)', fontSize: '13px' }}>
                          {row.taxPct}% (-{formatCurrency(row.tax)})
                        </td>
                        <td className="mono green" style={{ textAlign: 'right', fontWeight: 700 }}>{formatCurrency(row.net)}</td>
                        <td className="mono" style={{ textAlign: 'right' }}>{formatPct(row.yieldOnCost)}</td>
                        <td className="mono" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>{formatPct(row.marketYield)}</td>
                        <td className="mono" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                          {row.receivedThisYear > 0 ? formatCurrency(row.receivedThisYear) : '—'}
                        </td>
                        <td className="mono" style={{ textAlign: 'right', color: 'var(--amber)' }}>
                          {totals.net > 0 ? `${formatNumber((row.net / totals.net) * 100, 1)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="dividend-total-row">
                      <td colSpan={5}>รวม {formatNumber(rows.length, 0)} หุ้น</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{formatCurrency(totals.gross)}</td>
                      <td className="mono red" style={{ textAlign: 'right' }}>-{formatCurrency(totals.tax)}</td>
                      <td className="mono green" style={{ textAlign: 'right' }}>{formatCurrency(totals.net)}</td>
                      <td colSpan={2} />
                      <td className="mono" style={{ textAlign: 'right' }}>{formatCurrency(totals.receivedThisYear)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>100%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            <div className="forecast-note">
              คำนวณจาก ปันผล/หุ้น/ปี × จำนวนหุ้นที่ถืออยู่ · ภาษีใช้อัตราจากรายการรับปันผลล่าสุดของหุ้นนั้น
              (ยังไม่มีประวัติใช้ {DEFAULT_TAX_PCT}%)
            </div>
          </div>

          {missing.length > 0 && (
            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">ยังไม่ได้ระบุปันผลคาดการณ์ ({formatNumber(missing.length, 0)} หุ้น)</div>
              </div>
              <div className="panel-body">
                <div className="forecast-missing">
                  {missing.map((row) => (
                    <Link key={row.stockId} href={`/stocks/${row.stockId}`} className="forecast-missing-item">
                      <span className="mono">{row.symbol}</span>
                      <PortBadge portType={row.portType} />
                    </Link>
                  ))}
                </div>
                <div className="forecast-hint">
                  หุ้นเหล่านี้ถืออยู่แต่ไม่ถูกนับในยอดคาดการณ์ ทุนของหุ้นเหล่านี้ยังรวมอยู่ใน Yield on Cost
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
