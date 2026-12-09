import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import {
  accountPaymentApi,
  budgetApi,
  eodApi,
  leaveApi,
  rosterApi,
  targetApi,
  tillReportApi,
} from '../api/services';
import { PERMISSIONS, hasPermission } from '../domain/permissions';
import { computeRosterSummary, getMonthDates } from '../domain/rosterUtils';
import { computeGrowthFromTarget, computeTargetFromGrowth } from '../domain/calculations';
import { MonthYearSelector } from '../components/fx/MonthYearSelector';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { useIsMobile } from '../components/fx/useViewport';
import { formatCurrency } from '../domain/tillBalance';
import type { BudgetAndExpensesDataPoint, DBTargetDatapoint, TargetNameKey } from '../types/domain';

const EMPTY_BUDGET = (storeID: number, yearMonth: string): BudgetAndExpensesDataPoint => ({
  date: `${yearMonth}-01`,
  storeID,
  monthlyRent: 0,
  dailyOutgoings: 0,
  buildingOutgoings: 0,
  monthlyLoan: 0,
  cpaIncome: 0,
  lanternIncome: 0,
  otherIncome: 0,
  atoGSTrefund: 0,
  monthlyWages: 0,
});

const TARGET_SPECS: Array<{ key: TargetNameKey; label: string; isCurrency: boolean }> = [
  { key: 'NoOfScripts', label: 'Number of Scripts', isCurrency: false },
  { key: 'OTCCustomer', label: 'OTC $/Customer', isCurrency: true },
  { key: 'GPDollar', label: 'GP ($)', isCurrency: true },
  { key: 'ScriptsOnFile', label: 'Scripts on file', isCurrency: false },
  { key: 'MedsChecks', label: 'Medschecks', isCurrency: false },
  { key: 'SMSPatients', label: 'SMS Patients', isCurrency: false },
];

/**
 * Exact web counterpart of BudgetAndExpensesPage.fxml + BudgetAndExpensesController.java
 * verified against web/visual-baseline/javafx/14-budget-expenses.png.
 */
