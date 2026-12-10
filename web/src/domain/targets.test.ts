import { describe, expect, it } from 'vitest';
import type {
  DBTargetDatapoint,
  EODDataPoint,
  Shift,
  Store,
  TillReportDataPoint,
} from '../types/domain';
import {
  TARGET_METRIC_REGISTRY,
  buildTargetDashboard,
  computeAdjustedDailyGp,
  computePriorYearTargetBaselines,
  getTargetPeriodWindow,
  shiftTargetAnchor,
} from './targets';

const STORE_1: Store = {
  storeID: 1,
  storeName: 'Store 1',
  storeHours: 8,
};

// Mon-Fri 09:00-17:00 (8h = 1.0 day), Sat 09:00-13:00 (4h = 0.5 day), Sun closed (0)
function makeStandardAug2026Shifts(): Shift[] {
  // 2026-08-01 is Saturday, 2026-08-03 is Monday
  const weekdays = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07'];
  const shifts: Shift[] = weekdays.map((startDate, i) => ({
    shiftID: i + 1,
    storeID: 1,
    userID: 1,
    shiftStartTime: '09:00:00',
    shiftEndTime: '17:00:00',
    shiftStartDate: startDate,
    shiftEndDate: null,
    thirtyMinBreaks: 1,
    tenMinBreaks: 0,
    repeating: true,
    daysPerRepeat: 7,
  }));
  // Saturday half-day shift
  shifts.push({
    shiftID: 6,
    storeID: 1,
    userID: 1,
    shiftStartTime: '09:00:00',
    shiftEndTime: '13:00:00',
    shiftStartDate: '2026-08-01',
    shiftEndDate: null,
    thirtyMinBreaks: 0,
    tenMinBreaks: 0,
    repeating: true,
    daysPerRepeat: 7,
  });
  return shifts;
}

function makeAug2026Targets(): DBTargetDatapoint[] {
  return [
    { date: '2026-08-01', storeID: 1, targetName: 'NoOfScripts', target1Growth: 5, target1Actual: 5759, useTarget1Growth: true, target2Growth: 10, target2Actual: 6033, useTarget2Growth: true },
    { date: '2026-08-01', storeID: 1, targetName: 'OTCCustomer', target1Growth: 3, target1Actual: 10.02, useTarget1Growth: true, target2Growth: 8, target2Actual: 10.51, useTarget2Growth: true },
    { date: '2026-08-01', storeID: 1, targetName: 'GPDollar', target1Growth: 5, target1Actual: 121729.54, useTarget1Growth: true, target2Growth: 10, target2Actual: 127526.18, useTarget2Growth: true },
    { date: '2026-08-01', storeID: 1, targetName: 'ScriptsOnFile', target1Growth: 5, target1Actual: 2127, useTarget1Growth: true, target2Growth: 10, target2Actual: 2228, useTarget2Growth: true },
    { date: '2026-08-01', storeID: 1, targetName: 'MedsChecks', target1Growth: 5, target1Actual: 22, useTarget1Growth: false, target2Growth: 15, target2Actual: 26, useTarget2Growth: false },
    { date: '2026-08-01', storeID: 1, targetName: 'SMSPatients', target1Growth: 5, target1Actual: 1173, useTarget1Growth: true, target2Growth: 10, target2Actual: 1229, useTarget2Growth: true },
  ];
}

function makeEod(date: string, overrides: Partial<EODDataPoint> = {}): EODDataPoint {
  return {
    existsInDB: true,
    date,
    storeID: 1,
    cashAmount: 500,
    eftposAmount: 2500,
    amexAmount: 100,
    googleSquareAmount: 50,
    chequeAmount: 0,
    medschecks: 0,
    stockOnHandAmount: 0,
    scriptsOnFile: 0,
    smsPatients: 0,
    tillBalance: 0,
    runningTillBalance: 0,
    notes: '',
    ...overrides,
  };
}

