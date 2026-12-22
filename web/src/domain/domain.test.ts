import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  calculateTillBalances,
  findMissingTillCauseDate,
  findPreviousDuplicateEftpos,
  summarizeDayTillContext,
} from './tillBalance';
import {
  buildXeroAccountPaymentsCsv,
  buildXeroEodCsv,
  buildXeroInvoicesCsv,
} from './xeroExporter';
import {
  areAlternativeReferences,
  correlateSupplier,
  reconcileInvoiceRow,
  reconcileStatementRows,
  scoreSupplierMatch,
  validateScanInterval,
} from './reconciler';
import {
  computeRosterSummary,
  expandShiftsForDay,
  getLocalTodayIso,
  parseDateAU,
  shouldAutoSyncRangeFromZ,
} from './rosterUtils';
import { buildRosterExcelTsv } from './rosterExporter';
import { processWorkbookBuffer } from './excelImporter';
import { buildSmoothAreaPaths } from './bezierSpline';
import {
  buildMonthlySummary,
  buildMonthlySummaryFullTableTsv,
  buildMonthlySummaryOneLineTsv,
  computeGrowthFromTarget,
  computeTargetFromGrowth,
} from './calculations';
import type {
  AccountPayment,
  EODDataPoint,
  Invoice,
  LeaveRequest,
  Shift,
  Store,
  TillReportDataPoint,
  User,
} from '../types/domain';

describe('TillBalanceCalculator parity', () => {
  it('computes day and running balances and invalidates running balance after missing takings', () => {
    const eod: EODDataPoint[] = [
      { existsInDB: true, date: '2026-12-01', storeID: 1, cashAmount: 100, eftposAmount: 200, amexAmount: 0, googleSquareAmount: 0, chequeAmount: 0, medschecks: 0, stockOnHandAmount: 0, scriptsOnFile: 0, smsPatients: 0, tillBalance: 0, runningTillBalance: 0, notes: '' },
      { existsInDB: true, date: '2026-12-02', storeID: 1, cashAmount: 150, eftposAmount: 200, amexAmount: 0, googleSquareAmount: 0, chequeAmount: 0, medschecks: 0, stockOnHandAmount: 0, scriptsOnFile: 0, smsPatients: 0, tillBalance: 0, runningTillBalance: 0, notes: '' },
      { existsInDB: true, date: '2026-12-03', storeID: 1, cashAmount: 100, eftposAmount: 100, amexAmount: 0, googleSquareAmount: 0, chequeAmount: 0, medschecks: 0, stockOnHandAmount: 0, scriptsOnFile: 0, smsPatients: 0, tillBalance: 0, runningTillBalance: 0, notes: '' },
    ];
    const till: TillReportDataPoint[] = [
      { storeID: 1, assignedDate: '2026-12-01', key: 'Total Takings', quantity: 0, amount: 295.5 },
      { storeID: 1, assignedDate: '2026-12-03', key: 'Total Takings', quantity: 0, amount: 210.0 },
    ];

    const out = calculateTillBalances(eod, till, () => false);
    expect(out[0].tillBalance).toBe(4.5);
    expect(out[0].runningTillBalance).toBe(4.5);
    expect(out[0].runningTillBalanceAvailable).toBe(true);

    expect(out[1].tillTakingsAvailable).toBe(false);
    expect(out[1].runningTillBalanceAvailable).toBe(false);

    // Day 3 has its own tillBalance but running balance stays unavailable
    expect(out[2].tillBalance).toBe(-10);
    expect(out[2].tillTakingsAvailable).toBe(true);
    expect(out[2].runningTillBalanceAvailable).toBe(false);

    expect(findMissingTillCauseDate(out, '2026-12-01')).toBeNull();
    expect(findMissingTillCauseDate(out, '2026-12-02')).toBe('2026-12-02');
    expect(findMissingTillCauseDate(out, '2026-12-03')).toBe('2026-12-02');
  });

  it('flags exact-cent duplicate EFTPOS from prior trading day across closed days and zeros', () => {
    const base = {
      storeID: 1,
      cashAmount: 200,
      amexAmount: 0,
      googleSquareAmount: 0,
      chequeAmount: 0,
      medschecks: 0,
      stockOnHandAmount: 0,
      scriptsOnFile: 0,
      smsPatients: 0,
      tillBalance: 0,
      runningTillBalance: 0,
      notes: '',
    };
    const rows: EODDataPoint[] = [
      { ...base, existsInDB: true, date: '2026-12-18', eftposAmount: 3280.94 },
      { ...base, existsInDB: true, date: '2026-12-19', eftposAmount: 3178.4 },
      { ...base, existsInDB: false, date: '2026-12-20', eftposAmount: 0 }, // Closed Sunday
      { ...base, existsInDB: true, date: '2026-12-21', eftposAmount: 0 }, // Unsettled Monday
      { ...base, existsInDB: false, date: '2026-12-22', eftposAmount: 0 },
    ];

    // Monday entering Saturday's EFTPOS across closed Sunday triggers match
    expect(findPreviousDuplicateEftpos(rows, '2026-12-21', 3178.4)?.date).toBe('2026-12-19');
    // Entering $0.00 on an unsettled day never triggers
    expect(findPreviousDuplicateEftpos(rows, '2026-12-21', 0)).toBeNull();
    // 1-cent difference does not match
    expect(findPreviousDuplicateEftpos(rows, '2026-12-21', 3178.41)).toBeNull();
    // Tuesday skipping $0 Monday still catches accidental copy of Saturday
    expect(findPreviousDuplicateEftpos(rows, '2026-12-22', 3178.4)?.date).toBe('2026-12-19');
    // Older day (Friday) is not flagged when Saturday had a different non-zero amount
    expect(findPreviousDuplicateEftpos(rows, '2026-12-21', 3280.94)).toBeNull();
  });

  it('summarizes delayed-close and normal Z till-period context', () => {
    const till: TillReportDataPoint[] = [
      {
        storeID: 1,
        assignedDate: '2026-12-18',
        periodStartDate: '2026-12-17',
        periodEndDate: '2026-12-18',
        key: 'Total Takings',
        quantity: 0,
        amount: 3605.74,
      },
      {
        storeID: 1,
        assignedDate: '2026-12-19',
        periodStartDate: '2026-12-18',
        periodEndDate: '2026-12-21',
        key: 'Total Takings',
        quantity: 0,
        amount: 3448.4,
      },
    ];

    const normal = summarizeDayTillContext('2026-12-18', till);
    expect(normal.available).toBe(true);
    expect(normal.totalTakings).toBe(3605.74);
    expect(normal.closedAfterTradingDay).toBe(false);

    const delayed = summarizeDayTillContext('2026-12-19', till);
    expect(delayed.available).toBe(true);
    expect(delayed.totalTakings).toBe(3448.4);
    expect(delayed.periodEndDate).toBe('2026-12-21');
    expect(delayed.closedAfterTradingDay).toBe(true);

    const missing = summarizeDayTillContext('2026-12-20', till);
    expect(missing.available).toBe(false);
    expect(missing.closedAfterTradingDay).toBe(false);
  });
});

