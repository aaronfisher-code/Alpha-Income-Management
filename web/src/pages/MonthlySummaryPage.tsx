import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import {
  computeRosterSummary,
  getMonthDates,
  shouldAutoSyncRangeFromZ,
} from '../domain/rosterUtils';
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
  default: 'var(--ms-default-hdr)',
  yellow: 'var(--ms-yellow-hdr)',
  blue: 'var(--ms-blue-hdr)',
  orange: 'var(--ms-orange-hdr)',
  red: 'var(--ms-red-hdr)',
  green: 'var(--ms-green-hdr)',
};

const BAND_CELL_BG: Record<ColDef['band'], string> = {
  default: 'transparent',
  yellow: 'var(--ms-yellow-cell)',
  blue: 'var(--ms-blue-cell)',
  orange: 'var(--ms-orange-cell)',
  red: 'var(--ms-red-cell)',
  green: 'var(--ms-green-cell)',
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
  const [syncingZ, setSyncingZ] = useState(false);
  const [rows, setRows] = useState<MonthlySummaryDataPoint[]>([]);
  const [totalsRow, setTotalsRow] = useState<MonthlySummaryDataPoint | null>(null);
  const [averagesRow, setAveragesRow] = useState<MonthlySummaryDataPoint | null>(null);
  const [loadedMeta, setLoadedMeta] = useState<{
    eodPoints: EODDataPoint[];
    tillPoints: TillReportDataPoint[];
    budget: BudgetAndExpensesDataPoint | null;
    openDays: number;
  } | null>(null);
  const loadSeqRef = useRef(0);

  const loadMonth = useCallback(
    async (options?: { forceZRefresh?: boolean; awaitZ?: boolean }) => {
      if (!currentStore) return null;
      const forceZRefresh = options?.forceZRefresh ?? false;
      const awaitZ = options?.awaitZ ?? false;
      const seq = ++loadSeqRef.current;
      const storeId = currentStore.storeID;
      setLoading(true);
      setSyncingZ(false);
      const dates = getMonthDates(yearMonth);
      const start = dates[0];
      const end = dates[dates.length - 1];
      try {
        const [eods, budget, shifts, mods, leaves, cachedTills] = await Promise.all([
          eodApi.getRange(storeId, start, end),
          budgetApi.get(storeId, yearMonth),
          rosterApi.getShifts(storeId, start, end),
          rosterApi.getModifications(storeId, start, end),
          leaveApi.getRange(storeId, start, end),
          tillReportApi.getCached(storeId, start, end),
        ]);
        if (loadSeqRef.current !== seq) return null;

        const roster = computeRosterSummary(currentStore, dates, shifts, mods, leaves);
        const applyTills = (tills: TillReportDataPoint[]) => {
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
        };

        let result = applyTills(cachedTills);
        setLoading(false);

        const needsZSync =
          config.zLiveEnabled &&
          (forceZRefresh || shouldAutoSyncRangeFromZ(end, cachedTills.length > 0));

        if (needsZSync) {
          const runZSync = async () => {
            setSyncingZ(true);
            try {
              const st = await zDataApi.getStatus(storeId, forceZRefresh);
              if (loadSeqRef.current !== seq) return null;
              if (st.connected) {
                const freshTills = await tillReportApi.refreshAll(storeId, start, end);
                if (loadSeqRef.current !== seq) return null;
                return applyTills(freshTills);
              }
              if (forceZRefresh) {
                await dialogPane.showWarning(
                  'Live Z Offline',
                  'The store Z forwarder is currently offline. Showing cached till data.'
                );
              }
              return null;
            } catch (err) {
              if (forceZRefresh && loadSeqRef.current === seq) {
                await dialogPane.showError('Failed to refresh Z till data', err);
              }
              return null;
            } finally {
              if (loadSeqRef.current === seq) {
                setSyncingZ(false);
              }
            }
          };

          if (awaitZ) {
            const refreshed = await runZSync();
            if (refreshed) result = refreshed;
          } else {
            void runZSync();
          }
        }

        return result;
      } catch (err) {
        if (loadSeqRef.current === seq) {
          setLoading(false);
          await dialogPane.showError('Error loading Monthly Summary', err);
        }
        return null;
      }
    },
    [currentStore, yearMonth, config.zLiveEnabled, dialogPane]
  );

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const handleClipboardExport = async (oneLineOnly: boolean) => {
    if (!currentStore) return;
    const dates = getMonthDates(yearMonth);
    const end = dates[dates.length - 1];
    const hasLoaded = Boolean(loadedMeta && totalsRow && averagesRow);
    const needsFreshExport =
      !hasLoaded ||
      syncingZ ||
      (config.zLiveEnabled &&
        shouldAutoSyncRangeFromZ(end, (loadedMeta?.tillPoints.length ?? 0) > 0));
    const fresh = needsFreshExport
      ? await loadMonth({ forceZRefresh: config.zLiveEnabled, awaitZ: true })
      : { rows, totalsRow: totalsRow!, averagesRow: averagesRow!, ...loadedMeta! };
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
  const mobileActions = [
    ...(config.zLiveEnabled
      ? [
          {
            key: 'refresh-z',
            label: syncingZ ? 'Syncing Z...' : 'Refresh from Z',
            icon: <FxIcon.Refresh size={15} />,
            disabled: loading || syncingZ,
            onClick: () => void loadMonth({ forceZRefresh: true }),
          },
        ]
      : []),
    ...(canExport
      ? [
          {
            key: 'one-line-export',
            label: 'One-line export',
            icon: <FxIcon.Upload size={15} />,
            disabled: loading,
            onClick: () => handleClipboardExport(true),
          },
          {
            key: 'full-table-export',
            label: 'Full table export',
            icon: <FxIcon.Upload size={15} />,
            disabled: loading,
            onClick: () => handleClipboardExport(false),
          },
        ]
      : []),
  ];

  return (
    <div className="fx-page fx-page-compact" style={{ overflow: 'hidden' }}>
      <MonthYearSelector
        yearMonth={yearMonth}
        onChange={(ym) => setCurrentDate(`${ym}-01`)}
        loading={loading || syncingZ}
        rightSlot={
          (config.zLiveEnabled || canExport) && (
            <>
              {config.zLiveEnabled && (
                <button
                  type="button"
                  className="mfx-btn mfx-btn-outline"
                  style={isCompact ? { flex: '1 1 130px' } : { width: 132 }}
                  disabled={loading || syncingZ}
                  onClick={() => void loadMonth({ forceZRefresh: true })}
                  title="Pull latest till and script data directly from Z"
                >
                  <FxIcon.Refresh size={14} />
                  <span>{syncingZ ? 'Syncing Z...' : 'Refresh Z'}</span>
                </button>
              )}
              {canExport && (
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
              )}
            </>
          )
        }
        mobileActions={mobileActions.length > 0 ? mobileActions : undefined}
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
                        color: 'var(--ms-hdr-text)',
                        height: isCompact ? 56 : 52,
                        padding: '6px 8px',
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
                <tr key={r.date} style={{ height: isCompact ? 26 : 23 }}>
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
                          padding: isCompact ? '4px 8px' : '3px 8px',
                          fontSize: 12,
                          lineHeight: 1.25,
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
                WebkitBackdropFilter: 'var(--glass-blur-sm)',
                backdropFilter: 'var(--glass-blur-sm)',
                boxShadow: '0 -2px 0 var(--ms-footer-border), 0 -6px 16px rgba(0, 0, 0, 0.10)',
              }}
            >
              {[totalsRow, averagesRow]
                .filter((x): x is MonthlySummaryDataPoint => Boolean(x))
                .map((r, rowIdx) => (
                  <tr
                    key={r.date}
                    style={{
                      height: isCompact ? 30 : 28,
                      fontWeight: 600,
                      borderTop: rowIdx === 0 ? '2px solid var(--ms-footer-border)' : '1px solid var(--ms-footer-border-inner)',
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
                            background: 'var(--ms-footer-bg)',
                            color: 'var(--ms-footer-text)',
                            padding: isCompact ? '5px 8px' : '4px 8px',
                            fontSize: 12,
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
