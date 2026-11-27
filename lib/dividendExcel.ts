import { utils, write, type WorkBook, type WorkSheet } from 'xlsx';

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CURRENCY_FORMAT = '"฿"#,##0.00;[Red]-"฿"#,##0.00';
export const DATE_FORMAT = 'dd/mm/yyyy';

export interface DividendPaymentExportItem {
  pay_date: string;
  symbol: string;
  port_type: string;
  country: string;
  dividend_per_share: number;
  shares_held: number;
  tax_pct: number;
  gross: number;
  tax: number;
  net: number;
}

export interface DividendStockExportItem {
  symbol: string;
  port_type: string;
  country: string;
  payments: number;
  last_pay_date: string;
  gross: number;
  tax: number;
  net: number;
}

export interface DividendExcelInput {
  payments: DividendPaymentExportItem[];
  stocks: DividendStockExportItem[];
  filterLabel: string;
}

export function dateCell(isoDate: string): Date | string {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return isoDate;
  return new Date(year, month - 1, day);
}

export function formatColumns(worksheet: WorkSheet, columns: string[], fromRow: number, toRow: number, format: string) {
  for (let row = fromRow; row <= toRow; row += 1) {
    columns.forEach((column) => {
      const cell = worksheet[`${column}${row}`];
      if (cell && cell.t === 'n') cell.z = format;
    });
  }
}

/** Writes a SUM row below the data, outside the autofilter range so sorting never moves it. */
export function addTotalRow(
  worksheet: WorkSheet,
  dataRowCount: number,
  label: string,
  labelColumn: string,
  sums: Record<string, number>,
) {
  const totalRow = dataRowCount + 3;
  const lastDataRow = dataRowCount + 1;
  utils.sheet_add_aoa(worksheet, [[label]], { origin: `${labelColumn}${totalRow}` });
  Object.entries(sums).forEach(([column, value]) => {
    worksheet[`${column}${totalRow}`] = {
      t: 'n',
      v: value,
      f: `SUM(${column}2:${column}${lastDataRow})`,
      z: CURRENCY_FORMAT,
    };
  });
  const lastColumn = utils.decode_range(worksheet['!ref'] ?? 'A1').e.c;
  worksheet['!ref'] = utils.encode_range({ s: { r: 0, c: 0 }, e: { r: totalRow - 1, c: lastColumn } });
}

export function sum<T>(items: T[], pick: (item: T) => number): number {
  return items.reduce((total, item) => total + pick(item), 0);
}

function createPaymentsSheet(payments: DividendPaymentExportItem[]): WorkSheet {
  const headers = [
    'ลำดับ',
    'วันที่รับ',
    'Symbol',
    'Port',
    'Country',
    'ปันผล/หุ้น',
    'หุ้นที่ถือ',
    'ภาษี (%)',
    'ยอดก่อนภาษี',
    'ภาษีหัก ณ ที่จ่าย',
    'รับจริง (Net)',
  ];
  const rows = payments.map((item, index) => [
    index + 1,
    dateCell(item.pay_date),
    item.symbol,
    item.port_type,
    item.country,
    item.dividend_per_share,
    item.shares_held,
    item.tax_pct / 100,
    item.gross,
    item.tax,
    item.net,
  ]);
  const worksheet = utils.aoa_to_sheet([headers, ...rows], { cellDates: true, dateNF: DATE_FORMAT });
  const lastRow = rows.length + 1;

  worksheet['!cols'] = [
    { wch: 8 }, { wch: 13 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 13 },
    { wch: 13 }, { wch: 10 }, { wch: 16 }, { wch: 17 }, { wch: 17 },
  ];
  worksheet['!autofilter'] = { ref: `A1:K${lastRow}` };
  formatColumns(worksheet, ['B'], 2, lastRow, DATE_FORMAT);
  formatColumns(worksheet, ['F'], 2, lastRow, '"฿"#,##0.0000');
  formatColumns(worksheet, ['G'], 2, lastRow, '#,##0');
  formatColumns(worksheet, ['H'], 2, lastRow, '0.0%');
  formatColumns(worksheet, ['I', 'J', 'K'], 2, lastRow, CURRENCY_FORMAT);
  addTotalRow(worksheet, rows.length, `รวม ${rows.length} รายการ`, 'C', {
    I: sum(payments, (item) => item.gross),
    J: sum(payments, (item) => item.tax),
    K: sum(payments, (item) => item.net),
  });
  return worksheet;
}

function createStocksSheet(stocks: DividendStockExportItem[]): WorkSheet {
  const totalNet = sum(stocks, (item) => item.net);
  const headers = [
    'ลำดับ',
    'Symbol',
    'Port',
    'Country',
    'จำนวนครั้ง',
    'รับล่าสุด',
    'ยอดก่อนภาษี',
    'ภาษีหัก ณ ที่จ่าย',
    'รับจริง (Net)',
    'สัดส่วน (%)',
  ];
  const rows = stocks.map((item, index) => [
    index + 1,
    item.symbol,
    item.port_type,
    item.country,
    item.payments,
    dateCell(item.last_pay_date),
    item.gross,
    item.tax,
    item.net,
    totalNet > 0 ? item.net / totalNet : 0,
  ]);
  const worksheet = utils.aoa_to_sheet([headers, ...rows], { cellDates: true, dateNF: DATE_FORMAT });
  const lastRow = rows.length + 1;

  worksheet['!cols'] = [
    { wch: 8 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 12 },
    { wch: 13 }, { wch: 16 }, { wch: 17 }, { wch: 17 }, { wch: 12 },
  ];
  worksheet['!autofilter'] = { ref: `A1:J${lastRow}` };
  formatColumns(worksheet, ['E'], 2, lastRow, '#,##0');
  formatColumns(worksheet, ['F'], 2, lastRow, DATE_FORMAT);
  formatColumns(worksheet, ['G', 'H', 'I'], 2, lastRow, CURRENCY_FORMAT);
  formatColumns(worksheet, ['J'], 2, lastRow, '0.0%');
  addTotalRow(worksheet, rows.length, `รวม ${rows.length} หุ้น`, 'B', {
    G: sum(stocks, (item) => item.gross),
    H: sum(stocks, (item) => item.tax),
    I: totalNet,
  });
  return worksheet;
}

export function downloadDividendExcel({ payments, stocks, filterLabel }: DividendExcelInput) {
  const workbook = utils.book_new();
  workbook.Props = {
    Title: 'PORT_TRACK Dividend',
    Subject: `เงินปันผลที่ได้รับจริง · ${filterLabel}`,
    Author: 'PORT_TRACK',
    CreatedDate: new Date(),
  };
  utils.book_append_sheet(workbook, createPaymentsSheet(payments), 'Dividend Payments');
  utils.book_append_sheet(workbook, createStocksSheet(stocks), 'By Stock');

  saveWorkbook(workbook, `PORT_TRACK_Dividend_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function saveWorkbook(workbook: WorkBook, fileName: string) {
  const output = write(workbook, { type: 'array', bookType: 'xlsx', compression: true, cellStyles: true });
  const blob = new Blob([output], { type: MIME_XLSX });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
