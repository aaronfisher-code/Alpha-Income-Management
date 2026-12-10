import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import {
  accountPaymentApi,
  basApi,
  budgetApi,
  eodApi,
  invoiceApi,
  leaveApi,
  rosterApi,
  tillReportApi,
  zDataApi,
} from '../api/services';
import { PERMISSIONS, hasPermission } from '../domain/permissions';
import { computeRosterSummary, getMonthDates } from '../domain/rosterUtils';
import {
  buildMonthlySummary,
  buildMonthlySummaryFullTableTsv,
  buildMonthlySummaryOneLineTsv,
  formatMonthlySummaryCells,
} from '../domain/calculations';
import { MonthYearSelector } from '../components/fx/MonthYearSelector';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { FxIcon } from '../components/fx/Icons';
import { useIsCompact } from '../components/fx/useViewport';
import type {
  BudgetAndExpensesDataPoint,
  EODDataPoint,
  MonthlySummaryDataPoint,
  TillReportDataPoint,
} from '../types/domain';

interface ColDef {
  key: string;
  label: string;
  band: 'default' | 'yellow' | 'blue' | 'orange' | 'red' | 'green';
  width: number;
  render: (r: MonthlySummaryDataPoint) => string;
}

const COLUMNS: ColDef[] = [
  { key: 'date', label: 'Date', band: 'default', width: 92, render: (r) => formatMonthlySummaryCells(r)[0] },
  { key: 'dur', label: 'Duration of\nday (0-1)', band: 'default', width: 82, render: (r) => formatMonthlySummaryCells(r)[1] },
  { key: 'scripts', label: 'No. of\nscripts', band: 'default', width: 72, render: (r) => formatMonthlySummaryCells(r)[2] },
  { key: 'cust', label: 'No. of\nCustomers', band: 'default', width: 82, render: (r) => formatMonthlySummaryCells(r)[3] },
  { key: 'items', label: 'No. of\nitems', band: 'default', width: 72, render: (r) => formatMonthlySummaryCells(r)[4] },
  { key: 'otc', label: 'No. of OTC\nitems', band: 'default', width: 80, render: (r) => formatMonthlySummaryCells(r)[5] },
  { key: 'ipc', label: 'ITEMS/\nCUSTOMER', band: 'yellow', width: 86, render: (r) => formatMonthlySummaryCells(r)[6] },
  { key: 'opc', label: 'OTC/\nCUSTOMER', band: 'yellow', width: 86, render: (r) => formatMonthlySummaryCells(r)[7] },
  { key: 'dpc', label: '$/\nCUSTOMER', band: 'yellow', width: 86, render: (r) => formatMonthlySummaryCells(r)[8] },
  { key: 'odpc', label: 'OTC $/\nCUSTOMER', band: 'yellow', width: 88, render: (r) => formatMonthlySummaryCells(r)[9] },
  { key: 'inc', label: 'TOTAL INCOME\n(IN-STORE SALES\nONLY)', band: 'blue', width: 112, render: (r) => formatMonthlySummaryCells(r)[10] },
  { key: 'gp', label: 'GP ($)', band: 'orange', width: 92, render: (r) => formatMonthlySummaryCells(r)[11] },
  { key: 'gpp', label: 'GP %', band: 'orange', width: 70, render: (r) => formatMonthlySummaryCells(r)[12] },
  { key: 'rent', label: 'RENT (INCL\nBUILDING\nOUTGOINGS)', band: 'orange', width: 98, render: (r) => formatMonthlySummaryCells(r)[13] },
  { key: 'wages', label: 'WAGES\n(EXCL SUPER)', band: 'orange', width: 96, render: (r) => formatMonthlySummaryCells(r)[14] },
  { key: 'out', label: 'OUTGOINGS', band: 'orange', width: 92, render: (r) => formatMonthlySummaryCells(r)[15] },
  { key: 'prof', label: 'Z REPORT\nPROFIT', band: 'red', width: 96, render: (r) => formatMonthlySummaryCells(r)[16] },
  { key: 'rprof', label: 'RUNNING Z\nPROFIT', band: 'red', width: 98, render: (r) => formatMonthlySummaryCells(r)[17] },
  { key: 'tb', label: 'TILL\nBALANCE', band: 'green', width: 92, render: (r) => formatMonthlySummaryCells(r)[18] },
  { key: 'rtb', label: 'RUNNING TILL\nBALANCE', band: 'green', width: 102, render: (r) => formatMonthlySummaryCells(r)[19] },
];