describe('XeroEodExporter 31-column CSV parity', () => {
  it('emits 31 columns, CRLF, 6 rows per day, and quotes commas/newlines', () => {
    const eod: EODDataPoint[] = [
      { existsInDB: true, date: '2026-02-01', storeID: 1, cashAmount: 120.5, eftposAmount: 300, amexAmount: 0, googleSquareAmount: 0, chequeAmount: 0, medschecks: 2, stockOnHandAmount: 10000, scriptsOnFile: 50, smsPatients: 10, tillBalance: 0, runningTillBalance: 0, notes: 'Check, "quoted"' },
    ];
    const till: TillReportDataPoint[] = [
      { storeID: 1, assignedDate: '2026-02-01', key: 'Total Takings', quantity: 0, amount: 420.5 },
      { storeID: 1, assignedDate: '2026-02-01', key: 'Script Count', quantity: 80, amount: 80 },
      { storeID: 1, assignedDate: '2026-02-01', key: 'Govt Recovery', quantity: 80, amount: 1500.25 },
    ];

    const csv = buildXeroEodCsv({
      storeId: 1,
      yearMonth: '2026-02',
      eodPoints: eod,
      tillPoints: till,
      isNonWorkingDay: (d) => d !== '2026-02-01',
      liveZEnabled: true,
    });

    const lines = csv.split('\r\n').filter(Boolean);
    // 1 header + 28 days * 6 rows
    expect(lines.length).toBe(1 + 28 * 6);
    expect(lines[0].split(',').length).toBe(31);
    expect(lines[0]).toContain('Avg. OTC  Sales Per Customer ($)');
    expect(lines[1]).toContain('"Check, ""quoted"""');
    expect(lines[1]).toContain('01022026c');
    expect(lines[6]).toContain('Medicare PBS (Ex GST)');
    expect(lines[6]).toContain('1500.25');
  });

  it('rejects incomplete live script totals when liveZEnabled=true', () => {
    expect(() =>
      buildXeroEodCsv({
        storeId: 1,
        yearMonth: '2026-02',
        eodPoints: [],
        tillPoints: [{ storeID: 1, assignedDate: '2026-02-01', key: 'Script Count', quantity: 10, amount: 10 }],
        isNonWorkingDay: () => true,
        liveZEnabled: true,
      })
    ).toThrow(/incomplete daily script totals/i);
  });

  it('emits 26-column Account Payments CSV and 23-column Invoices CSV matching JavaFX', () => {
    const payments: AccountPayment[] = [
      {
        contactID: 1,
        contactName: 'LanternPay',
        storeID: 1,
        invoiceNumber: 'LP-100',
        invDate: '2026-11-05',
        dueDate: '2026-11-30',
        description: 'Claim payout',
        quantity: 1,
        unitAmount: 250,
        accountAdjusted: false,
        accountCode: '200',
        taxRate: 'GST Free Income',
      },
    ];
    const apLines = buildXeroAccountPaymentsCsv(payments).trimEnd().split('\n');
    expect(apLines[0].split(',').length).toBe(26);
    expect(apLines[1]).toBe('LanternPay,,,,,,,,,,LP-100,05/11/2026,30/11/2026,,Claim payout,1,$250.0,,200,GST Free Income,,,,,,');

    const invs: Invoice[] = [
      {
        supplierName: 'Symbion Pty Ltd',
        storeID: 1,
        supplierID: 11,
        invoiceNo: '223810866',
        invoiceDate: '2026-11-04',
        dueDate: '2026-12-04',
        description: 'pharmacy stock',
        quantity: 1,
        unitAmount: 1420.5,
        importedInvoiceAmount: 1420.5,
        variance: 0,
        credits: 0,
        totalAfterCredits: 1420.5,
        notes: '',
        invoiceExists: true,
        importExists: true,
        creditExists: false,
      },
    ];
    const invLines = buildXeroInvoicesCsv(invs).trimEnd().split('\n');
    expect(invLines[0].split(',').length).toBe(23);
    expect(invLines[1]).toBe('Symbion Pty Ltd,,,,,,,,,,223810866,2026-11-04,2026-12-04,,pharmacy stock,1,$1420.5,310,gst on expenses,');
  });
});

