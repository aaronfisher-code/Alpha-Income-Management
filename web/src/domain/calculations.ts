import type {
  AccountPayment,
  BASCheckerDataPoint,
  BudgetAndExpensesDataPoint,
  DBTargetDatapoint,
  EODDataPoint,
  Invoice,
  MonthlySummaryDataPoint,
  TargetDataPoint,
  TargetNameKey,
  TillReportDataPoint,
} from '../types/domain';
import { formatDateAU, getMonthDates } from './rosterUtils';
import { formatCurrency } from './tillBalance';
import { javaDoubleString } from './xeroExporter';

function sumTillAmount(tillPoints: TillReportDataPoint[], dateIso: string, key: string): number {
  return tillPoints
    .filter((t) => t.assignedDate === dateIso && t.key === key)
    .reduce((acc, r) => acc + Number(r.amount || 0), 0);
}

function sumTillQuantity(tillPoints: TillReportDataPoint[], dateIso: string, key: string): number {
  return tillPoints
    .filter((t) => t.assignedDate === dateIso && t.key === key)
    .reduce((acc, r) => acc + Number(r.quantity || 0), 0);
}

function fmtUsd(value: number): string {
  if (!Number.isFinite(value)) return 'NaN';
  return formatCurrency(value);
}

function parseFormattedUsd(text: string): number {
  return Number(text.replace(/[$,]/g, ''));
}

/**
 * Computes Monthly Summary daily rows + Total row + Average row matching
 * models/MonthlySummaryDataPoint.java & controllers/MonthlySummaryController.java.
 */
