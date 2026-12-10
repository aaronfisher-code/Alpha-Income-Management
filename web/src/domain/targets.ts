import type {
  DBTargetDatapoint,
  EODDataPoint,
  LeaveRequest,
  Shift,
  Store,
  TargetNameKey,
  TillReportDataPoint,
} from '../types/domain';
import {
  addDaysIso,
  computeRosterSummary,
  formatDateAU,
  getMondayOfWeek,
  getMonthDates,
} from './rosterUtils';
import { formatCurrency } from './tillBalance';

export type TargetMetricKind = 'cumulative_flow' | 'rate' | 'snapshot';
export type TargetMetricFormat = 'integer' | 'currency';
export type TargetPeriod = 'WTD' | 'MTD' | 'YTD';

export interface TargetMetricSpec {
  key: TargetNameKey;
  kind: TargetMetricKind;
  format: TargetMetricFormat;
  hideExactValues: boolean;
  title: string;
  yAxisLabel: string;
}

export const TARGET_METRIC_REGISTRY: Record<TargetNameKey, TargetMetricSpec> = {
  NoOfScripts: {
    key: 'NoOfScripts',
    kind: 'cumulative_flow',
    format: 'integer',
    hideExactValues: false,
    title: 'Number of Scripts',
    yAxisLabel: 'Script #',
  },
  OTCCustomer: {
    key: 'OTCCustomer',
    kind: 'rate',
    format: 'currency',
    hideExactValues: false,
    title: 'OTC $/Customer',
    yAxisLabel: '$/Customer',
  },
  GPDollar: {
    key: 'GPDollar',
    kind: 'cumulative_flow',
    format: 'currency',
    hideExactValues: true,
    title: 'GP ($)',
    yAxisLabel: 'Gross Profit ($)',
  },
  ScriptsOnFile: {
    key: 'ScriptsOnFile',
    kind: 'snapshot',
    format: 'integer',
    hideExactValues: false,
    title: 'Scripts on File',
    yAxisLabel: 'No. of scripts on file',
  },
  MedsChecks: {
    key: 'MedsChecks',
    kind: 'cumulative_flow',
    format: 'integer',
    hideExactValues: false,
    title: 'MedsChecks',
    yAxisLabel: 'MedsChecks',
  },
  SMSPatients: {
    key: 'SMSPatients',
    kind: 'snapshot',
    format: 'integer',
    hideExactValues: false,
    title: 'SMS Patients',
    yAxisLabel: 'SMS Patients',
  },
};

export interface TargetPeriodWindow {
  period: TargetPeriod;
  start: string;
  end: string;
  dates: string[];
  months: string[];
  rosterStart: string;
  rosterEnd: string;
  eodFetchStart: string;
  asOfDate: string | null;
  rangeLabel: string;
}

export interface TargetPoint {
  date: string;
  label: string;
  actual: number | null;
  target1: number | null;
  target2: number | null;
}

export interface TargetVarianceSummary {
  latestActual: number | null;
  latestDate: string | null;
  target1AtPoint: number | null;
  target2AtPoint: number | null;
  periodTarget1: number | null;
  periodTarget2: number | null;
  target1Text: string;
  target2Text: string;
}

export interface TargetSeriesResult {
  metric: TargetNameKey;
  title: string;
  yAxisLabel: string;
  format: TargetMetricFormat;
  hideExactValues: boolean;
  points: TargetPoint[];
  summary: TargetVarianceSummary;
  hasTargets: boolean;
}

export interface GaugeSummaryResult {
  metric: 'MedsChecks' | 'SMSPatients';
  title: string;
  actual: number;
  hasActual: boolean;
  latestDate: string | null;
  target1: number | null;
  target2: number | null;
  max: number;
  subtitle: string;
  statusLine: string;
}

export interface TargetDashboardModel {
  period: TargetPeriod;
  start: string;
  end: string;
  asOfDate: string | null;
  rangeLabel: string;
  graphs: {
    NoOfScripts: TargetSeriesResult;
    OTCCustomer: TargetSeriesResult;
    GPDollar: TargetSeriesResult;
    ScriptsOnFile: TargetSeriesResult;
  };
  gauges: {
    medschecks: GaugeSummaryResult;
    smsPatients: GaugeSummaryResult;
  };
}