function makeTradingDayTills(
  date: string,
  opts: {
    scripts: number;
    grossProfit: number;
    govtRecovery: number;
    totalGovtContribution: number;
    avgOtc?: number;
    otcSales?: number;
    customers?: number;
  }
): TillReportDataPoint[] {
  const rows: TillReportDataPoint[] = [
    { storeID: 1, assignedDate: date, key: 'Script Count', quantity: opts.scripts, amount: opts.scripts },
    { storeID: 1, assignedDate: date, key: 'Gross Profit ($)', quantity: 0, amount: opts.grossProfit },
    { storeID: 1, assignedDate: date, key: 'Govt Recovery', quantity: opts.scripts, amount: opts.govtRecovery },
    { storeID: 1, assignedDate: date, key: 'Total Government Contribution', quantity: 0, amount: opts.totalGovtContribution },
  ];
  if (opts.avgOtc !== undefined) {
    rows.push({ storeID: 1, assignedDate: date, key: 'Avg. OTC Sales Per Customer', quantity: 0, amount: opts.avgOtc });
  }
  if (opts.otcSales !== undefined) {
    rows.push({ storeID: 1, assignedDate: date, key: 'Total Sales-OTC Sales', quantity: 100, amount: opts.otcSales });
  }
  if (opts.customers !== undefined) {
    rows.push({ storeID: 1, assignedDate: date, key: 'Total Customers Served', quantity: opts.customers, amount: opts.customers });
  }
  return rows;
}

describe('Target period window & anchor shifting', () => {
  it('computes cross-month WTD window spanning both months for roster and targets', () => {
    const win = getTargetPeriodWindow('WTD', '2026-09-02', '2026-09-04');
    expect(win.start).toBe('2026-08-31');
    expect(win.end).toBe('2026-09-06');
    expect(win.dates).toHaveLength(7);
    expect(win.months).toEqual(['2026-08', '2026-09']);
    expect(win.rosterStart).toBe('2026-08-01');
    expect(win.rosterEnd).toBe('2026-09-30');
    expect(win.eodFetchStart).toBe('2026-07-02');
    expect(win.asOfDate).toBe('2026-09-04');
  });

  it('returns null asOfDate when entire period is in the future and clamps month/leap shifts', () => {
    const future = getTargetPeriodWindow('MTD', '2026-10-15', '2026-09-20');
    expect(future.asOfDate).toBeNull();

    expect(shiftTargetAnchor('WTD', '2026-08-12', -1)).toBe('2026-08-05');
    expect(shiftTargetAnchor('MTD', '2026-01-31', 1)).toBe('2026-02-28');
    expect(shiftTargetAnchor('YTD', '2024-02-29', 1)).toBe('2025-02-28');
  });
});

