import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import { eodApi, leaveApi, rosterApi, tillReportApi, zDataApi } from '../api/services';
import { PERMISSIONS, hasPermission } from '../domain/permissions';
import {
  computeRosterSummary,
  formatDateAU,
  getMonthDates,
  shouldAutoSyncRangeFromZ,
} from '../domain/rosterUtils';
import {
  calculateTillBalances,
  findMissingTillCauseDate,
  findPreviousDuplicateEftpos,
  formatCurrency,
  summarizeDayTillContext,
} from '../domain/tillBalance';
import { buildXeroEodCsv, triggerBrowserDownload } from '../domain/xeroExporter';
import { MonthYearSelector } from '../components/fx/MonthYearSelector';
import { SlideOverDrawer } from '../components/fx/SlideOverDrawer';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { FxIcon } from '../components/fx/Icons';
import { useViewportTier } from '../components/fx/useViewport';
import type { EODDataPoint, TillReportDataPoint } from '../types/domain';

const NUM_RE = /^-?\d*(\.\d{0,2})?$/;
const INT_RE = /^\d*$/;

/**
 * Exact web counterpart of EODDataEntryPage.fxml + EODDataEntryPageController.java
 * verified against 04-eod-data-entry.png & 05-eod-drawer.png.
 */
export function EodDataEntryPage() {
  const { user, currentStore, currentDate, setCurrentDate, config } = useAuth();
  const dialogPane = useDialogPane();
  const tier = useViewportTier();
  const isDesktop = tier === 'desktop';
  const isTablet = tier === 'tablet';
  const isMobile = tier === 'mobile';

  const yearMonth = currentDate.slice(0, 7);
  const canEdit = hasPermission(user, PERMISSIONS.EOD_EDIT);
  const canExport = hasPermission(user, PERMISSIONS.EOD_EXPORT);

  const [loading, setLoading] = useState(false);
  const [syncingZ, setSyncingZ] = useState(false);
  const [saving, setSaving] = useState(false);
  const [eodRows, setEodRows] = useState<EODDataPoint[]>([]);
  const [tillPoints, setTillPoints] = useState<TillReportDataPoint[]>([]);
  const [dayDurations, setDayDurations] = useState<Map<string, number>>(new Map());
  const loadSeqRef = useRef(0);

  const rows = useMemo(
    () =>
      calculateTillBalances(
        eodRows,
        tillPoints,
        (d) => (dayDurations.get(d) ?? 0) === 0
      ),
    [eodRows, tillPoints, dayDurations]
  );

  // Drawer state
  const [editingRow, setEditingRow] = useState<EODDataPoint | null>(null);
  const [tillStatusMsg, setTillStatusMsg] = useState('');
  const [refreshingDay, setRefreshingDay] = useState(false);
  const [form, setForm] = useState({
    cashAmount: '0',
    eftposAmount: '0',
    amexAmount: '0',
    googleSquareAmount: '0',
    chequeAmount: '0',
    medschecks: '0',
    stockOnHandAmount: '0',
    scriptsOnFile: '0',
    smsPatients: '0',
    notes: '',
  });

  const loadMonth = useCallback(
    async (options?: { forceZRefresh?: boolean; skipAutoZSync?: boolean }) => {
      if (!currentStore) return;
      const forceZRefresh = options?.forceZRefresh ?? false;
      const skipAutoZSync = options?.skipAutoZSync ?? false;
      const seq = ++loadSeqRef.current;
      const storeId = currentStore.storeID;
      setLoading(true);
      setSyncingZ(false);
      const dates = getMonthDates(yearMonth);
      const start = dates[0];
      const end = dates[dates.length - 1];

      try {
        const [eods, shifts, mods, leaves, cachedTills] = await Promise.all([
          eodApi.getRange(storeId, start, end),
          rosterApi.getShifts(storeId, start, end),
          rosterApi.getModifications(storeId, start, end),
          leaveApi.getRange(storeId, start, end),
          tillReportApi.getByKey(storeId, start, end, 'Total Takings', false),
        ]);
        if (loadSeqRef.current !== seq) return;

        const rosterSummary = computeRosterSummary(currentStore, dates, shifts, mods, leaves);
        setDayDurations(rosterSummary.dayDurations);
        setTillPoints(cachedTills);

        const byDate = new Map(eods.map((e) => [e.date, e]));
        const fullMonth: EODDataPoint[] = dates.map((d) => {
          const hit = byDate.get(d);
          if (hit) return { ...hit, existsInDB: true };
          return {
            existsInDB: false,
            date: d,
            storeID: storeId,
            cashAmount: 0,
            eftposAmount: 0,
            amexAmount: 0,
            googleSquareAmount: 0,
            chequeAmount: 0,
            medschecks: 0,
            stockOnHandAmount: 0,
            scriptsOnFile: 0,
            smsPatients: 0,
            tillBalance: 0,
            runningTillBalance: 0,
            notes: '',
          };
        });

        setEodRows(fullMonth);
        setLoading(false);

        const needsZSync =
          config.zLiveEnabled &&
          !skipAutoZSync &&
          (forceZRefresh || shouldAutoSyncRangeFromZ(end, cachedTills.length > 0));

        if (needsZSync) {
          setSyncingZ(true);
          try {
            const st = await zDataApi.getStatus(storeId, forceZRefresh);
            if (loadSeqRef.current !== seq) return;
            if (st.connected) {
              const freshTills = await tillReportApi.getByKey(
                storeId,
                start,
                end,
                'Total Takings',
                true,
                true
              );
              if (loadSeqRef.current !== seq) return;
              setTillPoints(freshTills);
            } else if (forceZRefresh) {
              await dialogPane.showWarning(
                'Live Z Offline',
                'The store Z forwarder is currently offline. Showing cached till data.'
              );
            }
          } catch (err) {
            if (forceZRefresh && loadSeqRef.current === seq) {
              await dialogPane.showError('Failed to refresh Z till data', err);
            }
          } finally {
            if (loadSeqRef.current === seq) {
              setSyncingZ(false);
            }
          }
        }
      } catch (err) {
        if (loadSeqRef.current === seq) {
          setLoading(false);
          await dialogPane.showError('Failed to load EOD data', err);
        }
      }
    },
    [currentStore, yearMonth, config.zLiveEnabled, dialogPane]
  );

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const refreshSingleDayTill = useCallback(
    async (dateIso: string) => {
      if (!currentStore) return;
      setRefreshingDay(true);
      setTillStatusMsg('Refreshing live Z till data...');
      try {
        const fresh = await tillReportApi.getByKey(
          currentStore.storeID,
          dateIso,
          dateIso,
          'Total Takings',
          true,
          true
        );
        setTillPoints((prev) => [
          ...prev.filter((p) => !(p.assignedDate === dateIso && p.key === 'Total Takings')),
          ...fresh,
        ]);
        const summary = summarizeDayTillContext(dateIso, fresh);
        setTillStatusMsg(
          summary.available
            ? `Loaded Z Total Takings (${formatCurrency(summary.totalTakings)})`
            : 'No Z till takings found for this date'
        );
      } catch (err) {
        setTillStatusMsg(err instanceof Error ? err.message : 'Live Z refresh unavailable');
      } finally {
        setRefreshingDay(false);
      }
    },
    [currentStore]
  );

  const openEditDrawer = (row: EODDataPoint) => {
    if (!canEdit) return;
    setEditingRow(row);
    setForm({
      cashAmount: String(row.cashAmount || 0),
      eftposAmount: String(row.eftposAmount || 0),
      amexAmount: String(row.amexAmount || 0),
      googleSquareAmount: String(row.googleSquareAmount || 0),
      chequeAmount: String(row.chequeAmount || 0),
      medschecks: String(row.medschecks || 0),
      stockOnHandAmount: String(row.stockOnHandAmount || 0),
      scriptsOnFile: String(row.scriptsOnFile || 0),
      smsPatients: String(row.smsPatients || 0),
      notes: row.notes || '',
    });
    const existingTill = summarizeDayTillContext(row.date, tillPoints);
    setTillStatusMsg(
      existingTill.available
        ? `Z Total Takings: ${formatCurrency(existingTill.totalTakings)}`
        : 'Till data is loaded when a day is opened'
    );
    if (config.zLiveEnabled) {
      refreshSingleDayTill(row.date);
    }
  };

  // Live preview calculation inside drawer
  const previewRecalc = useMemo(() => {
    if (!editingRow) return null;
    const draft: EODDataPoint = {
      ...editingRow,
      existsInDB: true,
      cashAmount: Number(form.cashAmount) || 0,
      eftposAmount: Number(form.eftposAmount) || 0,
      amexAmount: Number(form.amexAmount) || 0,
      googleSquareAmount: Number(form.googleSquareAmount) || 0,
      chequeAmount: Number(form.chequeAmount) || 0,
    };
    const merged = rows.map((r) => (r.date === editingRow.date ? draft : r));
    return calculateTillBalances(
      merged,
      tillPoints,
      (d) => (dayDurations.get(d) ?? 0) === 0
    );
  }, [editingRow, form, rows, tillPoints, dayDurations]);

  const previewBalances = useMemo(() => {
    if (!editingRow || !previewRecalc) return null;
    return previewRecalc.find((r) => r.date === editingRow.date) || null;
  }, [editingRow, previewRecalc]);

  const editingDayIsClosed = useMemo(() => {
    if (!editingRow) return false;
    return (dayDurations.get(editingRow.date) ?? 0) === 0;
  }, [editingRow, dayDurations]);

  const dayTillContext = useMemo(() => {
    if (!editingRow) return null;
    return summarizeDayTillContext(editingRow.date, tillPoints);
  }, [editingRow, tillPoints]);

  const duplicateEftposDay = useMemo(() => {
    if (!editingRow || !NUM_RE.test(form.eftposAmount)) return null;
    return findPreviousDuplicateEftpos(rows, editingRow.date, Number(form.eftposAmount) || 0);
  }, [editingRow, form.eftposAmount, rows]);

  const missingTillCauseDate = useMemo(() => {
    if (!editingRow || !previewRecalc || previewBalances?.runningTillBalanceAvailable) return null;
    return findMissingTillCauseDate(previewRecalc, editingRow.date);
  }, [editingRow, previewRecalc, previewBalances?.runningTillBalanceAvailable]);

  const formValid = useMemo(() => {
    const decimals = [
      form.cashAmount,
      form.eftposAmount,
      form.amexAmount,
      form.googleSquareAmount,
      form.chequeAmount,
      form.stockOnHandAmount,
    ];
    const ints = [form.medschecks, form.scriptsOnFile, form.smsPatients];
    return decimals.every((v) => NUM_RE.test(v)) && ints.every((v) => INT_RE.test(v));
  }, [form]);

  const handleSave = async () => {
    if (!editingRow || !currentStore || !formValid || saving) return;

    const eftposVal = Number(form.eftposAmount) || 0;
    const duplicate = findPreviousDuplicateEftpos(rows, editingRow.date, eftposVal);
    if (duplicate) {
      const confirmed = await dialogPane.showConfirm(
        'Duplicate EFTPOS Amount',
        `EFTPOS (${formatCurrency(eftposVal)}) matches ${formatDateAU(duplicate.date)} to the exact cent.\n\nIf the terminal did not settle today ("NO TOTALS AVAILABLE"), enter $0.00 instead so card sales are not double-counted.\n\nSave ${formatCurrency(eftposVal)} anyway?`,
        { confirmLabel: 'Save Anyway' }
      );
      if (!confirmed) return;
    }

    setSaving(true);
    try {
      const payload: EODDataPoint = {
        ...editingRow,
        storeID: currentStore.storeID,
        cashAmount: Number(form.cashAmount) || 0,
        eftposAmount: eftposVal,
        amexAmount: Number(form.amexAmount) || 0,
        googleSquareAmount: Number(form.googleSquareAmount) || 0,
        chequeAmount: Number(form.chequeAmount) || 0,
        medschecks: Number(form.medschecks) || 0,
        stockOnHandAmount: Number(form.stockOnHandAmount) || 0,
        scriptsOnFile: Number(form.scriptsOnFile) || 0,
        smsPatients: Number(form.smsPatients) || 0,
        notes: form.notes.trim(),
      };
      if (editingRow.existsInDB) {
        await eodApi.update(payload);
      } else {
        await eodApi.create(payload);
      }
      setEditingRow(null);
      await loadMonth({ skipAutoZSync: true });
    } catch (err) {
      await dialogPane.showError('Failed to save EOD record', err);
    } finally {
      setSaving(false);
    }
  };

  const handleExportXero = async () => {
    if (!currentStore) return;
    setLoading(true);
    const dates = getMonthDates(yearMonth);
    const start = dates[0];
    const end = dates[dates.length - 1];
    try {
      const [exportTills, eods] = await Promise.all([
        tillReportApi.getForExport(currentStore.storeID, start, end, config.zLiveEnabled),
        eodApi.getRange(currentStore.storeID, start, end),
      ]);
      const csv = buildXeroEodCsv({
        storeId: currentStore.storeID,
        yearMonth,
        eodPoints: eods,
        tillPoints: exportTills,
        isNonWorkingDay: (d) => (dayDurations.get(d) ?? 0) === 0,
        liveZEnabled: config.zLiveEnabled,
      });
      triggerBrowserDownload(
        `${currentStore.storeName.replace(/\s+/g, '_')}_EOD_${yearMonth}_Xero.csv`,
        csv,
        'text/csv;charset=utf-8'
      );
    } catch (err) {
      await dialogPane.showError('Xero export failed', err);
    } finally {
      setLoading(false);
    }
  };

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
            key: 'export-xero',
            label: 'Export in Xero Format',
            icon: <img src="/images/1200px-Xero_software_logo.svg.png" alt="" />,
            disabled: loading,
            onClick: handleExportXero,
          },
        ]
      : []),
  ];

  return (
    <div className="fx-page fx-page-compact">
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
                  style={{ width: 132 }}
                  disabled={loading || syncingZ}
                  onClick={() => void loadMonth({ forceZRefresh: true })}
                  title="Pull latest Z Total Takings directly from Z"
                >
                  <FxIcon.Refresh size={14} />
                  <span>{syncingZ ? 'Syncing Z...' : 'Refresh Z'}</span>
                </button>
              )}
              {canExport && (
                <button type="button" className="fx-xero-btn" disabled={loading} onClick={handleExportXero}>
                  <img src="/images/1200px-Xero_software_logo.svg.png" alt="Xero" />
                  <span>Export in Xero Format</span>
                </button>
              )}
            </>
          )
        }
        mobileActions={mobileActions.length > 0 ? mobileActions : undefined}
      />

      <div className="fx-card" style={{ flex: 1, overflow: 'hidden' }}>
        <div style={{ padding: isMobile ? '12px 14px 10px 14px' : '12px 20px 9px 20px' }}>
          <h2 className="fx-table-header" style={isMobile ? undefined : { fontSize: 17 }}>
            End of Day Values:
          </h2>
          {canEdit && (
            <p className="fx-table-subheader" style={isMobile ? undefined : { fontSize: 12.5 }}>
              {isDesktop
                ? 'Double click on a row to edit; live Z till data loads automatically'
                : isTablet
                  ? 'Tap a row to edit; live Z till data loads automatically'
                  : 'Tap a day to edit; live Z till data loads automatically'}
            </p>
          )}
        </div>

        {isMobile ? (
          <div className="fx-eod-mobile-wrap">
            <div className="fx-eod-mobile-list">
              {rows.map((r) => {
                const isClosed = (dayDurations.get(r.date) ?? 0) === 0;
                const tillText = r.tillTakingsAvailable ? formatCurrency(r.tillBalance) : '—';
                const runText = r.runningTillBalanceAvailable ? formatCurrency(r.runningTillBalance) : '—';
                const otherTotal = r.amexAmount + r.googleSquareAmount + r.chequeAmount;
                const tillAlert = Boolean(r.tillTakingsAvailable && r.tillBalance < 0);
                const runAlert = Boolean(r.runningTillBalanceAvailable && r.runningTillBalance < 0);
                return (
                  <div
                    key={r.date}
                    className={`fx-eod-mobile-row${canEdit ? ' interactive' : ''}${isClosed ? ' closed-day' : ''}`}
                    role={canEdit ? 'button' : undefined}
                    tabIndex={canEdit ? 0 : undefined}
                    onClick={() => openEditDrawer(r)}
                    onKeyDown={(e) => {
                      if (canEdit && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        openEditDrawer(r);
                      }
                    }}
                  >
                    <div className="fx-eod-mobile-head">
                      <div className="fx-eod-mobile-date-col">
                        <span className="fx-eod-mobile-date">{formatDateAU(r.date)}</span>
                        {isClosed && <span className="fx-eod-closed-tag">Closed</span>}
                      </div>
                      {r.existsInDB && r.scriptsOnFile > 0 && (
                        <span className="fx-eod-scripts-tag">{r.scriptsOnFile.toLocaleString()} scripts</span>
                      )}
                    </div>

                    {r.existsInDB && (
                      <div className="fx-eod-takings-grid">
                        <div className="fx-eod-taking-cell">
                          <span className="fx-eod-taking-label">Cash</span>
                          <span className="fx-eod-taking-val">{formatCurrency(r.cashAmount)}</span>
                        </div>
                        <div className="fx-eod-taking-cell">
                          <span className="fx-eod-taking-label">EFTPOS</span>
                          <span className="fx-eod-taking-val">{formatCurrency(r.eftposAmount)}</span>
                        </div>
                        <div className="fx-eod-taking-cell">
                          <span className="fx-eod-taking-label">Other</span>
                          <span className="fx-eod-taking-val">{formatCurrency(otherTotal)}</span>
                        </div>
                      </div>
                    )}

                    <div className="fx-eod-balance-strip">
                      <div className="fx-eod-balance-cell" data-eod-col="till">
                        <span className="fx-eod-balance-label">Till</span>
                        <span
                          className={`fx-eod-val${tillAlert ? ' alert' : !r.tillTakingsAvailable ? ' muted' : ''}`}
                        >
                          {tillText}
                        </span>
                      </div>
                      <div className="fx-eod-balance-cell" data-eod-col="running">
                        <span className="fx-eod-balance-label">Running</span>
                        <span
                          className={`fx-eod-val${runAlert ? ' alert' : !r.runningTillBalanceAvailable ? ' muted' : ''}`}
                        >
                          {runText}
                        </span>
                      </div>
                    </div>

                    {r.notes && <div className="fx-eod-mobile-note">{r.notes}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="fx-table-wrap flush">
            <table className={`fx-table fx-table-fill fx-table-dense${isTablet ? ' fx-table-sticky-first' : ''}`}>
              <thead>
                <tr>
                  <th style={{ minWidth: 80 }}>DATE</th>
                  <th>CASH</th>
                  <th>EFTPOS</th>
                  <th>AMEX</th>
                  <th>{'GOOGLE\nSQUARE'}</th>
                  <th>CHEQUE</th>
                  <th>MEDSCHECKS</th>
                  <th>{'STOCK ON\nHAND'}</th>
                  <th>{'SCRIPTS ON\nFILE'}</th>
                  <th>SMS PATIENTS</th>
                  <th>TILL BALANCE</th>
                  <th>{'RUNNING TILL\nBALANCE'}</th>
                  <th className="fx-col-fill">NOTES</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isClosed = (dayDurations.get(r.date) ?? 0) === 0;
                  const tillText = r.tillTakingsAvailable ? formatCurrency(r.tillBalance) : '—';
                  const runText = r.runningTillBalanceAvailable ? formatCurrency(r.runningTillBalance) : '—';
                  const rowTillCtx = summarizeDayTillContext(r.date, tillPoints);
                  const tillTitle = r.tillTakingsAvailable
                    ? rowTillCtx.closedAfterTradingDay && rowTillCtx.periodEndDate
                      ? `Z Total Takings ${formatCurrency(rowTillCtx.totalTakings)} (period ended ${formatDateAU(rowTillCtx.periodEndDate)}, assigned to ${formatDateAU(r.date)})`
                      : `Z Total Takings ${formatCurrency(rowTillCtx.totalTakings)}`
                    : r.existsInDB && !isClosed
                      ? `No Z Total Takings found for ${formatDateAU(r.date)}`
                      : undefined;
                  const missingCause = !r.runningTillBalanceAvailable
                    ? findMissingTillCauseDate(rows, r.date)
                    : null;
                  const runTitle = !r.runningTillBalanceAvailable && missingCause
                    ? `Running Till Balance unavailable — missing Z Total Takings on ${formatDateAU(missingCause)}`
                    : undefined;
                  return (
                    <tr
                      key={r.date}
                      className={isClosed ? 'closed-day' : undefined}
                      style={{ cursor: canEdit ? 'pointer' : 'default' }}
                      onClick={isTablet ? () => openEditDrawer(r) : undefined}
                      onDoubleClick={() => openEditDrawer(r)}
                    >
                      <td>{formatDateAU(r.date)}</td>
                      <td>{r.existsInDB ? formatCurrency(r.cashAmount) : ''}</td>
                      <td>{r.existsInDB ? formatCurrency(r.eftposAmount) : ''}</td>
                      <td>{r.existsInDB ? formatCurrency(r.amexAmount) : ''}</td>
                      <td>{r.existsInDB ? formatCurrency(r.googleSquareAmount) : ''}</td>
                      <td>{r.existsInDB ? formatCurrency(r.chequeAmount) : ''}</td>
                      <td>{r.existsInDB ? r.medschecks : ''}</td>
                      <td>{r.existsInDB ? formatCurrency(r.stockOnHandAmount) : ''}</td>
                      <td>{r.existsInDB ? r.scriptsOnFile : ''}</td>
                      <td>{r.existsInDB ? r.smsPatients : ''}</td>
                      <td
                        className={r.tillTakingsAvailable && r.tillBalance < 0 ? 'negative' : undefined}
                        title={tillTitle}
                      >
                        {tillText}
                      </td>
                      <td
                        className={r.runningTillBalanceAvailable && r.runningTillBalance < 0 ? 'negative' : undefined}
                        title={runTitle}
                      >
                        {runText}
                      </td>
                      <td className="fx-col-fill">
                        {r.notes}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 425px Slide-over Edit Day Drawer matching 05-eod-drawer.png */}
      <SlideOverDrawer
        open={Boolean(editingRow)}
        title={editingRow ? `Modify EOD Values for ${formatDateAU(editingRow.date)}` : ''}
        onClose={() => setEditingRow(null)}
        disabled={saving}
      >
        {editingRow && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline-primary"
                disabled={refreshingDay}
                onClick={() => refreshSingleDayTill(editingRow.date)}
              >
                {refreshingDay ? 'Refreshing...' : 'Refresh till data from Z'}
              </button>
              <span style={{ fontSize: 12, color: 'var(--alpha-text)', flex: 1 }}>{tillStatusMsg}</span>
            </div>

            {dayTillContext?.available && dayTillContext.closedAfterTradingDay && dayTillContext.periodEndDate && (
              <div className="fx-eod-callout info" role="status">
                <div className="fx-eod-callout-title">Auto-reconciled Z till period</div>
                Z Total Takings ({formatCurrency(dayTillContext.totalTakings)}): period ended{' '}
                {formatDateAU(dayTillContext.periodEndDate)} and was automatically assigned to trading date{' '}
                {formatDateAU(editingRow.date)}.
              </div>
            )}

            {!refreshingDay && dayTillContext && !dayTillContext.available && !editingDayIsClosed && (
              <div className="fx-eod-callout warning" role="status">
                <div className="fx-eod-callout-title">Missing Z Total Takings</div>
                No Z till takings found for {formatDateAU(editingRow.date)} yet. Till Balance and Running Till
                Balance will show — until Z till data is available.
              </div>
            )}
          </>
        )}

        <div style={{ fontSize: 16, fontWeight: 500, color: 'var(--alpha-text-dark)', marginTop: 4 }}>
          Till Balancing
        </div>

        {(
          [
            ['cashAmount', 'Cash'],
            ['eftposAmount', 'EFTPOS'],
            ['amexAmount', 'AMEX'],
            ['googleSquareAmount', 'Google Square'],
            ['chequeAmount', 'Cheque'],
          ] as const
        ).map(([key, label]) => {
          const invalid = !NUM_RE.test(form[key]);
          const showDuplicateEftposWarning = key === 'eftposAmount' && !invalid && Boolean(duplicateEftposDay);
          return (
            <div key={key} className="mfx-field">
              <label className="mfx-field-label">{label}</label>
              <div className={`mfx-input-wrap${invalid ? ' invalid' : ''}`}>
                <span className="mfx-input-addon">$</span>
                <input
                  type="text"
                  value={form[key]}
                  aria-label={label}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                />
              </div>
              {invalid && <span className="mfx-field-error">Enter a valid currency amount</span>}
              {showDuplicateEftposWarning && duplicateEftposDay && (
                <div className="fx-eod-callout warning compact" role="alert">
                  Matches {formatDateAU(duplicateEftposDay.date)} EFTPOS (
                  {formatCurrency(duplicateEftposDay.eftposAmount)}). If the terminal printed &ldquo;NO TOTALS
                  AVAILABLE&rdquo; today, enter $0.00 instead.
                </div>
              )}
            </div>
          );
        })}

        {/* Side-by-side live Till Balance & Running Till Balance readouts */}
        <div className="fx-drawer-grid-2" style={{ gap: 12, textAlign: 'center', padding: '8px 0' }}>
          <div>
            <div style={{ fontSize: 12.5, color: 'var(--alpha-text)' }}>Till Balance</div>
            <div
              style={{
                fontSize: 20,
                fontWeight: 600,
                color:
                  previewBalances?.tillTakingsAvailable && previewBalances.tillBalance < 0
                    ? 'var(--alpha-danger-text)'
                    : 'var(--alpha-text-dark)',
              }}
            >
              {previewBalances?.tillTakingsAvailable ? formatCurrency(previewBalances.tillBalance) : '—'}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12.5, color: 'var(--alpha-text)' }}>Running Till Balance</div>
            <div
              style={{
                fontSize: 20,
                fontWeight: 600,
                color:
                  previewBalances?.runningTillBalanceAvailable && previewBalances.runningTillBalance < 0
                    ? 'var(--alpha-danger-text)'
                    : 'var(--alpha-text-dark)',
              }}
            >
              {previewBalances?.runningTillBalanceAvailable
                ? formatCurrency(previewBalances.runningTillBalance)
                : '—'}
            </div>
          </div>
        </div>
        {editingRow &&
          !previewBalances?.runningTillBalanceAvailable &&
          missingTillCauseDate &&
          missingTillCauseDate !== editingRow.date && (
            <div style={{ fontSize: 11.5, color: 'var(--alpha-warning-text)', textAlign: 'center', marginTop: -4 }}>
              Running balance paused — missing Z Total Takings on {formatDateAU(missingTillCauseDate)}.
            </div>
          )}

        <div style={{ fontSize: 16, fontWeight: 500, color: 'var(--alpha-text-dark)' }}>
          Store Tracking
        </div>

        {(
          [
            ['medschecks', 'Medschecks', false],
            ['stockOnHandAmount', 'Stock on hand', true],
            ['scriptsOnFile', 'Scripts on File Count', false],
            ['smsPatients', 'SMS patients', false],
          ] as const
        ).map(([key, label, isCurrency]) => {
          const invalid = isCurrency ? !NUM_RE.test(form[key]) : !INT_RE.test(form[key]);
          return (
            <div key={key} className="mfx-field">
              <label className="mfx-field-label">{label}</label>
              <div className={`mfx-input-wrap${invalid ? ' invalid' : ''}`}>
                {isCurrency && <span className="mfx-input-addon">$</span>}
                <input
                  type="text"
                  value={form[key]}
                  aria-label={label}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                />
              </div>
            </div>
          );
        })}

        <div className="mfx-field">
          <label className="mfx-field-label">Notes</label>
          <div className="mfx-input-wrap" style={{ padding: '6px 10px' }}>
            <textarea
              rows={4}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              style={{ resize: 'vertical', width: '100%' }}
            />
          </div>
        </div>

        <button
          type="button"
          className="mfx-btn mfx-btn-primary"
          disabled={!formValid || saving}
          onClick={handleSave}
          style={{ height: 42, width: '100%', fontSize: 15, marginTop: 6 }}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </SlideOverDrawer>
    </div>
  );
}
