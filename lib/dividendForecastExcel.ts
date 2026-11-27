import { utils, type WorkSheet } from 'xlsx';
import { addTotalRow, CURRENCY_FORMAT, formatColumns, saveWorkbook, sum } from './dividendExcel';

export interface DividendForecastExportItem {
  symbol: string;
  port_type: string;
  country: string;
  shares: number;
  avg_cost: number;
  current_price: number;
  dividend_per_share: number;
  gross: number;
  tax_pct: number;
  tax: number;
  net: number;
  yield_on_cost_pct: number | null;
  market_yield_pct: number | null;
  received_this_year: number;
}

export interface DividendForecastExcelInput {
  rows: DividendForecastExportItem[];
  filterLabel: string;
  yearLabel: string;
}

const percentOrBlank = (value: number | null) => (value === null ? '' : value / 100);

function createForecastSheet(rows: DividendForecastExportItem[], yearLabel: string): WorkSheet {
  const totalNet = sum(rows, (item) => item.net);
  const headers = [
    'ลำดับ',
    'Symbol',
    'Port',
    'Country',
    'หุ้นที่ถือ',
    'ทุนเฉลี่ย',
    'ราคาปัจจุบัน',
    'ปันผล/หุ้น/ปี',
    'ปันผลคาดการณ์ (Gross)',
    'ภาษี (%)',
    'ภาษีโดยประมาณ',
    'สุทธิคาดการณ์ (Net)',
    'Yield on Cost',
    'Yield ราคาปัจจุบัน',
    `รับจริงปี ${yearLabel}`,
    'สัดส่วน (%)',
  ];
  const data = rows.map((item, index) => [
    index + 1,
    item.symbol,
    item.port_type,
    item.country,
    item.shares,
    item.avg_cost,
    item.current_price,
    item.dividend_per_share,
    item.gross,
    item.tax_pct / 100,
    item.tax,
    item.net,
    percentOrBlank(item.yield_on_cost_pct),
    percentOrBlank(item.market_yield_pct),
    item.received_this_year,
    totalNet > 0 ? item.net / totalNet : 0,
  ]);
  const worksheet = utils.aoa_to_sheet([headers, ...data]);
  const lastRow = data.length + 1;

  worksheet['!cols'] = [
    { wch: 8 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 13 }, { wch: 13 }, { wch: 14 },
    { wch: 20 }, { wch: 10 }, { wch: 16 }, { wch: 19 }, { wch: 14 }, { wch: 17 }, { wch: 18 }, { wch: 12 },
  ];
  worksheet['!autofilter'] = { ref: `A1:P${lastRow}` };
  formatColumns(worksheet, ['E'], 2, lastRow, '#,##0');
  formatColumns(worksheet, ['F', 'G', 'H'], 2, lastRow, '"฿"#,##0.0000');
  formatColumns(worksheet, ['I', 'K', 'L', 'O'], 2, lastRow, CURRENCY_FORMAT);
  formatColumns(worksheet, ['J', 'P'], 2, lastRow, '0.0%');
  formatColumns(worksheet, ['M', 'N'], 2, lastRow, '0.00%');
  addTotalRow(worksheet, data.length, `รวม ${data.length} หุ้น`, 'B', {
    I: sum(rows, (item) => item.gross),
    K: sum(rows, (item) => item.tax),
    L: totalNet,
    O: sum(rows, (item) => item.received_this_year),
  });
  return worksheet;
}

export function downloadDividendForecastExcel({ rows, filterLabel, yearLabel }: DividendForecastExcelInput) {
  const workbook = utils.book_new();
  workbook.Props = {
    Title: 'PORT_TRACK Dividend Forecast',
    Subject: `เงินปันผลคาดการณ์/ปี · ${filterLabel}`,
    Author: 'PORT_TRACK',
    CreatedDate: new Date(),
  };
  utils.book_append_sheet(workbook, createForecastSheet(rows, yearLabel), 'Dividend Forecast');
  saveWorkbook(workbook, `PORT_TRACK_Dividend_Forecast_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