describe('Roster-weighted pacing & cumulative flows (Store 1 Aug 2026)', () => {
  it('weights closed days at 0, half-days at 0.5, and sums to exact monthly targets', () => {
    // Aug 2026: 21 weekdays (Mon-Fri = 21 * 1.0) + 5 Saturdays (5 * 0.5 = 2.5) + 5 Sundays (0) = 23.5 openDuration
    const dashboard = buildTargetDashboard({
      period: 'MTD',
      anchorDate: '2026-08-12',
      todayDate: '2026-08-12',
      store: STORE_1,
      eodPoints: [],
      tillPoints: [
        ...makeTradingDayTills('2026-08-01', { scripts: 130, grossProfit: 2400, govtRecovery: 3000, totalGovtContribution: 2800, avgOtc: 10.5 }),
        ...makeTradingDayTills('2026-08-03', { scripts: 260, grossProfit: 5200, govtRecovery: 6000, totalGovtContribution: 5600, avgOtc: 11.2 }),
      ],
      dbTargets: makeAug2026Targets(),
      shifts: makeStandardAug2026Shifts(),
      modifications: [],
      leaves: [],
    });

    const scripts = dashboard.graphs.NoOfScripts;
    const gp = dashboard.graphs.GPDollar;
    expect(scripts.points).toHaveLength(31);

    // Day 1 (Sat 2026-08-01, 0.5 / 23.5)
    const satTarget = (5759 * 0.5) / 23.5;
    expect(scripts.points[0].target1).toBeCloseTo(satTarget, 2);

    // Day 2 (Sun 2026-08-02, closed -> weight 0 -> cumulative target unchanged, actual carries forward 130)
    expect(scripts.points[1].target1).toBeCloseTo(satTarget, 2);
    expect(scripts.points[1].actual).toBe(130);

    // Day 3 (Mon 2026-08-03, full day -> cumulative = 1.5 / 23.5, increment = 2x Saturday)
    const monIncrement = (5759 * 1.0) / 23.5;
    expect(scripts.points[2].target1).toBeCloseTo((5759 * 1.5) / 23.5, 2);
    expect(scripts.points[2].target1! - scripts.points[1].target1!).toBeCloseTo(monIncrement, 1);
    expect(scripts.points[2].actual).toBe(390);

    // Days after latestActualDate (2026-08-03) and future days after asOfDate (2026-08-12) must be null, never 0
    expect(scripts.points[3].actual).toBeNull();
    expect(scripts.points[20].actual).toBeNull();

    // End of month cumulative target equals exact monthly DB target
    expect(scripts.points[30].target1).toBeCloseTo(5759, 2);
    expect(scripts.points[30].target2).toBeCloseTo(6033, 2);
    expect(gp.points[30].target1).toBeCloseTo(121729.54, 2);
    expect(gp.points[30].target2).toBeCloseTo(127526.18, 2);
  });

  it('falls back to equal calendar-day weights when roster has no shifts', () => {
    const dashboard = buildTargetDashboard({
      period: 'MTD',
      anchorDate: '2026-08-15',
      todayDate: '2026-08-15',
      store: STORE_1,
      eodPoints: [],
      tillPoints: [],
      dbTargets: makeAug2026Targets(),
      shifts: [],
      modifications: [],
      leaves: [],
    });

    const pts = dashboard.graphs.NoOfScripts.points;
    expect(pts[0].target1).toBeCloseTo(5759 / 31, 2);
    expect(pts[1].target1).toBeCloseTo((5759 * 2) / 31, 2);
    expect(pts[30].target1).toBeCloseTo(5759, 2);
  });
});

describe('Adjusted GP calculation & confidentiality', () => {
  it('computes GP + Govt Recovery - Total Govt Contribution and ignores live-Z-only dates', () => {
    const tills: TillReportDataPoint[] = [
      // Full till import on Aug 10: 5000 + 6200 - 5900 = 5300
      ...makeTradingDayTills('2026-08-10', {
        scripts: 250,
        grossProfit: 5000,
        govtRecovery: 6200,
        totalGovtContribution: 5900,
        avgOtc: 10.4,
      }),
      // Live-Z only on Aug 11 (Script Count + Govt Recovery, NO Gross Profit ($))
      { storeID: 1, assignedDate: '2026-08-11', key: 'Script Count', quantity: 240, amount: 240 },
      { storeID: 1, assignedDate: '2026-08-11', key: 'Govt Recovery', quantity: 240, amount: 5800 },
    ];

    expect(computeAdjustedDailyGp(tills, '2026-08-10')).toEqual({ value: 5300, hasData: true });
    expect(computeAdjustedDailyGp(tills, '2026-08-11')).toEqual({ value: 0, hasData: false });

    const dashboard = buildTargetDashboard({
      period: 'WTD',
      anchorDate: '2026-08-11',
      todayDate: '2026-08-11',
      store: STORE_1,
      eodPoints: [],
      tillPoints: tills,
      dbTargets: makeAug2026Targets(),
      shifts: makeStandardAug2026Shifts(),
      modifications: [],
      leaves: [],
    });

    // Scripts includes both Aug 10 & Aug 11 (250 + 240 = 490)
    expect(dashboard.graphs.NoOfScripts.points[0].actual).toBe(250);
    expect(dashboard.graphs.NoOfScripts.points[1].actual).toBe(490);

    // GP stops at Aug 10 (5300) and does NOT create phantom GP from live-Z Govt Recovery on Aug 11
    expect(dashboard.graphs.GPDollar.points[0].actual).toBe(5300);
    expect(dashboard.graphs.GPDollar.points[1].actual).toBeNull();
    expect(dashboard.graphs.GPDollar.hideExactValues).toBe(true);
    expect(TARGET_METRIC_REGISTRY.GPDollar.hideExactValues).toBe(true);

    // GP summary reports % pace and NEVER contains a dollar sign or dollar figure
    const { target1Text, target2Text } = dashboard.graphs.GPDollar.summary;
    expect(target1Text).toMatch(/% (ahead of|behind) Target 1 pace|On Target 1 pace/);
    expect(target2Text).toMatch(/% (ahead of|behind) Target 2 pace|On Target 2 pace/);
    expect(target1Text).not.toContain('$');
    expect(target2Text).not.toContain('$');
    expect(target1Text).not.toContain('5,300');
  });
});

