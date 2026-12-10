import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../shell/AuthContext';
import { leaveApi, rosterApi, userApi } from '../api/services';
import { PERMISSIONS, getDisplayName, hasPermission } from '../domain/permissions';
import {
  addDaysIso,
  expandShiftsForDay,
  format12HourParts,
  formatDateAU,
  getMondayOfWeek,
} from '../domain/rosterUtils';
import { buildFortnightRosterPdf, buildRosterExcelTsv } from '../domain/rosterExporter';
import { triggerBrowserDownload } from '../domain/xeroExporter';
import { MfxDatePicker } from '../components/fx/MfxDatePicker';
import { TimePickerInput } from '../components/fx/TimePickerPopover';
import { SlideOverDrawer } from '../components/fx/SlideOverDrawer';
import { ActionableFilterComboBox } from '../components/fx/ActionableFilterComboBox';
import { MobileActionsMenu } from '../components/fx/MobileActionsMenu';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { FxIcon } from '../components/fx/Icons';
import { useViewportTier } from '../components/fx/useViewport';
import type { LeaveRequest, Shift, ShiftSegment, SpecialDateObj, User } from '../types/domain';

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Exact web counterpart of RosterPage.fxml + RosterDayCard.fxml + ShiftCard.fxml
 * + RosterDayEdit.fxml + CalendarEditDialog.fxml + CalendarDeleteDialog.fxml + ExportTool.fxml
 * (verified against 08-roster.png, comp-shift-card.png, comp-export-tool.png).
 */