describe('SupplierMatcher, InvoiceReconciler, StatementReconciler', () => {
  it('enforces DCO branch separation and CH2 alias matching', () => {
    expect(scoreSupplierMatch('DCO Bendigo', 'Direct Chemist Outlet Bendigo Pharmacy')).toBe(1.0);
    expect(scoreSupplierMatch('DCO Bendigo', 'Direct Chemist Outlet Geelong')).toBe(0.0);
    expect(scoreSupplierMatch('CH2', 'Clifford Hallam Healthcare Pty Ltd')).toBeGreaterThanOrEqual(0.95);
    expect(areAlternativeReferences('INV-001234', '001234')).toBe(true);
    expect(areAlternativeReferences('A1234', 'B1234')).toBe(false);
  });

  it('correlates CH2 to Clifford Hallam Healthcare and reconciles within 20c tolerance', () => {
    const correlated = correlateSupplier(
      {
        sourceFile: 'f.pdf',
        supplierName: 'CH2',
        invoiceNo: '77299',
        invoiceDate: '2026-12-08',
        dueDate: '2027-01-07',
        documentType: 'INVOICE',
        amountCents: 65015,
        fieldConfidences: { supplier: 0.96, reference: 0.98, date: 0.95, type: 0.99, amount: 0.97 },
      },
      [{ contactID: 3, supplierName: 'Clifford Hallam Healthcare', storeID: 1 }]
    );
    expect(correlated.supplierName).toBe('Clifford Hallam Healthcare');

    const candidate: Invoice = {
      supplierName: 'Clifford Hallam Healthcare',
      storeID: 1,
      supplierID: 3,
      invoiceNo: 'INV-77299',
      invoiceDate: '2026-12-08',
      dueDate: '2027-01-07',
      description: 'pharmacy stock',
      quantity: 1,
      unitAmount: 650,
      importedInvoiceAmount: 650,
      variance: 0,
      credits: 0,
      totalAfterCredits: 650,
      notes: '',
      invoiceExists: false,
      importExists: true,
      creditExists: false,
    };

    const rec = reconcileInvoiceRow(
      { rowKey: '1', batchId: 1, documentId: 1, rowIndex: 0, sourceFile: 'f.pdf', scanned: correlated, notes: '' },
      [candidate]
    );
    expect(rec.status).toBe('WITHIN_TOLERANCE');
    expect(rec.varianceCents).toBe(15);
  });

  it('flags duplicate statement matches as AMBIGUOUS when sharing one entered invoice', () => {
    const rowBase = {
      batchId: 1,
      documentId: 1,
      sourceFile: 's.pdf',
      notes: '',
      scanned: {
        sourceFile: 's.pdf',
        supplierName: 'Symbion',
        invoiceNo: '1001',
        invoiceDate: '2026-12-01',
        dueDate: null,
        documentType: 'INVOICE' as const,
        amountCents: 10000,
        fieldConfidences: { supplier: 0.99, reference: 0.99, date: 0.99, type: 0.99, amount: 0.99 },
      },
    };
    const res = reconcileStatementRows(
      [
        { ...rowBase, rowKey: 'r0', rowIndex: 0 },
        { ...rowBase, rowKey: 'r1', rowIndex: 1 },
      ],
      {
        enteredRows: [rowBase.scanned],
        pendingDocuments: 0,
        enteredInvoices: [{ documentId: 5, rowIndex: 0, values: rowBase.scanned, notes: '' }],
      }
    );
    expect(res[0].status).toBe('AMBIGUOUS');
    expect(res[1].status).toBe('AMBIGUOUS');
  });

  it('validates ScanInterval bounds (5 min to 365 days)', () => {
    expect(validateScanInterval(4, 'MINUTES')).not.toBeNull();
    expect(validateScanInterval(5, 'MINUTES')).toBeNull();
    expect(validateScanInterval(365, 'DAYS')).toBeNull();
    expect(validateScanInterval(366, 'DAYS')).not.toBeNull();
  });
});