export function buildMonthlySummary(params: {
  yearMonth: string;
  eodPoints: EODDataPoint[];
  tillPoints: TillReportDataPoint[];
  budget: BudgetAndExpensesDataPoint | null;
  dayDurations: Map<string, number>;
  openDuration: number;
  openDays?: number;
}): {
  rows: MonthlySummaryDataPoint[];
  totalsRow: MonthlySummaryDataPoint;
  averagesRow: MonthlySummaryDataPoint;
} {
  const { yearMonth, eodPoints, tillPoints, budget, dayDurations, openDuration } = params;
  const dates = getMonthDates(yearMonth);
  const totalDays = dates.length;
  const openDays =
    params.openDays ??
    dates.reduce((acc, d) => acc + ((dayDurations.get(d) ?? 0) > 0 ? 1 : 0), 0);

  const monthlyRent = budget ? Number(budget.monthlyRent || 0) : 0;
  const monthlyBuildingOutgoings = budget ? Number(budget.buildingOutgoings || 0) : 0;
  const dailyOutgoing = budget ? Number(budget.dailyOutgoings || 0) : 0;
  const monthlyWages = budget ? Number(budget.monthlyWages || 0) : 0;

  const rows: MonthlySummaryDataPoint[] = [];

  for (const dateIso of dates) {
    const dayDuration = dayDurations.get(dateIso) ?? 0;
    const workingDay = dayDuration > 0;

    let noOfScripts = 0;
    let noOfCustomers = 0;
    let noOfItems = 0;
    let noOfOtcItems = 0;
    let otcDollarPerCustomer = 0;
    let govtRecovery = 0;
    let grossProfitDollars = 0;
    let totalGovtContribution = 0;
    let totalTakings = 0;
    let totalTakingsAvailable = false;

    for (const t of tillPoints) {
      if (t.assignedDate !== dateIso) continue;
      if (t.key === 'Script Count') noOfScripts = Number(t.quantity || 0);
      if (t.key === 'Total Customers Served') noOfCustomers = Number(t.quantity || 0);
      if (t.key === 'Total Sales') noOfItems = Number(t.quantity || 0);
      if (t.key === 'Total Sales-OTC Sales') noOfOtcItems = Number(t.quantity || 0);
      if (t.key === 'Avg. OTC Sales Per Customer') otcDollarPerCustomer = Number(t.amount || 0);
      if (t.key === 'Govt Recovery') govtRecovery = Number(t.amount || 0);
      if (t.key === 'Gross Profit ($)') grossProfitDollars = Number(t.amount || 0);
      if (t.key === 'Total Government Contribution') totalGovtContribution = Number(t.amount || 0);
      if (t.key === 'Total Takings') {
        totalTakingsAvailable = true;
        totalTakings += Number(t.amount || 0);
      }
    }

    let totalIncome = govtRecovery;
    let eodAvailable = false;
    let tillBalance = 0;
    let tillBalanceAvailable = true;

    for (const e of eodPoints) {
      if (e.date !== dateIso) continue;
      eodAvailable = true;
      const tenders =
        Number(e.cashAmount || 0) +
        Number(e.amexAmount || 0) +
        Number(e.chequeAmount || 0) +
        Number(e.eftposAmount || 0) +
        Number(e.googleSquareAmount || 0);
      totalIncome = tenders + govtRecovery;
      if (totalTakingsAvailable && workingDay) {
        tillBalance = tenders - totalTakings;
      } else {
        tillBalanceAvailable = false;
      }
    }
    if (!eodAvailable || !workingDay) {
      tillBalanceAvailable = false;
    }

    const itemsPerCustomer = noOfCustomers === 0 ? 0 : noOfItems / noOfCustomers;
    const otcPerCustomer = noOfCustomers === 0 ? 0 : noOfOtcItems / noOfCustomers;
    const dollarPerCustomer = noOfCustomers === 0 ? 0 : totalIncome / noOfCustomers;
    const gpDollar = grossProfitDollars + govtRecovery - totalGovtContribution;
    const gpRatio = totalIncome === 0 ? Number.NaN : gpDollar / totalIncome;
    const gpPercent = Number.isNaN(gpRatio) ? Number.NaN : gpRatio * 100;

    const rent = openDuration > 0 ? ((monthlyRent + monthlyBuildingOutgoings) / openDuration) * dayDuration : 0;
    const outgoings = openDuration > 0 ? ((dailyOutgoing * totalDays) / openDuration) * dayDuration : 0;
    const wages = openDuration > 0 ? (monthlyWages / openDuration) * dayDuration : 0;
    const zReportProfit = gpDollar - rent - wages;

    let runningZProfit = zReportProfit;
    let runningTillBalance = 0;
    let runningTillBalanceAvailable = true;
    if (tillBalanceAvailable) {
      runningTillBalance += tillBalance;
    } else if (workingDay) {
      runningTillBalanceAvailable = false;
    }
    for (const prev of rows) {
      runningZProfit += prev.zReportProfit;
      if (runningTillBalanceAvailable && prev.runningTillBalanceAvailable) {
        runningTillBalance += prev.tillBalance;
      } else {
        runningTillBalanceAvailable = false;
      }
    }

    rows.push({
      date: dateIso,
      dayDuration,
      noOfScripts,
      noOfCustomers,
      noOfItems,
      noOfOtcItems,
      itemsPerCustomer,
      otcPerCustomer,
      dollarPerCustomer,
      otcDollarPerCustomer,
      totalIncome,
      gpDollar,
      gpPercent,
      rent,
      wages,
      outgoings,
      zReportProfit,
      runningZProfit,
      tillBalance,
      runningTillBalance,
      tillBalanceAvailable,
      runningTillBalanceAvailable,
    });
  }

  const sum = (fn: (r: MonthlySummaryDataPoint) => number) =>
    rows.reduce((acc, r) => acc + fn(r), 0);

  const totDur = sum((r) => r.dayDuration);
  const totScripts = sum((r) => r.noOfScripts);
  const totCustomers = sum((r) => r.noOfCustomers);
  const totItems = sum((r) => r.noOfItems);
  const totOtc = sum((r) => r.noOfOtcItems);
  const totIncome = sum((r) => r.totalIncome);
  const totGp = sum((r) => r.gpDollar);
  const totRent = sum((r) => r.rent);
  const totWages = sum((r) => r.wages);
  const totOutgoings = sum((r) => r.outgoings);
  const totProfit = sum((r) => r.zReportProfit);
  const totTill = sum((r) => r.tillBalance);
  const allTillAvailable = rows.every((r) => r.tillBalanceAvailable);

  const totalsRow: MonthlySummaryDataPoint = {
    date: 'Total',
    dayDuration: totDur,
    noOfScripts: totScripts,
    noOfCustomers: totCustomers,
    noOfItems: totItems,
    noOfOtcItems: totOtc,
    itemsPerCustomer: Number.NaN,
    otcPerCustomer: Number.NaN,
    dollarPerCustomer: Number.NaN,
    otcDollarPerCustomer: Number.NaN,
    totalIncome: totIncome,
    gpDollar: totGp,
    gpPercent: Number.NaN,
    rent: totRent,
    wages: totWages,
    outgoings: totOutgoings,
    zReportProfit: totProfit,
    runningZProfit: Number.NaN,
    tillBalance: totTill,
    runningTillBalance: Number.NaN,
    tillBalanceAvailable: allTillAvailable,
    runningTillBalanceAvailable: false,
  };

  const denom = openDays;
  const gpSamples = rows
    .map((r) => r.gpPercent)
    .filter((v) => !Number.isNaN(v) && v !== 0);
  const avgGpPercent =
    gpSamples.length > 0 ? gpSamples.reduce((a, b) => a + b, 0) / gpSamples.length : Number.NaN;

  const averagesRow: MonthlySummaryDataPoint = {
    date: 'Average',
    dayDuration: denom > 0 ? totDur / denom : 0,
    noOfScripts: denom > 0 ? totScripts / denom : 0,
    noOfCustomers: denom > 0 ? totCustomers / denom : 0,
    noOfItems: denom > 0 ? totItems / denom : 0,
    noOfOtcItems: denom > 0 ? totOtc / denom : 0,
    itemsPerCustomer: denom > 0 ? sum((r) => r.itemsPerCustomer) / denom : 0,
    otcPerCustomer: denom > 0 ? sum((r) => r.otcPerCustomer) / denom : 0,
    dollarPerCustomer: denom > 0 ? sum((r) => r.dollarPerCustomer) / denom : 0,
    otcDollarPerCustomer: denom > 0 ? sum((r) => r.otcDollarPerCustomer) / denom : 0,
    totalIncome: denom > 0 ? totIncome / denom : 0,
    gpDollar: denom > 0 ? totGp / denom : 0,
    gpPercent: avgGpPercent,
    rent: denom > 0 ? totRent / denom : 0,
    wages: denom > 0 ? totWages / denom : 0,
    outgoings: denom > 0 ? totOutgoings / denom : 0,
    zReportProfit: denom > 0 ? totProfit / denom : 0,
    runningZProfit: Number.NaN,
    tillBalance: denom > 0 ? totTill / denom : 0,
    runningTillBalance: Number.NaN,
    tillBalanceAvailable: allTillAvailable,
    runningTillBalanceAvailable: false,
  };

  return { rows, totalsRow, averagesRow };
}

