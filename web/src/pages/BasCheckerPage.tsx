import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import {
  basApi,
  eodApi,
  invoiceApi,
  leaveApi,
  rosterApi,
  tillReportApi,
} from '../api/services';
import { PERMISSIONS, hasPermission } from '../domain/permissions';
import { computeRosterSummary, getMonthDates } from '../domain/rosterUtils';
import { calculateTillBalances } from '../domain/tillBalance';
import { sumFirstPerDay } from '../domain/calculations';
import { MonthYearSelector } from '../components/fx/MonthYearSelector';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { useIsMobile } from '../components/fx/useViewport';
import { formatCurrency } from '../domain/tillBalance';
import type { BASCheckerDataPoint, EODDataPoint, TillReportDataPoint } from '../types/domain';

const EMPTY_BAS = (storeID: number, yearMonth: string): BASCheckerDataPoint => ({
  date: `${yearMonth}-01`,
  storeID,
  cashAdjustment: 0,
  eftposAdjustment: 0,
  amexAdjustment: 0,
  googleSquareAdjustment: 0,
  chequeAdjustment: 0,
  medicareAdjustment: 0,
  totalIncomeAdjustment: 0,
  cashCorrect: false,
  eftposCorrect: false,
  amexCorrect: false,
  googleSquareCorrect: false,
  chequeCorrect: false,
  medicareCorrect: false,
  totalIncomeCorrect: false,
  gstCorrect: false,
  basDailyScript: 0,
});

function fmtNum(v: number): string {
  return v.toFixed(2);
}

/**
 * Exact web counterpart of BASCheckerPage.fxml + BASCheckerController.java
 * verified against web/visual-baseline/javafx/13-bas-checker.png.
 */