describe('RosterUtils leave clamping & shift expansion', () => {
  it('splits a shift around a mid-day leave request into 3 segments and computes dayDuration', () => {
    const store: Store = { storeID: 1, storeName: 'Test', storeHours: 8 };
    const shift: Shift = {
      shiftID: 1,
      storeID: 1,
      userID: 1,
      shiftStartTime: '09:00:00',
      shiftEndTime: '17:00:00',
      shiftStartDate: '2026-12-07',
      shiftEndDate: null,
      thirtyMinBreaks: 1,
      tenMinBreaks: 0,
      repeating: true,
      daysPerRepeat: 7,
    };
    const leave: LeaveRequest = {
      leaveID: 1,
      storeID: 1,
      userID: 1,
      employeeFirstName: 'Local',
      employeeLastName: 'Admin',
      employeeRole: 'Pharmacist',
      fromDate: '2026-12-14 11:00:00',
      toDate: '2026-12-14 13:00:00',
      leaveType: 'Annual Leave',
      leaveReason: 'Appt',
    };

    const segments = expandShiftsForDay('2026-12-14', [shift], [], [leave]);
    expect(segments.map((s) => `${s.startTime}-${s.endTime}:${s.onLeave}`)).toEqual([
      '09:00:00-11:00:00:false',
      '11:00:00-13:00:00:true',
      '13:00:00-17:00:00:false',
    ]);

    const summary = computeRosterSummary(store, ['2026-12-14'], [shift], [], [leave]);
    expect(summary.openDays).toBe(1);
    expect(summary.dayDurations.get('2026-12-14')).toBe(1);
    expect(parseDateAU('9/12', 2026)).toBe('2026-12-09');
  });

  it('decides Z auto-sync eligibility for finalized vs active/recent months', () => {
    expect(getLocalTodayIso(new Date(2026, 11, 23, 10, 15, 0))).toBe('2026-12-23');

    // Empty cache always auto-syncs regardless of how old the month is
    expect(shouldAutoSyncRangeFromZ('2026-01-31', false, '2026-12-23')).toBe(true);

    // Current month and future end dates auto-sync
    expect(shouldAutoSyncRangeFromZ('2026-12-31', true, '2026-12-23')).toBe(true);
    expect(shouldAutoSyncRangeFromZ('2026-12-23', true, '2026-12-23')).toBe(true);

    // 2-day grace window after month-end still auto-syncs to capture delayed closes
    expect(shouldAutoSyncRangeFromZ('2026-11-30', true, '2026-12-01')).toBe(true);
    expect(shouldAutoSyncRangeFromZ('2026-11-30', true, '2026-12-02')).toBe(true);

    // Beyond 2 days past month-end with cached rows skips automatic live Z sync
    expect(shouldAutoSyncRangeFromZ('2026-11-30', true, '2026-12-03')).toBe(false);
    expect(shouldAutoSyncRangeFromZ('2026-11-30', true, '2026-12-23')).toBe(false);
  });
});