/** Exact 20-column cell display strings matching MonthlySummaryDataPoint.java getters. */
export function formatMonthlySummaryCells(r: MonthlySummaryDataPoint): string[] {
  if (r.date === 'Total' || r.date === 'Totals') {
    return [
      'Total',
      r.dayDuration.toFixed(2),
      r.noOfScripts.toFixed(2),
      r.noOfCustomers.toFixed(2),
      r.noOfItems.toFixed(2),
      r.noOfOtcItems.toFixed(2),
      '-',
      '-',
      '-',
      '-',
      fmtUsd(r.totalIncome),
      fmtUsd(r.gpDollar),
      '-',
      fmtUsd(r.rent),
      fmtUsd(r.wages),
      fmtUsd(r.outgoings),
      fmtUsd(r.zReportProfit),
      '-',
      r.tillBalanceAvailable ? fmtUsd(r.tillBalance) : '—',
      '-',
    ];
  }
  if (r.date === 'Average' || r.date === 'Daily Avg') {
    return [
      'Average',
      r.dayDuration.toFixed(2),
      r.noOfScripts.toFixed(2),
      r.noOfCustomers.toFixed(2),
      r.noOfItems.toFixed(2),
      r.noOfOtcItems.toFixed(2),
      r.itemsPerCustomer.toFixed(2),
      r.otcPerCustomer.toFixed(2),
      fmtUsd(r.dollarPerCustomer),
      fmtUsd(r.otcDollarPerCustomer),
      fmtUsd(r.totalIncome),
      fmtUsd(r.gpDollar),
      Number.isNaN(r.gpPercent) ? '-' : `${r.gpPercent.toFixed(2)}%`,
      fmtUsd(r.rent),
      fmtUsd(r.wages),
      fmtUsd(r.outgoings),
      fmtUsd(r.zReportProfit),
      '-',
      r.tillBalanceAvailable ? fmtUsd(r.tillBalance) : '—',
      '-',
    ];
  }
  // Daily row matching MonthlySummaryDataPoint.get*String() + dayDuration
  return [
    formatDateAU(r.date),
    javaDoubleString(r.dayDuration),
    r.noOfScripts === 0 ? '' : String(Math.trunc(r.noOfScripts)),
    r.noOfCustomers === 0 ? '' : String(Math.trunc(r.noOfCustomers)),
    r.noOfItems === 0 ? '' : String(Math.trunc(r.noOfItems)),
    r.noOfOtcItems === 0 ? '' : String(Math.trunc(r.noOfOtcItems)),
    r.itemsPerCustomer === 0 ? '' : r.itemsPerCustomer.toFixed(2),
    r.otcPerCustomer === 0 ? '' : r.otcPerCustomer.toFixed(2),
    r.dollarPerCustomer === 0 ? '' : fmtUsd(r.dollarPerCustomer),
    r.otcDollarPerCustomer === 0 ? '' : fmtUsd(r.otcDollarPerCustomer),
    r.totalIncome === 0 ? '' : fmtUsd(r.totalIncome),
    r.gpDollar === 0 ? '' : fmtUsd(r.gpDollar),
    Number.isNaN(r.gpPercent) || r.gpPercent === 0 ? '' : `${r.gpPercent.toFixed(2)}%`,
    r.rent === 0 ? '' : fmtUsd(r.rent),
    r.wages === 0 ? '' : fmtUsd(r.wages),
    r.outgoings === 0 ? '' : fmtUsd(r.outgoings),
    r.zReportProfit === 0 ? '' : fmtUsd(r.zReportProfit),
    r.runningZProfit === 0 ? '' : fmtUsd(r.runningZProfit),
    r.tillBalanceAvailable ? fmtUsd(r.tillBalance) : '—',
    r.runningTillBalanceAvailable ? fmtUsd(r.runningTillBalance) : '—',
  ];
}

