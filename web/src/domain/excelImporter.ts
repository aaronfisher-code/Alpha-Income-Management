import * as XLSX from 'xlsx';
import type { CellDataPoint, TillReportDataPoint } from '../types/domain';
import { javaDoubleString } from './xeroExporter';

export type WorkbookType =
  | 'DAILY_SCRIPT_TOTALS'
  | 'ORDER_INVOICES_LIST_DATA_ONLY'
  | 'ORDER_INVOICES_LIST_DEFAULT'
  | 'TILL_SUMMARY';

export interface ProcessedWorkbook {
  workbookType: WorkbookType;
  periodStart: string | null; // YYYY-MM-DDTHH:mm
  periodEnd: string | null;   // YYYY-MM-DDTHH:mm
  periodStartDate: string | null; // YYYY-MM-DD
  periodEndDate: string | null;   // YYYY-MM-DD
  dataPoints: CellDataPoint[];
}

function getRawCell(sheet: XLSX.WorkSheet, row: number, col: number): XLSX.CellObject | undefined {
  const addr = XLSX.utils.encode_cell({ r: row, c: col });
  return sheet[addr] as XLSX.CellObject | undefined;
}

function getRealCell(sheet: XLSX.WorkSheet, row: number, col: number): XLSX.CellObject | undefined {
  const merges = sheet['!merges'] ?? [];
  for (const range of merges) {
    if (row >= range.s.r && row <= range.e.r && col >= range.s.c && col <= range.e.c) {
      return getRawCell(sheet, range.s.r, range.s.c);
    }
  }
  return getRawCell(sheet, row, col);
}

function cellToString(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.t === 'z' || cell.v === undefined || cell.v === null) return '';
  if (cell.t === 's') return String(cell.v);
  if (cell.t === 'n') return javaDoubleString(Number(cell.v));
  if (cell.t === 'b') return String(Boolean(cell.v));
  if (cell.f) return String(cell.f);
  return String(cell.v);
}

function cellToNumeric(cell: XLSX.CellObject | undefined): number | null {
  if (!cell || cell.t === 'z' || cell.v === undefined || cell.v === null) return null;
  if (cell.t === 'n' && Number.isFinite(Number(cell.v))) return Number(cell.v);
  return null;
}

function cellContainsText(sheet: XLSX.WorkSheet, row: number, col: number, expected: string): boolean {
  const cell = getRawCell(sheet, row, col);
  if (!cell || cell.t !== 's') return false;
  return String(cell.v).trim().toLowerCase() === expected.toLowerCase();
}

function parseDdMmYyyyHhMm(text: string): { isoDateTime: string; isoDate: string } | null {
  const m = text.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/);
  if (!m) return null;
  const [, dd, mm, yyyy, hh, min] = m;
  const isoDate = `${yyyy}-${mm}-${dd}`;
  return { isoDateTime: `${isoDate}T${hh}:${min}`, isoDate };
}