describe('OTC $/Customer rate behavior', () => {
  it('averages only active trading days with fallback formula and never sums daily rates', () => {
    const tills: TillReportDataPoint[] = [
      // Mon Aug 10: explicit Avg. OTC Sales Per Customer = 10.50
      ...makeTradingDayTills('2026-08-10', {
        scripts: 220,
        grossProfit: 4800,
        govtRecovery: 5000,
        totalGovtContribution: 4700,
        avgOtc: 10.5,
      }),
      // Tue Aug 11: no Avg. OTC row -> fallback 3360 / 300 = 11.20
      ...makeTradingDayTills('2026-08-11', {
        scripts: 210,
        grossProfit: 4600,
        govtRecovery: 4800,
        totalGovtContribution: 4500,
        otcSales: 3360,
        customers: 300,
      }),
      // Wed Aug 12: closed / no OTC data
    ];

    const dashboard = buildTargetDashboard({
      period: 'WTD',
      anchorDate: '2026-08-12',
      todayDate: '2026-08-12',
      store: STORE_1,
      eodPoints: [],
      tillPoints: tills,
      dbTargets: makeAug2026Targets(),
      shifts: makeStandardAug2026Shifts(),
      modifications: [],
      leaves: [],
    });

    const otc = dashboard.graphs.OTCCustomer;
    expect(otc.points[0].actual).toBe(10.5);
    expect(otc.points[1].actual).toBe(11.2);
    expect(otc.points[2].actual).toBeNull();
    expect(otc.points[6].actual).toBeNull();

    // Period summary average across 2 active days = (10.5 + 11.2) / 2 = 10.85 (NOT 21.70!)
    expect(otc.summary.latestActual).toBe(10.85);
    expect(otc.summary.target1AtPoint).toBe(10.02);
    expect(otc.summary.target1Text).toBe('$0.83 above Target 1');
    expect(otc.summary.target2Text).toBe('$0.34 above Target 2');
  });
});