/**
 * Exact Full Table clipboard TSV matching MonthlySummaryController.exportLoadedSummaryTable().
 */
export function buildMonthlySummaryFullTableTsv(
  rows: MonthlySummaryDataPoint[],
  totalsRow: MonthlySummaryDataPoint,
  averagesRow: MonthlySummaryDataPoint
): string {
  const header = [
    'Date',
    'Duration of day (0-1)',
    'No. of scripts',
    'No. of customers',
    'No. of items',
    'No. of OTC items',
    'Items/Customer',
    'OTC items/Customer',
    '$/Customer',
    'OTC $/Customer',
    'Total Income (In-store sales only)',
    'GP $',
    'GP %',
    'Rent (Incl Building Outgoings)',
    'Wages (Excl Super)',
    'Outgoings',
    'Z Report Profit',
    'Running Z Profit',
    'Till Balance',
    'Running Till Balance',
  ].join('\t');

  const lines: string[] = [header];
  for (const r of rows) {
    lines.push(formatMonthlySummaryCells(r).join('\t'));
  }
  lines.push(''); // blank separator line
  lines.push('\t'.repeat(19)); // empty totalsTable headers (20 columns)
  lines.push(formatMonthlySummaryCells(totalsRow).join('\t'));
  lines.push(formatMonthlySummaryCells(averagesRow).join('\t'));
  return lines.join('\n') + '\n';
}

/**
 * Exact 39-column One-Line executive summary TSV matching MonthlySummaryController.exportLoadedData().
 */