function excelCellToIsoDate(cell: XLSX.CellObject | undefined): string | null {
  if (!cell || cell.v === undefined || cell.v === null) return null;
  if (cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    const d = cell.v;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  if (typeof cell.v === 'number') {
    const parsed = XLSX.SSF.parse_date_code(cell.v);
    if (!parsed) return null;
    return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
  }
  return null;
}

function getSheetBounds(sheet: XLSX.WorkSheet): { maxRow: number; maxCol: number } {
  const ref = sheet['!ref'];
  if (!ref) return { maxRow: -1, maxCol: -1 };
  const range = XLSX.utils.decode_range(ref);
  return { maxRow: range.e.r, maxCol: range.e.c };
}

/**
 * Exact browser/Node port of utils/WorkbookProcessor.java supporting all 4 Z-Office XLS formats:
 * TILL_SUMMARY, DAILY_SCRIPT_TOTALS, ORDER_INVOICES_LIST_DATA_ONLY, ORDER_INVOICES_LIST_DEFAULT.
 */
export function processWorkbookBuffer(buf: ArrayBuffer | Uint8Array): ProcessedWorkbook {
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) {
    throw new Error('Invalid report type');
  }

  let workbookType: WorkbookType;
  if (cellContainsText(sheet, 1, 1, 'Daily Script Totals')) {
    workbookType = 'DAILY_SCRIPT_TOTALS';
  } else if (cellContainsText(sheet, 0, 0, 'Order Invoices List')) {
    workbookType = 'ORDER_INVOICES_LIST_DATA_ONLY';
  } else if (cellContainsText(sheet, 1, 1, 'Order Invoices List')) {
    workbookType = 'ORDER_INVOICES_LIST_DEFAULT';
  } else if (cellContainsText(sheet, 7, 1, 'Till Summary')) {
    workbookType = 'TILL_SUMMARY';
  } else {
    throw new Error('Invalid report type');
  }

  const dataPoints: CellDataPoint[] = [];
  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  let periodStartDate: string | null = null;
  let periodEndDate: string | null = null;
  const { maxRow, maxCol } = getSheetBounds(sheet);

  if (workbookType === 'TILL_SUMMARY') {
    const tillPeriodCell = cellToString(getRawCell(sheet, 3, 4));
    let dateRange = tillPeriodCell;
    if (tillPeriodCell.includes('(') && tillPeriodCell.includes(')')) {
      dateRange = tillPeriodCell.slice(tillPeriodCell.indexOf('(') + 1, tillPeriodCell.indexOf(')'));
    }
    const parts = dateRange.split(' to ');
    if (parts.length === 2) {
      const s = parseDdMmYyyyHhMm(parts[0]);
      const e = parseDdMmYyyyHhMm(parts[1]);
      if (s && e) {
        periodStart = s.isoDateTime;
        periodEnd = e.isoDateTime;
        periodStartDate = s.isoDate;
        periodEndDate = e.isoDate;

        // Count non-blank columns across rows >= 7 matching WorkbookProcessor.java:100-144
        const columnCounts = new Map<number, number>();
        for (let r = 7; r <= maxRow; r++) {
          let lastCountedValue: string | null = null;
          for (let c = 0; c <= maxCol; c++) {
            const cell = getRawCell(sheet, r, c);
            if (cell && cell.t !== 'z' && cell.v !== undefined && cell.v !== null && cellToString(cell) !== '') {
              const currentValue = cellToString(cell).trim();
              if (lastCountedValue !== null && lastCountedValue === currentValue) {
                continue;
              }
              columnCounts.set(c, (columnCounts.get(c) ?? 0) + 1);
              lastCountedValue = currentValue;
            } else {
              lastCountedValue = null;
            }
          }
        }

        if (columnCounts.size >= 4) {
          const topColumns = Array.from(columnCounts.entries())
            .sort((a, b) => b[1] - a[1] || a[0] - b[0])
            .slice(0, 4)
            .map(([colIdx]) => colIdx)
            .sort((a, b) => a - b);

          const [categoryIndex, subcategoryIndex, quantityIndex, amountIndex] = topColumns;
          let category = '';

          for (let r = 7; r <= maxRow; r++) {
            let subCategory = '';
            let quantity = 0;
            let amount = 0;
            let dataCheck = false;

            for (let c = categoryIndex; c < subcategoryIndex; c++) {
              const cell = getRawCell(sheet, r, c);
              if (cell && cell.t === 's') {
                category = String(cell.v);
                break;
              }
            }
            for (let c = subcategoryIndex; c < quantityIndex; c++) {
              const cell = getRawCell(sheet, r, c);
              if (cell && cell.t === 's') {
                subCategory = String(cell.v);
                break;
              }
            }
            for (let c = quantityIndex; c < amountIndex; c++) {
              const num = cellToNumeric(getRawCell(sheet, r, c));
              if (num !== null) {
                quantity = num;
                dataCheck = true;
                break;
              }
            }
            for (let c = amountIndex; c <= maxCol; c++) {
              const num = cellToNumeric(getRawCell(sheet, r, c));
              if (num !== null) {
                amount = num;
                dataCheck = true;
                break;
              }
            }

            if (dataCheck) {
              dataPoints.push({
                assignedDate: null,
                category,
                subCategory,
                quantity,
                amount,
              });
            }
          }
        }
      }
    }
  } else if (workbookType === 'DAILY_SCRIPT_TOTALS') {
    for (let r = 16; r <= maxRow; r++) {
      const dateCell = getRawCell(sheet, r, 1);
      const isoDate = excelCellToIsoDate(dateCell);
      if (!isoDate) continue;
      const scriptQty = cellToNumeric(getRawCell(sheet, r, 5));
      const govtAmt = cellToNumeric(getRawCell(sheet, r, 14));
      if (scriptQty === null || govtAmt === null) continue;
      dataPoints.push({
        assignedDate: isoDate,
        category: 'Script Count',
        subCategory: '',
        quantity: scriptQty,
        amount: 0,
      });
      dataPoints.push({
        assignedDate: isoDate,
        category: 'Govt Recovery',
        subCategory: '',
        quantity: 0,
        amount: govtAmt,
      });
    }
  } else {
    const startRow = workbookType === 'ORDER_INVOICES_LIST_DATA_ONLY' ? 2 : 7;
    const invCol = workbookType === 'ORDER_INVOICES_LIST_DATA_ONLY' ? 0 : 1;
    const amtCol = workbookType === 'ORDER_INVOICES_LIST_DATA_ONLY' ? 8 : 19;
    const handleMerged = workbookType === 'ORDER_INVOICES_LIST_DEFAULT';

    for (let r = startRow; r <= maxRow; r++) {
      const invCell = handleMerged ? getRealCell(sheet, r, invCol) : getRawCell(sheet, r, invCol);
      const amtCell = handleMerged ? getRealCell(sheet, r, amtCol) : getRawCell(sheet, r, amtCol);
      if (!invCell || !amtCell) continue;
      const invoiceNumber = cellToString(invCell);
      const rawAmountStr = cellToString(amtCell).replace(/[$,]/g, '').trim();
      if (!rawAmountStr) continue;
      const actualAmount = Number(rawAmountStr);
      if (!Number.isFinite(actualAmount)) continue;
      dataPoints.push({
        assignedDate: null,
        category: invoiceNumber,
        subCategory: '',
        quantity: 0,
        amount: actualAmount,
      });
    }
  }

  return { workbookType, periodStart, periodEnd, periodStartDate, periodEndDate, dataPoints };
}