describe('Snapshot carry-forward (ScriptsOnFile & SMSPatients) and MedsChecks gauge', () => {
  it('carries forward lookback snapshots without summing or dropping to zero between readings', () => {
    const eods: EODDataPoint[] = [
      // Lookback reading before WTD 2026-08-10..2026-08-16
      makeEod('2026-08-01', { scriptsOnFile: 2105, smsPatients: 1160, medschecks: 4 }),
      // Mon Aug 10: medschecks recorded, scriptsOnFile & smsPatients left 0
      makeEod('2026-08-10', { scriptsOnFile: 0, smsPatients: 0, medschecks: 2 }),
      // Wed Aug 12: updated snapshot readings + medschecks
      makeEod('2026-08-12', { scriptsOnFile: 2140, smsPatients: 1185, medschecks: 3 }),
      // Thu Aug 13: zero snapshot fields should NOT reset carried-forward value
      makeEod('2026-08-13', { scriptsOnFile: 0, smsPatients: 0, medschecks: 1 }),
    ];

    const dashboard = buildTargetDashboard({
      period: 'WTD',
      anchorDate: '2026-08-13',
      todayDate: '2026-08-13',
      store: STORE_1,
      eodPoints: eods,
      tillPoints: [],
      dbTargets: makeAug2026Targets(),
      shifts: makeStandardAug2026Shifts(),
      modifications: [],
      leaves: [],
    });

    const sof = dashboard.graphs.ScriptsOnFile;
    // Mon & Tue carry forward 2105 from 2026-08-01 lookback
    expect(sof.points[0].actual).toBe(2105);
    expect(sof.points[1].actual).toBe(2105);
    // Wed updates to 2140; Thu keeps 2140 (does not drop to 0 or sum to 4245)
    expect(sof.points[2].actual).toBe(2140);
    expect(sof.points[3].actual).toBe(2140);
    // Fri-Sun are after asOfDate (2026-08-13) -> null
    expect(sof.points[4].actual).toBeNull();
    expect(sof.points[6].actual).toBeNull();
    expect(sof.summary.latestActual).toBe(2140);
    expect(sof.summary.latestDate).toBe('2026-08-12');

    // SMSPatients gauge uses latest non-zero snapshot (1185 on 2026-08-12)
    expect(dashboard.gauges.smsPatients.actual).toBe(1185);
    expect(dashboard.gauges.smsPatients.hasActual).toBe(true);
    expect(dashboard.gauges.smsPatients.latestDate).toBe('2026-08-12');
    expect(dashboard.gauges.smsPatients.target1).toBe(1173);
    expect(dashboard.gauges.smsPatients.target2).toBe(1229);
    expect(dashboard.gauges.smsPatients.max).toBe(1229);

    // MedsChecks gauge sums ONLY inside the WTD period (2 + 3 + 1 = 6, excludes Aug 1 lookback!)
    expect(dashboard.gauges.medschecks.actual).toBe(6);
    // WTD MedsChecks target prorated by week roster duration (5.5 / 23.5)
    expect(dashboard.gauges.medschecks.target1).toBeCloseTo((22 * 5.5) / 23.5, 2);
    expect(dashboard.gauges.medschecks.target2).toBeCloseTo((26 * 5.5) / 23.5, 2);
  });
});