export function buildMonthlySummaryOneLineTsv(params: {
  yearMonth: string;
  totalsRow: MonthlySummaryDataPoint;
  averagesRow: MonthlySummaryDataPoint;
  openDays: number;
  eodPoints: EODDataPoint[];
  tillPoints: TillReportDataPoint[];
  basData: BASCheckerDataPoint | null;
  budget: BudgetAndExpensesDataPoint | null;
  accountPayments: AccountPayment[];
  invoices: Invoice[];
}): string {
  const {
    yearMonth,
    totalsRow,
    averagesRow,
    openDays,
    eodPoints,
    tillPoints,
    basData,
    budget,
    accountPayments,
    invoices,
  } = params;

  const dates = getMonthDates(yearMonth);
  let medicareTotal = 0;
  for (const d of dates) {
    for (const tdp of tillPoints) {
      if (tdp.assignedDate === d && tdp.key === 'Govt Recovery') {
        medicareTotal += Number(tdp.amount || 0);
        break;
      }
    }
  }

  const cpaIncome = budget ? Number(budget.cpaIncome || 0) : 0;
  const lanternPayIncome = budget ? Number(budget.lanternIncome || 0) : 0;
  const otherIncome = budget ? Number(budget.otherIncome || 0) : 0;
  const basRefund = budget ? Number(budget.atoGSTrefund || 0) : 0;
  const monthlyLoan = budget ? Number(budget.monthlyLoan || 0) : 0;

  const pharmaProgramsIncome = accountPayments
    .filter((a) => a.contactName === 'PharmaPrograms')
    .reduce((acc, a) => acc + Number(a.unitAmount || 0), 0);

  const totalCOGS = invoices.reduce((acc, inv) => acc + Number(inv.unitAmount || 0), 0);

  const totCells = formatMonthlySummaryCells(totalsRow);
  const avgCells = formatMonthlySummaryCells(averagesRow);

  const totalIncome = parseFormattedUsd(totCells[10]);
  const totalGP = parseFormattedUsd(totCells[11]);
  const rentVal = parseFormattedUsd(totCells[13]);
  const wagesVal = parseFormattedUsd(totCells[14]);
  const outgoingsVal = parseFormattedUsd(totCells[15]);

  const medicareBAS = basData ? Number(basData.basDailyScript || 0) : 0;
  const medicareIncome = medicareBAS - medicareTotal;

  const totalTurnover = totalIncome + medicareIncome;
  const actualTurnover = totalTurnover + cpaIncome + lanternPayIncome + pharmaProgramsIncome + otherIncome;
  const totalGpAdj = totalGP + medicareIncome;
  const actualGp = totalGpAdj + cpaIncome + lanternPayIncome + pharmaProgramsIncome + otherIncome;

  const initialStockOnHand = eodPoints.length > 0 ? Number(eodPoints[0].stockOnHandAmount || 0) : 0;
  let endStockOnHand = 0;
  let scriptsOnFile = 0;
  let smsPatients = 0;
  for (const eod of eodPoints) {
    if (eod.stockOnHandAmount !== 0) endStockOnHand = Number(eod.stockOnHandAmount);
    if (eod.scriptsOnFile !== 0) scriptsOnFile = Number(eod.scriptsOnFile);
    if (eod.smsPatients !== 0) smsPatients = Number(eod.smsPatients);
  }

  const totalExpenses = rentVal + wagesVal + outgoingsVal;

  const pct = (num: number, den: number) => `${((100 * num) / den).toFixed(2)}%`;

  const fields = [
    '', // Leading empty cell matching outString.append("\t")
    fmtUsd(totalTurnover),
    fmtUsd(totalTurnover / openDays),
    fmtUsd(totalGpAdj),
    fmtUsd(totalGpAdj / openDays),
    avgCells[12], // Average GP (%)
    fmtUsd(actualTurnover),
    fmtUsd(actualTurnover / openDays),
    fmtUsd(actualGp),
    fmtUsd(actualGp / openDays),
    pct(actualGp, actualTurnover),
    totCells[3], // Total Customer #
    avgCells[3], // Average Customer #
    totCells[2], // Total Script #
    avgCells[2], // Average Script #
    avgCells[8], // $/customer
    avgCells[6], // Items/customer
    avgCells[9], // OTC $/Customer
    avgCells[7], // OTC items/Customer
    javaDoubleString(endStockOnHand),
    javaDoubleString(scriptsOnFile),
    javaDoubleString(smsPatients),
    fmtUsd(totalExpenses),
    fmtUsd(totalExpenses / openDays),
    fmtUsd(rentVal),
    fmtUsd(wagesVal),
    pct(wagesVal, totalIncome),
    fmtUsd(outgoingsVal),
    pct(outgoingsVal, totalIncome),
    fmtUsd(cpaIncome),
    fmtUsd(lanternPayIncome),
    fmtUsd(pharmaProgramsIncome),
    fmtUsd(otherIncome),
    fmtUsd(basRefund),
    fmtUsd(actualGp - totalExpenses),
    fmtUsd(actualGp - totalExpenses - monthlyLoan + basRefund),
    fmtUsd(totalCOGS),
    fmtUsd(actualTurnover - totalCOGS + (endStockOnHand - initialStockOnHand)),
    fmtUsd(actualTurnover - totalCOGS + (endStockOnHand - initialStockOnHand) - totalExpenses),
    Number(totCells[1]).toFixed(2),
  ];

  return fields.join('\t') + '\r\n';
}

