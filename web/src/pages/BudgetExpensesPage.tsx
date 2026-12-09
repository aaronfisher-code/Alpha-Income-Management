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

      {/* Card 1: Daily expenses Calculator (matching 14-budget-expenses.png) */}
      <div className="fx-card" style={{ padding: 18, maxWidth: 740 }}>
        <div style={{ fontSize: 15, textDecoration: 'underline', color: 'var(--alpha-text-dark)', marginBottom: 12 }}>
          Daily expenses Calculator
        </div>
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

      {/* Card 2: End of month figures */}
      <div className="fx-card" style={{ padding: 14, maxWidth: 620 }}>
        <table className="fx-sheet-table">
          <thead>
            <tr>
              <th style={{ textDecoration: 'underline' }}>End of month figures</th>
              <th>Income from xero</th>
              <th>From Spreadsheet</th>
              <th>Variance</th>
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

      {/* Card 3: Targets (6 metrics, bidirectional Growth % <-> Value) */}
      <div className="fx-card" style={{ padding: 14, maxWidth: 820 }}>
        <table className="fx-sheet-table">
          <thead>
            <tr>
              <th style={{ textDecoration: 'underline' }}>Targets</th>
              <th>This month last year</th>
              <th>Target 1 Growth (%)</th>
              <th>Target 1</th>
              <th>Target 2 Growth (%)</th>
              <th>Target 2</th>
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

      {/* Bottom Save Bar */}
      <div className="fx-card" style={{ padding: '12px 18px', flexDirection: 'row', alignItems: 'center', gap: 14 }}>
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
    </div>
  );
}