describe('YTD multi-month aggregation', () => {
  it('aggregates all days within each of the 12 months and leaves future/unconfigured entries null', () => {
    const tills: TillReportDataPoint[] = [
      // January: days 5 and 20 (NOT the 1st of the month!)
      ...makeTradingDayTills('2026-01-05', { scripts: 200, grossProfit: 4000, govtRecovery: 4500, totalGovtContribution: 4300, avgOtc: 9.8 }),
      ...makeTradingDayTills('2026-01-20', { scripts: 300, grossProfit: 6000, govtRecovery: 6500, totalGovtContribution: 6200, avgOtc: 10.2 }),
      // February: day 14
      ...makeTradingDayTills('2026-02-14', { scripts: 400, grossProfit: 8000, govtRecovery: 9000, totalGovtContribution: 8500, avgOtc: 11.0 }),
    ];
    const eods: EODDataPoint[] = [
      makeEod('2025-12-28', { scriptsOnFile: 2000, smsPatients: 1100, medschecks: 5 }),
      makeEod('2026-01-18', { scriptsOnFile: 2050, smsPatients: 1120, medschecks: 8 }),
      makeEod('2026-02-10', { scriptsOnFile: 0, smsPatients: 0, medschecks: 7 }),
    ];
    const targets: DBTargetDatapoint[] = [
      { date: '2026-01-01', storeID: 1, targetName: 'NoOfScripts', target1Growth: 5, target1Actual: 5000, useTarget1Growth: true, target2Growth: 10, target2Actual: 5500, useTarget2Growth: true },
      { date: '2026-02-01', storeID: 1, targetName: 'NoOfScripts', target1Growth: 5, target1Actual: 4800, useTarget1Growth: true, target2Growth: 10, target2Actual: 5200, useTarget2Growth: true },
      { date: '2026-01-01', storeID: 1, targetName: 'MedsChecks', target1Growth: 0, target1Actual: 20, useTarget1Growth: false, target2Growth: 0, target2Actual: 25, useTarget2Growth: false },
      { date: '2026-02-01', storeID: 1, targetName: 'MedsChecks', target1Growth: 0, target1Actual: 18, useTarget1Growth: false, target2Growth: 0, target2Actual: 22, useTarget2Growth: false },
    ];

    const dashboard = buildTargetDashboard({
      period: 'YTD',
      anchorDate: '2026-03-10',
      todayDate: '2026-03-10',
      store: STORE_1,
      eodPoints: eods,
      tillPoints: tills,
      dbTargets: targets,
      shifts: [],
      modifications: [],
      leaves: [],
    });

    const scripts = dashboard.graphs.NoOfScripts;
    expect(scripts.points).toHaveLength(12);
    // Jan sums 200 + 300 = 500; Feb cumulative = 500 + 400 = 900; Mar-Dec have no actual data -> null
    expect(scripts.points[0].actual).toBe(500);
    expect(scripts.points[1].actual).toBe(900);
    expect(scripts.points[2].actual).toBeNull();
    expect(scripts.points[11].actual).toBeNull();

    // Targets accumulate Jan (5000) -> Feb (9800), Mar-Dec unconfigured -> null
    expect(scripts.points[0].target1).toBe(5000);
    expect(scripts.points[1].target1).toBe(9800);
    expect(scripts.points[2].target1).toBeNull();
    // YTD summary prorates the partial final month (Feb 14 of 28 days = 0.5) for pace comparison: 5000 + 4800 * (14/28) = 7400
    expect(scripts.summary.target1AtPoint).toBe(7400);
    expect(scripts.summary.periodTarget1).toBe(9800);

    // OTC averages within each month: Jan (9.8+10.2)/2 = 10.0, Feb = 11.0, Mar = null
    expect(dashboard.graphs.OTCCustomer.points[0].actual).toBe(10);
    expect(dashboard.graphs.OTCCustomer.points[1].actual).toBe(11);
    expect(dashboard.graphs.OTCCustomer.points[2].actual).toBeNull();

    // ScriptsOnFile carries forward through March (<= asOfDate 2026-03-10), null from April onward
    expect(dashboard.graphs.ScriptsOnFile.points[0].actual).toBe(2050);
    expect(dashboard.graphs.ScriptsOnFile.points[1].actual).toBe(2050);
    expect(dashboard.graphs.ScriptsOnFile.points[2].actual).toBe(2050);
    expect(dashboard.graphs.ScriptsOnFile.points[3].actual).toBeNull();

    // YTD gauges: MedsChecks sums 2026 only (8 + 7 = 15, excluding 2025-12-28 lookback)
    expect(dashboard.gauges.medschecks.actual).toBe(15);
    expect(dashboard.gauges.medschecks.target1).toBe(38);
    expect(dashboard.gauges.medschecks.target2).toBe(47);
    expect(dashboard.gauges.smsPatients.actual).toBe(1120);
  });
});