/** Converts ProcessedWorkbook dataPoints into TillReportDataPoint[] matching TillReportDataPoint.java:24-32. */
export function buildTillReportDataPoints(
  wp: ProcessedWorkbook,
  targetDateIso: string,
  storeId: number
): TillReportDataPoint[] {
  return wp.dataPoints.map((cdp) => ({
    storeID: storeId,
    assignedDate: cdp.assignedDate ?? targetDateIso,
    periodStartDate: wp.periodStartDate,
    periodEndDate: wp.periodEndDate,
    key: cdp.category + (cdp.subCategory ? `-${cdp.subCategory}` : ''),
    quantity: cdp.quantity,
    amount: cdp.amount,
  }));
}

export async function parseTillReportExcelFiles(
  files: File[],
  storeId: number,
  targetDateIso: string
): Promise<TillReportDataPoint[]> {
  const results: TillReportDataPoint[] = [];
  for (const file of files) {
    const buf = await file.arrayBuffer();
    const wp = processWorkbookBuffer(buf);
    results.push(...buildTillReportDataPoints(wp, targetDateIso, storeId));
  }
  return results;
}

export async function parseInvoiceImportExcelFiles(
  files: File[],
  _fallbackDateIso: string
): Promise<CellDataPoint[]> {
  const results: CellDataPoint[] = [];
  for (const file of files) {
    const buf = await file.arrayBuffer();
    const wp = processWorkbookBuffer(buf);
    results.push(...wp.dataPoints);
  }
  return results;
}
