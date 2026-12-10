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