export interface BuildTargetDashboardParams {
  period: TargetPeriod;
  anchorDate: string;
  todayDate: string;
  store: Store;
  eodPoints: EODDataPoint[];
  tillPoints: TillReportDataPoint[];
  dbTargets: DBTargetDatapoint[];
  shifts: Shift[];
  modifications: Shift[];
  leaves: LeaveRequest[];
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function formatDayMonth(iso: string): string {
  const m = Number(iso.slice(5, 7)) - 1;
  const d = iso.slice(8, 10);
  return `${d} ${MONTH_SHORT[m] ?? ''}`;
}

function formatWeekRangeLabel(startIso: string, endIso: string): string {
  const startYear = startIso.slice(0, 4);
  const endYear = endIso.slice(0, 4);
  if (startYear === endYear) {
    return `${formatDayMonth(startIso)} – ${formatDayMonth(endIso)} ${endYear}`;
  }
  return `${formatDayMonth(startIso)} ${startYear} – ${formatDayMonth(endIso)} ${endYear}`;
}

function formatMonthLabel(yearMonth: string, long = false): string {
  const year = yearMonth.slice(0, 4);
  const mIdx = Number(yearMonth.slice(5, 7)) - 1;
  const names = long ? MONTH_LONG : MONTH_SHORT;
  return `${names[mIdx] ?? yearMonth} ${year}`;
}

function formatMetricValue(value: number, format: TargetMetricFormat): string {
  if (format === 'currency') return formatCurrency(value);
  return Math.round(value).toLocaleString('en-US');
}

function formatGaugeTargetValue(value: number): string {
  if (Math.abs(value - Math.round(value)) < 0.05) {
    return Math.round(value).toLocaleString('en-US');
  }
  return value.toFixed(1);
}

export function getTargetPeriodWindow(
  period: TargetPeriod,
  anchorIso: string,
  todayIso: string
): TargetPeriodWindow {
  let start: string;
  let end: string;
  let dates: string[];
  let months: string[];
  let rosterStart: string;
  let rosterEnd: string;
  let eodFetchStart: string;
  let rangeLabel: string;

  if (period === 'WTD') {
    const mon = getMondayOfWeek(anchorIso);
    dates = Array.from({ length: 7 }, (_, i) => addDaysIso(mon, i));
    start = dates[0];
    end = dates[6];
    const seen = new Set<string>();
    months = [];
    for (const d of dates) {
      const ym = d.slice(0, 7);
      if (!seen.has(ym)) {
        seen.add(ym);
        months.push(ym);
      }
    }
    const firstMonthDates = getMonthDates(months[0]);
    const lastMonthDates = getMonthDates(months[months.length - 1]);
    rosterStart = firstMonthDates[0];
    rosterEnd = lastMonthDates[lastMonthDates.length - 1];
    eodFetchStart = addDaysIso(start, -60);
    rangeLabel = formatWeekRangeLabel(start, end);
  } else if (period === 'MTD') {
    const ym = anchorIso.slice(0, 7);
    dates = getMonthDates(ym);
    start = dates[0];
    end = dates[dates.length - 1];
    months = [ym];
    rosterStart = start;
    rosterEnd = end;
    eodFetchStart = addDaysIso(start, -60);
    rangeLabel = formatMonthLabel(ym, true);
  } else {
    const year = Number(anchorIso.slice(0, 4));
    months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    dates = months.map((ym) => `${ym}-01`);
    start = `${year}-01-01`;
    end = `${year}-12-31`;
    rosterStart = start;
    rosterEnd = end;
    eodFetchStart = `${year - 1}-11-01`;
    rangeLabel = String(year);
  }

  const asOfDate = todayIso < start ? null : todayIso < end ? todayIso : end;

  return {
    period,
    start,
    end,
    dates,
    months,
    rosterStart,
    rosterEnd,
    eodFetchStart,
    asOfDate,
    rangeLabel,
  };
}

export function shiftTargetAnchor(
  period: TargetPeriod,
  anchorIso: string,
  delta: -1 | 1
): string {
  if (period === 'WTD') {
    return addDaysIso(anchorIso, delta * 7);
  }
  const [y, m, d] = anchorIso.slice(0, 10).split('-').map(Number);
  if (period === 'MTD') {
    const totalMonths = y * 12 + (m - 1) + delta;
    const nextY = Math.floor(totalMonths / 12);
    const nextM = (totalMonths % 12) + 1;
    const maxDay = new Date(Date.UTC(nextY, nextM, 0)).getUTCDate();
    const clampedD = Math.min(d, maxDay);
    return `${nextY}-${String(nextM).padStart(2, '0')}-${String(clampedD).padStart(2, '0')}`;
  }
  const nextY = y + delta;
  const maxDay = new Date(Date.UTC(nextY, m, 0)).getUTCDate();
  const clampedD = Math.min(d, maxDay);
  return `${nextY}-${String(m).padStart(2, '0')}-${String(clampedD).padStart(2, '0')}`;
}

interface DailyTillAggregate {
  hasScriptCount: boolean;
  scriptCount: number;
  hasGrossProfit: boolean;
  grossProfit: number;
  govtRecovery: number;
  totalGovtContribution: number;
  hasAvgOtc: boolean;
  avgOtcAmount: number;
  otcSalesAmount: number;
  customersServed: number;
}

function aggregateTillByDate(tillPoints: TillReportDataPoint[]): Map<string, DailyTillAggregate> {
  const byDate = new Map<string, DailyTillAggregate>();

  for (const row of tillPoints) {
    const dateIso = row.assignedDate?.slice(0, 10);
    if (!dateIso) continue;
    let agg = byDate.get(dateIso);
    if (!agg) {
      agg = {
        hasScriptCount: false,
        scriptCount: 0,
        hasGrossProfit: false,
        grossProfit: 0,
        govtRecovery: 0,
        totalGovtContribution: 0,
        hasAvgOtc: false,
        avgOtcAmount: 0,
        otcSalesAmount: 0,
        customersServed: 0,
      };
      byDate.set(dateIso, agg);
    }

    switch (row.key) {
      case 'Script Count':
        agg.hasScriptCount = true;
        agg.scriptCount += Number(row.quantity || 0);
        break;
      case 'Gross Profit ($)':
        agg.hasGrossProfit = true;
        agg.grossProfit += Number(row.amount || 0);
        break;
      case 'Govt Recovery':
        agg.govtRecovery += Number(row.amount || 0);
        break;
      case 'Total Government Contribution':
        agg.totalGovtContribution += Number(row.amount || 0);
        break;
      case 'Avg. OTC Sales Per Customer':
        agg.hasAvgOtc = true;
        agg.avgOtcAmount += Number(row.amount || 0);
        break;
      case 'Total Sales-OTC Sales':
        agg.otcSalesAmount += Number(row.amount || 0);
        break;
      case 'Total Customers Served':
        agg.customersServed += Number(row.quantity || 0);
        break;
      default:
        break;
    }
  }

  return byDate;
}

function getDailyOtcFromAgg(agg: DailyTillAggregate | undefined): { value: number; hasData: boolean } {
  if (!agg) return { value: 0, hasData: false };
  if (agg.hasAvgOtc && agg.avgOtcAmount > 0) {
    return { value: round2(agg.avgOtcAmount), hasData: true };
  }
  if (agg.customersServed > 0 && agg.otcSalesAmount > 0) {
    return { value: round2(agg.otcSalesAmount / agg.customersServed), hasData: true };
  }
  return { value: 0, hasData: false };
}

function getDailyGpFromAgg(agg: DailyTillAggregate | undefined): { value: number; hasData: boolean } {
  if (!agg || !agg.hasGrossProfit) return { value: 0, hasData: false };
  return {
    value: round2(agg.grossProfit + agg.govtRecovery - agg.totalGovtContribution),
    hasData: true,
  };
}

export function computeAdjustedDailyGp(
  tillPoints: TillReportDataPoint[],
  dateIso: string
): { value: number; hasData: boolean } {
  let hasGrossProfit = false;
  let grossProfit = 0;
  let govtRecovery = 0;
  let totalGovtContribution = 0;

  for (const row of tillPoints) {
    if (row.assignedDate?.slice(0, 10) !== dateIso) continue;
    if (row.key === 'Gross Profit ($)') {
      hasGrossProfit = true;
      grossProfit += Number(row.amount || 0);
    } else if (row.key === 'Govt Recovery') {
      govtRecovery += Number(row.amount || 0);
    } else if (row.key === 'Total Government Contribution') {
      totalGovtContribution += Number(row.amount || 0);
    }
  }

  if (!hasGrossProfit) return { value: 0, hasData: false };
  return {
    value: round2(grossProfit + govtRecovery - totalGovtContribution),
    hasData: true,
  };
}

export function computePriorYearTargetBaselines(
  prevTills: TillReportDataPoint[],
  prevEods: EODDataPoint[]
): Record<TargetNameKey, number> {
  const byDate = aggregateTillByDate(prevTills);

  let totalScripts = 0;
  let otcSum = 0;
  let otcDays = 0;
  let totalGp = 0;

  for (const agg of byDate.values()) {
    if (agg.hasScriptCount) {
      totalScripts += agg.scriptCount;
    }
    const otc = getDailyOtcFromAgg(agg);
    if (otc.hasData) {
      otcSum += otc.value;
      otcDays += 1;
    }
    const gp = getDailyGpFromAgg(agg);
    if (gp.hasData) {
      totalGp += gp.value;
    }
  }

  const sortedEods = [...prevEods].sort((a, b) => a.date.localeCompare(b.date));
  let latestScriptsOnFile = 0;
  let totalMedsChecks = 0;
  let latestSmsPatients = 0;

  for (const eod of sortedEods) {
    if (Number(eod.scriptsOnFile || 0) > 0) {
      latestScriptsOnFile = Number(eod.scriptsOnFile);
    }
    totalMedsChecks += Number(eod.medschecks || 0);
    if (Number(eod.smsPatients || 0) > 0) {
      latestSmsPatients = Number(eod.smsPatients);
    }
  }

  return {
    NoOfScripts: Math.round(totalScripts),
    OTCCustomer: otcDays > 0 ? round2(otcSum / otcDays) : 0,
    GPDollar: round2(totalGp),
    ScriptsOnFile: Math.round(latestScriptsOnFile),
    MedsChecks: Math.round(totalMedsChecks),
    SMSPatients: Math.round(latestSmsPatients),
  };
}

interface MonthTargetPair {
  target1: number | null;
  target2: number | null;
}

function buildTargetLookup(dbTargets: DBTargetDatapoint[]) {
  const map = new Map<string, MonthTargetPair>();
  for (const rec of dbTargets) {
    const ym = rec.date.slice(0, 7);
    const t1 = Number(rec.target1Actual || 0);
    const t2 = Number(rec.target2Actual || 0);
    map.set(`${rec.targetName}:${ym}`, {
      target1: t1 > 0 ? t1 : null,
      target2: t2 > 0 ? t2 : null,
    });
  }
  return (metric: TargetNameKey, yearMonth: string): MonthTargetPair =>
    map.get(`${metric}:${yearMonth}`) ?? { target1: null, target2: null };
}

function formatTierText(params: {
  spec: TargetMetricSpec;
  tier: 1 | 2;
  actual: number;
  target: number | null;
  isPartialPeriod: boolean;
}): string {
  const { spec, tier, actual, target, isPartialPeriod } = params;
  if (target === null || target <= 0) {
    return `No Target ${tier} configured`;
  }

  if (spec.hideExactValues) {
    const pctDiff = ((actual - target) / target) * 100;
    if (Math.abs(pctDiff) < 0.05) {
      return `On Target ${tier} pace`;
    }
    return pctDiff > 0
      ? `${pctDiff.toFixed(1)}% ahead of Target ${tier} pace`
      : `${Math.abs(pctDiff).toFixed(1)}% behind Target ${tier} pace`;
  }

  const diff = actual - target;
  if (spec.kind === 'cumulative_flow') {
    const suffix = isPartialPeriod ? `Target ${tier} pace` : `Target ${tier}`;
    return diff >= 0
      ? `${formatMetricValue(diff, spec.format)} ahead of ${suffix}`
      : `${formatMetricValue(Math.abs(diff), spec.format)} behind ${suffix}`;
  }
  if (spec.kind === 'rate') {
    return diff >= 0
      ? `${formatMetricValue(diff, spec.format)} above Target ${tier}`
      : `${formatMetricValue(Math.abs(diff), spec.format)} below Target ${tier}`;
  }
  return diff >= 0
    ? `${formatMetricValue(diff, spec.format)} above Target ${tier}`
    : `${formatMetricValue(Math.abs(diff), spec.format)} to reach Target ${tier}`;
}

function buildVarianceSummary(params: {
  spec: TargetMetricSpec;
  latestActual: number | null;
  latestDate: string | null;
  target1AtPoint: number | null;
  target2AtPoint: number | null;
  periodTarget1: number | null;
  periodTarget2: number | null;
  periodEnd: string;
}): TargetVarianceSummary {
  const {
    spec,
    latestActual,
    latestDate,
    target1AtPoint,
    target2AtPoint,
    periodTarget1,
    periodTarget2,
    periodEnd,
  } = params;

  if (latestActual === null) {
    const hasAnyTarget = periodTarget1 !== null || periodTarget2 !== null;
    let target2Text = '';
    if (!hasAnyTarget) {
      target2Text = 'No targets configured';
    } else if (!spec.hideExactValues) {
      const parts: string[] = [];
      if (periodTarget1 !== null) parts.push(`T1: ${formatMetricValue(periodTarget1, spec.format)}`);
      if (periodTarget2 !== null) parts.push(`T2: ${formatMetricValue(periodTarget2, spec.format)}`);
      target2Text = parts.join(' · ');
    }
    return {
      latestActual: null,
      latestDate: null,
      target1AtPoint: null,
      target2AtPoint: null,
      periodTarget1,
      periodTarget2,
      target1Text: 'No actual data for this period',
      target2Text,
    };
  }

  const isPartialPeriod = latestDate !== null && latestDate < periodEnd;
  return {
    latestActual,
    latestDate,
    target1AtPoint,
    target2AtPoint,
    periodTarget1,
    periodTarget2,
    target1Text: formatTierText({
      spec,
      tier: 1,
      actual: latestActual,
      target: target1AtPoint,
      isPartialPeriod,
    }),
    target2Text: formatTierText({
      spec,
      tier: 2,
      actual: latestActual,
      target: target2AtPoint,
      isPartialPeriod,
    }),
  };
}

function buildGaugeStatusLine(target1: number | null, target2: number | null): string {
  if (target1 !== null && target2 !== null) {
    return `T1: ${formatGaugeTargetValue(target1)} · T2: ${formatGaugeTargetValue(target2)}`;
  }
  if (target1 !== null) return `Target 1: ${formatGaugeTargetValue(target1)}`;
  if (target2 !== null) return `Target 2: ${formatGaugeTargetValue(target2)}`;
  return 'No target configured';
}

function findLatestMonthTarget(
  months: string[],
  asOfDate: string | null,
  getMonthTarget: (metric: TargetNameKey, ym: string) => MonthTargetPair,
  metric: TargetNameKey
): MonthTargetPair {
  const asOfYm = asOfDate ? asOfDate.slice(0, 7) : null;
  const pickTier = (tier: 'target1' | 'target2'): number | null => {
    if (asOfYm) {
      for (let i = months.length - 1; i >= 0; i--) {
        if (months[i] > asOfYm) continue;
        const val = getMonthTarget(metric, months[i])[tier];
        if (val !== null) return val;
      }
    }
    for (let i = months.length - 1; i >= 0; i--) {
      const val = getMonthTarget(metric, months[i])[tier];
      if (val !== null) return val;
    }
    return null;
  };
  return {
    target1: pickTier('target1'),
    target2: pickTier('target2'),
  };
}

export function buildTargetDashboard(params: BuildTargetDashboardParams): TargetDashboardModel {
  const {
    period,
    anchorDate,
    todayDate,
    store,
    eodPoints,
    tillPoints,
    dbTargets,
    shifts,
    modifications,
    leaves,
  } = params;

  const window = getTargetPeriodWindow(period, anchorDate, todayDate);
  const { start, end, dates, months, asOfDate, rangeLabel } = window;
  const getMonthTarget = buildTargetLookup(dbTargets);
  const tillByDate = aggregateTillByDate(tillPoints);

  const sortedEods = [...eodPoints].sort((a, b) => a.date.localeCompare(b.date));
  const eodByDate = new Map<string, EODDataPoint[]>();
  for (const e of sortedEods) {
    const key = e.date.slice(0, 10);
    const list = eodByDate.get(key);
    if (list) list.push(e);
    else eodByDate.set(key, [e]);
  }

  const dayWeights = new Map<string, number>();
  for (const ym of months) {
    const monthDates = getMonthDates(ym);
    const roster = computeRosterSummary(store, monthDates, shifts, modifications, leaves);
    const equalWeight = monthDates.length > 0 ? 1 / monthDates.length : 0;
    for (const d of monthDates) {
      const w =
        roster.openDuration > 0
          ? (roster.dayDurations.get(d) ?? 0) / roster.openDuration
          : equalWeight;
      dayWeights.set(d, w);
    }
  }

  const getDailyCumulativeFlowValue = (
    metric: 'NoOfScripts' | 'GPDollar',
    dateIso: string
  ): { value: number; hasData: boolean } => {
    const agg = tillByDate.get(dateIso);
    if (metric === 'NoOfScripts') {
      return agg && agg.hasScriptCount
        ? { value: agg.scriptCount, hasData: true }
        : { value: 0, hasData: false };
    }
    return getDailyGpFromAgg(agg);
  };

  const buildCumulativeFlowSeries = (metric: 'NoOfScripts' | 'GPDollar'): TargetSeriesResult => {
    const spec = TARGET_METRIC_REGISTRY[metric];
    const points: TargetPoint[] = [];

    if (period === 'YTD') {
      const monthActuals = months.map((ym) => {
        const mDates = getMonthDates(ym);
        let sum = 0;
        let hasData = false;
        let lastDateInMonth: string | null = null;
        for (const d of mDates) {
          if (asOfDate === null || d > asOfDate) continue;
          const daily = getDailyCumulativeFlowValue(metric, d);
          if (daily.hasData) {
            sum += daily.value;
            hasData = true;
            lastDateInMonth = d;
          }
        }
        return { ym, sum, hasData, lastDateInMonth };
      });

      let latestActualIdx = -1;
      for (let i = 0; i < monthActuals.length; i++) {
        if (monthActuals[i].hasData) latestActualIdx = i;
      }

      let cumActual = 0;
      let cumT1 = 0;
      let cumT2 = 0;
      let periodTarget1: number | null = null;
      let periodTarget2: number | null = null;
      let paceTarget1AtLatest: number | null = null;
      let paceTarget2AtLatest: number | null = null;

      for (let i = 0; i < months.length; i++) {
        const ym = months[i];
        const mt = getMonthTarget(metric, ym);
        const prevCumT1 = cumT1;
        const prevCumT2 = cumT2;
        let pointT1: number | null = null;
        let pointT2: number | null = null;
        if (mt.target1 !== null) {
          cumT1 += mt.target1;
          pointT1 = round2(cumT1);
          periodTarget1 = pointT1;
        }
        if (mt.target2 !== null) {
          cumT2 += mt.target2;
          pointT2 = round2(cumT2);
          periodTarget2 = pointT2;
        }

        if (i === latestActualIdx) {
          const latestInMonth = monthActuals[i].lastDateInMonth;
          let monthShare = 1;
          if (latestInMonth !== null) {
            const mDates = getMonthDates(ym);
            if (latestInMonth < mDates[mDates.length - 1]) {
              monthShare = 0;
              for (const d of mDates) {
                if (d <= latestInMonth) {
                  monthShare += dayWeights.get(d) ?? 0;
                }
              }
            }
          }
          if (mt.target1 !== null) {
            paceTarget1AtLatest = round2(prevCumT1 + mt.target1 * monthShare);
          }
          if (mt.target2 !== null) {
            paceTarget2AtLatest = round2(prevCumT2 + mt.target2 * monthShare);
          }
        }

        let actual: number | null = null;
        if (latestActualIdx >= 0 && i <= latestActualIdx) {
          cumActual += monthActuals[i].sum;
          actual = round2(cumActual);
        }

        points.push({
          date: `${ym}-01`,
          label: formatMonthLabel(ym, false),
          actual,
          target1: pointT1,
          target2: pointT2,
        });
      }

      const latestPt = latestActualIdx >= 0 ? points[latestActualIdx] : null;
      const latestDate =
        latestActualIdx >= 0 ? monthActuals[latestActualIdx].lastDateInMonth : null;
      const summary = buildVarianceSummary({
        spec,
        latestActual: latestPt ? latestPt.actual : null,
        latestDate,
        target1AtPoint: paceTarget1AtLatest,
        target2AtPoint: paceTarget2AtLatest,
        periodTarget1,
        periodTarget2,
        periodEnd: end,
      });

      return {
        metric,
        title: spec.title,
        yAxisLabel: spec.yAxisLabel,
        format: spec.format,
        hideExactValues: spec.hideExactValues,
        points,
        summary,
        hasTargets: periodTarget1 !== null || periodTarget2 !== null,
      };
    }

    let latestActualIdx = -1;
    const dailyValues = dates.map((d, idx) => {
      if (asOfDate === null || d > asOfDate) {
        return { value: 0, hasData: false };
      }
      const res = getDailyCumulativeFlowValue(metric, d);
      if (res.hasData) latestActualIdx = idx;
      return res;
    });

    let cumActual = 0;
    let cumT1 = 0;
    let cumT2 = 0;
    let periodTarget1: number | null = null;
    let periodTarget2: number | null = null;

    for (let i = 0; i < dates.length; i++) {
      const d = dates[i];
      const ym = d.slice(0, 7);
      const mt = getMonthTarget(metric, ym);
      const w = dayWeights.get(d) ?? 0;

      let pointT1: number | null = null;
      let pointT2: number | null = null;
      if (mt.target1 !== null) {
        cumT1 += mt.target1 * w;
        pointT1 = round2(cumT1);
        periodTarget1 = pointT1;
      }
      if (mt.target2 !== null) {
        cumT2 += mt.target2 * w;
        pointT2 = round2(cumT2);
        periodTarget2 = pointT2;
      }

      let actual: number | null = null;
      if (latestActualIdx >= 0 && i <= latestActualIdx) {
        if (dailyValues[i].hasData) {
          cumActual += dailyValues[i].value;
        }
        actual = round2(cumActual);
      }

      points.push({
        date: d,
        label: formatDateAU(d),
        actual,
        target1: pointT1,
        target2: pointT2,
      });
    }

    const latestPt = latestActualIdx >= 0 ? points[latestActualIdx] : null;
    const summary = buildVarianceSummary({
      spec,
      latestActual: latestPt ? latestPt.actual : null,
      latestDate: latestPt ? latestPt.date : null,
      target1AtPoint: latestPt ? latestPt.target1 : null,
      target2AtPoint: latestPt ? latestPt.target2 : null,
      periodTarget1,
      periodTarget2,
      periodEnd: end,
    });

    return {
      metric,
      title: spec.title,
      yAxisLabel: spec.yAxisLabel,
      format: spec.format,
      hideExactValues: spec.hideExactValues,
      points,
      summary,
      hasTargets: periodTarget1 !== null || periodTarget2 !== null,
    };
  };

  const buildOtcRateSeries = (): TargetSeriesResult => {
    const spec = TARGET_METRIC_REGISTRY.OTCCustomer;
    const points: TargetPoint[] = [];

    if (period === 'YTD') {
      for (const ym of months) {
        const mt = getMonthTarget('OTCCustomer', ym);
        const mDates = getMonthDates(ym);
        let sum = 0;
        let count = 0;
        for (const d of mDates) {
          if (asOfDate === null || d > asOfDate) continue;
          const otc = getDailyOtcFromAgg(tillByDate.get(d));
          if (otc.hasData) {
            sum += otc.value;
            count += 1;
          }
        }
        points.push({
          date: `${ym}-01`,
          label: formatMonthLabel(ym, false),
          actual: count > 0 ? round2(sum / count) : null,
          target1: mt.target1,
          target2: mt.target2,
        });
      }
    } else {
      for (const d of dates) {
        const ym = d.slice(0, 7);
        const mt = getMonthTarget('OTCCustomer', ym);
        let actual: number | null = null;
        if (asOfDate !== null && d <= asOfDate) {
          const otc = getDailyOtcFromAgg(tillByDate.get(d));
          if (otc.hasData) actual = otc.value;
        }
        points.push({
          date: d,
          label: formatDateAU(d),
          actual,
          target1: mt.target1,
          target2: mt.target2,
        });
      }
    }

    const activePoints = points.filter((p) => p.actual !== null);
    const avgNullable = (vals: Array<number | null>): number | null => {
      const nums = vals.filter((v): v is number => v !== null);
      if (nums.length === 0) return null;
      return round2(nums.reduce((a, b) => a + b, 0) / nums.length);
    };

    const latestActual =
      activePoints.length > 0 ? avgNullable(activePoints.map((p) => p.actual)) : null;
    const latestDate = activePoints.length > 0 ? activePoints[activePoints.length - 1].date : null;
    const target1AtPoint =
      activePoints.length > 0 ? avgNullable(activePoints.map((p) => p.target1)) : null;
    const target2AtPoint =
      activePoints.length > 0 ? avgNullable(activePoints.map((p) => p.target2)) : null;
    const periodTarget1 = avgNullable(points.map((p) => p.target1));
    const periodTarget2 = avgNullable(points.map((p) => p.target2));

    const summary = buildVarianceSummary({
      spec,
      latestActual,
      latestDate,
      target1AtPoint,
      target2AtPoint,
      periodTarget1,
      periodTarget2,
      periodEnd: end,
    });

    return {
      metric: 'OTCCustomer',
      title: spec.title,
      yAxisLabel: spec.yAxisLabel,
      format: spec.format,
      hideExactValues: spec.hideExactValues,
      points,
      summary,
      hasTargets: periodTarget1 !== null || periodTarget2 !== null,
    };
  };

  const buildScriptsOnFileSeries = (): TargetSeriesResult => {
    const spec = TARGET_METRIC_REGISTRY.ScriptsOnFile;
    const points: TargetPoint[] = [];

    let carriedValue: number | null = null;
    let carriedDate: string | null = null;
    for (const eod of sortedEods) {
      const d = eod.date.slice(0, 10);
      if (d >= start) break;
      const val = Number(eod.scriptsOnFile || 0);
      if (val > 0) {
        carriedValue = val;
        carriedDate = d;
      }
    }

    if (period === 'YTD') {
      for (const ym of months) {
        const mt = getMonthTarget('ScriptsOnFile', ym);
        const monthStart = `${ym}-01`;
        let actual: number | null = null;
        if (asOfDate !== null && monthStart <= asOfDate) {
          const mDates = getMonthDates(ym);
          for (const d of mDates) {
            if (d > asOfDate) break;
            const rows = eodByDate.get(d);
            if (!rows) continue;
            for (const r of rows) {
              const val = Number(r.scriptsOnFile || 0);
              if (val > 0) {
                carriedValue = val;
                carriedDate = d;
              }
            }
          }
          actual = carriedValue;
        }
        points.push({
          date: monthStart,
          label: formatMonthLabel(ym, false),
          actual,
          target1: mt.target1,
          target2: mt.target2,
        });
      }
    } else {
      for (const d of dates) {
        const ym = d.slice(0, 7);
        const mt = getMonthTarget('ScriptsOnFile', ym);
        let actual: number | null = null;
        if (asOfDate !== null && d <= asOfDate) {
          const rows = eodByDate.get(d);
          if (rows) {
            for (const r of rows) {
              const val = Number(r.scriptsOnFile || 0);
              if (val > 0) {
                carriedValue = val;
                carriedDate = d;
              }
            }
          }
          actual = carriedValue;
        }
        points.push({
          date: d,
          label: formatDateAU(d),
          actual,
          target1: mt.target1,
          target2: mt.target2,
        });
      }
    }

    let latestPt: TargetPoint | null = null;
    for (let i = points.length - 1; i >= 0; i--) {
      if (points[i].actual !== null) {
        latestPt = points[i];
        break;
      }
    }

    const periodTargets = findLatestMonthTarget(months, asOfDate, getMonthTarget, 'ScriptsOnFile');
    const summary = buildVarianceSummary({
      spec,
      latestActual: latestPt ? latestPt.actual : null,
      latestDate: latestPt ? carriedDate ?? latestPt.date : null,
      target1AtPoint: latestPt ? latestPt.target1 : null,
      target2AtPoint: latestPt ? latestPt.target2 : null,
      periodTarget1: periodTargets.target1,
      periodTarget2: periodTargets.target2,
      periodEnd: end,
    });

    return {
      metric: 'ScriptsOnFile',
      title: spec.title,
      yAxisLabel: spec.yAxisLabel,
      format: spec.format,
      hideExactValues: spec.hideExactValues,
      points,
      summary,
      hasTargets: periodTargets.target1 !== null || periodTargets.target2 !== null,
    };
  };

  const buildMedsChecksGauge = (): GaugeSummaryResult => {
    const spec = TARGET_METRIC_REGISTRY.MedsChecks;
    let actual = 0;
    let hasActual = false;
    let latestDate: string | null = null;

    if (asOfDate !== null) {
      for (const eod of sortedEods) {
        const d = eod.date.slice(0, 10);
        if (d < start || d > asOfDate) continue;
        actual += Number(eod.medschecks || 0);
        hasActual = true;
        latestDate = d;
      }
    }

    let target1: number | null = null;
    let target2: number | null = null;

    if (period === 'MTD') {
      const mt = getMonthTarget('MedsChecks', months[0]);
      target1 = mt.target1;
      target2 = mt.target2;
    } else if (period === 'WTD') {
      let sumT1 = 0;
      let sumT2 = 0;
      let hasT1 = false;
      let hasT2 = false;
      for (const d of dates) {
        const mt = getMonthTarget('MedsChecks', d.slice(0, 7));
        const w = dayWeights.get(d) ?? 0;
        if (mt.target1 !== null) {
          sumT1 += mt.target1 * w;
          hasT1 = true;
        }
        if (mt.target2 !== null) {
          sumT2 += mt.target2 * w;
          hasT2 = true;
        }
      }
      target1 = hasT1 ? round2(sumT1) : null;
      target2 = hasT2 ? round2(sumT2) : null;
    } else {
      let sumT1 = 0;
      let sumT2 = 0;
      let hasT1 = false;
      let hasT2 = false;
      for (const ym of months) {
        const mt = getMonthTarget('MedsChecks', ym);
        if (mt.target1 !== null) {
          sumT1 += mt.target1;
          hasT1 = true;
        }
        if (mt.target2 !== null) {
          sumT2 += mt.target2;
          hasT2 = true;
        }
      }
      target1 = hasT1 ? round2(sumT1) : null;
      target2 = hasT2 ? round2(sumT2) : null;
    }

    const max = Math.max(target2 ?? target1 ?? Math.max(actual, 1), 1);
    const subtitle =
      asOfDate !== null ? `As of ${formatDateAU(asOfDate)}` : rangeLabel;

    return {
      metric: 'MedsChecks',
      title: spec.title,
      actual: Math.round(actual),
      hasActual,
      latestDate,
      target1,
      target2,
      max,
      subtitle,
      statusLine: buildGaugeStatusLine(target1, target2),
    };
  };

  const buildSmsPatientsGauge = (): GaugeSummaryResult => {
    const spec = TARGET_METRIC_REGISTRY.SMSPatients;
    let actual = 0;
    let hasActual = false;
    let latestDate: string | null = null;

    if (asOfDate !== null) {
      for (const eod of sortedEods) {
        const d = eod.date.slice(0, 10);
        if (d > asOfDate) break;
        const val = Number(eod.smsPatients || 0);
        if (val > 0) {
          actual = Math.round(val);
          hasActual = true;
          latestDate = d;
        }
      }
    }

    const mt = findLatestMonthTarget(months, asOfDate, getMonthTarget, 'SMSPatients');
    const max = Math.max(mt.target2 ?? mt.target1 ?? Math.max(actual, 1), 1);
    const subtitle =
      hasActual && latestDate
        ? `Latest ${formatDateAU(latestDate)}`
        : asOfDate !== null
          ? 'No readings recorded'
          : rangeLabel;

    return {
      metric: 'SMSPatients',
      title: spec.title,
      actual,
      hasActual,
      latestDate,
      target1: mt.target1,
      target2: mt.target2,
      max,
      subtitle,
      statusLine: buildGaugeStatusLine(mt.target1, mt.target2),
    };
  };

  return {
    period,
    start,
    end,
    asOfDate,
    rangeLabel,
    graphs: {
      NoOfScripts: buildCumulativeFlowSeries('NoOfScripts'),
      OTCCustomer: buildOtcRateSeries(),
      GPDollar: buildCumulativeFlowSeries('GPDollar'),
      ScriptsOnFile: buildScriptsOnFileSeries(),
    },
    gauges: {
      medschecks: buildMedsChecksGauge(),
      smsPatients: buildSmsPatientsGauge(),
    },
  };
}