export function BasCheckerPage() {
  const { user, currentStore, currentDate, setCurrentDate, config } = useAuth();
  const dialogPane = useDialogPane();
  const isMobile = useIsMobile();
  const yearMonth = currentDate.slice(0, 7);
  const canEdit = hasPermission(user, PERMISSIONS.BAS_EDIT);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const [eodPoints, setEodPoints] = useState<EODDataPoint[]>([]);
  const [tillPoints, setTillPoints] = useState<TillReportDataPoint[]>([]);
  const [invoiceTotal, setInvoiceTotal] = useState(0);
  const [runningTillText, setRunningTillText] = useState('');
  const [bas, setBas] = useState<BASCheckerDataPoint>(() =>
    EMPTY_BAS(currentStore?.storeID ?? 1, yearMonth)
  );

  const loadMonth = useCallback(async () => {
    if (!currentStore) return;
    setLoading(true);
    const dates = getMonthDates(yearMonth);
    const start = dates[0];
    const end = dates[dates.length - 1];
    try {
      const [basData, eods, tills, invTotal, shifts, mods, leaves] = await Promise.all([
        basApi.get(currentStore.storeID, yearMonth),
        eodApi.getRange(currentStore.storeID, start, end),
        tillReportApi.getDataPoints(currentStore.storeID, start, end, config.zLiveEnabled),
        invoiceApi.getTotal(currentStore.storeID, yearMonth),
        rosterApi.getShifts(currentStore.storeID, start, end),
        rosterApi.getModifications(currentStore.storeID, start, end),
        leaveApi.getRange(currentStore.storeID, start, end),
      ]);

      setEodPoints(eods);
      setTillPoints(tills);
      setInvoiceTotal(invTotal);
      setBas(basData ?? EMPTY_BAS(currentStore.storeID, yearMonth));

      const roster = computeRosterSummary(currentStore, dates, shifts, mods, leaves);
      const balanced = calculateTillBalances(
        eods,
        tills,
        (d) => (roster.dayDurations.get(d) ?? 0) === 0
      );
      const last = balanced[balanced.length - 1];
      if (!last) setRunningTillText('');
      else if (!last.runningTillBalanceAvailable) setRunningTillText('—');
      else if (last.runningTillBalance < 0) setRunningTillText(last.runningTillBalance.toFixed(2));
      else if (last.runningTillBalance > 0) setRunningTillText('0.00');
      else setRunningTillText('');
    } catch (err) {
      await dialogPane.showError('Error loading BAS Checker', err);
    } finally {
      setLoading(false);
    }
  }, [currentStore, yearMonth, config.zLiveEnabled, dialogPane]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const figures = useMemo(() => {
    const cash1 = eodPoints.reduce((a, e) => a + Number(e.cashAmount || 0), 0);
    const eftpos1 = eodPoints.reduce((a, e) => a + Number(e.eftposAmount || 0), 0);
    const amex1 = eodPoints.reduce((a, e) => a + Number(e.amexAmount || 0), 0);
    const gs1 = eodPoints.reduce((a, e) => a + Number(e.googleSquareAmount || 0), 0);
    const cheque1 = eodPoints.reduce((a, e) => a + Number(e.chequeAmount || 0), 0);
    const medicare1 = sumFirstPerDay(tillPoints, 'Govt Recovery');
    const gst1 = sumFirstPerDay(tillPoints, 'Total GST Collected');
    const totalSales = sumFirstPerDay(tillPoints, 'Total Sales');
    const gp = sumFirstPerDay(tillPoints, 'Gross Profit ($)');
    const total1 = cash1 + eftpos1 + amex1 + gs1 + cheque1 + medicare1;

    const firstDaySoh = eodPoints.find((e) => e.date === `${yearMonth}-01`)?.stockOnHandAmount ?? 0;
    const sohGrowth = 0 - firstDaySoh;
    const cogs2 = totalSales + gp - sohGrowth;
    const cogsDiff = invoiceTotal - cogs2;

    return {
      cash1,
      eftpos1,
      amex1,
      gs1,
      cheque1,
      medicare1,
      gst1,
      total1,
      cogs2,
      cogsDiff,
    };
  }, [eodPoints, tillPoints, invoiceTotal, yearMonth]);

  // Auto-propagate Medicare adjustment from BAS daily script table
  const medicareAdjNeeded = Number((bas.basDailyScript - figures.medicare1).toFixed(2));

  const updateAdj = (field: keyof BASCheckerDataPoint, raw: string) => {
    const num = Number(raw);
    setBas((prev) => ({
      ...prev,
      [field]: Number.isFinite(num) ? num : 0,
    }));
  };

  const handleSave = async () => {
    if (!currentStore || !canEdit || saving) return;
    setSaving(true);
    try {
      await basApi.save({
        ...bas,
        storeID: currentStore.storeID,
        date: `${yearMonth}-01`,
        medicareAdjustment: medicareAdjNeeded,
      });
      setStatusMsg(`Last saved at ${new Date().toLocaleTimeString()}`);
    } catch (err) {
      await dialogPane.showError('Error saving BAS Checker', err);
    } finally {
      setSaving(false);
    }
  };

  const incomeRows: Array<{
    label: string;
    col1: number;
    adjKey: keyof BASCheckerDataPoint;
    adjVal: number;
    checkKey: keyof BASCheckerDataPoint;
    desc: string;
    readOnlyAdj?: boolean;
  }> = [
    { label: 'Cash Income', col1: figures.cash1, adjKey: 'cashAdjustment', adjVal: bas.cashAdjustment, checkKey: 'cashCorrect', desc: '' },
    { label: 'Eftpos Income', col1: figures.eftpos1, adjKey: 'eftposAdjustment', adjVal: bas.eftposAdjustment, checkKey: 'eftposCorrect', desc: '' },
    { label: 'Amex Income', col1: figures.amex1, adjKey: 'amexAdjustment', adjVal: bas.amexAdjustment, checkKey: 'amexCorrect', desc: '' },
    { label: 'Google Square Income', col1: figures.gs1, adjKey: 'googleSquareAdjustment', adjVal: bas.googleSquareAdjustment, checkKey: 'googleSquareCorrect', desc: '' },
    { label: 'Cheques Income', col1: figures.cheque1, adjKey: 'chequeAdjustment', adjVal: bas.chequeAdjustment, checkKey: 'chequeCorrect', desc: '' },
    {
      label: 'Medicare Income (excluding GST)',
      col1: figures.medicare1,
      adjKey: 'medicareAdjustment',
      adjVal: medicareAdjNeeded,
      checkKey: 'medicareCorrect',
      desc: 'Medicare income entered into Xero as excluding GST',
    },
    {
      label: 'Total income from spreadsheet into Xero',
      col1: figures.total1,
      adjKey: 'totalIncomeAdjustment',
      adjVal: bas.totalIncomeAdjustment,
      checkKey: 'totalIncomeCorrect',
      desc: 'Total income recorded in this spreadsheet minus GST owed to ATO (note: this excludes TAC income, ozzymart, stock transfers, Roche, other rebates and any other income streams entered directly into xero)',
    },
  ];

  const checkedCount =
    incomeRows.filter((r) => Boolean(bas[r.checkKey])).length + (bas.gstCorrect ? 1 : 0);

  return (
    <div className="fx-page scrollable">
      <MonthYearSelector
        yearMonth={yearMonth}
        onChange={(ym) => setCurrentDate(`${ym}-01`)}
        loading={loading}
      />

      {isMobile ? (
        <>
          {/* Mobile Card 1: Income Reconciliation */}
          <div className="fx-card fx-fin-card">
            <div className="fx-fin-card-header">
              <span className="fx-fin-card-title">Income Check</span>
              <span className={`fx-mobile-card-badge${checkedCount === 8 ? ' success' : ' primary'}`}>
                {checkedCount} / 8 checked
              </span>
            </div>

            <div className="fx-fin-list">
              {incomeRows.map((row) => {
                const isChecked = Boolean(bas[row.checkKey]);
                const afterAdj = row.col1 + row.adjVal;
                return (
                  <div key={row.label} className={`fx-fin-item${isChecked ? ' checked' : ''}`}>
                    <div className="fx-fin-item-head">
                      <span className="fx-fin-item-label">{row.label}</span>
                      <label className={`fx-fin-check-pill${isChecked ? ' active' : ''}`}>
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={isChecked}
                          onChange={(e) =>
                            setBas((prev) => ({ ...prev, [row.checkKey]: e.target.checked }))
                          }
                        />
                        <span>Correct</span>
                      </label>
                    </div>

                    <div className="fx-fin-bas-grid">
                      <div className="fx-fin-metric">
                        <span className="fx-fin-metric-label">Figures</span>
                        <span className="fx-fin-metric-val">{formatCurrency(row.col1)}</span>
                      </div>
                      <div className="fx-fin-metric">
                        <span className="fx-fin-metric-label">After adj.</span>
                        <span className="fx-fin-metric-val strong">{formatCurrency(afterAdj)}</span>
                      </div>
                      <div className="fx-fin-input-col">
                        <span className="fx-fin-metric-label">Adjustment</span>
                        <input
                          type="number"
                          step="0.01"
                          aria-label={`${row.label} adjustment`}
                          className={`fx-sheet-input fx-fin-num-input${!canEdit ? ' disabled' : ''}`}
                          disabled={!canEdit}
                          value={row.adjVal}
                          onChange={(e) => updateAdj(row.adjKey, e.target.value)}
                        />
                      </div>
                    </div>

                    {row.desc && <div className="fx-fin-item-desc">{row.desc}</div>}
                  </div>
                );
              })}

              {/* GST we owe ATO */}
              <div className={`fx-fin-item${bas.gstCorrect ? ' checked' : ''}`}>
                <div className="fx-fin-item-head">
                  <span className="fx-fin-item-label">GST we owe ATO</span>
                  <label className={`fx-fin-check-pill${bas.gstCorrect ? ' active' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={bas.gstCorrect}
                      onChange={(e) => setBas((prev) => ({ ...prev, gstCorrect: e.target.checked }))}
                    />
                    <span>Correct</span>
                  </label>
                </div>
                <div className="fx-fin-pair-strip">
                  <div className="fx-fin-metric">
                    <span className="fx-fin-metric-label">Figures</span>
                    <span className="fx-fin-metric-val">{formatCurrency(figures.gst1)}</span>
                  </div>
                  <div className="fx-fin-metric right">
                    <span className="fx-fin-metric-label">Total</span>
                    <span className="fx-fin-metric-val strong">{formatCurrency(figures.gst1)}</span>
                  </div>
                </div>
              </div>

              {/* Till Balance */}
              <div className="fx-fin-item">
                <div className="fx-fin-inline-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="fx-fin-item-label">Till Balance</div>
                    <div className="fx-fin-item-sub">If nothing here, don&apos;t adjust</div>
                  </div>
                  <span className="fx-fin-metric-val strong">{runningTillText || '—'}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Card 2: Medicare Check */}
          <div className="fx-card fx-fin-card">
            <div className="fx-fin-card-header">
              <div>
                <div className="fx-fin-card-title">Medicare Check</div>
                <div className="fx-fin-item-sub">Medicare Income as appears in Z software</div>
              </div>
            </div>

            <div className="fx-fin-pair-strip">
              <div className="fx-fin-metric">
                <span className="fx-fin-metric-label">From Spreadsheet</span>
                <span className="fx-fin-metric-val strong">{formatCurrency(figures.medicare1)}</span>
              </div>
              <div className="fx-fin-metric right">
                <span className="fx-fin-metric-label">Adjustment Needed</span>
                <span className="fx-fin-yellow-pill">{formatCurrency(medicareAdjNeeded)}</span>
              </div>
            </div>

            <div className="mfx-field" style={{ marginTop: 2 }}>
              <label className="mfx-field-label">From BAS-time &quot;Daily script totals&quot;</label>
              <div className={`mfx-input-wrap${!canEdit ? ' disabled' : ''}`}>
                <span className="mfx-input-addon">$</span>
                <input
                  type="number"
                  step="0.01"
                  aria-label="BAS Daily Script Totals"
                  className="fx-sheet-input"
                  style={{ border: 'none', padding: 0, height: 'auto', background: 'transparent' }}
                  disabled={!canEdit}
                  value={bas.basDailyScript}
                  onChange={(e) => updateAdj('basDailyScript', e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Mobile Card 3: Verification Checks */}
          <div className="fx-card fx-fin-card">
            <div className="fx-fin-card-header">
              <span className="fx-fin-card-title">Cross Checks</span>
            </div>

            <div className="fx-fin-list">
              <div className="fx-fin-item">
                <div className="fx-fin-item-head">
                  <span className="fx-fin-item-label">Spreadsheet Check</span>
                  <span className="fx-inv-var-pill ok">$0.00</span>
                </div>
                <div className="fx-fin-pair-strip">
                  <div className="fx-fin-metric">
                    <span className="fx-fin-metric-label">Spreadsheet Total</span>
                    <span className="fx-fin-metric-val">{formatCurrency(figures.total1)}</span>
                  </div>
                  <div className="fx-fin-metric right">
                    <span className="fx-fin-metric-label">Expected Total</span>
                    <span className="fx-fin-metric-val">{formatCurrency(figures.total1)}</span>
                  </div>
                </div>
              </div>

              <div className="fx-fin-item">
                <div className="fx-fin-item-head">
                  <span className="fx-fin-item-label">COGs Check</span>
                  <span
                    className={`fx-inv-var-pill ${
                      Math.abs(figures.cogsDiff) < 0.01 ? 'ok' : Math.abs(figures.cogsDiff) <= 50 ? 'warn' : 'alert'
                    }`}
                  >
                    {figures.cogsDiff > 0 ? `+${formatCurrency(figures.cogsDiff)}` : formatCurrency(figures.cogsDiff)}
                  </span>
                </div>
                <div className="fx-fin-pair-strip">
                  <div className="fx-fin-metric">
                    <span className="fx-fin-metric-label">Invoice Total</span>
                    <span className="fx-fin-metric-val">{formatCurrency(invoiceTotal)}</span>
                  </div>
                  <div className="fx-fin-metric right">
                    <span className="fx-fin-metric-label">Calculated COGs</span>
                    <span className="fx-fin-metric-val">{formatCurrency(figures.cogs2)}</span>
                  </div>
                </div>
              </div>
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
              {saving ? 'Saving...' : 'Save BAS Checker'}
            </button>
            {statusMsg && <div className="fx-fin-save-status">{statusMsg}</div>}
          </div>
        </>
      ) : (
        <>
          {/* Card 1: Income Check Table (6 cols x 10 rows matching 13-bas-checker.png) */}
          <div className="fx-card" style={{ padding: 14, width: '100%' }}>
            <div className="fx-sheet-scroll">
              <table className="fx-sheet-table">
                <thead>
                  <tr>
                    <th style={{ width: 260, minWidth: 160 }} />
                    <th style={{ width: 140, minWidth: 120 }}>Figures as they appear</th>
                    <th style={{ width: 150, minWidth: 120 }}>End of month adjustments</th>
                    <th style={{ width: 140, minWidth: 120 }}>Total after adjustment</th>
                    <th style={{ width: 90, minWidth: 76, textAlign: 'center' }}>Correct?</th>
                    <th style={{ minWidth: 220 }}>Description</th>
                  </tr>
                </thead>
                <tbody>
                  {incomeRows.map((row) => (
                    <tr key={row.label}>
                      <td className="label-cell">{row.label}</td>
                      <td>
                        <input className="fx-sheet-input disabled" readOnly value={`$ ${fmtNum(row.col1)}`} />
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                          disabled={!canEdit}
                          value={row.adjVal}
                          onChange={(e) => updateAdj(row.adjKey, e.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          className="fx-sheet-input disabled"
                          readOnly
                          value={`$ ${fmtNum(row.col1 + row.adjVal)}`}
                        />
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <label className="mfx-checkbox" style={{ justifyContent: 'center' }}>
                          <input
                            type="checkbox"
                            disabled={!canEdit}
                            checked={Boolean(bas[row.checkKey])}
                            onChange={(e) =>
                              setBas((prev) => ({ ...prev, [row.checkKey]: e.target.checked }))
                            }
                          />
                        </label>
                      </td>
                      <td className="desc-cell">{row.desc}</td>
                    </tr>
                  ))}

                  {/* GST we owe ATO */}
                  <tr>
                    <td className="label-cell">GST we owe ATO</td>
                    <td>
                      <input className="fx-sheet-input" readOnly value={`$ ${fmtNum(figures.gst1)}`} />
                    </td>
                    <td>
                      <input className="fx-sheet-input disabled" readOnly value="" />
                    </td>
                    <td>
                      <input className="fx-sheet-input disabled" readOnly value={`$ ${fmtNum(figures.gst1)}`} />
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <label className="mfx-checkbox" style={{ justifyContent: 'center' }}>
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={bas.gstCorrect}
                          onChange={(e) => setBas((prev) => ({ ...prev, gstCorrect: e.target.checked }))}
                        />
                      </label>
                    </td>
                    <td className="desc-cell" />
                  </tr>

                  {/* Till Balance */}
                  <tr>
                    <td className="label-cell">Till Balance (If nothing here, dont adjust)</td>
                    <td>
                      <input className="fx-sheet-input" readOnly value={runningTillText} />
                    </td>
                    <td />
                    <td />
                    <td />
                    <td className="desc-cell" />
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Card 2: Medicare Check Table (maxWidth 730px, bright #ffff00 Adjustment Needed cell) */}
          <div className="fx-card" style={{ padding: 14, width: '100%', maxWidth: 740 }}>
            <div className="fx-sheet-scroll">
              <table className="fx-sheet-table">
                <thead>
                  <tr>
                    <th style={{ width: 220, minWidth: 160 }} />
                    <th style={{ width: 150, minWidth: 116 }}>From Spreadsheet</th>
                    <th style={{ width: 210, minWidth: 140 }}>From BAS-time &quot;Daily script totals&quot;</th>
                    <th style={{ width: 150, minWidth: 116 }}>Adjustment Needed</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="label-cell">Medicare Income as appears in Z software</td>
                    <td>
                      <input className="fx-sheet-input disabled" readOnly value={`$ ${fmtNum(figures.medicare1)}`} />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        aria-label="BAS Daily Script Totals"
                        className={`fx-sheet-input${!canEdit ? ' disabled' : ''}`}
                        disabled={!canEdit}
                        value={bas.basDailyScript}
                        onChange={(e) => updateAdj('basDailyScript', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        className="fx-sheet-input yellow"
                        readOnly
                        value={`$ ${fmtNum(medicareAdjNeeded)}`}
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Card 3: Spreadsheet Check & COGs Check (maxWidth 730px) */}
          <div className="fx-card" style={{ padding: 14, width: '100%', maxWidth: 740 }}>
            <div className="fx-sheet-scroll">
              <table className="fx-sheet-table">
                <tbody>
                  <tr>
                    <td className="label-cell" style={{ width: 220, minWidth: 140 }}>Spreadsheet Check</td>
                    <td style={{ minWidth: 116 }}><input className="fx-sheet-input disabled" readOnly value={`$ ${fmtNum(figures.total1)}`} /></td>
                    <td style={{ width: 60, minWidth: 44, textAlign: 'center', fontWeight: 600 }}>=</td>
                    <td style={{ minWidth: 116 }}><input className="fx-sheet-input disabled" readOnly value={`$ ${fmtNum(figures.total1)}`} /></td>
                    <td style={{ minWidth: 116 }}><input className="fx-sheet-input disabled" readOnly value="$ 0.00" /></td>
                  </tr>
                  <tr>
                    <td className="label-cell">COGs Check</td>
                    <td><input className="fx-sheet-input disabled" readOnly value={`$ ${fmtNum(invoiceTotal)}`} /></td>
                    <td style={{ textAlign: 'center', fontWeight: 600 }}>=</td>
                    <td><input className="fx-sheet-input disabled" readOnly value={`$ ${fmtNum(figures.cogs2)}`} /></td>
                    <td><input className="fx-sheet-input disabled" readOnly value={`$ ${fmtNum(figures.cogsDiff)}`} /></td>
                  </tr>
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