export function RosterPage() {
  const { user, currentStore, currentDate, setCurrentDate } = useAuth();
  const navigate = useNavigate();
  const dialogPane = useDialogPane();
  const tier = useViewportTier();
  const isMobile = tier === 'mobile';
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // Use unified horizontally-scrollable board whenever 7×160px columns + gaps won't fit side-by-side
  const useScrollableBoard = !isMobile && viewportWidth < 1300;
  const isDesktop = !isMobile && !useScrollableBoard;

  const canEditAll = hasPermission(user, PERMISSIONS.ROSTER_EDIT_ALL);
  const canEditOwn = hasPermission(user, PERMISSIONS.ROSTER_EDIT_OWN);
  const canEditAny = canEditAll || canEditOwn;
  const canEditHolidays = hasPermission(user, PERMISSIONS.ROSTER_EDIT_HOLIDAYS);
  const canManageLeave = hasPermission(user, PERMISSIONS.ROSTER_MANAGE_LEAVE);
  const canExport = hasPermission(user, PERMISSIONS.ROSTER_EXPORT);

  const mondayIso = useMemo(() => getMondayOfWeek(currentDate), [currentDate]);
  const weekDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysIso(mondayIso, i)),
    [mondayIso]
  );

  const [selectedDay, setSelectedDay] = useState(() => (isMobile ? currentDate : mondayIso));
  const [dayEditPromptIso, setDayEditPromptIso] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const lastTapRef = useRef<{ dayIso: string; time: number }>({ dayIso: '', time: 0 });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [employees, setEmployees] = useState<User[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [modifications, setModifications] = useState<Shift[]>([]);
  const [specialDates, setSpecialDates] = useState<SpecialDateObj[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);

  // Shift drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingSeg, setEditingSeg] = useState<ShiftSegment | null>(null);
  const [shiftForm, setShiftForm] = useState({
    userID: null as number | null,
    shiftStartDate: mondayIso,
    shiftStartTime: '09:00:00',
    shiftEndTime: '17:30:00',
    tenMinBreaks: '1',
    thirtyMinBreaks: '1',
    repeating: false,
    repeatValue: '1',
    repeatUnit: 'Weeks' as 'Days' | 'Weeks',
  });

  useEffect(() => {
    if (!weekDates.includes(selectedDay)) {
      setSelectedDay(weekDates.includes(currentDate) ? currentDate : mondayIso);
    }
    setDayEditPromptIso((prev) => (prev && weekDates.includes(prev) ? prev : null));
  }, [mondayIso, weekDates, selectedDay, currentDate]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleMobileDayPointerDown = (dayIso: string) => {
    clearLongPress();
    longPressFiredRef.current = false;
    if (!canEditHolidays) return;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      setSelectedDay(dayIso);
      setCurrentDate(dayIso);
      setDayEditPromptIso(dayIso);
    }, 450);
  };

  const handleMobileDayClick = (dayIso: string) => {
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }
    const now = Date.now();
    const isRapidDoubleTap = lastTapRef.current.dayIso === dayIso && now - lastTapRef.current.time < 380;
    lastTapRef.current = { dayIso, time: now };

    if (dayIso === selectedDay || isRapidDoubleTap) {
      setSelectedDay(dayIso);
      setCurrentDate(dayIso);
      if (canEditHolidays) {
        setDayEditPromptIso((prev) => (prev === dayIso ? null : dayIso));
      }
    } else {
      setSelectedDay(dayIso);
      setCurrentDate(dayIso);
      setDayEditPromptIso(null);
    }
  };

  const handleMobileDayDoubleClick = (dayIso: string) => {
    clearLongPress();
    setSelectedDay(dayIso);
    setCurrentDate(dayIso);
    if (canEditHolidays) {
      setDayEditPromptIso(dayIso);
    }
  };

  const loadWeek = useCallback(async () => {
    if (!currentStore) return;
    setLoading(true);
    const start = weekDates[0];
    const end = weekDates[6];
    try {
      const [emps, sh, mods, sds, lvs] = await Promise.all([
        userApi.getByStore(currentStore.storeID),
        rosterApi.getShifts(currentStore.storeID, start, end),
        rosterApi.getModifications(currentStore.storeID, start, end),
        rosterApi.getSpecialDates(start, end),
        leaveApi.getRange(currentStore.storeID, start, end),
      ]);
      setEmployees(emps);
      setShifts(sh);
      setModifications(mods);
      setSpecialDates(sds);
      setLeaves(lvs);
    } catch (err) {
      await dialogPane.showError('Error loading roster', err);
    } finally {
      setLoading(false);
    }
  }, [currentStore, weekDates, dialogPane]);

  useEffect(() => {
    loadWeek();
  }, [loadWeek]);

  const selectableEmployees = useMemo(() => {
    if (canEditAll) return employees.filter((e) => !e.inactiveDate);
    if (canEditOwn && user) return employees.filter((e) => e.userID === user.userID);
    return [];
  }, [employees, canEditAll, canEditOwn, user]);

  const canEditSegment = (seg: ShiftSegment) =>
    canEditAll || (canEditOwn && user?.userID === seg.shift.userID);

  const openDayEditDialog = (dayIso: string, existing?: SpecialDateObj) => {
    if (!canEditHolidays) return;
    const dayName = DAY_NAMES[weekDates.indexOf(dayIso)] || '';
    dialogPane.showBlank((close) => {
      function DayEditBody() {
        const [isHoliday, setIsHoliday] = useState(existing?.storeStatus === 'Public Holiday');
        const [note, setNote] = useState(existing?.note || '');
        const [busy, setBusy] = useState(false);
        return (
          <div style={{ width: 'min(340px, 100%)', display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 12 }}>
            <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
              Editing {dayName}, {formatDateAU(dayIso)}
            </div>
            <label className="mfx-toggle">
              <span
                className={`mfx-toggle-track${isHoliday ? ' on' : ''}`}
                onClick={() => setIsHoliday((v) => !v)}
              >
                <span className="mfx-toggle-thumb" />
              </span>
              <span>Public Holiday?</span>
            </label>
            <div className="mfx-field">
              <label className="mfx-field-label">Reason</label>
              <div className="mfx-input-wrap">
                <input value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="mfx-btn mfx-btn-outline" onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await rosterApi.saveSpecialDate(
                      {
                        eventID: existing?.eventID,
                        eventDate: dayIso,
                        storeStatus: isHoliday ? 'Public Holiday' : 'Open',
                        note: note.trim(),
                      },
                      Boolean(existing)
                    );
                    await loadWeek();
                    close();
                  } catch (err) {
                    await dialogPane.showError('Error saving day note', err);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                OK
              </button>
            </div>
          </div>
        );
      }
      return <DayEditBody />;
    });
  };

  const openExportToolDialog = () => {
    if (!currentStore) return;
    const storeRef = currentStore;
    dialogPane.showBlank((close) => {
      function ExportToolBody() {
        const [exportTab, setExportTab] = useState<'excel' | 'pdf'>('excel');
        const [monthIdx, setMonthIdx] = useState(Number(currentDate.slice(5, 7)) - 1);
        const [yearStr, setYearStr] = useState(currentDate.slice(0, 4));
        const [pdfStart, setPdfStart] = useState<string | null>(mondayIso);
        const [busy, setBusy] = useState(false);

        return (
          <div style={{ width: 'min(410px, 100%)', display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 10 }}>
            <div style={{ display: 'flex', borderBottom: '1px solid var(--alpha-border)' }}>
              <button
                type="button"
                onClick={() => setExportTab('excel')}
                style={{
                  padding: '8px 16px',
                  border: '1px solid var(--alpha-border)',
                  borderBottom: exportTab === 'excel' ? '2px solid var(--alpha-surface)' : '1px solid var(--alpha-border)',
                  borderRadius: '5px 5px 0 0',
                  background: exportTab === 'excel' ? 'var(--alpha-surface)' : 'var(--alpha-header-bar)',
                  color: exportTab === 'excel' ? 'var(--alpha-text-dark)' : 'var(--alpha-text)',
                  fontWeight: exportTab === 'excel' ? 600 : 400,
                  cursor: 'pointer',
                  marginBottom: -1,
                }}
              >
                Excel Export
              </button>
              <button
                type="button"
                onClick={() => setExportTab('pdf')}
                style={{
                  padding: '8px 16px',
                  border: '1px solid var(--alpha-border)',
                  borderBottom: exportTab === 'pdf' ? '2px solid var(--alpha-surface)' : '1px solid var(--alpha-border)',
                  borderRadius: '5px 5px 0 0',
                  background: exportTab === 'pdf' ? 'var(--alpha-surface)' : 'var(--alpha-header-bar)',
                  color: exportTab === 'pdf' ? 'var(--alpha-text-dark)' : 'var(--alpha-text)',
                  fontWeight: exportTab === 'pdf' ? 600 : 400,
                  cursor: 'pointer',
                  marginLeft: 4,
                  marginBottom: -1,
                }}
              >
                PDF Export
              </button>
            </div>

            {exportTab === 'excel' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '6px 4px' }}>
                <div className="mfx-field">
                  <label className="mfx-field-label">Month</label>
                  <div className="mfx-input-wrap">
                    <select value={monthIdx} onChange={(e) => setMonthIdx(Number(e.target.value))}>
                      {MONTHS.map((m, i) => (
                        <option key={m} value={i}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="mfx-field">
                  <label className="mfx-field-label">Year</label>
                  <div className="mfx-input-wrap">
                    <input value={yearStr} onChange={(e) => setYearStr(e.target.value.replace(/\D/g, ''))} />
                  </div>
                </div>
                <button
                  type="button"
                  className="mfx-btn mfx-btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const ym = `${yearStr}-${String(monthIdx + 1).padStart(2, '0')}`;
                      const start = `${ym}-01`;
                      const lastDay = new Date(Date.UTC(Number(yearStr), monthIdx + 1, 0)).getUTCDate();
                      const end = `${ym}-${String(lastDay).padStart(2, '0')}`;
                      const [sh, mods, lvs, sds, allUsers] = await Promise.all([
                        rosterApi.getShifts(storeRef.storeID, start, end),
                        rosterApi.getModifications(storeRef.storeID, start, end),
                        leaveApi.getRange(storeRef.storeID, start, end),
                        rosterApi.getSpecialDates(start, end).catch(() => []),
                        userApi.getAll().catch(() => employees),
                      ]);
                      const tsv = buildRosterExcelTsv({
                        yearMonth: ym,
                        users: allUsers,
                        shifts: sh,
                        modifications: mods,
                        leaves: lvs,
                        specialDates: sds,
                      });
                      await navigator.clipboard.writeText(tsv);
                      await dialogPane.showInfo('Success', 'Data has been copied to clipboard');
                      close();
                    } catch (err) {
                      await dialogPane.showError('Export failed', err);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Copy to Clipboard
                </button>
                {busy && <div className="mfx-progress-bar" />}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '6px 4px' }}>
                <MfxDatePicker
                  label="Fortnight Start Date (snaps to Monday)"
                  value={pdfStart}
                  onChange={(d) => setPdfStart(d ? getMondayOfWeek(d) : mondayIso)}
                />
                <button
                  type="button"
                  className="mfx-btn mfx-btn-primary"
                  disabled={busy || !pdfStart}
                  onClick={async () => {
                    if (!pdfStart) return;
                    setBusy(true);
                    try {
                      const mon = getMondayOfWeek(pdfStart);
                      const end = addDaysIso(mon, 13);
                      const [sh, mods, lvs, sds] = await Promise.all([
                        rosterApi.getShifts(storeRef.storeID, mon, end),
                        rosterApi.getModifications(storeRef.storeID, mon, end),
                        leaveApi.getRange(storeRef.storeID, mon, end),
                        rosterApi.getSpecialDates(mon, end).catch(() => []),
                      ]);
                      const pdfBytes = await buildFortnightRosterPdf({
                        store: storeRef,
                        startDateIso: mon,
                        shifts: sh,
                        modifications: mods,
                        leaves: lvs,
                        users: employees,
                        specialDates: sds,
                      });
                      triggerBrowserDownload(
                        `${storeRef.storeName.replace(/\s+/g, '_')}_Roster_${mon}.pdf`,
                        pdfBytes,
                        'application/pdf'
                      );
                      close();
                    } catch (err) {
                      await dialogPane.showError('PDF export failed', err);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Save as PDF
                </button>
                {busy && <div className="mfx-progress-bar" />}
              </div>
            )}
          </div>
        );
      }
      return <ExportToolBody />;
    });
  };

  const askRepeatingScope = (
    mode: 'edit' | 'delete',
    showFollowing: boolean
  ): Promise<'THIS' | 'ALL' | 'FOLLOWING' | null> =>
    new Promise((resolve) => {
      dialogPane.showBlank((close) => {
        function ScopeBody() {
          const [choice, setChoice] = useState<'THIS' | 'ALL' | 'FOLLOWING'>('THIS');
          return (
            <div style={{ width: 'min(320px, 100%)', display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 12 }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
                {mode === 'delete' ? 'Delete repeating shift' : 'Edit repeating shift'}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}>
                <input type="radio" checked={choice === 'THIS'} onChange={() => setChoice('THIS')} />
                <span>This Shift only</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}>
                <input type="radio" checked={choice === 'ALL'} onChange={() => setChoice('ALL')} />
                <span>All Shifts</span>
              </label>
              {showFollowing && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}>
                  <input type="radio" checked={choice === 'FOLLOWING'} onChange={() => setChoice('FOLLOWING')} />
                  <span>This and following shifts</span>
                </label>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                <button
                  type="button"
                  className="mfx-btn mfx-btn-outline"
                  onClick={() => {
                    close();
                    resolve(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={`mfx-btn ${mode === 'delete' ? 'mfx-btn-danger' : 'mfx-btn-primary'}`}
                  onClick={() => {
                    close();
                    resolve(choice);
                  }}
                >
                  {mode === 'delete' ? 'DELETE' : 'OK'}
                </button>
              </div>
            </div>
          );
        }
        return <ScopeBody />;
      });
    });

  const handleSaveShift = async () => {
    if (!currentStore || !shiftForm.userID || saving) return;
    const daysPerRepeat = shiftForm.repeating
      ? Math.max(1, Number(shiftForm.repeatValue) || 1) * (shiftForm.repeatUnit === 'Weeks' ? 7 : 1)
      : 0;

    const payload: Partial<Shift> = {
      storeID: currentStore.storeID,
      userID: shiftForm.userID,
      shiftStartDate: shiftForm.shiftStartDate,
      shiftEndDate: null,
      shiftStartTime: shiftForm.shiftStartTime,
      shiftEndTime: shiftForm.shiftEndTime,
      tenMinBreaks: Number(shiftForm.tenMinBreaks) || 0,
      thirtyMinBreaks: Number(shiftForm.thirtyMinBreaks) || 0,
      repeating: shiftForm.repeating,
      daysPerRepeat,
    };

    setSaving(true);
    try {
      if (!editingSeg) {
        await rosterApi.createShift(payload);
      } else if (!editingSeg.shift.repeating) {
        await rosterApi.updateShift(editingSeg.shift.shiftID, payload);
      } else {
        const showFollowing =
          editingSeg.displayDate !== editingSeg.shift.shiftStartDate &&
          editingSeg.displayDate !== editingSeg.shift.shiftEndDate;
        const scope = await askRepeatingScope('edit', showFollowing);
        if (!scope) return;
        if (scope === 'THIS') {
          await rosterApi.createModification({
            ...payload,
            shiftID: editingSeg.shift.shiftID,
            originalDate: editingSeg.displayDate,
            repeating: false,
            daysPerRepeat: 0,
          });
        } else if (scope === 'ALL') {
          await rosterApi.updateShift(editingSeg.shift.shiftID, {
            ...payload,
            shiftStartDate: editingSeg.shift.shiftStartDate,
          });
          await rosterApi.deleteModifications(editingSeg.shift.shiftID);
        } else {
          const prevDay = addDaysIso(editingSeg.displayDate, -1);
          await rosterApi.setShiftEndDate(editingSeg.shift.shiftID, prevDay);
          await rosterApi.deleteModificationsAfter(editingSeg.shift.shiftID, prevDay);
          await rosterApi.createShift({ ...payload, shiftStartDate: editingSeg.displayDate });
        }
      }
      setDrawerOpen(false);
      await loadWeek();
    } catch (err) {
      await dialogPane.showError('Failed to save shift', err);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteShift = async () => {
    if (!editingSeg || !currentStore || saving) return;
    setSaving(true);
    try {
      if (!editingSeg.shift.repeating) {
        const ok = await dialogPane.showConfirm('Delete Shift', 'Delete this shift?', {
          confirmLabel: 'DELETE',
          danger: true,
        });
        if (!ok) return;
        await rosterApi.deleteShift(editingSeg.shift.shiftID);
      } else {
        const showFollowing = editingSeg.displayDate !== editingSeg.shift.shiftStartDate;
        const scope = await askRepeatingScope('delete', showFollowing);
        if (!scope) return;
        if (scope === 'THIS') {
          await rosterApi.createModification({
            shiftID: editingSeg.shift.shiftID,
            storeID: currentStore.storeID,
            userID: editingSeg.shift.userID,
            shiftStartTime: editingSeg.shift.shiftStartTime,
            shiftEndTime: editingSeg.shift.shiftEndTime,
            shiftStartDate: null,
            originalDate: editingSeg.displayDate,
            repeating: false,
            daysPerRepeat: 0,
          });
        } else if (scope === 'ALL') {
          await rosterApi.deleteShift(editingSeg.shift.shiftID);
          await rosterApi.deleteModifications(editingSeg.shift.shiftID);
        } else {
          const prevDay = addDaysIso(editingSeg.displayDate, -1);
          await rosterApi.setShiftEndDate(editingSeg.shift.shiftID, prevDay);
          await rosterApi.deleteModificationsAfter(editingSeg.shift.shiftID, prevDay);
        }
      }
      setDrawerOpen(false);
      await loadWeek();
    } catch (err) {
      await dialogPane.showError('Failed to delete shift', err);
    } finally {
      setSaving(false);
    }
  };

  const renderDayHeaderButtons = () =>
    weekDates.map((dayIso, idx) => {
      const sd = specialDates.find((x) => x.eventDate === dayIso);
      const isSelected = selectedDay === dayIso;
      return (
        <button
          key={dayIso}
          type="button"
          onClick={() => {
            if (isSelected) openDayEditDialog(dayIso, sd);
            else setSelectedDay(dayIso);
          }}
          style={{
            border: 'none',
            background: isSelected ? 'var(--alpha-primary-tint)' : 'transparent',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 4px 0 4px',
            cursor: 'pointer',
            position: 'relative',
            transition: 'background-color 180ms ease',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--alpha-heading)' }}>
              {DAY_NAMES[idx]}
            </div>
            <div style={{ fontSize: 13, color: 'var(--alpha-text)', marginTop: 1 }}>
              {formatDateAU(dayIso)}
            </div>
            {sd?.note && (
              <div style={{ fontSize: 13, color: 'var(--alpha-danger)', fontWeight: 500, marginTop: 2 }}>
                {sd.note}
              </div>
            )}
          </div>
          <div
            style={{
              height: 4,
              width: '72%',
              borderRadius: '999px 999px 0 0',
              marginTop: 6,
              background: isSelected ? 'var(--alpha-primary)' : 'transparent',
              transition: 'background-color 180ms ease, transform 220ms var(--ease-spring)',
              transform: isSelected ? 'scaleX(1)' : 'scaleX(0.4)',
            }}
          />
        </button>
      );
    });

  const renderShiftCard = (seg: ShiftSegment, dayIso: string, idx: number) => {
    const sParts = format12HourParts(seg.startTime);
    const eParts = format12HourParts(seg.endTime);
    const editable = canEditSegment(seg);
    const empName = getDisplayName({
      first_name: seg.shift.first_name || 'Staff',
      last_name: seg.shift.last_name || '',
      nickname: seg.shift.nickname ?? null,
    });
    return (
      <div
        key={`${seg.shift.shiftID}-${dayIso}-${idx}`}
        onClick={() => {
          if (!editable) return;
          setEditingSeg(seg);
          setShiftForm({
            userID: seg.shift.userID,
            shiftStartDate: seg.displayDate,
            shiftStartTime: seg.shift.shiftStartTime,
            shiftEndTime: seg.shift.shiftEndTime,
            tenMinBreaks: String(seg.shift.tenMinBreaks || 0),
            thirtyMinBreaks: String(seg.shift.thirtyMinBreaks || 0),
            repeating: Boolean(seg.shift.repeating),
            repeatValue: String(
              seg.shift.daysPerRepeat && seg.shift.daysPerRepeat % 7 === 0
                ? seg.shift.daysPerRepeat / 7
                : Math.max(1, seg.shift.daysPerRepeat || 1)
            ),
            repeatUnit:
              seg.shift.daysPerRepeat && seg.shift.daysPerRepeat % 7 === 0 ? 'Weeks' : 'Days',
          });
          setDrawerOpen(true);
        }}
        style={{
          position: 'relative',
          background: 'var(--glass-surface)',
          WebkitBackdropFilter: 'var(--glass-blur-sm)',
          backdropFilter: 'var(--glass-blur-sm)',
          border: '1px solid var(--glass-border)',
          borderRadius: 14,
          boxShadow: 'var(--shadow-shift-card), var(--glass-highlight)',
          padding: '11px 12px',
          cursor: editable ? 'pointer' : 'default',
          transition: 'transform 220ms var(--ease-spring), box-shadow 220ms var(--ease-spring), border-color 180ms ease',
          overflow: 'hidden',
          flexShrink: 0,
        }}
        onMouseEnter={(e) => {
          if (!editable) return;
          e.currentTarget.style.transform = 'translateY(-3px)';
          e.currentTarget.style.boxShadow = 'var(--shadow-shift-card-hover), var(--glass-highlight-strong)';
          e.currentTarget.style.borderColor = 'var(--glass-border-strong)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.transform = 'none';
          e.currentTarget.style.boxShadow = 'var(--shadow-shift-card), var(--glass-highlight)';
          e.currentTarget.style.borderColor = 'var(--glass-border)';
        }}
      >
        {/* Top: Circular 32px avatar + Name + Role (matching ShiftCard.fxml & comp-shift-card.png) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              background: seg.shift.profileBG || '#37474F',
              color: seg.shift.profileText || '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 500,
              fontSize: 16,
              flexShrink: 0,
            }}
          >
            {(seg.shift.first_name || 'S').charAt(0).toUpperCase()}
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: 15,
                fontWeight: 600,
                lineHeight: 1.25,
                color: seg.modifiedFields?.user ? 'var(--alpha-danger-text)' : 'var(--alpha-heading)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {empName}
            </div>
            <div
              style={{
                fontSize: 13,
                fontWeight: 400,
                lineHeight: 1.25,
                color: 'var(--alpha-text)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {seg.shift.role || ''}
            </div>
          </div>
        </div>

        <div style={{ height: 1, background: 'var(--alpha-border-input)', margin: '8px 0' }} />

        {/* Bottom: Clock SVG + Montserrat Regular time + superscript AM/PM (matching ShiftCard.css) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--alpha-heading)' }}>
          <FxIcon.Roster size={18} color="var(--alpha-heading)" />
          <span
            style={{
              fontSize: 'clamp(16px, 1.2vw, 20px)',
              fontWeight: 400,
              letterSpacing: '-0.02em',
              whiteSpace: 'nowrap',
            }}
          >
            <span style={{ color: seg.modifiedFields?.startTime ? 'var(--alpha-danger-text)' : undefined }}>
              {sParts.time}
              <sup style={{ fontSize: 8.5, fontWeight: 500, marginLeft: 1 }}>{sParts.ampm}</sup>
            </span>
            {' - '}
            <span style={{ color: seg.modifiedFields?.endTime ? 'var(--alpha-danger-text)' : undefined }}>
              {eParts.time}
              <sup style={{ fontSize: 8.5, fontWeight: 500, marginLeft: 1 }}>{eParts.ampm}</sup>
            </span>
          </span>
        </div>

        {/* On Leave overlay matching ShiftCard.fxml (#blurBG + #leaveLabel #c75820) */}
        {seg.onLeave && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'var(--alpha-leave-overlay-bg)',
              WebkitBackdropFilter: 'blur(3px)',
              backdropFilter: 'blur(3px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <span
              style={{
                fontSize: 22,
                fontWeight: 600,
                color: 'var(--alpha-leave-overlay-text)',
                textShadow: 'var(--alpha-leave-overlay-shadow)',
              }}
            >
              On Leave
            </span>
          </div>
        )}
      </div>
    );
  };

  const selectedDayIdx = Math.max(0, weekDates.indexOf(selectedDay));
  const selectedDaySpecial = specialDates.find((x) => x.eventDate === selectedDay);
  const selectedDaySegments = useMemo(
    () => (isMobile ? expandShiftsForDay(selectedDay, shifts, modifications, leaves) : []),
    [isMobile, selectedDay, shifts, modifications, leaves]
  );

  return (
    <div className="fx-page" style={{ overflow: 'hidden' }}>
      {/* Combined Header Card: Week Picker + Action Buttons + 7 RosterDayCards (matching 08-roster.png) */}
      <div className="fx-card" style={{ overflow: 'visible', flexShrink: 0 }}>
        <div
          className="fx-roster-toolbar"
          style={{
            borderRadius: useScrollableBoard ? 16 : '16px 16px 0 0',
          }}
        >
          <div className="fx-filter-bar-left">
            <span className="fx-month-label">NOW SHOWING THE WEEK OF:</span>
            <div className="fx-date-nav-controls">
              <MfxDatePicker
                compact
                value={isMobile ? selectedDay : mondayIso}
                onChange={(d) => {
                  if (!d) return;
                  if (isMobile) {
                    setSelectedDay(d);
                    setCurrentDate(d);
                  } else {
                    const mon = getMondayOfWeek(d);
                    setCurrentDate(mon);
                    setSelectedDay(d);
                  }
                }}
              />
              <button
                type="button"
                className="mfx-btn-subtle fx-month-nav-btn"
                aria-label={isMobile ? 'Previous day' : 'Previous week'}
                onClick={() => {
                  if (isMobile) {
                    const prev = addDaysIso(selectedDay, -1);
                    setSelectedDay(prev);
                    setCurrentDate(prev);
                  } else {
                    setCurrentDate(addDaysIso(mondayIso, -7));
                  }
                }}
              >
                &lt;
              </button>
              <button
                type="button"
                className="mfx-btn-subtle fx-month-nav-btn"
                aria-label={isMobile ? 'Next day' : 'Next week'}
                onClick={() => {
                  if (isMobile) {
                    const next = addDaysIso(selectedDay, 1);
                    setSelectedDay(next);
                    setCurrentDate(next);
                  } else {
                    setCurrentDate(addDaysIso(mondayIso, 7));
                  }
                }}
              >
                &gt;
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-today"
                onClick={() => {
                  const todayIso = getLocalTodayIso();
                  setSelectedDay(todayIso);
                  setCurrentDate(todayIso);
                }}
              >
                TODAY
              </button>
              {isMobile && canExport && (
                <MobileActionsMenu
                  items={[
                    {
                      key: 'export-roster',
                      label: 'Export Roster',
                      icon: <FxIcon.Upload size={15} />,
                      onClick: openExportToolDialog,
                    },
                  ]}
                />
              )}
              {loading && <span className="mfx-spinner" />}
            </div>
          </div>

          {(canManageLeave || (!isMobile && canExport)) && (
            <div className="fx-filter-bar-right">
              {!isMobile && canExport && (
                <button
                  type="button"
                  className="mfx-btn mfx-btn-outline"
                  style={{ minWidth: 112 }}
                  onClick={openExportToolDialog}
                >
                  <FxIcon.Upload size={14} />
                  <span>Export</span>
                </button>
              )}
              {canManageLeave && (
                <button
                  type="button"
                  className="mfx-btn mfx-btn-primary"
                  onClick={() => navigate('/leave')}
                >
                  Manage Staff Leave
                </button>
              )}
            </div>
          )}
        </div>

        {/* Wide Desktop (>= 1300px): 7-column RosterDayCard strip aligned with shift columns */}
        {isDesktop && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
              columnGap: 10,
              background: 'transparent',
              borderRadius: '0 0 16px 16px',
              minHeight: 74,
              overflow: 'hidden',
            }}
          >
            {renderDayHeaderButtons()}
          </div>
        )}

        {/* Mobile: 7-pill MON..SUN strip (double-tap or long-press a day to show Edit Day action) */}
        {isMobile && (
          <>
            <div className="fx-roster-mobile-strip">
              {weekDates.map((dayIso, idx) => {
                const sd = specialDates.find((x) => x.eventDate === dayIso);
                const isSelected = selectedDay === dayIso;
                return (
                  <button
                    key={dayIso}
                    type="button"
                    className={`fx-roster-day-pill${isSelected ? ' active' : ''}`}
                    aria-pressed={isSelected}
                    onPointerDown={() => handleMobileDayPointerDown(dayIso)}
                    onPointerUp={clearLongPress}
                    onPointerLeave={clearLongPress}
                    onPointerCancel={clearLongPress}
                    onClick={() => handleMobileDayClick(dayIso)}
                    onDoubleClick={() => handleMobileDayDoubleClick(dayIso)}
                  >
                    <span className="day-abbr">{DAY_NAMES[idx].slice(0, 3)}</span>
                    <span className="day-num">{Number(dayIso.slice(8, 10))}</span>
                    {sd?.note && <span className="day-note-dot" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>

            {dayEditPromptIso === selectedDay && canEditHolidays ? (
              <div className="fx-roster-day-action-bar">
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--alpha-heading)' }}>
                    {DAY_NAMES[selectedDayIdx]}, {formatDateAU(selectedDay)}
                  </span>
                  {selectedDaySpecial?.note && (
                    <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--alpha-danger)', marginLeft: 8 }}>
                      {selectedDaySpecial.note}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="mfx-btn mfx-btn-primary"
                    style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                    onClick={() => {
                      setDayEditPromptIso(null);
                      openDayEditDialog(selectedDay, selectedDaySpecial);
                    }}
                  >
                    Edit Day
                  </button>
                  <button
                    type="button"
                    className="mfx-btn-subtle"
                    aria-label="Dismiss edit day bar"
                    style={{ width: 30, height: 30, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
                    onClick={() => setDayEditPromptIso(null)}
                  >
                    <FxIcon.Close size={13} />
                  </button>
                </div>
              </div>
            ) : (
              selectedDaySpecial?.note && (
                <div className="fx-roster-mobile-note-bar">{selectedDaySpecial.note}</div>
              )
            )}
          </>
        )}
      </div>

      {/* Wide Desktop (>= 1300px): exact 7-column ShiftCard Grid */}
      {isDesktop && (
        <div
          className="fx-roster-desktop-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            paddingTop: 8,
            marginTop: -8,
            paddingInline: 6,
            marginInline: -6,
            paddingBottom: 70,
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            {weekDates.map((dayIso) => {
              const segments = expandShiftsForDay(dayIso, shifts, modifications, leaves);
              return (
                <div key={dayIso} style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                  {segments.map((seg, idx) => renderShiftCard(seg, dayIso, idx))}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tablet & Narrow Desktop (768px-1299px): unified horizontal-scroll board so all 7 days stay aligned with zero cutoff */}
      {useScrollableBoard && (
        <div className="fx-roster-board-wrap">
          <div className="fx-roster-board-inner">
            <div className="fx-roster-day-header-grid">
              {renderDayHeaderButtons()}
            </div>
            <div className="fx-roster-shift-grid">
              {weekDates.map((dayIso) => {
                const segments = expandShiftsForDay(dayIso, shifts, modifications, leaves);
                return (
                  <div key={dayIso} style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                    {segments.map((seg, idx) => renderShiftCard(seg, dayIso, idx))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Mobile: single-column shift list */}
      {isMobile && (
        <div className="fx-roster-mobile-list">
          {selectedDaySegments.length === 0 ? (
            <div
              className="fx-card"
              style={{
                padding: '28px 16px',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--alpha-text)',
                fontSize: 13.5,
              }}
            >
              No shifts scheduled for this day
            </div>
          ) : (
            selectedDaySegments.map((seg, idx) => renderShiftCard(seg, selectedDay, idx))
          )}
        </div>
      )}

      {/* Circular + FAB */}
      {canEditAny && (
        <button
          type="button"
          className="fx-fab"
          aria-label="Add new shift"
          onClick={() => {
            setEditingSeg(null);
            setShiftForm({
              userID: selectableEmployees[0]?.userID ?? null,
              shiftStartDate: selectedDay,
              shiftStartTime: '09:00:00',
              shiftEndTime: '17:30:00',
              tenMinBreaks: '1',
              thirtyMinBreaks: '1',
              repeating: false,
              repeatValue: '1',
              repeatUnit: 'Weeks',
            });
            setDrawerOpen(true);
          }}
        >
          <FxIcon.Plus size={26} color="#ffffff" />
        </button>
      )}

      {/* 425px Slide-over Add / Edit Shift Drawer */}
      <SlideOverDrawer
        open={drawerOpen}
        title={editingSeg ? 'Edit shift' : 'Add a new Shift'}
        onClose={() => setDrawerOpen(false)}
        onDelete={editingSeg ? handleDeleteShift : undefined}
        disabled={saving}
      >
        <ActionableFilterComboBox
          label="Employee Name"
          placeholder="Select employee..."
          options={selectableEmployees.map((e) => ({
            key: e.userID,
            label: `${e.first_name} ${e.last_name}`,
            value: e,
          }))}
          selectedKey={shiftForm.userID}
          onSelect={(opt) => setShiftForm((f) => ({ ...f, userID: opt.value.userID }))}
        />

        <MfxDatePicker
          label="Shift Date"
          value={shiftForm.shiftStartDate}
          onChange={(d) => setShiftForm((f) => ({ ...f, shiftStartDate: d || f.shiftStartDate }))}
        />

        <div className="fx-drawer-grid-2">
          <TimePickerInput
            label="Start Time"
            value={shiftForm.shiftStartTime}
            onChange={(t) => setShiftForm((f) => ({ ...f, shiftStartTime: t }))}
          />
          <TimePickerInput
            label="End Time"
            value={shiftForm.shiftEndTime}
            onChange={(t) => setShiftForm((f) => ({ ...f, shiftEndTime: t }))}
          />
        </div>

        <div style={{ fontSize: 15, fontWeight: 500, color: 'var(--alpha-text-dark)', marginTop: 4 }}>
          Breaks
        </div>

        <div className="fx-drawer-grid-2">
          <div className="mfx-field">
            <label className="mfx-field-label">10min Breaks (Paid)</label>
            <div className="mfx-input-wrap">
              <input
                type="number"
                min={0}
                value={shiftForm.tenMinBreaks}
                onChange={(e) => setShiftForm((f) => ({ ...f, tenMinBreaks: e.target.value }))}
              />
            </div>
          </div>
          <div className="mfx-field">
            <label className="mfx-field-label">30min Breaks (Unpaid)</label>
            <div className="mfx-input-wrap">
              <input
                type="number"
                min={0}
                value={shiftForm.thirtyMinBreaks}
                onChange={(e) => setShiftForm((f) => ({ ...f, thirtyMinBreaks: e.target.value }))}
              />
            </div>
          </div>
        </div>

        <label className="mfx-toggle" style={{ marginTop: 4 }}>
          <span
            className={`mfx-toggle-track${shiftForm.repeating ? ' on' : ''}`}
            onClick={() => setShiftForm((f) => ({ ...f, repeating: !f.repeating }))}
          >
            <span className="mfx-toggle-thumb" />
          </span>
          <span>Repeating Shift</span>
        </label>

        {shiftForm.repeating && (
          <div className="fx-drawer-grid-2">
            <div className="mfx-field">
              <label className="mfx-field-label">Repeat every...</label>
              <div className="mfx-input-wrap">
                <input
                  type="number"
                  min={1}
                  value={shiftForm.repeatValue}
                  onChange={(e) => setShiftForm((f) => ({ ...f, repeatValue: e.target.value }))}
                />
              </div>
            </div>
            <div className="mfx-field">
              <label className="mfx-field-label">Unit</label>
              <div className="mfx-input-wrap">
                <select
                  value={shiftForm.repeatUnit}
                  onChange={(e) =>
                    setShiftForm((f) => ({ ...f, repeatUnit: e.target.value as 'Days' | 'Weeks' }))
                  }
                >
                  <option value="Days">Days</option>
                  <option value="Weeks">Weeks</option>
                </select>
              </div>
            </div>
          </div>
        )}

        <button
          type="button"
          className="mfx-btn mfx-btn-primary"
          disabled={saving}
          onClick={handleSaveShift}
          style={{ height: 42, width: '100%', marginTop: 8 }}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </SlideOverDrawer>
    </div>
  );
}
