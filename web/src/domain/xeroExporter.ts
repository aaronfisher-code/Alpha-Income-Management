import type { AccountPayment, EODDataPoint, Invoice, TillReportDataPoint } from '../types/domain';
import { formatDateAU, getMonthDates } from './rosterUtils';
import { formatCurrency } from './tillBalance';

function csvEscape(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function csvLine(cells: Array<string | number | null | undefined>): string {
  return cells.map(csvEscape).join(',');
}

/** Matches Java Double.toString(double) for finite numbers (e.g. 0 -> "0.0", 340 -> "340.0", 12.5 -> "12.5"). */
export function javaDoubleString(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid non-finite number: ${value}`);
  }
  const normalized = Object.is(value, -0) || value === 0 ? 0 : value;
  const s = String(normalized);
  if (s.includes('.') || s.includes('e') || s.includes('E')) return s;
  return `${s}.0`;
}

/** Exact decimal addition matching Java BigDecimal.valueOf(double) sums (scaled to 1e-6). */
function sumExactDecimals(values: number[]): number {
  let scaled = 0n;
  for (const v of values) {
    if (!Number.isFinite(v)) throw new Error(`Invalid non-finite number: ${v}`);
    scaled += BigInt(Math.round(v * 1_000_000));
  }
  return Number(scaled) / 1_000_000;
}

/** Java BigDecimal.divide(..., 2, RoundingMode.HALF_UP) matching XeroEodExporter.otcAverage. */
function halfUpScale2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.floor(Math.abs(value) * 100 + 0.5 + 1e-12)) / 100;
}

export function triggerBrowserDownload(filename: string, content: string | Uint8Array, mimeType: string) {
  const blob =
    typeof content === 'string'
      ? new Blob([content], { type: mimeType })
      : new Blob([content.buffer as ArrayBuffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Exact 31-column Xero EOD CSV exporter matching utils/XeroEodExporter.java byte-for-byte.
 */
export function buildXeroEodCsv(params: {
  storeId: number;
  yearMonth: string;
  eodPoints: EODDataPoint[];
  tillPoints: TillReportDataPoint[];
  isNonWorkingDay: (dateIso: string) => boolean;
  liveZEnabled: boolean;
}): string {
  const { storeId, yearMonth, eodPoints, tillPoints, isNonWorkingDay, liveZEnabled } = params;
  const dates = getMonthDates(yearMonth);
  const endOfMonthAU = formatDateAU(dates[dates.length - 1]);

  const eodByDate = new Map<string, EODDataPoint>();
  for (const e of eodPoints) {
    if (e.storeID !== storeId || !e.date.startsWith(yearMonth)) {
      throw new Error(`Export data does not match store ${storeId} and month ${yearMonth}`);
    }
    if (eodByDate.has(e.date)) {
      throw new Error(`Duplicate EOD entry for ${e.date}`);
    }
    for (const amt of [
      e.cashAmount,
      e.eftposAmount,
      e.amexAmount,
      e.googleSquareAmount,
      e.chequeAmount,
      e.stockOnHandAmount,
    ]) {
      if (!Number.isFinite(amt)) throw new Error(`Invalid EOD amount for ${e.date}`);
    }
    eodByDate.set(e.date, e);
  }

  const tillByDateKey = new Map<string, Map<string, TillReportDataPoint[]>>();
  for (const t of tillPoints) {
    if (t.storeID !== storeId || !t.assignedDate.startsWith(yearMonth)) {
      throw new Error(`Export data does not match store ${storeId} and month ${yearMonth}`);
    }
    if (!Number.isFinite(t.quantity)) throw new Error(`Invalid ${t.key} quantity for ${t.assignedDate}`);
    if (!Number.isFinite(t.amount)) throw new Error(`Invalid ${t.key} amount for ${t.assignedDate}`);
    let map = tillByDateKey.get(t.assignedDate);
    if (!map) {
      map = new Map();
      tillByDateKey.set(t.assignedDate, map);
    }
    const arr = map.get(t.key) || [];
    arr.push(t);
    map.set(t.key, arr);
  }

  const header = csvLine([
    '*ContactName',
    'Day Of Month',
    'Amount',
    'No. of scripts',
    'Total customers served',
    'Total Sales (#)',
    'Total Govt Contribution ($)',
    'Total Takings',
    'Gross Profit ($)',
    'Total GST Free Sales',
    '*InvoiceNumber',
    'Total GST Sales',
    '*InvoiceDate',
    '*DueDate',
    'Total GST Collected',
    '*Description',
    '*Quantity',
    '*UnitAmount',
    'Total OTC Sales (#)',
    'Avg. OTC  Sales Per Customer ($)',
    '*AccountCode',
    '*TaxType',
    'Z Dispense Govt Cont',
    'Stock on hand',
    'Scripts on file count',
    'SMS patients',
    'Clinical Interventions',
    'Medschecks',
    'Till Balance',
    'Running till Balance',
    'Notes',
  ]);

  const lines: string[] = [header];
  let runningBalance = 0;
  let runningBalanceKnown = true;

  for (let i = 0; i < dates.length; i++) {
    const dateIso = dates[i];
    const dayNum = i + 1;
    const dateAU = formatDateAU(dateIso);
    const invDateDigits = dateAU.replace(/\//g, '');
    const eod = eodByDate.get(dateIso);
    const daily = tillByDateKey.get(dateIso) ?? new Map<string, TillReportDataPoint[]>();

    const hasKey = (k: string) => (daily.get(k)?.length ?? 0) > 0;
    const sumAmount = (k: string) =>
      sumExactDecimals((daily.get(k) || []).map((r) => Number(r.amount || 0)));
    const sumQty = (k: string) =>
      sumExactDecimals((daily.get(k) || []).map((r) => Number(r.quantity || 0)));
    const metricVal = (k: string, isQty: boolean, zeroWhenAbsent: boolean) => {
      if (!hasKey(k) && !zeroWhenAbsent) return '';
      return javaDoubleString(isQty ? sumQty(k) : sumAmount(k));
    };

    if (liveZEnabled && hasKey('Script Count') !== hasKey('Govt Recovery')) {
      throw new Error(`Cannot export incomplete daily script totals for ${dateIso}. Refresh pharmacy data and try again.`);
    }

    const balanceApplies = Boolean(eod?.existsInDB) && !isNonWorkingDay(dateIso);
    if (liveZEnabled && balanceApplies && !hasKey('Total Takings')) {
      throw new Error(`Cannot export EOD data because no completed till report was found for ${dateIso}. Zero the till for that date.`);
    }

    const otcAvgRows = daily.get('Avg. OTC Sales Per Customer') || [];
    let otcAvgStr = '';
    if (otcAvgRows.length === 1) {
      otcAvgStr = javaDoubleString(sumAmount('Avg. OTC Sales Per Customer'));
    } else if (otcAvgRows.length > 1) {
      if (!hasKey('Total Sales-OTC Sales') || !hasKey('Total Customers Served')) {
        throw new Error(`Cannot calculate daily OTC average for ${dateIso}: sales or customer totals are missing.`);
      }
      const cust = sumQty('Total Customers Served');
      otcAvgStr = cust === 0 ? '0.0' : javaDoubleString(halfUpScale2(sumAmount('Total Sales-OTC Sales') / cust));
    }

    let tillBalStr = '';
    let runBalStr = '';
    if (balanceApplies) {
      if (hasKey('Total Takings') && eod) {
        const takings = sumAmount('Total Takings');
        const bal = sumExactDecimals([
          eod.cashAmount,
          eod.eftposAmount,
          eod.amexAmount,
          eod.googleSquareAmount,
          eod.chequeAmount,
          -takings,
        ]);
        tillBalStr = formatCurrency(bal);
        runningBalance = sumExactDecimals([runningBalance, bal]);
      } else {
        runningBalanceKnown = false;
      }
    }
    if (runningBalanceKnown) {
      runBalStr = formatCurrency(runningBalance);
    }

    const govtRecovery = sumAmount('Govt Recovery');

    const tenders: Array<{ name: string; suffix: string; amount: number; carryMetrics: boolean }> = [
      { name: 'Cash Income', suffix: 'c', amount: eod?.cashAmount ?? 0, carryMetrics: true },
      { name: 'Eftpos Income', suffix: 'e', amount: eod?.eftposAmount ?? 0, carryMetrics: false },
      { name: 'Amex Income', suffix: 'a', amount: eod?.amexAmount ?? 0, carryMetrics: false },
      { name: 'Google Square Income', suffix: 'gs', amount: eod?.googleSquareAmount ?? 0, carryMetrics: false },
      { name: 'Cheques Income', suffix: 'ch', amount: eod?.chequeAmount ?? 0, carryMetrics: false },
      { name: 'Medicare PBS (Ex GST)', suffix: 'me', amount: govtRecovery, carryMetrics: false },
    ];

    for (const t of tenders) {
      const hasAmount = t.amount !== 0;
      const amtStr = javaDoubleString(t.amount);
      const invNo = hasAmount ? `${invDateDigits}${t.suffix}` : '';
      const invDate = hasAmount ? dateAU : '';
      const dueDate = hasAmount ? endOfMonthAU : '';

      if (t.carryMetrics) {
        lines.push(
          csvLine([
            t.name,
            dayNum,
            amtStr,
            metricVal('Script Count', true, liveZEnabled),
            metricVal('Total Customers Served', true, false),
            metricVal('Total Sales', true, false),
            metricVal('Total Government Contribution', false, false),
            metricVal('Total Takings', false, false),
            metricVal('Gross Profit ($)', false, false),
            metricVal('Total GST Free Sales', true, false),
            invNo,
            metricVal('Total GST Sales', false, false),
            invDate,
            dueDate,
            metricVal('Total GST Collected', false, false),
            t.name,
            '1',
            amtStr,
            metricVal('Total Sales-OTC Sales', true, false),
            otcAvgStr,
            '200',
            'GST Free Income',
            metricVal('Govt Recovery', false, liveZEnabled),
            javaDoubleString(eod?.stockOnHandAmount ?? 0),
            String(Math.trunc(eod?.scriptsOnFile ?? 0)),
            String(Math.trunc(eod?.smsPatients ?? 0)),
            '',
            String(Math.trunc(eod?.medschecks ?? 0)),
            tillBalStr,
            runBalStr,
            eod?.notes ?? '',
          ])
        );
      } else {
        lines.push(
          csvLine([
            t.name,
            dayNum,
            amtStr,
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            invNo,
            '',
            invDate,
            dueDate,
            '',
            t.name,
            '1',
            amtStr,
            '',
            '',
            '200',
            'GST Free Income',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
          ])
        );
      }
    }
  }

  return lines.join('\r\n') + '\r\n';
}

/**
 * Exact 26-column Xero Account Payments CSV matching AccountPaymentsPageController.exportToXero().
 */
export function buildXeroAccountPaymentsCsv(payments: AccountPayment[]): string {
  const header =
    '*ContactName,EmailAddress,POAddressLine1,POAddressLine2,POAddressLine3,POAddressLine4,POCity,PORegion,POPostalCode,POCountry,*InvoiceNumber,*InvoiceDate,*DueDate,InventoryItemCode,*Description,*Quantity,*UnitAmount,Discount,*AccountCode,*TaxType,TrackingName1,TrackingOption1,TrackingName2,TrackingOption2,Currency,BrandingTheme';
  const rows = payments.map(
    (p) =>
      `${p.contactName ?? ''},,,,,,,,,,${p.invoiceNumber ?? ''},${formatDateAU(p.invDate)},${formatDateAU(p.dueDate)},,${p.description ?? ''},1,$${javaDoubleString(Number(p.unitAmount))},,${p.accountCode ?? ''},${p.taxRate ?? ''},,,,,,`
  );
  return [header, ...rows].join('\n') + '\n';
}

/**
 * Exact 23-column Xero Invoices CSV matching InvoiceEntryController.exportToXero().
 */
export function buildXeroInvoicesCsv(invoices: Invoice[]): string {
  const header =
    '*ContactName,EmailAddress,POAddressLine1,POAddressLine2,POAddressLine3,POAddressLine4,POCity,PORegion,POPostalCode,POCountry,*InvoiceNumber,*InvoiceDate,*DueDate,InventoryItemCode,Description,*Quantity,*UnitAmount,*AccountCode,*TaxType,TrackingName1,TrackingOption1,TrackingName2,TrackingOption2';
  const rows = invoices.map(
    (inv) =>
      `${inv.supplierName ?? ''},,,,,,,,,,${inv.invoiceNo ?? ''},${inv.invoiceDate ?? ''},${inv.dueDate ?? ''},,${inv.description || 'pharmacy stock'},1,$${javaDoubleString(Number(inv.unitAmount))},310,gst on expenses,`
  );
  return [header, ...rows].join('\n') + '\n';
}