export function BudgetExpensesPage() {
  const { user, currentStore, currentDate, setCurrentDate, config } = useAuth();
  const dialogPane = useDialogPane();
  const isMobile = useIsMobile();
  const yearMonth = currentDate.slice(0, 7);
  const canEdit = hasPermission(user, PERMISSIONS.BUDGET_EDIT);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const [rosterCounts, setRosterCounts] = useState({ totalDays: 31, openDays: 0, partialDays: 0 });
  const [spreadsheetIncome, setSpreadsheetIncome] = useState({ cpa: 0, lantern: 0, other: 0 });
  const [budget, setBudget] = useState<BudgetAndExpensesDataPoint>(() =>
    EMPTY_BUDGET(currentStore?.storeID ?? 1, yearMonth)
  );
  const [priorYear, setPriorYear] = useState<Record<TargetNameKey, number>>({
    NoOfScripts: 0,
    OTCCustomer: 0,
    GPDollar: 0,
    ScriptsOnFile: 0,
    MedsChecks: 0,
    SMSPatients: 0,
  });
  const [targets, setTargets] = useState<Record<TargetNameKey, DBTargetDatapoint>>(() => {
    const out = {} as Record<TargetNameKey, DBTargetDatapoint>;
    for (const s of TARGET_SPECS) {
      out[s.key] = {
        date: `${yearMonth}-01`,
        storeID: currentStore?.storeID ?? 1,
        targetName: s.key,
        target1Growth: 0,
        target1Actual: 0,
        useTarget1Growth: true,
        target2Growth: 0,
        target2Actual: 0,
        useTarget2Growth: true,
      };
    }
    return out;
  });

  const loadMonth = useCallback(async () => {
    if (!currentStore) return;
    setLoading(true);
    const dates = getMonthDates(yearMonth);
    const start = dates[0];
    const end = dates[dates.length - 1];

    const prevYear = `${Number(yearMonth.slice(0, 4)) - 1}-${yearMonth.slice(5, 7)}`;
    const prevDates = getMonthDates(prevYear);

    try {
      const [
        budgetRec,
        targetRecs,
        cpaTot,
        tacTot,
        otherTot,
        shifts,
        mods,
        leaves,
        prevTills,
        prevEods,
      ] = await Promise.all([
        budgetApi.get(currentStore.storeID, yearMonth),
        targetApi.getMonth(currentStore.storeID, yearMonth),
        accountPaymentApi.getTotal(currentStore.storeID, yearMonth, 'CPA'),
        accountPaymentApi.getTotal(currentStore.storeID, yearMonth, 'TAC'),
        accountPaymentApi.getTotal(currentStore.storeID, yearMonth, 'OTHER'),
        rosterApi.getShifts(currentStore.storeID, start, end),
        rosterApi.getModifications(currentStore.storeID, start, end),
        leaveApi.getRange(currentStore.storeID, start, end),
        tillReportApi.getDataPoints(
          currentStore.storeID,
          prevDates[0],
          prevDates[prevDates.length - 1],
          config.zLiveEnabled
        ),
        eodApi.getRange(currentStore.storeID, prevDates[0], prevDates[prevDates.length - 1]),
      ]);

      const roster = computeRosterSummary(currentStore, dates, shifts, mods, leaves);
      setRosterCounts({
        totalDays: roster.totalDays,
        openDays: roster.openDays,
        partialDays: roster.partialDays,
      });
      setSpreadsheetIncome({ cpa: cpaTot, lantern: tacTot, other: otherTot });
      setBudget(budgetRec ?? EMPTY_BUDGET(currentStore.storeID, yearMonth));

      // Compute prior-year monthly/daily reference averages
      const sumKey = (k: string, field: 'amount' | 'quantity') =>
        prevTills.filter((t) => t.key === k).reduce((a, b) => a + Number(b[field] || 0), 0);
      const prevCust = sumKey('Total Customers Served', 'quantity');
      const prevOtcAmt = sumKey('Total Sales-OTC Sales', 'amount');
      const prevPy: Record<TargetNameKey, number> = {
        NoOfScripts: Math.round(sumKey('Script Count', 'quantity')),
        OTCCustomer: prevCust > 0 ? Number((prevOtcAmt / prevCust).toFixed(2)) : 0,
        GPDollar: Number(sumKey('Gross Profit ($)', 'amount').toFixed(2)),
        ScriptsOnFile: prevEods.length > 0 ? Math.round(prevEods.reduce((a, e) => a + e.scriptsOnFile, 0) / prevEods.length) : 0,
        MedsChecks: prevEods.reduce((a, e) => a + e.medschecks, 0),
        SMSPatients: prevEods.length > 0 ? Math.round(prevEods.reduce((a, e) => a + e.smsPatients, 0) / prevEods.length) : 0,
      };
      setPriorYear(prevPy);

      const tMap = {} as Record<TargetNameKey, DBTargetDatapoint>;
      for (const spec of TARGET_SPECS) {
        const found = targetRecs.find((t) => t.targetName === spec.key);
        const py = prevPy[spec.key];
        if (found) {
          tMap[spec.key] = {
            ...found,
            target1Actual: found.useTarget1Growth && py > 0 ? computeTargetFromGrowth(py, found.target1Growth) : found.target1Actual,
            target2Actual: found.useTarget2Growth && py > 0 ? computeTargetFromGrowth(py, found.target2Growth) : found.target2Actual,
          };
        } else {
          tMap[spec.key] = {
            date: `${yearMonth}-01`,
            storeID: currentStore.storeID,
            targetName: spec.key,
            target1Growth: 0,
            target1Actual: py,
            useTarget1Growth: true,
            target2Growth: 0,
            target2Actual: py,
            useTarget2Growth: true,
          };
        }
      }
      setTargets(tMap);
    } catch (err) {
      await dialogPane.showError('Error loading Budget & Expenses', err);
    } finally {
      setLoading(false);
    }
  }, [currentStore, yearMonth, config.zLiveEnabled, dialogPane]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const dailyRent = rosterCounts.totalDays > 0 ? budget.monthlyRent / rosterCounts.totalDays : 0;
  const totalDailyAvg =
    dailyRent +
    budget.dailyOutgoings +
    (rosterCounts.totalDays > 0 ? budget.buildingOutgoings / rosterCounts.totalDays : 0);

  const updateBudget = (field: keyof BudgetAndExpensesDataPoint, raw: string) => {
    const n = Number(raw);
    setBudget((prev) => ({ ...prev, [field]: Number.isFinite(n) ? n : 0 }));
  };

  const updateTargetGrowth = (key: TargetNameKey, tier: 1 | 2, raw: string) => {
    const g = Number(raw);
    const val = Number.isFinite(g) ? g : 0;
    const py = priorYear[key];
    setTargets((prev) => {
      const cur = prev[key];
      return {
        ...prev,
        [key]:
          tier === 1
            ? { ...cur, target1Growth: val, target1Actual: computeTargetFromGrowth(py, val), useTarget1Growth: true }
            : { ...cur, target2Growth: val, target2Actual: computeTargetFromGrowth(py, val), useTarget2Growth: true },
      };
    });
  };

  const updateTargetActual = (key: TargetNameKey, tier: 1 | 2, raw: string) => {
    const a = Number(raw);
    const val = Number.isFinite(a) ? a : 0;
    const py = priorYear[key];
    setTargets((prev) => {
      const cur = prev[key];
      return {
        ...prev,
        [key]:
          tier === 1
            ? { ...cur, target1Actual: val, target1Growth: computeGrowthFromTarget(py, val), useTarget1Growth: false }
            : { ...cur, target2Actual: val, target2Growth: computeGrowthFromTarget(py, val), useTarget2Growth: false },
      };
    });
  };

  const handleSave = async () => {
    if (!currentStore || !canEdit || saving) return;
    setSaving(true);
    try {
      await budgetApi.save({ ...budget, storeID: currentStore.storeID, date: `${yearMonth}-01` });
      await Promise.all(
        TARGET_SPECS.map((s) =>
          targetApi.save({ ...targets[s.key], storeID: currentStore.storeID, date: `${yearMonth}-01` })
        )
      );
      setStatusMsg(`Last saved at ${new Date().toLocaleTimeString()}`);
    } catch (err) {
      await dialogPane.showError('Error saving budget and targets', err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fx-page scrollable">
      <MonthYearSelector
        yearMonth={yearMonth}
        onChange={(ym) => setCurrentDate(`${ym}-01`)}
        loading={loading}
      />

      {isMobile ? (
        <>
          {/* Mobile Card 1: Daily expenses Calculator */}
          <div className="fx-card fx-fin-card">
            <div className="fx-fin-card-header">
              <span className="fx-fin-card-title">Daily expenses Calculator</span>
            </div>

            {/* General KPI strip */}
            <div className="fx-fin-kpi-3">
              <div className="fx-fin-metric">
                <span className="fx-fin-metric-label">Total Days</span>
                <span className="fx-fin-metric-val strong">{rosterCounts.totalDays}</span>
              </div>
              <div className="fx-fin-metric center">
                <span className="fx-fin-metric-label">Open Days</span>
                <span className="fx-fin-metric-val strong">{rosterCounts.openDays}</span>
              </div>
              <div className="fx-fin-metric right">
                <span className="fx-fin-metric-label">Partial Days</span>
                <span className="fx-fin-metric-val strong">{rosterCounts.partialDays}</span>
              </div>
            </div>

            <div className="fx-fin-section-label">Rent</div>
            <div className="fx-fin-field-row">
              <label className="fx-fin-field-label" htmlFor="mob-monthly-rent">Monthly Rent (ex GST)</label>
              <div className={`fx-fin-money-box${!canEdit ? ' disabled' : ''}`}>
                <span>$</span>
                <input
                  id="mob-monthly-rent"
                  type="number"
                  step="0.01"
                  disabled={!canEdit}
                  className="fx-sheet-input"
                  value={budget.monthlyRent}
                  onChange={(e) => updateBudget('monthlyRent', e.target.value)}
                />
              </div>
            </div>
            <div className="fx-fin-readonly-row">
              <span>Daily Rent</span>
              <strong>{formatCurrency(dailyRent)}</strong>
            </div>

            <div className="fx-fin-section-label">Wages</div>
            <div className="fx-fin-field-row">
              <label className="fx-fin-field-label" htmlFor="mob-monthly-wages">Monthly Wages</label>
              <div className={`fx-fin-money-box${!canEdit ? ' disabled' : ''}`}>
                <span>$</span>
                <input
                  id="mob-monthly-wages"
                  type="number"
                  step="0.01"
                  disabled={!canEdit}
                  className="fx-sheet-input"
                  value={budget.monthlyWages}
                  onChange={(e) => updateBudget('monthlyWages', e.target.value)}
                />
              </div>
            </div>

            <div className="fx-fin-section-label">Outgoings</div>
            <div className="fx-fin-field-row">
              <label className="fx-fin-field-label" htmlFor="mob-daily-outgoings">
                Daily outgoings <small>(previously determined)</small>
              </label>
              <div className={`fx-fin-money-box${!canEdit ? ' disabled' : ''}`}>
                <span>$</span>
                <input
                  id="mob-daily-outgoings"
                  type="number"
                  step="0.01"
                  disabled={!canEdit}
                  className="fx-sheet-input"
                  value={budget.dailyOutgoings}
                  onChange={(e) => updateBudget('dailyOutgoings', e.target.value)}
                />
              </div>
            </div>
            <div className="fx-fin-field-row">
              <label className="fx-fin-field-label" htmlFor="mob-building-outgoings">Monthly Rental outgoings</label>
              <div className={`fx-fin-money-box${!canEdit ? ' disabled' : ''}`}>
                <span>$</span>
                <input
                  id="mob-building-outgoings"
                  type="number"
                  step="0.01"
                  disabled={!canEdit}
                  className="fx-sheet-input"
                  value={budget.buildingOutgoings}
                  onChange={(e) => updateBudget('buildingOutgoings', e.target.value)}
                />
              </div>
            </div>

            <div className="fx-fin-total-strip">
              <span>Total Daily avg. Rent &amp; expenses</span>
              <strong>{formatCurrency(totalDailyAvg)}</strong>
            </div>

            <div className="fx-fin-section-label">Loan</div>
            <div className="fx-fin-field-row">
              <label className="fx-fin-field-label" htmlFor="mob-monthly-loan">Monthly loan expense</label>
              <div className={`fx-fin-money-box${!canEdit ? ' disabled' : ''}`}>
                <span>$</span>
                <input
                  id="mob-monthly-loan"
                  type="number"
                  step="0.01"
                  disabled={!canEdit}
                  className="fx-sheet-input"
                  value={budget.monthlyLoan}
                  onChange={(e) => updateBudget('monthlyLoan', e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Mobile Card 2: End of month figures */}
          <div className="fx-card fx-fin-card">
            <div className="fx-fin-card-header">
              <span className="fx-fin-card-title">End of month figures</span>
            </div>

            <div className="fx-fin-list">
              {(
                [
                  ['6CPA Income', 'cpaIncome', spreadsheetIncome.cpa],
                  ['Lantern Pay Income', 'lanternIncome', spreadsheetIncome.lantern],
                  ['Other direct debit income', 'otherIncome', spreadsheetIncome.other],
                ] as const
              ).map(([label, key, sheetVal]) => {
                const diff = Number(budget[key]) - sheetVal;
                const absDiff = Math.abs(diff);
                const pillTone = absDiff < 0.01 ? 'ok' : absDiff <= 1 ? 'warn' : 'alert';
                const signedDiff = diff > 0 ? `+${formatCurrency(diff)}` : formatCurrency(diff);
                return (
                  <div key={key} className="fx-fin-item">
                    <div className="fx-fin-item-head">
                      <span className="fx-fin-item-label">{label}</span>
                      <span className={`fx-inv-var-pill ${pillTone}`}>{signedDiff}</span>
                    </div>
                    <div className="fx-fin-eom-grid">
                      <div className="fx-fin-input-col">
                        <span className="fx-fin-metric-label">Income from Xero</span>
                        <div className={`fx-fin-money-box full${!canEdit ? ' disabled' : ''}`}>
                          <span>$</span>
                          <input
                            type="number"
                            step="0.01"
                            aria-label={`${label} from Xero`}
                            disabled={!canEdit}
                            className="fx-sheet-input"
                            value={budget[key]}
                            onChange={(e) => updateBudget(key, e.target.value)}
                          />
                        </div>
                      </div>
                      <div className="fx-fin-metric right" style={{ justifyContent: 'center' }}>
                        <span className="fx-fin-metric-label">Spreadsheet</span>
                        <span className="fx-fin-metric-val strong">{formatCurrency(sheetVal)}</span>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="fx-fin-item">
                <div className="fx-fin-field-row">
                  <label className="fx-fin-field-label" htmlFor="mob-ato-gst">ATO - GST BAS refund</label>
                  <div className={`fx-fin-money-box${!canEdit ? ' disabled' : ''}`}>
                    <span>$</span>
                    <input
                      id="mob-ato-gst"
                      type="number"
                      step="0.01"
                      disabled={!canEdit}
                      className="fx-sheet-input"
                      value={budget.atoGSTrefund}
                      onChange={(e) => updateBudget('atoGSTrefund', e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Card 3: Targets (6 metrics, bidirectional Growth % <-> Target Value) */}
          <div className="fx-card fx-fin-card">
            <div className="fx-fin-card-header">
              <span className="fx-fin-card-title">Targets</span>
              <span className="fx-fin-item-sub">Growth % &harr; Value</span>
            </div>

            <div className="fx-fin-list">
              {TARGET_SPECS.map((spec) => {
                const t = targets[spec.key];
                const py = priorYear[spec.key];
                const pyLabel = spec.isCurrency ? formatCurrency(py) : py.toLocaleString();
                return (
                  <div key={spec.key} className="fx-fin-item">
                    <div className="fx-fin-item-head">
                      <span className="fx-fin-item-label">{spec.label}</span>
                      <span className="fx-mobile-card-badge">Last yr: {pyLabel}</span>
                    </div>

                    <div className="fx-fin-target-rows">
                      {([1, 2] as const).map((tierNum) => {
                        const growthVal = tierNum === 1 ? t.target1Growth : t.target2Growth;
                        const actualVal = tierNum === 1 ? t.target1Actual : t.target2Actual;
                        return (
                          <div key={tierNum} className="fx-fin-target-tier">
                            <span className="fx-fin-tier-tag">T{tierNum}</span>
                            <div className={`fx-fin-money-box full${!canEdit ? ' disabled' : ''}`}>
                              <input
                                type="number"
                                step="0.1"
                                aria-label={`${spec.label} Target ${tierNum} Growth (%)`}
                                disabled={!canEdit}
                                className="fx-sheet-input"
                                value={growthVal}
                                onChange={(e) => updateTargetGrowth(spec.key, tierNum, e.target.value)}
                              />
                              <span>%</span>
                            </div>
                            <div className={`fx-fin-money-box full alt${!canEdit ? ' disabled' : ''}`}>
                              {spec.isCurrency && <span>$</span>}
                              <input
                                type="number"
                                step={spec.isCurrency ? '0.01' : '1'}
                                aria-label={`${spec.label} Target ${tierNum}`}
                                disabled={!canEdit}
                                className="fx-sheet-input"
                                value={actualVal}
                                onChange={(e) => updateTargetActual(spec.key, tierNum, e.target.value)}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile Save Bar */}
          <div className="fx-card fx-fin-save-card">
            <button
              type="button"
              className="mfx-btn mfx-btn-primary"
              disabled={!canEdit || saving}
              onClick={handleSave}
              style={{ width: '100%', height: 42 }}
            >
              {saving ? 'Saving...' : 'Save Budget & Targets'}
            </button>
            {statusMsg && <div className="fx-fin-save-status">{statusMsg}</div>}
          </div>
        </>
      ) : (
        <>
          {/* Card 1: Daily expenses Calculator (matching 14-budget-expenses.png) */}
          <div className="fx-card" style={{ padding: 18, width: '100%', maxWidth: 740 }}>
            <div style={{ fontSize: 15, textDecoration: 'underline', color: 'var(--alpha-text-dark)', marginBottom: 12 }}>
              Daily expenses Calculator
            </div>
            <div className="fx-sheet-scroll">
              <table className="fx-sheet-table">
                <tbody>
                  <tr>
                    <td className="label-cell" style={{ width: 230, fontWeight: 600, border: 'none' }}>General</td>
                    <td className="label-cell" style={{ border: 'none' }}>No. days this month</td>
                    <td style={{ width: 170 }}><input className="fx-sheet-input disabled" readOnly value={rosterCounts.totalDays} /></td>
                  </tr>
                  <tr>
                    <td style={{ border: 'none' }} />
                    <td className="label-cell" style={{ border: 'none' }}>No. Open Days</td>
                    <td><input className="fx-sheet-input disabled" readOnly value={rosterCounts.openDays} /></td>
                  </tr>
                  <tr>
                    <td style={{ border: 'none' }} />
                    <td className="label-cell" style={{ border: 'none' }}>No. Partial Days</td>
                    <td><input className="fx-sheet-input disabled" readOnly value={rosterCounts.partialDays} /></td>
                  </tr>
                  <tr>
                    <td className="label-cell" style={{ fontWeight: 600, border: 'none' }}>Rent</td>
                    <td className="label-cell" style={{ border: 'none' }}>Monthly Rent (ex GST)</td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                        value={budget.monthlyRent}
                        onChange={(e) => updateBudget('monthlyRent', e.target.value)}
                      />
                    </td>
                  </tr>
                  <tr>
                    <td style={{ border: 'none' }} />
                    <td className="label-cell" style={{ border: 'none' }}>Daily Rent</td>
                    <td><input className="fx-sheet-input disabled" readOnly value={`$ ${dailyRent.toFixed(2)}`} /></td>
                  </tr>
                  <tr>
                    <td className="label-cell" style={{ fontWeight: 600, border: 'none' }}>Wages</td>
                    <td className="label-cell" style={{ border: 'none' }}>Monthly Wages</td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                        value={budget.monthlyWages}
                        onChange={(e) => updateBudget('monthlyWages', e.target.value)}
                      />
                    </td>
                  </tr>
                  <tr>
                    <td className="label-cell" style={{ fontWeight: 600, border: 'none' }}>Outgoings</td>
                    <td className="label-cell" style={{ border: 'none' }}>Daily outgoings (previously determined)</td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                        value={budget.dailyOutgoings}
                        onChange={(e) => updateBudget('dailyOutgoings', e.target.value)}
                      />
                    </td>
                  </tr>
                  <tr>
                    <td style={{ border: 'none' }} />
                    <td className="label-cell" style={{ border: 'none' }}>Monthly Rental outgoings</td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                        value={budget.buildingOutgoings}
                        onChange={(e) => updateBudget('buildingOutgoings', e.target.value)}
                      />
                    </td>
                  </tr>
                  <tr>
                    <td className="label-cell" style={{ fontWeight: 600, border: 'none' }} colSpan={2}>
                      Total Daily average Rent and expenses
                    </td>
                    <td><input className="fx-sheet-input disabled" readOnly value={`$ ${totalDailyAvg.toFixed(2)}`} /></td>
                  </tr>
                  <tr>
                    <td className="label-cell" style={{ fontWeight: 600, border: 'none' }}>Loan</td>
                    <td className="label-cell" style={{ border: 'none' }}>Monthly loan expense</td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                        value={budget.monthlyLoan}
                        onChange={(e) => updateBudget('monthlyLoan', e.target.value)}
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Card 2: End of month figures */}
          <div className="fx-card" style={{ padding: 14, width: '100%', maxWidth: 620 }}>
            <div className="fx-sheet-scroll">
              <table className="fx-sheet-table">
                <thead>
                  <tr>
                    <th style={{ textDecoration: 'underline', minWidth: 160 }}>End of month figures</th>
                    <th style={{ minWidth: 110 }}>Income from xero</th>
                    <th style={{ minWidth: 110 }}>From Spreadsheet</th>
                    <th style={{ minWidth: 110 }}>Variance</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['6CPA Income', 'cpaIncome', spreadsheetIncome.cpa],
                      ['Lantern Pay Income', 'lanternIncome', spreadsheetIncome.lantern],
                      ['Other direct debit income', 'otherIncome', spreadsheetIncome.other],
                    ] as const
                  ).map(([label, key, sheetVal]) => (
                    <tr key={key}>
                      <td className="label-cell">{label}</td>
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          disabled={!canEdit}
                          className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                          value={budget[key]}
                          onChange={(e) => updateBudget(key, e.target.value)}
                        />
                      </td>
                      <td><input className="fx-sheet-input disabled" readOnly value={`$ ${sheetVal.toFixed(2)}`} /></td>
                      <td>
                        <input
                          className="fx-sheet-input disabled"
                          readOnly
                          value={`$ ${(Number(budget[key]) - sheetVal).toFixed(2)}`}
                        />
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td className="label-cell">ATO - GST BAS refund</td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                        value={budget.atoGSTrefund}
                        onChange={(e) => updateBudget('atoGSTrefund', e.target.value)}
                      />
                    </td>
                    <td style={{ border: 'none' }} />
                    <td style={{ border: 'none' }} />
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Card 3: Targets (6 metrics, bidirectional Growth % <-> Value) */}
          <div className="fx-card" style={{ padding: 14, width: '100%', maxWidth: 820 }}>
            <div className="fx-sheet-scroll">
              <table className="fx-sheet-table">
                <thead>
                  <tr>
                    <th style={{ textDecoration: 'underline', minWidth: 150 }}>Targets</th>
                    <th style={{ minWidth: 110 }}>This month last year</th>
                    <th style={{ minWidth: 110 }}>Target 1 Growth (%)</th>
                    <th style={{ minWidth: 110 }}>Target 1</th>
                    <th style={{ minWidth: 110 }}>Target 2 Growth (%)</th>
                    <th style={{ minWidth: 110 }}>Target 2</th>
                  </tr>
                </thead>
                <tbody>
                  {TARGET_SPECS.map((spec) => {
                    const t = targets[spec.key];
                    const py = priorYear[spec.key];
                    return (
                      <tr key={spec.key}>
                        <td className="label-cell">{spec.label}</td>
                        <td>
                          <input
                            className="fx-sheet-input disabled"
                            readOnly
                            value={spec.isCurrency ? `$ ${py.toFixed(2)}` : String(py)}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step="0.1"
                            disabled={!canEdit}
                            className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                            value={t.target1Growth}
                            onChange={(e) => updateTargetGrowth(spec.key, 1, e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step={spec.isCurrency ? '0.01' : '1'}
                            disabled={!canEdit}
                            className={`fx-sheet-input alt${!canEdit ? ' disabled' : ''}`}
                            value={t.target1Actual}
                            onChange={(e) => updateTargetActual(spec.key, 1, e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step="0.1"
                            disabled={!canEdit}
                            className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                            value={t.target2Growth}
                            onChange={(e) => updateTargetGrowth(spec.key, 2, e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step={spec.isCurrency ? '0.01' : '1'}
                            disabled={!canEdit}
                            className={`fx-sheet-input alt${!canEdit ? ' disabled' : ''}`}
                            value={t.target2Actual}
                            onChange={(e) => updateTargetActual(spec.key, 2, e.target.value)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Bottom Save Bar */}
          <div className="fx-card" style={{ padding: '12px 18px', flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="mfx-btn mfx-btn-primary"
              disabled={!canEdit || saving}
              onClick={handleSave}
              style={{ width: 150, height: 40 }}
            >
              {saving ? 'Saving...' : 'Save'}
            </button>
            {saving && <span className="mfx-spinner" />}
            {statusMsg && <span style={{ fontSize: 13, color: 'var(--alpha-text)' }}>{statusMsg}</span>}
          </div>
        </>
      )}
    </div>
  );
}