const BAND_HEADER_BG: Record<ColDef['band'], string> = {
  default: '#F3F2F7',
  yellow: '#ffd966',
  blue: '#8db3e2',
  orange: '#fabf8f',
  red: '#e06666',
  green: '#b6d7a8',
};

const BAND_CELL_BG: Record<ColDef['band'], string> = {
  default: 'transparent',
  yellow: 'rgba(255, 244, 215, 0.5)',
  blue: 'rgba(141, 179, 226, 0.3)',
  orange: 'rgba(250, 191, 143, 0.3)',
  red: 'rgba(224, 102, 102, 0.3)',
  green: 'rgba(182, 215, 168, 0.3)',
};

/**
 * Exact web counterpart of MonthlySummary.fxml + MonthlySummaryController.java
 * verified against web/visual-baseline/javafx/15-monthly-summary.png.
 */
export function MonthlySummaryPage() {
  const { user, currentStore, currentDate, setCurrentDate, config } = useAuth();
  const dialogPane = useDialogPane();
  const isCompact = useIsCompact();
  const yearMonth = currentDate.slice(0, 7);
  const canExport = hasPermission(user, PERMISSIONS.MONTHLY_SUMMARY_EXPORT);

  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<MonthlySummaryDataPoint[]>([]);
  const [totalsRow, setTotalsRow] = useState<MonthlySummaryDataPoint | null>(null);
  const [averagesRow, setAveragesRow] = useState<MonthlySummaryDataPoint | null>(null);
  const [loadedMeta, setLoadedMeta] = useState<{
    eodPoints: EODDataPoint[];
    tillPoints: TillReportDataPoint[];
    budget: BudgetAndExpensesDataPoint | null;
    openDays: number;
  } | null>(null);

  const loadMonth = useCallback(async () => {
    if (!currentStore) return null;
    setLoading(true);
    const dates = getMonthDates(yearMonth);
    const start = dates[0];
    const end = dates[dates.length - 1];
    try {
      const [eods, budget, shifts, mods, leaves] = await Promise.all([
        eodApi.getRange(currentStore.storeID, start, end),
        budgetApi.get(currentStore.storeID, yearMonth),
        rosterApi.getShifts(currentStore.storeID, start, end),
        rosterApi.getModifications(currentStore.storeID, start, end),
        leaveApi.getRange(currentStore.storeID, start, end),
      ]);

      let tills: TillReportDataPoint[];
      if (config.zLiveEnabled) {
        try {
          const st = await zDataApi.getStatus(currentStore.storeID);
          tills = st.connected
            ? await tillReportApi.refreshAll(currentStore.storeID, start, end)
            : await tillReportApi.getDataPoints(currentStore.storeID, start, end, true);
        } catch {
          tills = await tillReportApi.getDataPoints(currentStore.storeID, start, end, true);
        }
      } else {
        tills = await tillReportApi.getCached(currentStore.storeID, start, end);
      }

      const roster = computeRosterSummary(currentStore, dates, shifts, mods, leaves);
      const summary = buildMonthlySummary({
        yearMonth,
        eodPoints: eods,
        tillPoints: tills,
        budget,
        dayDurations: roster.dayDurations,
        openDuration: roster.openDuration,
        openDays: roster.openDays,
      });

      setRows(summary.rows);
      setTotalsRow(summary.totalsRow);
      setAveragesRow(summary.averagesRow);
      const meta = { eodPoints: eods, tillPoints: tills, budget, openDays: roster.openDays };
      setLoadedMeta(meta);
      return { ...summary, ...meta };
    } catch (err) {
      await dialogPane.showError('Error loading Monthly Summary', err);
      return null;
    } finally {
      setLoading(false);
    }
  }, [currentStore, yearMonth, config.zLiveEnabled, dialogPane]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const handleClipboardExport = async (oneLineOnly: boolean) => {
    if (!currentStore) return;
    const fresh = config.zLiveEnabled
      ? await loadMonth()
      : loadedMeta && totalsRow && averagesRow
        ? { rows, totalsRow, averagesRow, ...loadedMeta }
        : await loadMonth();
    if (!fresh || !fresh.totalsRow || !fresh.averagesRow) return;

    let tsv: string;
    if (oneLineOnly) {
      if (fresh.eodPoints.length === 0 || fresh.tillPoints.length === 0) {
        await dialogPane.showWarning('No data', 'No data to export');
        return;
      }
      setLoading(true);
      try {
        const [basData, accountPayments, invoices] = await Promise.all([
          basApi.get(currentStore.storeID, yearMonth).catch(() => null),
          accountPaymentApi.getMonth(currentStore.storeID, yearMonth),
          invoiceApi.getTableData(currentStore.storeID, yearMonth),
        ]);
        tsv = buildMonthlySummaryOneLineTsv({
          yearMonth,
          totalsRow: fresh.totalsRow,
          averagesRow: fresh.averagesRow,
          openDays: fresh.openDays,
          eodPoints: fresh.eodPoints,
          tillPoints: fresh.tillPoints,
          basData,
          budget: fresh.budget,
          accountPayments,
          invoices,
        });
      } finally {
        setLoading(false);
      }
    } else {
      tsv = buildMonthlySummaryFullTableTsv(fresh.rows, fresh.totalsRow, fresh.averagesRow);
    }

    try {
      await navigator.clipboard.writeText(tsv);
      await dialogPane.showInfo(
        'Data Exported',
        oneLineOnly ? 'Data copied to clipboard!' : 'Full summary data copied to clipboard!'
      );
    } catch {
      await dialogPane.showInfo('Export TSV', tsv);
    }
  };

  const totalTableWidth = COLUMNS.reduce((a, c) => a + c.width, 0);

  return (
    <div className="fx-page" style={{ overflow: 'hidden' }}>
      <MonthYearSelector
        yearMonth={yearMonth}
        onChange={(ym) => setCurrentDate(`${ym}-01`)}
        loading={loading}
        rightSlot={
          canExport && (
            <>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={isCompact ? { flex: '1 1 140px' } : { width: 156 }}
                disabled={loading}
                onClick={() => handleClipboardExport(true)}
              >
                <FxIcon.Upload size={14} />
                <span>One-line export</span>
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={isCompact ? { flex: '1 1 140px' } : { width: 156 }}
                disabled={loading}
                onClick={() => handleClipboardExport(false)}
              >
                <FxIcon.Upload size={14} />
                <span>Full table export</span>
              </button>
            </>
          )
        }
      />

      {/* Unified 20-column color-banded summary table with sticky header and sticky green Totals/Daily Avg footer.
          flex: '0 1 auto' hugs the month's rows on tall viewports (no whitespace void above Totals) and scrolls cleanly on shorter screens. */}
      <div className="fx-card" style={{ flex: '0 1 auto', minHeight: 0, overflow: 'hidden' }}>
        <div style={{ flex: '0 1 auto', minHeight: 0, overflow: 'auto' }}>
          <table className="fx-table fx-table-center fx-table-sticky-first" style={{ width: '100%', minWidth: totalTableWidth, tableLayout: 'fixed' }}>
            <thead>
              <tr>
                {COLUMNS.map((col, idx) => {
                  const isFill = idx === COLUMNS.length - 1;
                  return (
                    <th
                      key={col.key}
                      style={{
                        width: isFill ? undefined : col.width,
                        minWidth: col.width,
                        background: BAND_HEADER_BG[col.band],
                        color: '#3f3d4b',
                        height: 62,
                        fontSize: 11,
                        lineHeight: 1.2,
                        zIndex: idx === 0 && isCompact ? 5 : 3,
                      }}
                    >
                      {col.label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date} style={{ height: 26 }}>
                  {COLUMNS.map((col, idx) => {
                    const isFill = idx === COLUMNS.length - 1;
                    return (
                      <td
                        key={col.key}
                        title={col.render(r)}
                        style={{
                          width: isFill ? undefined : col.width,
                          minWidth: col.width,
                          background: BAND_CELL_BG[col.band],
                          padding: '4px 8px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {col.render(r)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot
              style={{
                position: 'sticky',
                bottom: 0,
                zIndex: 3,
                boxShadow: '0 -2px 0 #b8d3b0, 0 -4px 10px rgba(0, 0, 0, 0.06)',
              }}
            >
              {[totalsRow, averagesRow]
                .filter((x): x is MonthlySummaryDataPoint => Boolean(x))
                .map((r, rowIdx) => (
                  <tr
                    key={r.date}
                    style={{
                      height: 32,
                      fontWeight: 600,
                      borderTop: rowIdx === 0 ? '2px solid #b8d3b0' : '1px solid #cce0c6',
                    }}
                  >
                    {COLUMNS.map((col, idx) => {
                      const isFill = idx === COLUMNS.length - 1;
                      return (
                        <td
                          key={col.key}
                          style={{
                            width: isFill ? undefined : col.width,
                            minWidth: col.width,
                            background: '#e4f0df',
                            padding: '5px 8px',
                            textAlign: 'center',
                          }}
                        >
                          {col.render(r)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
