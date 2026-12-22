import type { EODDataPoint, TillReportDataPoint } from '../types/domain';

/**
 * Exact port of utils/TillBalanceCalculator.java.
 * Computes day-level tillBalance and cumulative runningTillBalance while
 * propagating runningBalanceKnown=false after any open DB day missing "Total Takings".
 */
export function calculateTillBalances(
  eodDataPoints: EODDataPoint[],
  tillReportDataPoints: TillReportDataPoint[],
  isNonWorkingDay: (dateIso: string) => boolean
): EODDataPoint[] {
  const sorted = [...eodDataPoints].sort((a, b) => a.date.localeCompare(b.date));
  let runningTillBalance = 0;
  let runningBalanceKnown = true;

  return sorted.map((eod) => {
    const copy: EODDataPoint = { ...eod };
    if (!copy.existsInDB || isNonWorkingDay(copy.date)) {
      copy.tillBalance = 0;
      copy.tillTakingsAvailable = false;
      copy.runningTillBalance = runningTillBalance;
      copy.runningTillBalanceAvailable = runningBalanceKnown;
      return copy;
    }

    const takingsRows = tillReportDataPoints.filter(
      (t) => t.assignedDate === copy.date && t.key === 'Total Takings'
    );

    if (takingsRows.length === 0) {
      copy.tillBalance = 0;
      copy.tillTakingsAvailable = false;
      runningBalanceKnown = false;
      copy.runningTillBalance = runningTillBalance;
      copy.runningTillBalanceAvailable = false;
      return copy;
    }

    const totalTakings = takingsRows.reduce((acc, row) => acc + Number(row.amount || 0), 0);
    const tenderTotal =
      Number(copy.cashAmount || 0) +
      Number(copy.eftposAmount || 0) +
      Number(copy.amexAmount || 0) +
      Number(copy.googleSquareAmount || 0) +
      Number(copy.chequeAmount || 0);

    const dayBalance = Number((tenderTotal - totalTakings).toFixed(2));
    copy.tillBalance = dayBalance;
    copy.tillTakingsAvailable = true;

    if (runningBalanceKnown) {
      runningTillBalance = Number((runningTillBalance + dayBalance).toFixed(2));
      copy.runningTillBalance = runningTillBalance;
      copy.runningTillBalanceAvailable = true;
    } else {
      copy.runningTillBalance = runningTillBalance;
      copy.runningTillBalanceAvailable = false;
    }

    return copy;
  });
}

export function formatCurrency(value: number, fractionDigits = 2): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
  return value < 0 ? `-$${formatted}` : `$${formatted}`;
}

export interface DayTillContext {
  available: boolean;
  totalTakings: number;
  periodCount: number;
  periodStartDate: string | null;
  periodEndDate: string | null;
  closedAfterTradingDay: boolean;
}

/**
 * Summarizes Z "Total Takings" context for a single trading date, including
 * whether the source till period ended after the trading date (e.g., delayed
 * next-morning close or midnight auto-split from a multi-day period).
 */
export function summarizeDayTillContext(
  dateIso: string,
  tillReportDataPoints: TillReportDataPoint[]
): DayTillContext {
  const matching = tillReportDataPoints.filter(
    (row) => row.assignedDate === dateIso && row.key === 'Total Takings'
  );
  if (matching.length === 0) {
    return {
      available: false,
      totalTakings: 0,
      periodCount: 0,
      periodStartDate: null,
      periodEndDate: null,
      closedAfterTradingDay: false,
    };
  }

  const totalTakings = Number(
    matching.reduce((acc, row) => acc + Number(row.amount || 0), 0).toFixed(2)
  );
  const startDates = matching
    .map((row) => row.periodStartDate?.trim() || '')
    .filter(Boolean)
    .sort();
  const endDates = matching
    .map((row) => row.periodEndDate?.trim() || '')
    .filter(Boolean)
    .sort();

  const periodStartDate = startDates[0] ?? null;
  const periodEndDate = endDates[endDates.length - 1] ?? null;
  const closedAfterTradingDay = Boolean(periodEndDate && periodEndDate > dateIso);

  return {
    available: true,
    totalTakings,
    periodCount: matching.length,
    periodStartDate,
    periodEndDate,
    closedAfterTradingDay,
  };
}

/**
 * Detects when an entered EFTPOS amount (> $0) matches the most recent prior
 * trading day's non-zero EFTPOS settlement to the exact cent. Helps prevent
 * double-counting a prior day's EFTPOS slip when the terminal did not settle.
 */
export function findPreviousDuplicateEftpos(
  rows: EODDataPoint[],
  targetDate: string,
  enteredEftpos: number
): EODDataPoint | null {
  if (!Number.isFinite(enteredEftpos) || enteredEftpos <= 0) return null;
  const targetCents = Math.round(enteredEftpos * 100);
  if (targetCents <= 0) return null;

  const priorWithEftpos = rows
    .filter(
      (row) =>
        row.date < targetDate &&
        row.existsInDB &&
        Number.isFinite(Number(row.eftposAmount)) &&
        Math.round(Number(row.eftposAmount) * 100) > 0
    )
    .sort((a, b) => b.date.localeCompare(a.date));

  const previous = priorWithEftpos[0];
  if (!previous) return null;

  return Math.round(Number(previous.eftposAmount) * 100) === targetCents ? previous : null;
}

/**
 * Returns the earliest open DB trading date on or before targetDate that is
 * missing Z Total Takings (which causes Running Till Balance to become
 * unavailable from that date forward).
 */
export function findMissingTillCauseDate(
  rows: EODDataPoint[],
  targetDate: string
): string | null {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  for (const row of sorted) {
    if (row.date > targetDate) break;
    if (row.existsInDB && !row.tillTakingsAvailable && !row.runningTillBalanceAvailable) {
      return row.date;
    }
  }
  return null;
}