describe('CurvedFittedAreaChart spline & Target/Monthly math', () => {
  it('builds cubic bezier SVG paths and computes bidirectional target math', () => {
    const { strokePath, fillPath } = buildSmoothAreaPaths(
      [
        { x: 0, y: 100 },
        { x: 50, y: 60 },
        { x: 100, y: 80 },
      ],
      200
    );
    expect(strokePath).toContain('C ');
    expect(fillPath.endsWith('Z')).toBe(true);
    expect(computeTargetFromGrowth(100, 12)).toBe(112);
    expect(computeGrowthFromTarget(100, 112)).toBe(12);

    const summary = buildMonthlySummary({
      yearMonth: '2026-12',
      eodPoints: [],
      tillPoints: [{ storeID: 1, assignedDate: '2026-12-01', key: 'Gross Profit ($)', quantity: 0, amount: 1200 }],
      budget: null,
      dayDurations: new Map([['2026-12-01', 1]]),
      openDuration: 1,
    });
    expect(summary.rows.length).toBe(31);
    expect(summary.totalsRow.gpDollar).toBe(1200);

    const fullTsv = buildMonthlySummaryFullTableTsv(summary.rows, summary.totalsRow, summary.averagesRow);
    expect(fullTsv).toContain('Total Income (In-store sales only)\tGP $\tGP %');
    expect(fullTsv).toContain('\nTotal\t1.00\t');
    expect(fullTsv).toContain('\nAverage\t1.00\t');

    const oneLine = buildMonthlySummaryOneLineTsv({
      yearMonth: '2026-12',
      totalsRow: summary.totalsRow,
      averagesRow: summary.averagesRow,
      openDays: 1,
      eodPoints: [],
      tillPoints: [],
      basData: null,
      budget: null,
      accountPayments: [],
      invoices: [],
    });
    expect(oneLine.startsWith('\t')).toBe(true);
    expect(oneLine.endsWith('\r\n')).toBe(true);
    expect(oneLine.slice(0, -2).split('\t').length).toBe(40);
  });

  it('builds 10-column Roster Excel TSV and parses WorkbookProcessor invoice XLS', () => {
    const user: User = {
      userID: 10,
      first_name: 'Aaron',
      last_name: 'Fisher',
      nickname: 'Aaron',
      role: 'Pharmacist',
      username: '10',
      password: '',
      inactiveDate: null,
      textColour: '#fff',
      bgColour: '#000',
    };
    const shift: Shift = {
      shiftID: 1,
      storeID: 1,
      userID: 10,
      shiftStartTime: '09:00:00',
      shiftEndTime: '17:30:00',
      shiftStartDate: '2026-11-03',
      shiftEndDate: null,
      thirtyMinBreaks: 1,
      tenMinBreaks: 2,
      repeating: false,
      daysPerRepeat: 0,
    };
    const tsv = buildRosterExcelTsv({
      yearMonth: '2026-11',
      users: [user],
      shifts: [shift],
      modifications: [],
      leaves: [],
      specialDates: [{ eventDate: '2026-11-03', storeStatus: 'Public Holiday', note: 'Melbourne Cup' }],
    });
    const lines = tsv.split('\n');
    expect(lines[0]).toBe('Date\tUserID\tName\tStartTime\tFinishTime\tTotal Hours\t30min Breaks\t10min Breaks\tPublicHoliday\tLeaveType');
    expect(lines[1]).toBe('03/11/2026\t10\tAaron Fisher\t09:00\t17:30\t8.50\t1\t2\tYes\t');

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Order Invoices List'],
      [],
      ['INV-9001', '', '', '', '', '', '', '', '$1,234.56'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xls' }) as ArrayBuffer;
    const processed = processWorkbookBuffer(new Uint8Array(buf));
    expect(processed.workbookType).toBe('ORDER_INVOICES_LIST_DATA_ONLY');
    expect(processed.dataPoints).toEqual([
      { assignedDate: null, category: 'INV-9001', subCategory: '', quantity: 0, amount: 1234.56 },
    ]);
  });
});