/** Backwards-compatible wrapper retained for unit tests. */
export function buildMonthlySummaryClipboardTsv(
  rows: MonthlySummaryDataPoint[],
  totals: MonthlySummaryDataPoint,
  oneLineOnly: boolean,
  averages?: MonthlySummaryDataPoint
): string {
  if (oneLineOnly) {
    return formatMonthlySummaryCells(totals).join('\t');
  }
  return buildMonthlySummaryFullTableTsv(rows, totals, averages ?? totals);
}

export function buildTargetSeries(params: {
  dates: string[];
  metric: TargetNameKey;
  eodPoints: EODDataPoint[];
  tillPoints: TillReportDataPoint[];
  dbTargets: DBTargetDatapoint[];
  priorYearDailyAvg: number;
}): TargetDataPoint[] {
  const { dates, metric, eodPoints, tillPoints, dbTargets, priorYearDailyAvg } = params;
  const eodMap = new Map(eodPoints.map((e) => [e.date, e]));

  return dates.map((d) => {
    const monthPrefix = d.slice(0, 7);
    const targetRec = dbTargets.find(
      (t) => t.targetName === metric && t.date.startsWith(monthPrefix)
    );

    let actual = 0;
    if (metric === 'NoOfScripts') {
      actual = sumTillQuantity(tillPoints, d, 'Script Count');
    } else if (metric === 'OTCCustomer') {
      const cust = sumTillQuantity(tillPoints, d, 'Total Customers Served');
      const otc = sumTillAmount(tillPoints, d, 'Total Sales-OTC Sales');
      actual = cust > 0 ? Number((otc / cust).toFixed(2)) : 0;
    } else if (metric === 'GPDollar') {
      actual = Number(sumTillAmount(tillPoints, d, 'Gross Profit ($)').toFixed(2));
    } else if (metric === 'ScriptsOnFile') {
      actual = eodMap.get(d)?.scriptsOnFile ?? 0;
    } else if (metric === 'MedsChecks') {
      actual = eodMap.get(d)?.medschecks ?? 0;
    } else if (metric === 'SMSPatients') {
      actual = eodMap.get(d)?.smsPatients ?? 0;
    }

    const t1 = targetRec
      ? targetRec.useTarget1Growth && priorYearDailyAvg > 0
        ? Number((priorYearDailyAvg * (1 + targetRec.target1Growth / 100)).toFixed(2))
        : targetRec.target1Actual
      : priorYearDailyAvg;
    const t2 = targetRec
      ? targetRec.useTarget2Growth && priorYearDailyAvg > 0
        ? Number((priorYearDailyAvg * (1 + targetRec.target2Growth / 100)).toFixed(2))
        : targetRec.target2Actual
      : Number((priorYearDailyAvg * 1.1).toFixed(2));

    return { date: d, actual, target1: t1, target2: t2 };
  });
}

export function sumFirstPerDay(
  tillPoints: TillReportDataPoint[],
  key: string,
  field: 'amount' | 'quantity' = 'amount'
): number {
  const seen = new Set<string>();
  let total = 0;
  for (const p of tillPoints) {
    if (p.key !== key) continue;
    if (seen.has(p.assignedDate)) continue;
    seen.add(p.assignedDate);
    total += Number(p[field] || 0);
  }
  return total;
}

export function computeTargetFromGrowth(priorYear: number, growthPct: number): number {
  return Number((priorYear * (1 + growthPct / 100)).toFixed(2));
}

export function computeGrowthFromTarget(priorYear: number, targetValue: number): number {
  if (priorYear === 0) return 0;
  return Number((((targetValue - priorYear) / priorYear) * 100).toFixed(2));
}