describe('Missing & zero target honesty', () => {
  it('treats missing or <= 0 targets as null with no hardcoded fake fallbacks', () => {
    const zeroTargets: DBTargetDatapoint[] = [
      { date: '2026-08-01', storeID: 1, targetName: 'NoOfScripts', target1Growth: 0, target1Actual: 0, useTarget1Growth: false, target2Growth: 0, target2Actual: -5, useTarget2Growth: false },
    ];

    const dashboard = buildTargetDashboard({
      period: 'WTD',
      anchorDate: '2026-08-12',
      todayDate: '2026-08-12',
      store: STORE_1,
      eodPoints: [makeEod('2026-08-10', { medschecks: 3, smsPatients: 950, scriptsOnFile: 1800 })],
      tillPoints: makeTradingDayTills('2026-08-10', {
        scripts: 210,
        grossProfit: 4200,
        govtRecovery: 4800,
        totalGovtContribution: 4600,
        avgOtc: 10.1,
      }),
      dbTargets: zeroTargets,
      shifts: makeStandardAug2026Shifts(),
      modifications: [],
      leaves: [],
    });

    for (const key of ['NoOfScripts', 'OTCCustomer', 'GPDollar', 'ScriptsOnFile'] as const) {
      const s = dashboard.graphs[key];
      expect(s.hasTargets).toBe(false);
      expect(s.points.every((p) => p.target1 === null && p.target2 === null)).toBe(true);
      expect(s.summary.target1Text).toBe('No Target 1 configured');
      expect(s.summary.target2Text).toBe('No Target 2 configured');
    }

    expect(dashboard.gauges.medschecks.target1).toBeNull();
    expect(dashboard.gauges.medschecks.target2).toBeNull();
    expect(dashboard.gauges.medschecks.statusLine).toBe('No target configured');
    expect(dashboard.gauges.smsPatients.target1).toBeNull();
    expect(dashboard.gauges.smsPatients.target2).toBeNull();
    expect(dashboard.gauges.smsPatients.statusLine).toBe('No target configured');
  });
});

describe('computePriorYearTargetBaselines (Budget & Expenses prior-year reference)', () => {
  it('computes scripts sum, daily avg OTC, adjusted GP sum, latest snapshots, and MedsChecks sum', () => {
    const prevTills: TillReportDataPoint[] = [
      // Day 1: 2740 scripts, GP = 55000 + 60000 - 57000 = 58000, Avg OTC = 9.50
      ...makeTradingDayTills('2025-08-05', {
        scripts: 2740,
        grossProfit: 55000,
        govtRecovery: 60000,
        totalGovtContribution: 57000,
        avgOtc: 9.5,
      }),
      // Day 2: 2745 scripts, GP = 54932.90 + 62000 - 59000 = 57932.90, fallback OTC = 2994 / 300 = 9.98
      ...makeTradingDayTills('2025-08-19', {
        scripts: 2745,
        grossProfit: 54932.9,
        govtRecovery: 62000,
        totalGovtContribution: 59000,
        otcSales: 2994,
        customers: 300,
      }),
      // Day 3: Live-Z only Govt Recovery without Gross Profit ($) -> must NOT add to GP!
      { storeID: 1, assignedDate: '2025-08-25', key: 'Govt Recovery', quantity: 0, amount: 9999 },
    ];

    const prevEods: EODDataPoint[] = [
      // Deliberately out of chronological order to verify sorting
      makeEod('2025-08-29', { scriptsOnFile: 0, smsPatients: 0, medschecks: 6 }),
      makeEod('2025-08-02', { scriptsOnFile: 1980, smsPatients: 1090, medschecks: 7 }),
      makeEod('2025-08-22', { scriptsOnFile: 2026, smsPatients: 1117, medschecks: 8 }),
    ];

    const baselines = computePriorYearTargetBaselines(prevTills, prevEods);
    expect(baselines).toEqual({
      NoOfScripts: 5485,
      OTCCustomer: 9.74,
      GPDollar: 115932.9,
      ScriptsOnFile: 2026,
      MedsChecks: 21,
      SMSPatients: 1117,
    });
  });
});
